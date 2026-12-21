/**
 * @file 04 · 失物招领全流程（发布 → 列表/筛选 → 详情 → 标记解决 → 删除）
 * @author 第八组
 * @date 2026-12-17
 * @description
 *   这是「游客在景区丢了东西」唯一能自助走完的业务闭环，涉及表单校验、
 *   多条件筛选、状态机（open/resolved/expired）与增删改。
 *   用例自己造数据、自己清理，不依赖演示库里是否恰好有某条记录。
 */
import { describe, it, expect } from 'vitest';
import { api, getState } from './client.js';

/** 造一条唯一的失物招领，返回创建结果 */
async function publish(overrides: Record<string, unknown> = {}) {
  const { userA } = getState();
  const title = `UI 流程测试-折叠伞-${Date.now()}`;
  const res = await api('/api/v1/lost-found', {
    method: 'POST',
    token: userA.token,
    body: {
      type: 'found',
      category: 'other',
      title,
      description: '在断桥东侧长椅捡到一把蓝色折叠伞，伞柄有磨损。',
      location: '断桥残雪',
      contact: '13800000000',
      publisher_name: '流程测试员',
      user_id: String(userA.userId),
      ...overrides,
    },
  });
  return { res, title };
}

describe('发布校验', () => {
  it('标题为空 → 400', async () => {
    const res = await api('/api/v1/lost-found', {
      method: 'POST',
      body: { type: 'found', title: '   ', category: 'other' },
    });
    expect(res.status).toBe(400);
  });

  it('type 非法 → 400', async () => {
    const res = await api('/api/v1/lost-found', {
      method: 'POST',
      body: { type: 'whatever', title: '非法类型测试' },
    });
    expect(res.status).toBe(400);
  });

  it('合法发布 → 200，默认状态 open', async () => {
    const { res, title } = await publish();
    expect(res.status).toBe(200);
    expect(res.body.data.title).toBe(title);
    expect(res.body.data.status).toBe('open');
    expect(res.body.data.id).toBeGreaterThan(0);
  });

  it('伪造 user_id 不生效：发布人只认登录态 uid', async () => {
    const { userA } = getState();
    // body 里故意传 user_id=999，落库仍应是当前登录用户，因此本人仍可修改该记录
    const { res } = await publish({ user_id: '999' });
    const id = res.body.data.id;
    const updated = await api(`/api/v1/lost-found/${id}`, {
      method: 'PUT',
      token: userA.token,
      body: { title: '本人修改成功' },
    });
    expect(updated.status).toBe(200);
    expect(updated.body.data.title).toBe('本人修改成功');
  });
});

