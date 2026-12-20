/**
 * @file E2E · 浏览闭环（景点列表 → 详情 / 攻略列表 → 详情 / 公告 / 景点文案 / AI 导航页）
 * @author 第八组
 * @date 2026-12-18
 * @description
 *   之前 E2E 只覆盖「买」和「招领」两条交易型主流程，游客最常做的「逛」其实没有页面级用例。
 *   这里按移动端真实浏览顺序补齐：
 *     1. 景点导览列表 → 点卡片进详情（动态路由 /pois/:id）
 *     2. 游玩攻略列表 → 点卡片进路线详情（/routes/:id，能看到游览步骤）
 *     3. 景区公告列表（CMS 内容，允许空态但要能渲染）
 *     4. 景点文案列表（同上）
 *     5. AI 导航页：起终点下拉能取到景点数据、规划按钮可用
 *        （不点「规划路线」：它要外呼高德 Key，属于外部依赖，压在 E2E 里会变成网络抖动引起的假红）
 */
import { test, expect } from '@playwright/test';

test.describe('浏览闭环（移动端）', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('景点列表 → 点卡片 → 详情渲染名称与位置', async ({ page }) => {
    await page.goto('/pois');

    await expect(page.getByRole('heading', { name: '景点导览' })).toBeVisible();
    const firstCard = page.locator('.poi-card').first();
    await expect(firstCard).toBeVisible({ timeout: 15_000 });
    const cardName = (await firstCard.locator('h2').innerText()).trim();
    expect(cardName, '景点卡片应有名称').not.toBe('');

    await firstCard.click();

    await expect(page).toHaveURL(/\/pois\/\d+/);
    await expect(page.locator('.poi-card__name')).toBeVisible();
    await expect(page.locator('.poi-card__name')).toHaveText(cardName);
  });

  test('攻略列表 → 点卡片 → 路线详情有标题与游览步骤', async ({ page }) => {
    await page.goto('/routes');

    await expect(page.getByRole('heading', { name: '游玩攻略' })).toBeVisible();
    // 演示库有路线数据；真为空时也应是「暂无路线」空态而不是白屏
    const routeCard = page.locator('.route-card').first();
    await expect(routeCard).toBeVisible({ timeout: 15_000 });
    const routeName = (await routeCard.locator('.route-name').innerText()).trim();

    await routeCard.click();

    await expect(page).toHaveURL(/\/routes\/\d+/);
    await expect(page.locator('.route-header h1')).toHaveText(routeName);
    // 路线详情必须展示步骤区（有景点就是步骤，无景点是「暂无途经景点」空态）
    // 两个文案可能同时存在（步骤标题 + 空态），取第一个即可
    await expect(page.getByText(/游览步骤|暂无途经景点/).first()).toBeVisible();
  });

  test('景区公告与景点文案列表能渲染（有内容则出卡片，无内容则出空态）', async ({ page }) => {
    await page.goto('/announcements');
    await expect(page.getByRole('heading', { name: '景区公告' })).toBeVisible();
    await expect(page.locator('.article-card, .van-empty').first()).toBeVisible({ timeout: 15_000 });

    await page.goto('/scenic-articles');
    await expect(page.getByRole('heading', { name: '景点文案' })).toBeVisible();
    await expect(page.locator('.article-card, .van-empty').first()).toBeVisible({ timeout: 15_000 });
  });

  test('AI 导航页：起终点下拉取到景点数据，规划按钮可点', async ({ page }) => {
    await page.goto('/navigate');

    await expect(page.getByRole('heading', { name: 'AI 导航' })).toBeVisible();

    // 起终点都是 <select>，选项来自 /poi/list（自己后端，不依赖高德）
    const selects = page.locator('select');
    await expect(selects).toHaveCount(2);
    await expect
      .poll(async () => (await selects.first().locator('option').count()), {
        timeout: 15_000,
        message: '起点下拉应加载出景点选项',
      })
      .toBeGreaterThan(1);

    const planButton = page.getByRole('button', { name: /查看路线|规划中/ });
    await expect(planButton).toBeVisible();

    // 选起点与终点（取前两个真实景点），按钮应可用
    const originOptions = await selects.first().locator('option').evaluateAll((opts) =>
      opts.map((o) => (o as HTMLOptionElement).value).filter((v) => /^\d+$/.test(v)),
    );
    expect(originOptions.length, '至少要有两个景点可选').toBeGreaterThan(1);
    await selects.first().selectOption(originOptions[0]);
    await selects.nth(1).selectOption(originOptions[1]);
    await expect(planButton).toBeEnabled();
  });
});
