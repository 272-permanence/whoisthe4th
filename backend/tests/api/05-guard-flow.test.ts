/**
 * @file 05 · 权限与越权（游客 / 普通用户 / 管理员三档）
 * @author 第八组
 * @date 2026-12-17
 * @description
 *   一条「谁能看什么、谁能改什么」的验收链路：
 *     - 后台接口：无 token → 401、普通用户 → 403、管理员 → 200
 *     - 订单归属：A 的订单 B 查不到（403）
 *     - 客服接口已补守卫：匿名 401、普通用户 403、管理员 200
 *     - 已知缺口（it.fails）：POI 写接口目前还没有鉴权守卫。
 *       用 it.fails 把「现在确实是裸的」钉住：哪天补上守卫，这条用例会失败并提醒更新文档。
 */
import { describe, it, expect } from 'vitest';
import { api, getState } from './client.js';

describe('后台接口三档鉴权', () => {
  const adminPaths = [
    '/api/v1/admin/users',
    '/api/v1/admin/content',
    '/api/v1/logs/operation?page=1&pageSize=1',
    '/api/v1/logs/error?page=1&pageSize=1',
    '/api/v1/logs/login?page=1&pageSize=1',
    '/api/v1/logs/queue',
  ];

  it('无 token → 全部 401', async () => {
    for (const path of adminPaths) {
      const res = await api(path);
      expect(res.status, `未登录访问 ${path}`).toBe(401);
    }
  });

  it('普通用户 → 全部 403（不能因为已登录就放行）', async () => {
    const { userA } = getState();
    for (const path of adminPaths) {
      const res = await api(path, { token: userA.token });
      expect(res.status, `普通用户访问 ${path}`).toBe(403);
    }
  });

  it('管理员 → 200', async () => {
    const { admin } = getState();
    for (const path of adminPaths) {
      const res = await api(path, { token: admin.token });
      expect(res.status, `管理员访问 ${path}`).toBe(200);
    }
  });

  it('管理员专属写接口：普通用户 403，管理员可用', async () => {
    const { userA, admin } = getState();
    const body = { type: 'announcement', title: `流程测试公告-${Date.now()}`, content: '接口级自动化生成的公告' };

    expect((await api('/api/v1/admin/content', { method: 'POST', token: userA.token, body })).status).toBe(403);

    const created = await api('/api/v1/admin/content', { method: 'POST', token: admin.token, body });
    expect([200, 201]).toContain(created.status);

    const id = created.body.data?.id ?? created.body.data?.data?.id;
    if (id) await api(`/api/v1/admin/content/${id}`, { method: 'DELETE', token: admin.token });
  });
});

describe('越权访问业务数据', () => {
  it('A 的订单 B 查不到，但管理员可以查', async () => {
    const { userA, userB, admin } = getState();
    const products = await api('/api/v1/products');
    const productId = products.body.data[0].id;
    const created = await api('/api/v1/orders', { method: 'POST', token: userA.token, body: { productId, quantity: 1 } });
    const orderNo: string = created.body.data.order_no;

    expect((await api(`/api/v1/orders/${orderNo}`, { token: userB.token })).status).toBe(403);
    expect((await api(`/api/v1/orders/${orderNo}`, { token: admin.token })).status).toBe(200);
  });

  it('普通用户不能调用 ES 管理接口', async () => {
    const { userA } = getState();
    const res = await api('/api/v1/search/admin/reindex', { method: 'POST', token: userA.token });
    expect(res.status).toBe(403);
  });
});

describe('已知缺口（POI 写接口，成员D 待补守卫）', () => {
  it.fails('POI 新建接口目前没有鉴权（任何人都能改景点数据）', async () => {
    const res = await api('/api/v1/poi', {
      method: 'POST',
      body: { name: `未授权景点-${Date.now()}`, category: 'test', description: '越权写入测试' },
    });
    expect(res.status).toBe(401);
  });
});

describe('客服接口已补守卫（原「已知缺口」，现已修复）', () => {
  it('匿名读客服历史 / 在线列表 → 401', async () => {
    expect((await api('/api/v1/cs/history/u1')).status).toBe(401);
    expect((await api('/api/v1/cs/users')).status).toBe(401);
    expect((await api('/api/v1/cs/conversations')).status).toBe(401);
  });

  it('普通用户读客服历史 → 403，管理员 → 200', async () => {
    const { userA, admin } = getState();
    expect((await api('/api/v1/cs/history/u1', { token: userA.token })).status).toBe(403);
    expect((await api('/api/v1/cs/history/u1', { token: admin.token })).status).toBe(200);
  });
});
