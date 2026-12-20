/**
 * @file E2E · 后台各页冒烟（管理员登录后逐页能打开、能拿到数据）
 * @author 第八组
 * @date 2026-12-18
 * @description
 *   后台有 8 个页面，之前只验证过「内容管理」能进。其余页面（商品、知识库、用户、
 *   日志、搜索、数据看板）一旦接口 401 或者组件渲染崩了，守卫是拦不住的——
 *   因为守卫只管「能不能进」，不管「进去之后页面是不是空的/报错的」。
 *   这里逐页断言：标题渲染出来 + 没有鉴权报错文案。
 */
import { test, expect } from '@playwright/test';
import { API_BASE, createAccount, fetchCaptcha, signInWithAccount, type TestAccount } from './helpers';

let admin: TestAccount;

test.beforeAll(async ({ request }) => {
  const captcha = await fetchCaptcha(request);
  const login = await request.post(`${API_BASE}/api/v1/auth/login`, {
    data: { username: 'admin', password: 'admin123', ...captcha },
  });
  expect(login.status(), '管理员登录应成功').toBe(200);
  const data = (await login.json()).data as { token: string; user: TestAccount['user'] };
  admin = { username: 'admin', password: 'admin123', token: data.token, user: data.user };
});

/** 后台路由 → 页面标题（用正则，避免文案里的小改动把用例打红） */
const ADMIN_PAGES: { path: string; title: RegExp }[] = [
  { path: '/admin', title: /控制台/ },
  { path: '/admin/content', title: /内容管理|公告|\+ 新增/ },
  { path: '/admin/products', title: /商品管理/ },
  { path: '/admin/kb', title: /知识库管理台/ },
  { path: '/admin/users', title: /用户管理/ },
  { path: '/admin/logs', title: /日志中心/ },
  { path: '/admin/search', title: /搜索与深分页/ },
  { path: '/admin/data-board', title: /数据运营大屏|数据看板/ },
];

test.describe('后台页面冒烟（管理员）', () => {
  for (const item of ADMIN_PAGES) {
    test(`打开 ${item.path} 能看到页面主体`, async ({ page }) => {
      await signInWithAccount(page, admin);
      await page.goto(item.path);

      await expect(page).toHaveURL(new RegExp(item.path.replace('/', '\\/') + '$'));
      // 部分页面（日志中心 / 数据看板）内部还有一层选项卡 nav，这里只确认外层侧边导航在
      await expect(page.getByRole('navigation').first()).toBeVisible();
      await expect(page.getByText(item.title).first()).toBeVisible({ timeout: 15_000 });
      // 鉴权失败时页面会把接口错误直接渲染出来，这类文案出现即视为不合格
      await expect(page.getByText(/缺少 Authorization|登录已过期|没有权限/)).toHaveCount(0);
    });
  }

  test('普通用户直接敲后台地址 → 被送回首页', async ({ page, request }) => {
    const normal = await createAccount(request, 'e2eadmin');
    await signInWithAccount(page, normal);

    await page.goto('/admin/users');
    await expect(page).toHaveURL(/\/home$/);
  });
});
