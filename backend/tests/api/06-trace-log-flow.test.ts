/**
 * @file 06 · 全链路追踪（traceId → 埋点 → 日志三表聚合）
 * @author 第八组
 * @date 2026-12-17
 * @description
 *   项目答辩的核心卖点之一：一次用户行为能被同一个 traceId 串起来。
 *   本文件验证这条链路真的通：
 *     1. 前端带 X-Trace-Id 请求 → 后端沿用并回写响应头
 *     2. 非法 traceId 被丢弃、改用后端生成（防日志注入）
 *     3. 埋点上报（免鉴权）→ 操作日志落库
 *     4. 错误上报 → 错误日志落库
 *     5. 管理员按 traceId 聚合查询，能同时拿到操作 + 错误记录
 */
import { describe, it, expect } from 'vitest';
import { api, getState, waitFor } from './client.js';

/** 生成本次运行唯一的 traceId（只允许字母数字和 -_ . ） */
function newTraceId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

describe('traceId 中间件', () => {
  it('响应头一定带 X-Trace-Id', async () => {
    const res = await api('/health');
    expect(res.status).toBe(200);
    expect(res.traceId).toMatch(/^[A-Za-z0-9._-]+$/);
  });

  it('前端传入的合法 traceId 会被沿用（前后端共用一个链路号）', async () => {
    const traceId = newTraceId('inherit');
    const res = await api('/api/v1/poi/list', { headers: { 'X-Trace-Id': traceId } });
    expect(res.traceId).toBe(traceId);
  });

  it('非法 traceId（含空格 / 特殊字符）被丢弃，改用后端生成的', async () => {
    const res = await api('/api/v1/poi/list', { headers: { 'X-Trace-Id': 'bad trace; drop table' } });
    expect(res.traceId).not.toBe('bad trace; drop table');
    expect(res.traceId).toMatch(/^[A-Za-z0-9._-]+$/);
  });
});

describe('埋点上报 → 日志三表', () => {
  it('操作埋点 + 错误上报 都能被管理员按同一 traceId 聚合出来', async () => {
    const { userA, admin } = getState();
    const traceId = newTraceId('flowtrace');

    const op = await api('/api/v1/logs/operation', {
      method: 'POST',
      headers: { 'X-Trace-Id': traceId },
      body: {
        resourceId: '101',
        resourceType: 'product',
        action: 'click',
        pagePath: '/shop/101',
        userId: userA.userId,
        extra: { source: 'api-test' },
      },
    });
    expect(op.status).toBe(200);
    expect(op.body.data.accepted).toBe(true);

    const err = await api('/api/v1/logs/error', {
      method: 'POST',
      headers: { 'X-Trace-Id': traceId },
      body: {
        errorMessage: '接口测试构造的前端异常',
        errorName: 'TestError',
        stack: 'at test.ts:1:1',
        pagePath: '/shop/101',
        source: 'api-test',
        userId: userA.userId,
      },
    });
    expect(err.status).toBe(200);

    // 日志是异步旁路写入，轮询等落库
    const trace = await waitFor(async () => {
      const res = await api(`/api/v1/logs/trace/${traceId}`, { token: admin.token });
      expect(res.status).toBe(200);
      return res.body.data.operationCount > 0 && res.body.data.errorCount > 0 ? res.body.data : null;
    }, { label: 'traceId 聚合日志落库' });

    expect(trace.traceId).toBe(traceId);
    expect(trace.operationCount).toBeGreaterThan(0);
    expect(trace.errorCount).toBeGreaterThan(0);
    expect(Array.isArray(trace.timeline)).toBe(true);
    expect(trace.timeline.some((i: any) => i.log_type === 'operation')).toBe(true);
    expect(trace.timeline.some((i: any) => i.log_type === 'error')).toBe(true);
  });

  it('按 traceId 查操作日志，能定位到具体页面路径', async () => {
    const { admin } = getState();
    const traceId = newTraceId('opquery');
    await api('/api/v1/logs/operation', {
      method: 'POST',
      headers: { 'X-Trace-Id': traceId },
      body: { resourceId: '202', resourceType: 'poi', action: 'view', pagePath: '/pois/202' },
    });

    const data = await waitFor(async () => {
      const res = await api(`/api/v1/logs/operation?traceId=${traceId}`, { token: admin.token });
      return res.body.data.total > 0 ? res.body.data : null;
    }, { label: '操作日志可查' });

    expect(data.list[0].api_path).toBe('/pois/202');
  });

  it('埋点缺关键字段 → 400（脏数据不落库）', async () => {
    const res = await api('/api/v1/logs/operation', { method: 'POST', body: { action: 'click' } });
    expect(res.status).toBe(400);
  });

  it('错误上报缺 errorMessage → 400', async () => {
    const res = await api('/api/v1/logs/error', { method: 'POST', body: { pagePath: '/x' } });
    expect(res.status).toBe(400);
  });

  it('业务请求本身也会被自动记入操作日志（无需前端埋点）', async () => {
    const { admin } = getState();
    const traceId = newTraceId('autolog');
    await api('/api/v1/poi/list', { headers: { 'X-Trace-Id': traceId } });

    const data = await waitFor(async () => {
      const res = await api(`/api/v1/logs/operation?traceId=${traceId}`, { token: admin.token });
      return res.body.data.total > 0 ? res.body.data : null;
    }, { label: 'operationLogMiddleware 自动落库' });

    expect(data.list.some((row: any) => String(row.http_method).toUpperCase() === 'GET')).toBe(true);
  });
});
