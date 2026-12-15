/**
 * @file 前端 E2E 冒烟用例（Playwright）
 * @author 第八组
 * @date 2026-12-12
 * @description 覆盖三条最高频用户路径：首页渲染、景点详情、旧商品链接兼容跳转。
 *              用例只断言页面可见内容与 URL，不依赖具体业务数据的字段细节。
 *
 * 【测试对象】
 *   真实浏览器中的前端页面（Vue 3 + Vue Router），配合真实后端 8000 端口，
 *   验证“用户能打开页面、页面能拿到数据、旧链接还能用”。
 *
 * 【运行方式】
 *   cd frontend && npm run test:e2e
 *   playwright.config.ts 已配置 webServer，会自动拉起：
 *     - 后端 8000（REDIS_ENABLED=false）
 *     - 前端 5173
 *   若服务已在运行则直接复用（reuseExistingServer: true）。
 *
 * 【为什么叫“冒烟”】
 *   冒烟测试只验证最关键路径“通不通”，不追求覆盖所有交互细节；
 *   它跑得相对慢（真实浏览器 + 真实数据），属于单元测试之上的兜底层。
 */

import { test, expect } from '@playwright/test';

test.describe('前端冒烟', () => {
  test('首页可正常渲染', async ({ page }) => {
    // 首页是最高频入口：容器出现 + 主标题文案正确，说明路由和组件都正常挂载
    await page.goto('/home');

    await expect(page.locator('.home-page')).toBeVisible();
    await expect(page.locator('.home-hero__title')).toContainText('一步一景');
  });

  test('景点详情页能按 ID 渲染名称', async ({ page }) => {
    // 验证动态路由 /pois/:id 能正确取到数据并渲染景点名称
    // 断言 /\S+/ 表示“有非空白字符”，不写死具体景点名，避免演示数据变动导致误报
    await page.goto('/pois/2');

    const name = page.locator('.poi-card__name');
    await expect(name).toBeVisible();
    await expect(name).toHaveText(/\S+/);
  });

  test('旧商品详情链接 /products/:id 重定向到 /shop/:id', async ({ page }) => {
    // 商城路由曾从 /products 改为 /shop，旧链接必须仍能访问（兼容外部收藏和二维码）
    // 断言：URL 跳转到 /shop/5，且商品名已渲染
    await page.goto('/products/5');

    await expect(page).toHaveURL(/\/shop\/5$/);
    await expect(page.locator('.product-name')).toBeVisible();
    await expect(page.locator('.product-name')).toHaveText(/\S+/);
  });

  test('旧商品列表链接 /products 重定向到 /shop', async ({ page }) => {
    // 列表页旧链接同样需要兼容重定向
    await page.goto('/products');

    await expect(page).toHaveURL(/\/shop$/);
  });
});
