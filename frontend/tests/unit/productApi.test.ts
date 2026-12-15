/**
 * @file 商品 API 封装单元测试
 * @author 第八组
 * @date 2026-12-14
 * @description 通过 stub fetch 校验请求地址、方法、鉴权头、请求体与业务错误处理。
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
  const fn = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => payload
  } as Response);
  vi.stubGlobal('fetch', fn);
  return fn;
}

describe('listProductsApi - 商品列表', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('无分类时请求基础地址', async () => {
    const fetchMock = stubFetch({ code: 0, message: 'ok', data: [] });
    await listProductsApi();
    const [url] = fetchMock.mock.calls[0];
    expect(url).toContain('/api/v1/products');
    expect(url).not.toContain('?category=');
  });

  it('按分类过滤时对参数做 URL 编码', async () => {
    const fetchMock = stubFetch({ code: 0, message: 'ok', data: [] });
    await listProductsApi('文创 手作');
    const [url] = fetchMock.mock.calls[0];
    expect(url).toContain(`?category=${encodeURIComponent('文创 手作')}`);
  });

  it('业务码非 0 时抛出后端 message', async () => {
    stubFetch({ code: 40001, message: '分类不存在', data: null });
    await expect(listProductsApi()).rejects.toThrow('分类不存在');
  });

  it('返回 envelope.data', async () => {
    const data = [{ id: 1, name: '冰箱贴' }];
    stubFetch({ code: 0, message: 'ok', data });
    await expect(listProductsApi()).resolves.toEqual(data);
  });
});

describe('getProductApi - 商品详情', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('按 id 拼接详情地址', async () => {
    const fetchMock = stubFetch({ code: 0, message: 'ok', data: { id: 5 } });
    await getProductApi(5);
    const [url] = fetchMock.mock.calls[0];
    expect(url).toContain('/api/v1/products/5');
  });
});

describe('createProductApi - 新建商品', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('使用 POST、Bearer 鉴权并序列化请求体', async () => {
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
    const fetchMock = stubFetch({ code: 0, message: 'ok', data: null });
    await updateProductApi('token-abc', 5, { price: 59 });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain('/api/v1/products/5');
    expect(init.method).toBe('PUT');
    expect(init.headers.Authorization).toBe('Bearer token-abc');
  });

  it('删除使用 DELETE 并携带鉴权头', async () => {
    const fetchMock = stubFetch({ code: 0, message: 'ok', data: null });
    await deleteProductApi('token-abc', 5);
    const [, init] = fetchMock.mock.calls[0];
    expect(init.method).toBe('DELETE');
    expect(init.headers.Authorization).toBe('Bearer token-abc');
  });

  it('删除失败时抛出业务错误', async () => {
    stubFetch({ code: 40401, message: '商品不存在', data: null });
    await expect(deleteProductApi('token-abc', 404)).rejects.toThrow('商品不存在');
  });
});
