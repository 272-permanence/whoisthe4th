/**
 * @file E2E · AI 导览对话（移动端输入 → 流式回复渲染 → 主动评价）
 * @author 第八组
 * @date 2026-12-18
 * @description
 *   AI 对话是 SSE 流式接口，接口层（backend/tests/api/07-chat-cs-flow.test.ts）
 *   只证明「后端会吐 token 事件」，证明不了「前端把流式文本拼成气泡」。
 *   这条用例走真实浏览器：输入问题 → 发送 → 等助手气泡出现且非空 → 点一次好评。
 *   模型走本地 mock（DASHSCOPE_API_KEY 为空），不依赖外网，不会因为模型波动变红。
 */
import { test, expect } from '@playwright/test';

test.describe('AI 导览对话（移动端）', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('输入问题 → 发送 → 出现助手回复 → 点好评不报错', async ({ page }) => {
    await page.goto('/interaction');

    await expect(page.getByText('小导 · 数字人')).toBeVisible({ timeout: 15_000 });

    const input = page.getByPlaceholder('输入问题…');
    await input.fill('西湖有哪些必看景点？');
    await page.getByRole('button', { name: '发送' }).click();

    // 用户气泡立刻出现
    await expect(page.locator('.mobile-chat__bubble--user').filter({ hasText: '西湖有哪些必看景点' })).toBeVisible({
      timeout: 10_000,
    });

    // 助手气泡：等它出现并且有实际内容（流式结束前文本可能就是空的）
    const reply = page.locator('.mobile-chat__bubble--assistant').first();
    await expect(reply).toBeVisible({ timeout: 45_000 });
    await expect
      .poll(async () => (await reply.innerText()).trim().length, {
        timeout: 45_000,
        message: '助手回复应该流式渲染出非空文本',
      })
      .toBeGreaterThan(0);

    // 评价按钮挂在助手气泡下方，点一下应进入高亮态（不会抛错、不会把气泡弄丢）
    await page.locator('.mobile-chat__rate-btn').first().click();
    await expect(page.locator('.mobile-chat__rate-btn--active').first()).toBeVisible();
    await expect(reply).toBeVisible();
  });
});
