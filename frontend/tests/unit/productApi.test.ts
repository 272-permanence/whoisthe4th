/**
 * @file 商品 API 封装单元测试
 * @author 第八组
 * @date 2026-12-14
 * @description 通过 stub fetch 校验请求地址、方法、鉴权头、请求体与业务错误处理。
 *
 * 【测试对象】
 *   frontend/src/api/product.ts 中的 5 个请求封装：
 *     listProductsApi / getProductApi / createProductApi /
 *     updateProductApi / deleteProductApi
 *   它们统一约定后端返回 { code, message, data } 信封结构：
 *     code === 0            → 成功，返回 data
 *     code !== 0            → 失败，抛出后端 message
 *
 * 【测试方式】
 *   用 vi.stubGlobal 把全局 fetch 替换成可断言的假函数，
 *   既不发真实网络请求，又能检查“请求到底长什么样”
 *   （URL、method、Authorization、Content-Type、body 序列化）。
 *
 * 【运行方式】
 *   cd frontend && npm test
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  listProductsApi,
  getProductApi,
  createProductApi,
  updateProductApi,
  deleteProductApi
} from '../../src/api/product';

/** 用固定响应替换全局 fetch */
function stubFetch(payload: unknown) {
  // 构造一个“永远成功返回指定 JSON”的假 fetch，并返回 mock 以便断言调用参数
  const fn = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => payload
  } as Response);
  vi.stubGlobal('fetch', fn);
  return fn;
}

describe('listProductsApi - 商品列表', () => {
  // 每条用例后恢复真实 fetch，避免污染其他用例
  afterEach(() => vi.unstubAllGlobals());

  it('无分类时请求基础地址', async () => {
    // 不传分类时 URL 不应带 category 查询参数
    const fetchMock = stubFetch({ code: 0, message: 'ok', data: [] });
    await listProductsApi();
    const [url] = fetchMock.mock.calls[0];
    expect(url).toContain('/api/v1/products');
    expect(url).not.toContain('?category=');
  });

  it('按分类过滤时对参数做 URL 编码', async () => {
    // 中文和空格必须编码，否则请求 URL 非法
    const fetchMock = stubFetch({ code: 0, message: 'ok', data: [] });
    await listProductsApi('文创 手作');
    const [url] = fetchMock.mock.calls[0];
    expect(url).toContain(`?category=${encodeURIComponent('文创 手作')}`);
  });

  it('业务码非 0 时抛出后端 message', async () => {
    // 约定：HTTP 200 但业务码非 0 仍视为失败，且错误信息要透传给用户
    stubFetch({ code: 40001, message: '分类不存在', data: null });
    await expect(listProductsApi()).rejects.toThrow('分类不存在');
  });

  it('返回 envelope.data', async () => {
    // 成功时调用方拿到的应是信封里的 data，而不是整个 { code, message, data }
    const data = [{ id: 1, name: '冰箱贴' }];
    stubFetch({ code: 0, message: 'ok', data });
    await expect(listProductsApi()).resolves.toEqual(data);
  });
});

describe('getProductApi - 商品详情', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('按 id 拼接详情地址', async () => {
    // 详情地址应为 /api/v1/products/{id}
    const fetchMock = stubFetch({ code: 0, message: 'ok', data: { id: 5 } });
    await getProductApi(5);
    const [url] = fetchMock.mock.calls[0];
    expect(url).toContain('/api/v1/products/5');
  });
});

describe('createProductApi - 新建商品', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('使用 POST、Bearer 鉴权并序列化请求体', async () => {
    // 写接口必须：POST 方法 + Bearer 鉴权 + JSON Content-Type + body 序列化
    const fetchMock = stubFetch({ code: 0, message: 'ok', data: { id: 9 } });
    const input = { name: '折扇', price: 39, stock: 10 };
    await expect(createProductApi('token-abc', input)).resolves.toBe(9);

    const [, init] = fetchMock.mock.calls[0];
    expect(init.method).toBe('POST');
    expect(init.headers.Authorization).toBe('Bearer token-abc');
    expect(init.headers['Content-Type']).toBe('application/json');
    expect(JSON.parse(init.body)).toEqual(input);
  });
});

describe('updateProductApi / deleteProductApi - 管理操作', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('更新使用 PUT 并携带鉴权头', async () => {
    // 更新商品应为 PUT /api/v1/products/{id}，并带鉴权
    const fetchMock = stubFetch({ code: 0, message: 'ok', data: null });
    await updateProductApi('token-abc', 5, { price: 59 });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain('/api/v1/products/5');
    expect(init.method).toBe('PUT');
    expect(init.headers.Authorization).toBe('Bearer token-abc');
  });

  it('删除使用 DELETE 并携带鉴权头', async () => {
    // 删除商品应为 DELETE，并带鉴权
    const fetchMock = stubFetch({ code: 0, message: 'ok', data: null });
    await deleteProductApi('token-abc', 5);
    const [, init] = fetchMock.mock.calls[0];
    expect(init.method).toBe('DELETE');
    expect(init.headers.Authorization).toBe('Bearer token-abc');
  });

  it('删除失败时抛出业务错误', async () => {
    // 删除不存在的商品时，应把后端 message 作为异常抛出
    stubFetch({ code: 40401, message: '商品不存在', data: null });
    await expect(deleteProductApi('token-abc', 404)).rejects.toThrow('商品不存在');
  });
});
