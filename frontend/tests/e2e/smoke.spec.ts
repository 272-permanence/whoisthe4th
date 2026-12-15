/**
 * @file 前端 E2E 冒烟用例（Playwright）
 * @author 第八组
 * @date 2026-12-12
 * @description 覆盖三条最高频用户路径：首页渲染、景点详情、旧商品链接兼容跳转。
 *              用例只断言页面可见内容与 URL，不依赖具体业务数据的字段细节。
 */

import { test, expect } from '@playwright/test';

test.describe('前端冒烟', () => {
  test('首页可正常渲染', async ({ page }) => {
    await page.goto('/home');

    await expect(page.locator('.home-page')).toBeVisible();
    await expect(page.locator('.home-hero__title')).toContainText('一步一景');
  });

  test('景点详情页能按 ID 渲染名称', async ({ page }) => {
    await page.goto('/pois/2');

    const name = page.locator('.poi-card__name');
    await expect(name).toBeVisible();
    await expect(name).toHaveText(/\S+/);
  });

  test('旧商品详情链接 /products/:id 重定向到 /shop/:id', async ({ page }) => {
    await page.goto('/products/5');

    await expect(page).toHaveURL(/\/shop\/5$/);
    await expect(page.locator('.product-name')).toBeVisible();
    await expect(page.locator('.product-name')).toHaveText(/\S+/);
  });

  test('旧商品列表链接 /products 重定向到 /shop', async ({ page }) => {
    await page.goto('/products');

    await expect(page).toHaveURL(/\/shop$/);
  });
});
