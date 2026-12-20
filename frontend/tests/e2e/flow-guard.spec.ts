/**
 * @file E2E · 权限守卫（未登录 / 普通用户 / 管理员三档）
 * @author 第八组
 * @date 2026-12-17
 * @description
 *   路由守卫是「后台不能被人随便点进去」的最后一道门，但单测很难覆盖真实跳转。
 *   这里真开浏览器验证三档身份访问后台的落点：
 *     未登录 → /login?redirect=…    普通用户 → 回首页    管理员 → 正常进后台
 */
import { test, expect } from '@playwright/test';
import { API_BASE, createAccount, fetchCaptcha, signInWithAccount, type TestAccount } from './helpers';

test.describe('路由守卫', () => {
  test('未登录访问后台 → 跳登录页并带上回跳地址', async ({ page }) => {
    await page.goto('/admin/content');
    await expect(page).toHaveURL(/\/login\?redirect=/);
    await expect(page.getByText('使用您的账号密码登录系统')).toBeVisible();
  });

  test('普通用户访问后台 → 回到首页，看不到后台内容', async ({ page, request }) => {
    const account = await createAccount(request, 'e2eguard');
    await signInWithAccount(page, account);

    await page.goto('/admin/content');
    await expect(page).toHaveURL(/\/home$/);
    await expect(page.getByText('内容管理')).toHaveCount(0);
  });

  test('管理员登录后可进入后台内容管理', async ({ page, request }) => {
    const captcha = await fetchCaptcha(request);
    const login = await request.post(`${API_BASE}/api/v1/auth/login`, {
      data: { username: 'admin', password: 'admin123', ...captcha },
    });
    expect(login.status()).toBe(200);
    const data = (await login.json()).data as { token: string; user: TestAccount['user'] };

    await signInWithAccount(page, { username: 'admin', password: 'admin123', token: data.token, user: data.user });

    await page.goto('/admin/content');
    await expect(page).toHaveURL(/\/admin\/content/);
    // 后台页面可用 = 左侧导航在 + 内容区没有鉴权报错（说明带 token 的请求成功了）
    await expect(page.getByRole('navigation')).toBeVisible();
    await expect(page.getByText('缺少 Authorization')).toHaveCount(0);
    await expect(page.getByRole('button', { name: '+ 新增' })).toBeVisible();
  });

  test('登录后访问 /profile 可见个人信息（不是被踢回登录页）', async ({ page, request }) => {
    const account = await createAccount(request, 'e2eprofile');
    await signInWithAccount(page, account);

    await page.goto('/profile');
    await expect(page).toHaveURL(/\/profile$/);
    await expect(page.getByText(account.username)).toBeVisible();
  });
});
