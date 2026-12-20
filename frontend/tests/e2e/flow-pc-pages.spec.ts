/**
 * @file E2E · PC 端独立页面（/qa、/interact、/dashboard、/sso-callback）
 * @author 第八组
 * @date 2026-12-18
 * @description
 *   这四个路由不属于移动端 Tab 主流程，但用户能直接访问，属于「页面级全覆盖」的最后一环：
 *     /qa         智能问答面板（成员A 的知识库问答）
 *     /interact   PC 版 AI 数字人（3D 形象 + 语音交互）
 *     /dashboard  运营大屏（requiresAuth，用 admin 进）
 *     /sso-callback  第三方登录回调，本地没有 IdP，只验证路由可达并落到登录界面
 *   这里只断言「页面结构渲染 + 输入区可用」，不触发外呼：
 *     - /qa 的检索依赖 Elasticsearch，离线会降级报错，属环境依赖
 *     - /interact 的 3D 形象依赖外部模型 CDN，离线显示 Canvas 兜底
 *     - SSE 对话的端到端行为已由 flow-chat-ui.spec.ts 覆盖，不必在这里重复
 */
import { test, expect } from '@playwright/test';
import { API_BASE, fetchCaptcha, signInWithAccount, type TestAccount } from './helpers';

test.describe('PC 端独立页面', () => {
  test('/qa 智能问答面板可渲染，输入框可填', async ({ page }) => {
    await page.goto('/qa');

    await expect(page.getByRole('heading', { name: '景区导览 AI 问答' })).toBeVisible({ timeout: 15_000 });
    const input = page.getByPlaceholder('输入你的问题...');
    await expect(input).toBeVisible();
    await input.fill('西湖十景有哪些？');
    await expect(input).toHaveValue('西湖十景有哪些？');
  });

  test('/interact PC 版数字人页可渲染，文本输入可用', async ({ page }) => {
    await page.goto('/interact');

    await expect(page.getByRole('heading', { name: '景区导览 AI 数字人' })).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('.interaction__name')).toContainText('小导');

    const input = page.getByPlaceholder('也可以直接输入想问的问题，例如：西湖有哪些必看景点？');
    await expect(input).toBeVisible();
    await input.fill('雷峰塔有什么历史？');
    await expect(input).toHaveValue('雷峰塔有什么历史？');
  });

  test('/dashboard 运营大屏需登录，admin 能进且大屏标题渲染', async ({ page, request }) => {
    // 未登录先被守卫拦一次
    await page.goto('/dashboard');
    await expect(page).toHaveURL(/\/login\?redirect=/);

    const captcha = await fetchCaptcha(request);
    const login = await request.post(`${API_BASE}/api/v1/auth/login`, {
      data: { username: 'admin', password: 'admin123', ...captcha },
    });
    expect(login.status()).toBe(200);
    const data = (await login.json()).data as { token: string; user: TestAccount['user'] };
    await signInWithAccount(page, { username: 'admin', password: 'admin123', token: data.token, user: data.user });

    await page.goto('/dashboard');
    await expect(page.getByRole('heading', { name: /数据运营大屏/ })).toBeVisible({ timeout: 20_000 });
    // 大屏有三个页签（数据运营 / 日志审计 / 用户画像），默认停在数据运营并已出指标
    await expect(page.getByRole('button', { name: '数据运营' })).toBeVisible();
    await expect(page.getByText('累计服务人次')).toBeVisible();
  });

  test('/sso-callback 路由可达（本地无 IdP，落到登录界面）', async ({ page }) => {
    await page.goto('/sso-callback');
    await expect(page.getByText('使用您的账号密码登录系统')).toBeVisible({ timeout: 15_000 });
  });
});
