/**
 * @file 02 · 浏览链路（首页 → 景点 → 攻略 → 商品 → 公告）
 * @author 第八组
 * @date 2026-12-17
 * @description
 *   游客不登录也能走的这条主干：首页聚合 → 景点列表/详情 → 游玩攻略列表/详情
 *   → 商品列表/详情 → 公告；外加「商品点赞/收藏」这类轻交互（游客用 X-Client-Id 也能点）。
 *   断言的是「接口能返回可用数据 + 关键字段结构稳定」，不锁死具体文案，避免演示数据重建误报。
 */
import { describe, it, expect } from 'vitest';
import { api, getState } from './client.js';

describe('首页聚合', () => {
  it('返回 banner / 快捷入口 / 热门景点 / 推荐路线 / 商品位 / 运营统计', async () => {
    const res = await api('/api/v1/home');
    expect(res.status).toBe(200);
    const data = res.body.data;
    expect(Array.isArray(data.banners)).toBe(true);
    expect(Array.isArray(data.quickEntries)).toBe(true);
    expect(Array.isArray(data.hotPois)).toBe(true);
    expect(data.hotPois.length).toBeGreaterThan(0);
    expect(Array.isArray(data.recommendedRoutes)).toBe(true);
    expect(Array.isArray(data.hotProducts)).toBe(true);
    expect(typeof data.stats).toBe('object');
    expect(typeof data.stats.totalProducts).toBe('number');
  });

  it('每个请求都带 X-Trace-Id 响应头，且前端传入的 traceId 会被沿用', async () => {
    const generated = await api('/api/v1/home');
    expect(generated.traceId).toBeTruthy();

    const inherited = await api('/api/v1/home', { headers: { 'X-Trace-Id': 'e2e-trace-browse-001' } });
    expect(inherited.traceId).toBe('e2e-trace-browse-001');
  });
});

describe('景点', () => {
  it('列表返回非空数组，字段含 id / name', async () => {
    const res = await api('/api/v1/poi/list');
    expect(res.status).toBe(200);
    const list = res.body.data;
    expect(Array.isArray(list)).toBe(true);
    expect(list.length).toBeGreaterThan(0);
    expect(list[0]).toHaveProperty('id');
    expect(typeof list[0].name).toBe('string');
  });

  it('详情按列表里的真实 id 取回同名景点（不写死 id）', async () => {
    const list = await api('/api/v1/poi/list');
    const first = list.body.data[0];
    const detail = await api(`/api/v1/poi/${first.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.data.id).toBe(first.id);
    expect(detail.body.data.name).toBe(first.name);
  });

  it('不存在的景点 → 404', async () => {
    const res = await api('/api/v1/poi/99999999');
    expect(res.status).toBe(404);
  });
});

describe('游玩攻略（路线）', () => {
  it('列表非空，详情带景点步骤链', async () => {
    const list = await api('/api/v1/routes');
    expect(list.status).toBe(200);
    expect(Array.isArray(list.body.data)).toBe(true);
    expect(list.body.data.length).toBeGreaterThan(0);

    const routeId = list.body.data[0].id;
    const detail = await api(`/api/v1/routes/${routeId}`);
    expect(detail.status).toBe(200);
    expect(detail.body.data.id).toBe(routeId);
    // 步骤链是「攻略详情页」的核心内容，字段名在不同实现里叫 steps / pois 都允许
    const payload = detail.body.data;
    const steps = payload.steps ?? payload.pois ?? payload.routePois;
    expect(Array.isArray(steps)).toBe(true);
  });
});

describe('商品', () => {
  it('列表返回商品，含价格与库存', async () => {
    const res = await api('/api/v1/products');
    expect(res.status).toBe(200);
    const list = res.body.data;
    expect(Array.isArray(list)).toBe(true);
    expect(list.length).toBeGreaterThan(0);
    expect(Number(list[0].price)).toBeGreaterThan(0);
  });

  it('详情按真实 id 返回，且不存在时 404', async () => {
    const list = await api('/api/v1/products');
    const target = list.body.data.find((p: any) => Number(p.stock) > 0) ?? list.body.data[0];
    const detail = await api(`/api/v1/products/${target.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.data.id).toBe(target.id);

    const missing = await api('/api/v1/products/99999999');
    expect(missing.status).toBe(404);
  });

  it('点赞是幂等开关：点一次 active=true，再点一次回到 false（body 里的 userId 被忽略）', async () => {
    const { userA } = getState();
    const list = await api('/api/v1/products');
    const productId = list.body.data[0].id;
    const userId = String(userA.userId);

    // 互动身份只认登录态 uid（或游客 X-Client-Id），body 里伪造他人 userId 应被忽略
    const on = await api(`/api/v1/home/products/${productId}/like`, {
      method: 'POST',
      token: userA.token,
      body: { userId: 'someone-else' },
    });
    expect(on.status).toBe(200);
    expect(on.body.data.liked).toBe(true);

    const state = await api(`/api/v1/home/products/${productId}?userId=${userId}`);
    expect(state.body.data.liked).toBe(true);

    const off = await api(`/api/v1/home/products/${productId}/like`, {
      method: 'POST',
      token: userA.token,
      body: { userId: 'someone-else' },
    });
    expect(off.body.data.liked).toBe(false);
  });

  it('收藏后能在「我的收藏」里查到，取消后消失', async () => {
    const { userA } = getState();
    const list = await api('/api/v1/products');
    const productId = list.body.data[1]?.id ?? list.body.data[0].id;
    const userId = String(userA.userId);

    await api(`/api/v1/home/products/${productId}/favorite`, {
      method: 'POST',
      token: userA.token,
      body: { userId: 'someone-else' },
    });
    const favorites = await api(`/api/v1/home/products/favorites?userId=${userId}`);
    expect(favorites.status).toBe(200);
    expect(favorites.body.data.some((p: any) => p.id === productId)).toBe(true);

    await api(`/api/v1/home/products/${productId}/favorite`, {
      method: 'POST',
      token: userA.token,
      body: { userId: 'someone-else' },
    });
    const after = await api(`/api/v1/home/products/favorites?userId=${userId}`);
    expect(after.body.data.some((p: any) => p.id === productId)).toBe(false);
  });
});

describe('公告与检索降级', () => {
  it('公告列表可读', async () => {
    const res = await api('/api/v1/content/announcement');
    expect(res.status).toBe(200);
    expect(res.body.code).toBe(0);
  });

  it('ES 未启用时搜索如实报错（503 未启用 / 500 查询期不可用），不假装成功', async () => {
    const search = await api('/api/v1/search?q=西湖&kind=poi');
    expect([200, 500, 503]).toContain(search.status);
    if (search.status !== 200) {
      expect(search.body.code).not.toBe(0);
      expect(JSON.stringify(search.body)).toMatch(/Elasticsearch|ES/i);
    }

    const health = await api('/api/v1/search/health');
    expect(health.status).toBe(200);
    expect(health.body).toHaveProperty('data');
  });
});
