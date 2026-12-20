/**
 * @file E2E 公共工具（账号准备 / 验证码反解 / 登录态注入）
 * @author 第八组
 * @date 2026-12-17
 * @description
 *   E2E 里有两类准备动作不该占用 UI 时间：
 *     1. 造账号：直接调后端接口注册（验证码从 SVG 文本节点反解，和真实用户一样过校验）
 *     2. 造登录态：把 token + 用户信息写进 localStorage，等价于「已登录用户直接进来」
 *   UI 只用来验证真正的用户路径，起步状态由这里准备。
 */
import { expect, type APIRequestContext, type Page } from '@playwright/test';

/** 后端直连地址（绕过 vite 代理，便于造数据） */
export const API_BASE = 'http://127.0.0.1:8000';

/** localStorage 里存登录态的 key，与 src/stores/user.ts 保持一致 */
export const TOKEN_KEY = 'whoisthe4th_token';
export const USER_KEY = 'whoisthe4th_user';
export interface TestAccount {
  username: string;
  password: string;
  token: string;
  user: { id: number; username: string; nickname?: string; role?: string };
}

/** 从验证码 SVG 里按顺序抽 4 位数字 */
export function captchaCodeOf(svg: string): string {
  return Array.from(svg.matchAll(/>(\d)<\/text>/g)).map((m) => m[1]).join('');
}

/** 调接口拿一张验证码 */
export async function fetchCaptcha(request: APIRequestContext): Promise<{ captchaId: string; captchaCode: string }> {
  const res = await request.get(`${API_BASE}/api/v1/auth/captcha`);
  const json = (await res.json()) as { data: { captchaId: string; svg: string } };
  return { captchaId: json.data.captchaId, captchaCode: captchaCodeOf(json.data.svg) };
}

/** 接口注册 + 登录，返回可直接注入的账号 */
export async function createAccount(request: APIRequestContext, prefix = 'e2e'): Promise<TestAccount> {
  const username = `${prefix}${Date.now().toString(36)}${Math.floor(Math.random() * 1000)}`.slice(0, 32);
  const password = 'Test@2026';

  const captcha = await fetchCaptcha(request);
  const register = await request.post(`${API_BASE}/api/v1/auth/register`, {
    data: { username, password, nickname: `E2E-${prefix}`, ...captcha },
  });
  expect(register.status(), '接口注册应返回 201').toBe(201);

  const loginCaptcha = await fetchCaptcha(request);
  const login = await request.post(`${API_BASE}/api/v1/auth/login`, {
    data: { username, password, ...loginCaptcha },
  });
  expect(login.status(), '接口登录应返回 200').toBe(200);
  const data = (await login.json()).data as { token: string; user: TestAccount['user'] };

  return { username, password, token: data.token, user: data.user };
}

/**
 * 把登录态写进浏览器 localStorage（必须在页面脚本执行前注入）
 * @description 项目里存在两套登录态 key：路由守卫读 whoisthe4th_*（stores/user.ts），
 *              后台页面与部分接口读 token / user（api/auth.ts）。真实登录会同时写这两套，
 *              注入时也必须都写，否则会出现「守卫放行了但接口 401」。
 */
export async function signInWithAccount(page: Page, account: TestAccount): Promise<void> {
  await page.addInitScript(
    ({ tokenKey, userKey, token, user }) => {
      const userJson = JSON.stringify(user);
      window.localStorage.setItem(tokenKey, token);
      window.localStorage.setItem(userKey, userJson);
      window.localStorage.setItem('token', token);
      window.localStorage.setItem('user', userJson);
    },
    { tokenKey: TOKEN_KEY, userKey: USER_KEY, token: account.token, user: account.user },
  );
}

/**
 * 从登录页的验证码图片里读出 4 位数字
 * @description 验证码是前端内联的 SVG（data:image/svg+xml），数字以 <text> 节点存在，
 *              与渲染给用户的图形完全一致，因此可以像用户一样「看图填码」。
 */
export async function readCaptchaFromPage(page: Page): Promise<string> {
  const img = page.locator('img.captcha-img');
  await expect(img).toBeVisible();
  const src = (await img.getAttribute('src')) ?? '';
  const svg = decodeURIComponent(src.replace(/^data:image\/svg\+xml[^,]*,/, ''));
  const code = captchaCodeOf(svg);
  expect(code, '验证码图片里应能解析出 4 位数字').toHaveLength(4);
  return code;
}

/** 刷新验证码（点击图片），并等图片真的换了 */
export async function refreshCaptcha(page: Page): Promise<string> {
  const img = page.locator('img.captcha-img');
  const before = await img.getAttribute('src');
  await img.click();
  await expect
    .poll(async () => img.getAttribute('src'), { timeout: 5000, message: '验证码应刷新' })
    .not.toBe(before);
  return readCaptchaFromPage(page);
}
