/**
 * @file E2E · 收藏闭环（商品详情收藏 → 我的收藏可见 → 就地取消 → 空态）
 * @author 第八组
 * @date 2026-12-18
 * @description
 *   收藏是「登录态 + 后端持久化 + 列表页回读」三件事串起来的典型小闭环：
 *   只看接口结果看不出来，必须走一遍 UI 才知道列表页读的是不是同一个用户的数据
 *   （收藏接口按 userId 存，游客用 anonymous，登录用户用真实 id，混了就会「收藏了但列表空」）。
 */
import { test, expect } from '@playwright/test';
import { createAccount, signInWithAccount, type TestAccount } from './helpers';

let account: TestAccount;

test.beforeAll(async ({ request }) => {
  account = await createAccount(request, 'e2efav');
});

test.describe('我的收藏（移动端）', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('商品详情点收藏 → 收藏列表可见 → 取消收藏后回到空态', async ({ page }) => {
    await signInWithAccount(page, account);

    // ---------- 1. 进商品详情，点「收藏」 ----------
    await page.goto('/shop/1');
    const productName = (await page.locator('.product-name').innerText()).trim();
    expect(productName, '商品详情应有名称').not.toBe('');

    const favButton = page.locator('.footer-btn').filter({ hasText: '收藏' });
    await expect(favButton).toBeVisible();
    await favButton.click();
    // 收藏成功后按钮进入高亮态（favorited=true 才会加这个类）
    await expect(page.locator('.footer-btn--active').filter({ hasText: '收藏' })).toBeVisible();

    // ---------- 2. 我的收藏里能看到这件商品 ----------
    await page.goto('/favorites');
    const favCard = page.locator('.fav-card').filter({ hasText: productName }).first();
    await expect(favCard).toBeVisible({ timeout: 15_000 });

    // ---------- 3. 就地取消收藏 → 列表回到空态 ----------
    await favCard.locator('.fav-star').click();
    await expect(page.getByText('还没有收藏，去商城逛逛吧')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('.fav-card').filter({ hasText: productName })).toHaveCount(0);
  });
});
