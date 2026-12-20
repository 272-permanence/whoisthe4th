/**
 * @file 接口测试 HTTP 客户端与账号工具
 * @author 第八组
 * @date 2026-12-17
 * @description
 *   接口级自动化统一走「真实 HTTP + 真实 MySQL」，不打桩：
 *     - 起真实后端（tests/api/setup/global-setup.ts 里 spawn tsx src/app.ts）
 *     - 数据落在独立测试库 scenic_ai_test（每次运行前重建）
 *   这样中间件顺序、CORS、traceId、鉴权、错误码、事务与状态机全部是生产代码路径。
 */
import { getState } from './setup/state.js';

export { getState };

/** 被测服务地址 */
export function baseUrl(): string {
  return getState().baseUrl;
}

export interface ApiResult<T = any> {
  status: number;
  body: T;
  text: string;
  headers: Headers;
  traceId: string | null;
}

export interface ApiOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  token?: string;
  headers?: Record<string, string>;
  /** 需要拿到原始文本（SSE / HTML）时置 true */
  text?: boolean;
}

/**
 * 发一个 JSON 请求
 * @param path 以 / 开头的接口路径
 * @param options 方法 / body / token / 额外请求头
 */
export async function api<T = any>(path: string, options: ApiOptions = {}): Promise<ApiResult<T>> {
  const { method = 'GET', body, token, headers = {}, text = false } = options;
  const res = await fetch(`${baseUrl()}${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const raw = await res.text();
  let parsed: unknown = raw;
  if (!text) {
    try {
      parsed = raw ? JSON.parse(raw) : null;
    } catch {
      parsed = raw;
    }
  }
  return {
    status: res.status,
    body: parsed as T,
    text: raw,
    headers: res.headers,
    traceId: res.headers.get('x-trace-id'),
  };
}

/**
 * 从验证码 SVG 里按出现顺序抽出 4 位数字
 * @description 与 backend/src/services/__tests__/captcha.test.ts 用的是同一套提取思路：
 *              每个数字都是一个 <text> 节点，形如 >8</text>，拼起来就是验证码。
 */
export function extractCaptchaCode(svg: string): string {
  return Array.from(svg.matchAll(/>(\d)<\/text>/g)).map((m) => m[1]).join('');
}

/** 拉一张新验证码，返回可直接提交的 captchaId + 4 位数字 */
export async function freshCaptcha(): Promise<{ captchaId: string; captchaCode: string }> {
  const res = await api('/api/v1/auth/captcha');
  if (res.status !== 200 || !res.body?.data?.svg) {
    throw new Error(`获取验证码失败: ${res.status} ${res.text.slice(0, 200)}`);
  }
  return {
    captchaId: res.body.data.captchaId,
    captchaCode: extractCaptchaCode(res.body.data.svg),
  };
}

let seq = 0;

/** 生成唯一用户名（同一秒内多次调用也不会撞） */
export function uniqueUsername(prefix: string): string {
  seq += 1;
  return `${prefix}${Date.now().toString(36)}${seq}`.slice(0, 32);
}

/** 注册新用户（带真实验证码），返回用户名 / 密码 */
export async function registerUser(prefix = 'flow'): Promise<{ username: string; password: string }> {
  const username = uniqueUsername(prefix);
  const password = 'Test@2026';
  const captcha = await freshCaptcha();
  const res = await api('/api/v1/auth/register', {
    method: 'POST',
    body: { username, password, nickname: `流程测试-${prefix}`, ...captcha },
  });
  if (res.status !== 201) throw new Error(`注册失败 ${res.status}: ${res.text.slice(0, 300)}`);
  return { username, password };
}

/** 密码登录（带真实验证码），返回 token 与用户 id */
export async function login(username: string, password: string): Promise<{ token: string; userId: number }> {
  const captcha = await freshCaptcha();
  const res = await api('/api/v1/auth/login', { method: 'POST', body: { username, password, ...captcha } });
  if (res.status !== 200) throw new Error(`登录失败 ${res.status}: ${res.text.slice(0, 300)}`);
  return { token: res.body.data.token, userId: res.body.data.user.id };
}

/** 注册 + 登录一步到位 */
export async function createAndLogin(prefix: string): Promise<{ username: string; password: string; token: string; userId: number }> {
  const { username, password } = await registerUser(prefix);
  const { token, userId } = await login(username, password);
  return { username, password, token, userId };
}

/** 轮询等待某个断言成立（用于日志异步落库这类最终一致场景） */
export async function waitFor<T>(
  probe: () => Promise<T | null | undefined | false>,
  { timeoutMs = 8000, intervalMs = 300, label = '条件' } = {},
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let last: unknown;
  while (Date.now() < deadline) {
    try {
      const value = await probe();
      if (value) return value as T;
      last = value;
    } catch (err) {
      last = err;
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`等待${label}超时（${timeoutMs}ms），最后结果: ${String(last)}`);
}
