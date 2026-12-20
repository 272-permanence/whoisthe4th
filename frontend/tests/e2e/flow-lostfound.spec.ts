/**
 * @file E2E · 失物招领全流程（发布 → 列表 → 详情 → 标记已解决）
 * @author 第八组
 * @date 2026-12-17
 * @description
 *   移动端视口验证「游客丢东西」这条闭环：
 *     发布表单（含必填校验）→ 提交 → 列表里出现 → 点开详情看到完整信息。
 *   宽屏视口再验证「标记解决」这个状态操作（移动端该操作在左滑菜单里，
 *   宽屏下是卡片上的按钮，用同一条数据验证状态机在前端也能走通）。
 */
import { test, expect } from '@playwright/test';
import { createAccount, signInWithAccount, type TestAccount } from './helpers';

let account: TestAccount;
const title = `E2E 招领-黑色钱包-${Date.now()}`;

test.beforeAll(async ({ request }) => {
  account = await createAccount(request, 'e2elost');
});

test.describe('失物招领（移动端）', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('发布 → 列表可见 → 详情信息完整', async ({ page }) => {
    await signInWithAccount(page, account);

    await page.goto('/lost-found');
    // 移动端入口是右下角悬浮「发布」按钮（.publish-fab），宽屏才是页头「＋ 发布信息」
    await page.locator('.publish-fab').click();
    await expect(page).toHaveURL(/\/lost-found\/publish/);

    // 选「招领启事」
    await page.getByText('招领启事').click();
    await page.getByPlaceholder('例如：在苏堤捡到一张校园卡').fill(title);
    await page.getByPlaceholder('物品/遗失物的特征、详细情况').fill('黑色短款钱包，内有一张校园卡和少量现金。');
    await page.getByPlaceholder('在什么位置丢失/拾取').fill('苏堤春晓 3 号长椅');
    await page.getByPlaceholder('手机号 / 微信 / 邮箱').fill('13800001111');

    await page.getByRole('button', { name: '立即发布' }).click();
    await expect(page).toHaveURL(/\/lost-found$/, { timeout: 15_000 });

    // 列表里能搜到刚发布的记录：用「同时包含标题与招领标签的最内层卡片」定位，
    // 不依赖 .lf-card 类名（样式类会随重构变，文本结构不会）
    const card = page
      .locator('div')
      .filter({ hasText: title })
      .filter({ hasText: '招领' })
      .last();
    await expect(card).toBeVisible({ timeout: 15_000 });

    await card.click();
    await expect(page).toHaveURL(/\/lost-found\/\d+/);
    await expect(page.getByText(title)).toBeVisible();
    await expect(page.getByText('苏堤春晓 3 号长椅')).toBeVisible();
  });

  test('标题为空时不提交（前端必填校验生效）', async ({ page }) => {
    await signInWithAccount(page, account);
    await page.goto('/lost-found/publish');

    await page.getByPlaceholder('在什么位置丢失/拾取').fill('断桥');
    await page.getByRole('button', { name: '立即发布' }).click();

    // 仍停留在发布页，且出现必填提示
    await expect(page).toHaveURL(/\/lost-found\/publish/);
    await expect(page.getByText('请填写标题')).toBeVisible();
  });
});

test.describe('失物招领（宽屏：卡片操作）', () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test('在列表上标记解决 → 卡片出现「已解决」标签', async ({ page }) => {
    await signInWithAccount(page, account);
    await page.goto('/lost-found');

    // 刚发布的记录排在最前；用标题定位到它所在的最内层卡片
    const openCard = page
      .locator('div')
      .filter({ hasText: title })
      .filter({ has: page.getByRole('button', { name: '标记解决' }) })
      .last();
    await expect(openCard).toBeVisible({ timeout: 15_000 });

    await openCard.getByRole('button', { name: '标记解决' }).click();
    await page.getByRole('button', { name: '确认' }).click();

    // 标记成功后，同一张卡片上应出现「已解决」标签，且不再有「标记解决」按钮
    const resolvedCard = page
      .locator('div')
      .filter({ hasText: title })
      .filter({ hasText: '已解决' })
      .last();
    await expect(resolvedCard).toBeVisible({ timeout: 15_000 });
    await expect(resolvedCard.getByRole('button', { name: '标记解决' })).toHaveCount(0);
  });
});
