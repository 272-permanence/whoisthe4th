/**
 * @file 图形验证码服务（防止暴力撞库）
 * @description 验证码在密码校验之前执行，一次性消费（校验后立即删除）。
 *
 *              存储位置：Redis（`scenic:captcha:<captchaId>`，EX 300 过期）。
 *              为什么必须放 Redis：前端经 Nginx 轮询到 Tomcat1/Tomcat2，后端也可能是多实例，
 *              验证码若只存在某个进程的内存里，用户「取图」和「提交登录」落在不同节点就会
 *              必然校验失败（分布式公共资源必须集中存储）。
 *              Redis 未启用或连不上时自动降级为进程内 Map，单机开发仍可正常登录。
 *
 *              一次性消费由 Lua 脚本原子完成「GET + DEL」，并发提交同一 captchaId 也不会被重放。
 */
import crypto from 'node:crypto';
import { getRedisClient } from '../common/redis.js';
import { createLogger } from '../common/logger.js';

const log = createLogger('captcha');

/** Redis 键前缀，与 config.redis 中的其他键共用 `scenic:` 命名空间 */
const CAPTCHA_KEY_PREFIX = 'scenic:captcha:';
/** 有效期 5 分钟 */
const TTL_SECONDS = 5 * 60;
/** 降级存储的过期时间（毫秒） */
const TTL_MS = TTL_SECONDS * 1000;

/**
 * 原子取走验证码：读到值的同时删除 key。
 * 用 Lua 而不是 GET + DEL 两条命令，是为了避免并发请求同时读到同一个验证码。
 */
const TAKE_SCRIPT = `
  local v = redis.call('GET', KEYS[1])
  if v then redis.call('DEL', KEYS[1]) end
  return v
`;

/** Redis 不可用时的降级存储（单机内存，进程重启即失效） */
const fallbackStore = new Map<string, { code: string; expiresAt: number }>();

/** 生成一个 4 位数字验证码 */
function rand4(): string {
  return crypto.randomInt(0, 10000).toString().padStart(4, '0');
}

export interface CaptchaResult {
  captchaId: string;
  svg: string;
}

/** 绘制 4 位数字 + 干扰线的简易 SVG 验证码 */
function drawSvg(code: string): string {
  const w = 120, h = 40;
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">`;
  svg += `<rect width="${w}" height="${h}" fill="#f0fdfa"/>`;
  // 干扰线
  for (let i = 0; i < 4; i++) {
    const x1 = crypto.randomInt(0, w), y1 = crypto.randomInt(0, h);
    const x2 = crypto.randomInt(0, w), y2 = crypto.randomInt(0, h);
    svg += `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#5eead4" stroke-width="1"/>`;
  }
  // 验证码数字
  for (let i = 0; i < 4; i++) {
    const x = 18 + i * 25;
    const y = 28 + crypto.randomInt(-3, 3);
    const deg = crypto.randomInt(-20, 20);
    svg += `<text x="${x}" y="${y}" font-size="22" font-family="monospace" font-weight="bold" fill="#0f766e" transform="rotate(${deg} ${x} ${y})">${code[i]}</text>`;
  }
  svg += `</svg>`;
  return svg;
}

/**
 * 生成一个 4 位数字验证码 + SVG 图
 * 写入 Redis（失败则落内存），返回给前端绘制的 SVG 与用于回传的 captchaId
 */
export async function generateCaptcha(): Promise<CaptchaResult> {
  const id = crypto.randomUUID();
  const code = rand4();
  const redis = getRedisClient();

  if (redis) {
    try {
      await redis.set(`${CAPTCHA_KEY_PREFIX}${id}`, code, 'EX', TTL_SECONDS);
    } catch (error) {
      // Redis 写入失败不能让登录入口直接 500，退回单机内存
      fallbackStore.set(id, { code, expiresAt: Date.now() + TTL_MS });
      log.WARN(`验证码写 Redis 失败，已降级内存存储: ${String(error)}`);
    }
  } else {
    fallbackStore.set(id, { code, expiresAt: Date.now() + TTL_MS });
  }

  return { captchaId: id, svg: drawSvg(code) };
}

/**
 * 校验验证码（一次性消费，无论对错都删除）
 * @returns true = 正确，false = 错误或过期
 */
export async function verifyCaptcha(captchaId: string, captchaCode: string): Promise<boolean> {
  const input = String(captchaCode).trim();
  const redis = getRedisClient();

  if (redis) {
    try {
      const stored = (await redis.eval(TAKE_SCRIPT, 1, `${CAPTCHA_KEY_PREFIX}${captchaId}`)) as string | null;
      // 命中 Redis：值可能在，也可能已被前一次提交消费掉（null）
      if (stored !== null) return stored === input;
    } catch (error) {
      log.WARN(`验证码读取 Redis 失败，回退内存校验: ${String(error)}`);
    }
  }

  // Redis 未启用 / 读写失败 / 该 id 是降级期间写入的 → 查内存
  const entry = fallbackStore.get(captchaId);
  if (!entry) return false;
  fallbackStore.delete(captchaId); // 无论对错都删除，防止重放
  if (entry.expiresAt < Date.now()) return false;
  return entry.code === input;
}

/**
 * 清理过期验证码
 * Redis 侧靠 key 的 EX 自动过期，这里只清理降级存储，保留该导出以兼容既有调用方
 */
export function cleanupExpiredCaptchas(): void {
  const now = Date.now();
  for (const [id, v] of fallbackStore) {
    if (v.expiresAt < now) fallbackStore.delete(id);
  }
}
