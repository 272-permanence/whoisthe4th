/**
 * @file E2E · 在线客服双向消息（游客端 ↔ 后台客服工作台）
 * @author 第八组
 * @date 2026-12-17
 * @description
 *   客服是 REST + Socket.IO 双通道，单测只能覆盖一端。这里开两个真实页面：
 *     移动端 /cs（已登录游客）↔ 后台 /admin/cs（管理员作为客服）
 *   验证：游客发问 → 客服在会话列表看到并点开会话 → 客服回复 → 游客端实时收到。
 *   另附一条「未接入会话时输入框不可用」的前端约束验证。
 */
import { test, expect } from '@playwright/test';
import { API_BASE, createAccount, fetchCaptcha, signInWithAccount } from './helpers';

/** 管理员登录态（客服工作台需要 admin） */
async function adminAccount(request: Parameters<typeof fetchCaptcha>[0]) {
  const captcha = await fetchCaptcha(request);
  const login = await request.post(`${API_BASE}/api/v1/auth/login`, {
    data: { username: 'admin', password: 'admin123', ...captcha },
  });
  expect(login.status()).toBe(200);
  const data = (await login.json()).data;
  return { username: 'admin', password: 'admin123', token: data.token, user: data.user };
}

test.describe('在线客服双向消息', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('游客发问 → 客服接单回复 → 游客实时收到', async ({ page, browser, request }) => {
    // ---------- 1. 游客端打开客服页 ----------
    const account = await createAccount(request, 'e2ecs');
    await signInWithAccount(page, account);

    await page.goto('/cs');
    const userInput = page.getByPlaceholder('请输入问题…');
    await expect(userInput).toBeVisible({ timeout: 15_000 });

    // ---------- 2. 客服端（管理员后台工作台） ----------
    const admin = await adminAccount(request);
    const agentPage = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await signInWithAccount(agentPage, admin);
    await agentPage.goto('/admin/cs');
    await expect(agentPage.getByText('会话列表')).toBeVisible({ timeout: 20_000 });

    // ---------- 3. 游客发问 ----------
    const question = `请问灵隐寺几点关门？-${Date.now()}`;
    await userInput.fill(question);
    await page.getByRole('button', { name: '发送' }).click();
    await expect(page.getByText(question)).toBeVisible({ timeout: 10_000 });

    // ---------- 4. 客服在会话列表选中该游客，能看到问题 ----------
    const sessionItem = agentPage.locator('.cs-wb__user-list li', { hasText: 'E2E-e2ecs' }).first();
    await expect(sessionItem).toBeVisible({ timeout: 20_000 });
    await sessionItem.click();
    await expect(agentPage.getByText(question)).toBeVisible({ timeout: 20_000 });

    // ---------- 5. 客服回复 ----------
    const reply = `灵隐寺 17:30 停止入场，建议 16:00 前到-${Date.now()}`;
    const agentInput = agentPage.getByPlaceholder(/输入回复/);
    await expect(agentInput).toBeEnabled({ timeout: 10_000 });
    await agentInput.fill(reply);
    await agentPage.getByRole('button', { name: '发送' }).click();

    // ---------- 6. 游客端实时收到 ----------
    await expect(page.getByText(reply)).toBeVisible({ timeout: 20_000 });

    await agentPage.close();
  });

  test('未选中会话时客服区提示先选用户（不会把消息发丢）', async ({ browser, request }) => {
    const admin = await adminAccount(request);
    const agentPage = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await signInWithAccount(agentPage, admin);
    await agentPage.goto('/admin/cs');

    await expect(agentPage.getByText('请从左侧选择一位用户开始对话')).toBeVisible({ timeout: 20_000 });
    await expect(agentPage.locator('.cs-wb__send-btn')).toHaveCount(0);

    await agentPage.close();
  });
});
