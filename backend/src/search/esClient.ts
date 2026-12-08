/**
 * @file Elasticsearch 轻量客户端（基于原生 fetch，无额外依赖）
 * @author 第八组（成员C）
 * @description 统一封装 ES REST 调用、配置读取与健康检查。
 *              环境变量：ES_ENABLED / ES_URL / ES_INDEX / ES_BIG_INDEX / ES_SYNC_ENABLED
 */

/** ES 服务地址（去掉末尾斜杠） */
export const ES_URL = (process.env.ES_URL || 'http://127.0.0.1:9200').replace(/\/+$/, '');

/** 是否启用 ES；false 时搜索接口返回 503 并提示开启方式 */
export const ES_ENABLED = (process.env.ES_ENABLED || 'true') !== 'false';

/** 业务索引（商品 / POI / 攻略等真实业务数据） */
export const ES_INDEX = process.env.ES_INDEX || 'scenic_search_v1';

/** 景点索引（景点导览页搜索） */
export const ES_POI_INDEX = process.env.ES_POI_INDEX || 'scenic_poi_v1';

/** 失物招领索引（失物招领页搜索） */
export const ES_LOST_INDEX = process.env.ES_LOST_INDEX || 'scenic_lost_v1';

/** 千万级压测索引（深分页演示） */
export const ES_BIG_INDEX = process.env.ES_BIG_INDEX || 'scenic_docs_v1';

/** 是否启用后台增量同步 worker */
export const ES_SYNC_ENABLED = (process.env.ES_SYNC_ENABLED || 'true') !== 'false';

/** 增量同步轮询间隔（毫秒） */
export const ES_SYNC_INTERVAL = Number(process.env.ES_SYNC_INTERVAL || 5000);

/** ES 返回错误时抛出的异常 */
export class EsError extends Error {
  public readonly status: number;

  public readonly detail: string;

  constructor(status: number, detail: string) {
    super(`Elasticsearch 请求失败（HTTP ${status}）：${detail.slice(0, 300)}`);
    this.name = 'EsError';
    this.status = status;
    this.detail = detail;
  }
}

/**
 * 发起一次 ES REST 请求
 * @param method HTTP 方法
 * @param path 以 / 开头的索引级路径，如 `/scenic_search_v1/_search`
 * @param body 请求体（GET 也可带 body）
 * @param timeoutMs 超时时间，深分页场景可调大
 */
export async function es<T>(
  method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'HEAD',
  path: string,
  body?: unknown,
  timeoutMs = 30000
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    // Node 原生 fetch（undici）禁止 GET 携带 body，而 ES 的 _search / _suggest 均支持 POST，
    // 因此带 body 的 GET 统一改写成 POST（Elasticsearch 语义完全等价）。
    const httpMethod = method === 'GET' && body !== undefined ? 'POST' : method;
    const response = await fetch(`${ES_URL}${path}`, {
      method: httpMethod,
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal
    });
    const text = await response.text();
    if (!response.ok) {
      throw new EsError(response.status, text);
    }
    return (text ? JSON.parse(text) : {}) as T;
  } catch (error) {
    if (error instanceof EsError) throw error;
    throw new EsError(0, error instanceof Error ? error.message : String(error));
  } finally {
    clearTimeout(timer);
  }
}

/** 批量写入单条结果 */
interface BulkItemResult {
  index?: { status: number; error?: { type?: string; reason?: string } };
  delete?: { status: number; error?: { reason?: string } };
}

/**
 * 批量写入文档（_bulk），自动分批
 * @param index 目标索引
 * @param docs 文档数组，`_id` 使用 `id` 字段
 * @param batchSize 每批条数
 * @param onProgress 每批完成后的回调（已写入条数）
 */
export async function bulkIndex(
  index: string,
  docs: Array<Record<string, unknown> & { id: string | number }>,
  batchSize = 2000,
  onProgress?: (done: number, total: number) => void
): Promise<{ indexed: number; failed: number }> {
  let indexed = 0;
  let failed = 0;
  for (let offset = 0; offset < docs.length; offset += batchSize) {
    const batch = docs.slice(offset, offset + batchSize);
    const lines: string[] = [];
    for (const doc of batch) {
      lines.push(JSON.stringify({ index: { _index: index, _id: String(doc.id) } }));
      lines.push(JSON.stringify(doc));
    }
    // _bulk 使用 NDJSON 协议，不能走 JSON.stringify，单独发请求
    const response = await fetch(`${ES_URL}/_bulk`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-ndjson' },
      body: `${lines.join('\n')}\n`
    });
    const text = await response.text();
    if (!response.ok) throw new EsError(response.status, text);
    const result = JSON.parse(text) as { items?: BulkItemResult[] };
    for (const item of result.items || []) {
      const status = item.index?.status ?? item.delete?.status ?? 500;
      if (status >= 200 && status < 300) indexed += 1;
      else failed += 1;
    }
    onProgress?.(Math.min(offset + batch.length, docs.length), docs.length);
  }
  return { indexed, failed };
}

/** 单条 upsert（实时双写用） */
export async function upsertDoc(index: string, doc: Record<string, unknown> & { id: string | number }): Promise<void> {
  await es('PUT', `/${index}/_doc/${encodeURIComponent(String(doc.id))}?refresh=false`, doc);
}

/** 单条删除（实时双写用，文档不存在也视为成功） */
export async function deleteDoc(index: string, id: string | number): Promise<void> {
  try {
    await es('DELETE', `/${index}/_doc/${encodeURIComponent(String(id))}?refresh=false`);
  } catch (error) {
    // 404 视为成功：文档本来就不存在（双写已删 / 重复消费），保证删除幂等
    if (error instanceof EsError && error.status === 404) return;
    throw error;
  }
}

/** 集群健康 + 版本 */
export async function esHealth(): Promise<{ ok: boolean; version?: string; cluster?: string; error?: string }> {
  try {
    const info = await es<{ version?: { number?: string }; cluster_name?: string }>('GET', '/', undefined, 3000);
    return { ok: true, version: info.version?.number, cluster: info.cluster_name };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

/** 索引文档数；索引不存在返回 0 */
export async function countDocs(index: string): Promise<number> {
  try {
    const result = await es<{ count: number }>('GET', `/${index}/_count`, undefined, 5000);
    return result.count;
  } catch {
    return 0;
  }
}
