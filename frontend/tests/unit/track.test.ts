/**
 * @file 前端埋点工具单元测试
 * @author 第八组
 * @date 2026-12-14
 * @description 通过 stub 浏览器环境，校验埋点请求地址、请求头、用户识别与字段修正。
 *
 * 【测试对象】
 *   frontend/src/utils/track.ts 中的三个埋点函数：
 *     - trackClick ：记录用户点击行为（资源、页面、扩展字段）
 *     - trackDwell ：记录页面/资源停留时长（不足 1 秒按 1 秒计）
 *     - trackError ：上报前端运行时错误（名称、消息、堆栈、来源模块）
 *   这些数据最终进入后台日志与行为分析看板。
 *
 * 【测试方式】
 *   用 vi.stubGlobal 构造最小的浏览器环境（localStorage / window / fetch），
 *   再断言 fetch 收到的 URL、请求头与请求体字段。
 *   注意：埋点属于“旁路”能力，测试特别覆盖了“埋点失败绝不影响业务主流程”。
 *
 * 【运行方式】
 *   cd frontend && npm test
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { trackClick, trackDwell, trackError } from '../../src/utils/track';

let store: Map<string, string>;
let fetchMock: ReturnType<typeof vi.fn>;

/** 构造最小可用的浏览器环境 */
function setupBrowserEnv(): void {
  // 用 Map 模拟 localStorage，支持未登录（无 user）与已登录（有 user）两种状态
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
  // 模拟页面路径与查询串，验证 pagePath 是否正确拼接
  vi.stubGlobal('window', { location: { pathname: '/home', search: '?tab=1' } });
  // 假 fetch：默认成功，可用 mockRejectedValue 模拟网络失败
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
    // 埋点必须是 POST /api/v1/logs/operation，且带 X-Trace-Id 便于链路追踪
    // keepalive 保证页面即将关闭时请求也能发出去
    trackClick('poi:11', 'poi', { from: 'list' });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain('/api/v1/logs/operation');
    expect(init.method).toBe('POST');
    expect(init.keepalive).toBe(true);
    expect(init.headers['X-Trace-Id']).toEqual(expect.any(String));
  });

  it('请求体包含行为、资源、页面路径与时间戳', () => {
    // 请求体字段是后台分析的基础，缺一不可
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
    // localStorage 没有 user 时用 0 表示匿名访问，不能报错
    trackClick('poi:11', 'poi');
    expect(lastBody().userId).toBe(0);
  });

  it('已登录时从 localStorage 读取用户 ID', () => {
    // 已登录用户从 localStorage 的 user 对象里取 id
    store.set('user', JSON.stringify({ id: 7 }));
    trackClick('poi:11', 'poi');
    expect(lastBody().userId).toBe(7);
  });

  it('埋点请求失败时静默处理，不影响业务', async () => {
    // 关键设计：埋点是旁路能力，网络故障只能 console.warn，
    // 绝不能让用户正在进行的操作被打断
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    fetchMock.mockRejectedValue(new Error('network down'));
    expect(() => trackClick('poi:11', 'poi')).not.toThrow();
    // 等待异步 catch 分支执行完，再确认确实走了 warn 而不是抛错
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe('trackDwell - 停留时长', () => {
  it('不足 1 秒修正为 1', () => {
    // 停留 0.2 秒没有统计意义，统一按最小值 1 秒记录
    trackDwell('guide:1', 'guide', 0.2);
    expect(lastBody().extra).toMatchObject({ duration: 1 });
  });

  it('小于 1 秒的负数同样修正为 1', () => {
    // 异常输入（如时钟回拨导致的负数）也不能产生负时长
    trackDwell('guide:1', 'guide', -5);
    expect(lastBody().extra).toMatchObject({ duration: 1 });
  });

  it('四舍五入到整数秒并保留自定义字段', () => {
    // 2.6 秒四舍五入为 3，同时传入的 scene 等自定义字段要原样保留
    trackDwell('guide:1', 'guide', 2.6, { scene: 'detail' });
    expect(lastBody().extra).toMatchObject({ duration: 3, scene: 'detail' });
  });
});

describe('trackError - 错误上报', () => {
  it('POST 到错误日志接口并包含错误信息', () => {
    // 错误上报要带名称、消息、堆栈和页面路径，便于线上定位问题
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
    // source 是后台筛选错误来源的关键字段，单独提到顶层；
    // 其他自定义字段统一收进 extra，保持请求体结构稳定
    trackError(new Error('boom'), { source: 'window.onerror', module: 'home' });
    const body = lastBody();
    expect(body.source).toBe('window.onerror');
    expect(body.extra).toEqual({ module: 'home' });
  });
});
