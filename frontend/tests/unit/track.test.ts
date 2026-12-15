/**
 * @file 前端埋点工具单元测试
 * @author 第八组
 * @date 2026-12-14
 * @description 通过 stub 浏览器环境，校验埋点请求地址、请求头、用户识别与字段修正。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { trackClick, trackDwell, trackError } from '../../src/utils/track';

let store: Map<string, string>;
let fetchMock: ReturnType<typeof vi.fn>;

/** 构造最小可用的浏览器环境 */
function setupBrowserEnv(): void {
  store = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => store.clear()
  });
  vi.stubGlobal('window', { location: { pathname: '/home', search: '?tab=1' } });
  fetchMock = vi.fn().mockResolvedValue({ ok: true });
  vi.stubGlobal('fetch', fetchMock);
}

/** 读取最近一次 fetch 的请求体 */
function lastBody(): Record<string, unknown> {
  const [, init] = fetchMock.mock.calls[fetchMock.mock.calls.length - 1];
  return JSON.parse(init.body as string) as Record<string, unknown>;
}

beforeEach(() => setupBrowserEnv());
afterEach(() => vi.unstubAllGlobals());

describe('trackClick - 行为埋点', () => {
  it('POST 到操作日志接口并带 traceId 请求头', () => {
    trackClick('poi:11', 'poi', { from: 'list' });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain('/api/v1/logs/operation');
    expect(init.method).toBe('POST');
    expect(init.keepalive).toBe(true);
    expect(init.headers['X-Trace-Id']).toEqual(expect.any(String));
  });

  it('请求体包含行为、资源、页面路径与时间戳', () => {
    trackClick('poi:11', 'poi', { from: 'list' });
    const body = lastBody();
    expect(body.action).toBe('click');
    expect(body.resourceId).toBe('poi:11');
    expect(body.resourceType).toBe('poi');
    expect(body.pagePath).toBe('/home?tab=1');
    expect(body.timestamp).toEqual(expect.any(Number));
    expect(body.extra).toEqual({ from: 'list' });
  });

  it('未登录时 userId 记为 0', () => {
    trackClick('poi:11', 'poi');
    expect(lastBody().userId).toBe(0);
  });

  it('已登录时从 localStorage 读取用户 ID', () => {
    store.set('user', JSON.stringify({ id: 7 }));
    trackClick('poi:11', 'poi');
    expect(lastBody().userId).toBe(7);
  });

  it('埋点请求失败时静默处理，不影响业务', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    fetchMock.mockRejectedValue(new Error('network down'));
    expect(() => trackClick('poi:11', 'poi')).not.toThrow();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe('trackDwell - 停留时长', () => {
  it('不足 1 秒修正为 1', () => {
    trackDwell('guide:1', 'guide', 0.2);
    expect(lastBody().extra).toMatchObject({ duration: 1 });
  });

  it('小于 1 秒的负数同样修正为 1', () => {
    trackDwell('guide:1', 'guide', -5);
    expect(lastBody().extra).toMatchObject({ duration: 1 });
  });

  it('四舍五入到整数秒并保留自定义字段', () => {
    trackDwell('guide:1', 'guide', 2.6, { scene: 'detail' });
    expect(lastBody().extra).toMatchObject({ duration: 3, scene: 'detail' });
  });
});

describe('trackError - 错误上报', () => {
  it('POST 到错误日志接口并包含错误信息', () => {
    const error = new Error('boom');
    error.name = 'TypeError';
    trackError(error);

    const [url] = fetchMock.mock.calls[0];
    expect(url).toContain('/api/v1/logs/error');

    const body = lastBody();
    expect(body.errorName).toBe('TypeError');
    expect(body.errorMessage).toBe('boom');
    expect(body.stack).toEqual(expect.any(String));
    expect(body.pagePath).toBe('/home?tab=1');
  });

  it('source 提取到顶层，其余字段进入 extra', () => {
    trackError(new Error('boom'), { source: 'window.onerror', module: 'home' });
    const body = lastBody();
    expect(body.source).toBe('window.onerror');
    expect(body.extra).toEqual({ module: 'home' });
  });
});
