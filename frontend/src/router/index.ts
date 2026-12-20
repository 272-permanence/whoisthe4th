/**
 * @file 前端路由配置
 * @author 第八组（成员D · 全组前端地基 + 成员C AdminLayout 重构 + 成员B POI/导航路由）
 * @date 2026-12-01（双端站点外壳收编游客页）
 * @description
 *   - 游客页（首页/AI导览/攻略/失物招领/我的/商品/景点/导航/客服）统一挂在 MobileLayout 下，
 *     MobileLayout 按视口宽度切换“桌面顶部导航 / 移动底部 TabBar”，路径保持不变
 *   - PC 端独立页面：/qa /interact /dashboard
 *   - AdminLayout 嵌套：/admin → dashboard / content / products / kb / users / search
 *   - 路由守卫：统一用 userStore（成员D），逻辑来自成员C（真跳 login 不是 console.warn）
 */
import { createRouter, createWebHistory, type RouteLocation } from 'vue-router';
import { useUserStore } from '../stores/user';

const routes = [
  // ============ 站点外壳（桌面顶部导航 / 移动 TabBar） ============
  {
    path: '/',
    component: () => import('../layouts/MobileLayout.vue'),
    redirect: '/home',
    children: [
      {
        path: 'home',
        name: 'mobile-home',
        component: () => import('../views/mobile/HomePage.vue'),
        meta: { title: '首页' },
      },
      // AI 导览 Tab → 移动端专属语音聊天页（成员A 新建 MobileChat.vue）
      {
        path: 'interaction',
        name: 'mobile-interaction',
        component: () => import('../views/mobile/MobileChat.vue'),
        meta: { title: 'AI 导览' },
      },
      {
        path: 'lost-found',
        name: 'mobile-lost-found',
        component: () => import('../views/mobile/LostFoundList.vue'),
        meta: { title: '失物招领' },
      },
      {
        path: 'profile',
        name: 'mobile-profile',
        component: () => import('../views/mobile/ProfilePage.vue'),
        meta: { title: '我的', requiresAuth: true },
      },

      // 失物招领发布页（成员D，非 Tab 页面）
      {
        path: 'lost-found/publish',
        name: 'lost-found-publish',
        component: () => import('../views/mobile/LostFoundPublish.vue'),
        meta: { title: '发布失物招领' },
      },

      // 失物招领详情页（成员D）—— 必须放在 publish 之后，避免 :id 吃掉 publish
      {
        path: 'lost-found/:id',
        name: 'lost-found-detail',
        component: () => import('../views/mobile/LostFoundDetail.vue'),
        meta: { title: '失物招领详情' },
      },

      // 客服聊天（用户端）
      {
        path: 'cs',
        name: 'customer-service',
        component: () => import('../views/mobile/CustomerService.vue'),
        meta: { title: '在线客服', public: true },
      },

      // 游玩攻略（成员D）
      {
        path: 'routes',
        name: 'guide-list',
        component: () => import('../views/mobile/GuideList.vue'),
        meta: { title: '游玩攻略' },
      },
      {
        path: 'routes/:id',
        name: 'guide-detail',
        component: () => import('../views/mobile/GuideDetail.vue'),
        meta: { title: '路线详情' },
      },

      // CMS 内容页（内容管理后台维护，公告 + 景点文案）
      {
        path: 'announcements',
        name: 'announcement-list',
        component: () => import('../views/mobile/AnnouncementList.vue'),
        meta: { title: '景区公告' },
      },
      {
        path: 'scenic-articles',
        name: 'scenic-article-list',
        component: () => import('../views/mobile/ScenicArticleList.vue'),
        meta: { title: '景点文案' },
      },

      // 商品（成员C 用户端：/shop 为准，/products 保留兼容）
      {
        path: 'shop/:id',
        name: 'shop-detail',
        component: () => import('../views/mobile/ProductDetail.vue'),
        meta: { title: '商品详情' },
      },
      {
        path: 'shop',
        name: 'shop-list',
        component: () => import('../views/mobile/ProductListPage.vue'),
        meta: { title: '特色商品' },
      },
      // 兼容旧链接：首页快捷入口「特色商品」与首页商品卡片仍用 /products
      { path: 'products', redirect: '/shop' },
      { path: 'products/:id', redirect: (to: RouteLocation) => `/shop/${to.params.id}` },

      // 商品支付（成员D · mock 支付链路：确认订单 → 模拟收银台 → 支付结果 → 我的订单）
      {
        path: 'checkout/:productId',
        name: 'checkout',
        component: () => import('../views/mobile/CheckoutPage.vue'),
        meta: { title: '确认订单' },
      },
      {
        path: 'pay/:orderNo',
        name: 'cashier',
        component: () => import('../views/mobile/MockCashier.vue'),
        meta: { title: '收银台' },
      },
      {
        path: 'pay-result/:orderNo',
        name: 'pay-result',
        component: () => import('../views/mobile/PayResult.vue'),
        meta: { title: '支付结果' },
      },
      {
        path: 'orders',
        name: 'order-list',
        component: () => import('../views/mobile/OrderList.vue'),
        meta: { title: '我的订单' },
      },
      {
        path: 'favorites',
        name: 'favorites',
        component: () => import('../views/mobile/FavoritesPage.vue'),
        meta: { title: '我的收藏' },
      },
      // 全站搜索已下线：搜索改为各业务页内既有搜索入口（后端智能检索）+ 后台「搜索与深分页」

      // 导航相关（成员B）
      {
        path: 'pois',
        name: 'poi-list',
        component: () => import('../views/PoiList.vue'),
        meta: { title: '景点导览' },
      },
      {
        path: 'pois/:id',
        name: 'poi-detail',
        component: () => import('../views/mobile/PoiDetail.vue'),
        meta: { title: '景点详情' },
      },
      {
        path: 'navigate',
        name: 'navigate',
        component: () => import('../views/Navigate.vue'),
        meta: { title: 'AI 导航' },
      },
    ],
  },

  // ============ PC 端独立页面 ============
  {
    path: '/qa',
    name: 'qa-panel',
    component: () => import('../views/QaPanel.vue'),
    meta: { title: '智能问答' },
  },
  {
    path: '/interact',
    name: 'pc-interaction',
    component: () => import('../views/InteractionView.vue'),
    meta: { title: 'AI 语音导览' },
  },
  {
    path: '/dashboard',
    name: 'dashboard',
    component: () => import('../views/Dashboard.vue'),
    meta: { title: '运营大屏', requiresAuth: true },
  },

  // ============ 登录相关（成员C） ============
  {
    path: '/login',
    name: 'login',
    component: () => import('../views/Login.vue'),
    meta: { public: true, title: '登录' },
  },
  {
    path: '/sso-callback',
    name: 'sso-callback',
    component: () => import('../views/Login.vue'),
    meta: { public: true, title: 'SSO 回调' },
  },

  // ============ Admin 后台（成员C，完整嵌套 + 多了 products/users） ============
  {
    path: '/admin',
    component: () => import('../views/admin/AdminLayout.vue'),
    meta: { requiresAuth: true, requiresAdmin: true },
    children: [
      {
        path: '',
        name: 'admin-dashboard',
        component: () => import('../views/admin/AdminDashboard.vue'),
        meta: { title: '控制台' },
      },
      {
        path: 'content',
        name: 'admin-content',
        component: () => import('../views/admin/ContentAdmin.vue'),
        meta: { title: '内容管理' },
      },
      {
        path: 'products',
        name: 'admin-products',
        component: () => import('../views/admin/ProductAdmin.vue'),
        meta: { title: '商品管理' },
      },
      {
        path: 'kb',
        name: 'admin-kb',
        component: () => import('../views/admin/KnowledgeBaseAdmin.vue'),
        meta: { title: '知识库管理' },
      },
      {
        path: 'users',
        name: 'admin-users',
        component: () => import('../views/admin/UserAdmin.vue'),
        meta: { title: '用户管理' },
      },
      {
        path: 'cs',
        name: 'admin-cs',
        component: () => import('../views/admin/CsWorkbench.vue'),
        meta: { title: '客服工作台' },
      },
      {
        path: 'data-board',
        name: 'admin-data-board',
        component: () => import('../views/Dashboard.vue'),
        meta: { title: '数据看板' },
      },
      {
        path: 'logs',
        name: 'admin-logs',
        component: () => import('../views/admin/LogCenter.vue'),
        meta: { title: '日志中心' },
      },
      {
        path: 'search',
        name: 'admin-search',
        component: () => import('../views/admin/SearchAdmin.vue'),
        meta: { title: '搜索与深分页' },
      },
    ],
  },

  // ============ 根路径兜底 ============
  {
    path: '/:pathMatch(.*)*',
    redirect: '/home',
  },
];

