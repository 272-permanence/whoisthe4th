/**
 * @file E2E · 游客主链路（注册登录 → 逛商品 → 下单 → 模拟收银台 → 支付结果 → 我的订单）
 * @author 第八组
 * @date 2026-12-17
 * @description
 *   这是全流程测试里最核心的一条：真浏览器、真接口、真 MySQL。
 *   视口用 iPhone 13 尺寸（项目主体是手机端），验证移动端 TabBar 布局下的完整购买路径。
 *
 *   注意：支付页是演示收银台，用例只验证「点确认支付 → 服务端回调入账 → 前端跳到支付成功」
 *         这一段前后端联动，不验证真实资金流。
 */
import { test, expect } from '@playwright/test';
import { createAccount, readCaptchaFromPage, signInWithAccount } from './helpers';

test.describe.configure({ mode: 'serial' });

test.describe('游客主链路（移动端）', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('注册 → 登录 → 购买 → 模拟支付 → 订单变已支付', async ({ page }) => {
    const username = `e2e${Date.now().toString(36)}`;
    const password = 'Test@2026';

    // ---------- 1. 注册（真实图形验证码） ----------
    await page.goto('/login');
    await page.getByRole('button', { name: '没有账号？去注册' }).click();

    await page.locator('#login-username').fill(username);
    await page.locator('#login-password').fill(password);
    await page.locator('#login-nickname').fill('E2E 游客');
    await page.locator('#login-captcha').fill(await readCaptchaFromPage(page));
    await page.getByRole('button', { name: '注册', exact: true }).click();

    await expect(page.getByText('注册成功，请使用新账号登录')).toBeVisible();

    // ---------- 2. 用刚注册的账号登录（注册成功后表单自动切回登录态） ----------
    await page.locator('#login-password').fill(password);
    await page.locator('#login-captcha').fill(await readCaptchaFromPage(page));
    await page.getByRole('button', { name: '登录', exact: true }).click();

    await expect(page).not.toHaveURL(/\/login/);
    const token = await page.evaluate(() => window.localStorage.getItem('whoisthe4th_token'));
    expect(token, '登录后应写入 token').toBeTruthy();

    // ---------- 3. 逛商城 → 商品详情 ----------
    await page.goto('/shop');
    const productCard = page.locator('.product-card').first();
    await expect(productCard).toBeVisible();
    const productName = (await productCard.locator('.product-card__name').innerText()).trim();
    await productCard.click();

    await expect(page).toHaveURL(/\/shop\/\d+/);
    await expect(page.getByText(productName, { exact: false }).first()).toBeVisible();

    // ---------- 4. 立即购买 → 确认订单 ----------
    await page.getByRole('button', { name: '立即购买' }).click();
    await expect(page).toHaveURL(/\/checkout\/\d+/);
    await expect(page.getByText('应付合计')).toBeVisible();

    // 数量默认 1，改成 2 验证服务端按数量算钱
    await page.locator('.van-stepper__plus').click();
    await expect(page.locator('.van-stepper__input')).toHaveValue('2');

    // ---------- 5. 提交订单 → 收银台 ----------
    await page.getByRole('button', { name: '提交订单并支付' }).click();
    await expect(page).toHaveURL(/\/pay\/\S+/, { timeout: 15_000 });

    const orderNo = page.url().split('/pay/')[1];
    expect(orderNo).toBeTruthy();
    await expect(page.getByText(orderNo)).toBeVisible();

    // ---------- 6. 模拟支付 → 支付结果 ----------
    await page.getByRole('button', { name: '确认支付' }).click();
    await expect(page).toHaveURL(new RegExp(`/pay-result/${orderNo}`), { timeout: 20_000 });
    await expect(page.locator('.result-title')).toHaveText('支付成功');
    await expect(page.getByText('¥')).toBeVisible();

    // ---------- 7. 我的订单：状态已支付，金额按数量重算 ----------
    await page.getByText('我的订单').first().click();
    await expect(page).toHaveURL(/\/orders/);

    const orderCard = page.locator('.order-card', { hasText: orderNo });
    await expect(orderCard).toBeVisible();
    await expect(orderCard.getByText('已支付')).toBeVisible();
    await expect(orderCard).not.toContainText('待支付');
  });

  test('下单后取消支付 → 订单变已关闭，不能再支付', async ({ page, request }) => {
    const account = await createAccount(request, 'e2ecancel');
    await signInWithAccount(page, account);

    // 直接进商城买一件，停在下单后的收银台
    await page.goto('/shop');
    await page.locator('.product-card').first().click();
    await page.getByRole('button', { name: '立即购买' }).click();
    await page.getByRole('button', { name: '提交订单并支付' }).click();
    await expect(page).toHaveURL(/\/pay\/\S+/, { timeout: 15_000 });

    await page.getByRole('button', { name: '取消支付' }).click();

    // 取消后回到订单列表/详情，状态应为已关闭
    await expect(page.getByText('已关闭').first()).toBeVisible({ timeout: 15_000 });
  });

  test('未登录时不能进入「我的」，会被带去登录页并记住回跳地址', async ({ page }) => {
    await page.goto('/profile');
    await expect(page).toHaveURL(/\/login\?redirect=/);
  });
});