describe('列表 / 筛选 / 详情', () => {
  it('按关键词能搜到刚发布的信息', async () => {
    const { title } = await publish();
    const keyword = title.slice(-15);
    const res = await api(`/api/v1/lost-found?keyword=${encodeURIComponent(keyword)}&size=50`);
    expect(res.status).toBe(200);
    expect(res.body.data.pagination.total).toBeGreaterThan(0);
    expect(res.body.data.list.some((r: any) => r.title === title)).toBe(true);
  });

  it('按 type=found 过滤，结果里不含 lost', async () => {
    const res = await api('/api/v1/lost-found?type=found&size=50');
    expect(res.status).toBe(200);
    expect(res.body.data.list.every((r: any) => r.type === 'found')).toBe(true);
  });

  it('详情按 id 取回，字段完整', async () => {
    const { res } = await publish();
    const id = res.body.data.id;
    const detail = await api(`/api/v1/lost-found/${id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.data.id).toBe(id);
    expect(detail.body.data.location).toBe('断桥残雪');
    expect(detail.body.data.contact).toBe('13800000000');
  });

  it('不存在的 id → 404', async () => {
    const res = await api('/api/v1/lost-found/99999999');
    expect(res.status).toBe(404);
  });

  it('分页参数生效（size 上限 50）', async () => {
    const res = await api('/api/v1/lost-found?page=1&size=999');
    expect(res.status).toBe(200);
    expect(res.body.data.pagination.size).toBe(50);
  });
});

describe('状态机', () => {
  it('标记已解决 → 能在 status=resolved 列表里查到', async () => {
    const { userA } = getState();
    const { res } = await publish();
    const id = res.body.data.id;

    const patched = await api(`/api/v1/lost-found/${id}/status`, {
      method: 'PATCH',
      token: userA.token,
      body: { status: 'resolved' },
    });
    expect(patched.status).toBe(200);
    expect(patched.body.data.status).toBe('resolved');

    const list = await api('/api/v1/lost-found?status=resolved&size=50');
    expect(list.body.data.list.some((r: any) => r.id === id)).toBe(true);

    const detail = await api(`/api/v1/lost-found/${id}`);
    expect(detail.body.data.status).toBe('resolved');
  });

  it('非法状态值 → 400', async () => {
    const { userA } = getState();
    const { res } = await publish();
    const bad = await api(`/api/v1/lost-found/${res.body.data.id}/status`, {
      method: 'PATCH',
      token: userA.token,
      body: { status: 'unknown' },
    });
    expect(bad.status).toBe(400);
  });

  it('给不存在的记录改状态 → 404', async () => {
    const { userA } = getState();
    const bad = await api('/api/v1/lost-found/99999999/status', {
      method: 'PATCH',
      token: userA.token,
      body: { status: 'resolved' },
    });
    expect(bad.status).toBe(404);
  });
});

describe('修改与删除', () => {
  it('PUT 只更新白名单字段（type 非法值被忽略）', async () => {
    const { userA } = getState();
    const { res } = await publish();
    const id = res.body.data.id;
    const updated = await api(`/api/v1/lost-found/${id}`, {
      method: 'PUT',
      token: userA.token,
      body: { title: '改过的标题', type: 'illegal' },
    });
    expect(updated.status).toBe(200);
    expect(updated.body.data.title).toBe('改过的标题');
    expect(updated.body.data.type).toBe('found'); // 非法 type 被忽略，保持原值
  });

  it('PUT 没有可更新字段 → 400', async () => {
    const { userA } = getState();
    const { res } = await publish();
    const updated = await api(`/api/v1/lost-found/${res.body.data.id}`, {
      method: 'PUT',
      token: userA.token,
      body: {},
    });
    expect(updated.status).toBe(400);
  });

  it('删除后详情返回 404，重复删除也 404', async () => {
    const { userA } = getState();
    const { res } = await publish();
    const id = res.body.data.id;

    const del = await api(`/api/v1/lost-found/${id}`, { method: 'DELETE', token: userA.token });
    expect(del.status).toBe(200);

    expect((await api(`/api/v1/lost-found/${id}`)).status).toBe(404);
    expect((await api(`/api/v1/lost-found/${id}`, { method: 'DELETE', token: userA.token })).status).toBe(404);
  });

  it('匿名改/删 → 401；普通用户改/删他人记录 → 403', async () => {
    const { userB } = getState();
    const { res } = await publish();
    const id = res.body.data.id;

    // 未登录：改、改状态、删全部 401
    expect((await api(`/api/v1/lost-found/${id}`, { method: 'PUT', body: { title: '匿名修改' } })).status).toBe(401);
    expect((await api(`/api/v1/lost-found/${id}/status`, { method: 'PATCH', body: { status: 'resolved' } })).status).toBe(401);
    expect((await api(`/api/v1/lost-found/${id}`, { method: 'DELETE' })).status).toBe(401);

    // 其他普通用户：全部 403，记录保持不变
    expect((await api(`/api/v1/lost-found/${id}`, { method: 'PUT', token: userB.token, body: { title: '越权修改' } })).status).toBe(403);
    expect((await api(`/api/v1/lost-found/${id}/status`, { method: 'PATCH', token: userB.token, body: { status: 'resolved' } })).status).toBe(403);
    expect((await api(`/api/v1/lost-found/${id}`, { method: 'DELETE', token: userB.token })).status).toBe(403);

    const detail = await api(`/api/v1/lost-found/${id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.data.title).toBe(res.body.data.title);
    expect(detail.body.data.status).toBe('open');
  });
});