const router = createRouter({
  history: createWebHistory(),
  routes,
});

/**
 * 全局路由守卫
 * - 统一用 D 的 userStore 读取登录态/角色
 * - 跳转逻辑来自 C 的登录体系：未登录真跳 /login，非 admin 真跳 /
 * - 已登录再去 /login：admin 去 /admin，其他去 /
 */
router.beforeEach((to, _from, next) => {
  if (to.meta?.title) {
    document.title = `${to.meta.title} · 景区导览 AI`;
  }

  const userStore = useUserStore();

  // 公开页面（如 /login）
  if (to.meta?.public) {
    // SSO 回调带 ticket 时必须放行，否则旧的登录态会把 /login?ticket=xxx 直接顶回首页，
    // 票据没机会被消费，页面就一直停在上一个登录用户上
    const hasSsoTicket = to.name === 'login' && typeof to.query.ticket === 'string' && to.query.ticket !== '';
    if (userStore.isLoggedIn && to.name === 'login' && !hasSsoTicket) {
      next(userStore.userInfo?.role === 'admin' ? '/admin' : '/');
      return;
    }
    next();
    return;
  }

  // 需要登录但没 token → 跳 /login 并记住 redirect
  if (to.meta?.requiresAuth && !userStore.isLoggedIn) {
    next({ name: 'login', query: { redirect: to.fullPath } });
    return;
  }

  // 需要 admin 但当前用户不是 admin（operator 也放行，D 定义的 isAdmin 已包含）
  if (to.meta?.requiresAdmin && !userStore.isAdmin) {
    next('/');
    return;
  }

  next();
});

export default router;
