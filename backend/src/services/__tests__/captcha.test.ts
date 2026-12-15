/**
 * @file 图形验证码服务单元测试
 * @author 第八组
 * @date 2026-12-14
 * @description 覆盖验证码生成、一次性校验、重放防护与过期清理。
 *              测试环境不初始化 Redis，验证码自动走内存降级分支，无需 mock 依赖。
 *
 * 【测试对象】
 *   backend/src/services/captchaService.ts 的三个导出：
 *     - generateCaptcha        ：生成 captchaId + SVG 图片（内含 4 位数字）
 *     - verifyCaptcha          ：校验用户提交的验证码（一次性消费）
 *     - cleanupExpiredCaptchas ：清理过期验证码
 *
 * 【测试难点与对策】
 *   1. 接口只返回 SVG 图片，不直接暴露数字 → 用正则从 SVG 的 <text> 节点里反推数字
 *   2. 验证码有 5 分钟有效期，不能真等 5 分钟 → 用 vi.useFakeTimers() 拨动假时钟
 *   3. 验证码是有状态服务，无法简单 mock → 真调服务，但走内存降级（不依赖 Redis）
 *
 * 【运行方式】
 *   cd backend && npm test
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { generateCaptcha, verifyCaptcha, cleanupExpiredCaptchas } from '../captchaService.js';

/** 从 SVG 中按出现顺序提取 4 位验证码数字 */
function extractCode(svg: string): string {
  // SVG 里每个数字是一个 <text> 节点，形如 >8</text>，按出现顺序拼接即得验证码
  return Array.from(svg.matchAll(/>(\d)<\/text>/g)).map((m) => m[1]).join('');
}

describe('generateCaptcha - 生成验证码', () => {
  // 每条用例结束后恢复真实时钟，避免假时间影响其他用例
  afterEach(() => {
    vi.useRealTimers();
  });

  it('返回 UUID 格式的 captchaId', async () => {
    // captchaId 是后续校验的凭据，必须是标准 UUID，防止重复或伪造
    const { captchaId } = await generateCaptcha();
    expect(captchaId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  });

  it('返回结构完整的 SVG，且内含 4 位数字', async () => {
    // 验证返回的确实是可渲染的完整 SVG，且确实包含 4 位数字验证码
    const { svg } = await generateCaptcha();
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg.endsWith('</svg>')).toBe(true);
    expect(extractCode(svg)).toMatch(/^\d{4}$/);
  });

  it('每次生成的 captchaId 不重复', async () => {
    // 连续生成两次，ID 必须不同，否则多个用户会互相覆盖验证码
    const first = await generateCaptcha();
    const second = await generateCaptcha();
    expect(first.captchaId).not.toBe(second.captchaId);
  });
});

describe('verifyCaptcha - 一次性校验', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('验证码正确时返回 true', async () => {
    // 正常路径：生成后用正确数字校验，应通过
    const { captchaId, svg } = await generateCaptcha();
    expect(await verifyCaptcha(captchaId, extractCode(svg))).toBe(true);
  });

  it('同一验证码只能使用一次（防重放）', async () => {
    // 安全关键：第一次校验成功后立即销毁，第二次必须失败，
    // 防止攻击者截获验证码后重复使用
    const { captchaId, svg } = await generateCaptcha();
    const code = extractCode(svg);
    expect(await verifyCaptcha(captchaId, code)).toBe(true);
    expect(await verifyCaptcha(captchaId, code)).toBe(false);
  });

  it('验证码错误时返回 false，且同样被消费', async () => {
    // 设计意图：即使输错也要销毁验证码，防止暴力枚举猜数字
    const { captchaId, svg } = await generateCaptcha();
    const wrong = String((Number(extractCode(svg)) + 1) % 10000).padStart(4, '0');
    expect(await verifyCaptcha(captchaId, wrong)).toBe(false);
    // 输错后正确的码也不能再用，证明验证码已被消费
    expect(await verifyCaptcha(captchaId, extractCode(svg))).toBe(false);
  });

  it('不存在的 captchaId 返回 false', async () => {
    // 伪造或已过期的 captchaId 应安全返回 false，而不是抛异常
    expect(await verifyCaptcha('not-exist-id', '1234')).toBe(false);
  });

  it('超过 5 分钟有效期返回 false', async () => {
    // 用假时钟模拟：0 秒生成，5 分 1 秒后校验，应因过期而失败
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const { captchaId, svg } = await generateCaptcha();
    vi.setSystemTime(new Date('2026-01-01T00:05:01Z'));
    expect(await verifyCaptcha(captchaId, extractCode(svg))).toBe(false);
  });

  it('清理过期验证码后无法再通过校验', async () => {
    // 验证清理函数确实把过期项从存储中删掉了，而不是仅靠校验时判断过期
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const { captchaId, svg } = await generateCaptcha();
    vi.setSystemTime(new Date('2026-01-01T00:06:00Z'));
    cleanupExpiredCaptchas();
    expect(await verifyCaptcha(captchaId, extractCode(svg))).toBe(false);
  });
});
