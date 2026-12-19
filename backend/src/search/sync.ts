/**
 * @file 业务库 → ES 同步服务（自研等效 Canal）
 * @author 第八组（成员C）
 * @description 两种同步方式：
 *              1）双写：业务写库成功后立即 upsert 到 ES（见 product 路由的 hookSearchSync）
 *              2）变更日志（Outbox）+ 后台 worker：业务写库只登记 change_log，
 *                 worker 增量消费并同步 ES；支持全量重建、失败重试与断点续传。
 *              对应 Canal 的“订阅 binlog → 投递 → 写入 ES”三段式，只是把 binlog 换成了 change_log。
 */

import { listProducts } from '../services/authDb.js';
import { listPois } from '../services/poiService.js';
import { executeReadLostFound } from '../lostFound/db.js';
import {
  bulkIndex,
  deleteDoc,
  es,
  ES_ENABLED,
  ES_INDEX,
  ES_LOST_INDEX,
  ES_POI_INDEX,
  ES_SYNC_ENABLED,
  ES_SYNC_INTERVAL,
  upsertDoc
} from './esClient.js';
import { changeStats, markChanges, pendingCount, syncTotals, takePendingChanges } from './outbox.js';
import { lostFoundToDoc, poiToDoc, productToDoc, type LostFoundItem } from './searchService.js';
import { ensureIndices, ensureResultWindow } from './schema.js';

/** 同步状态 */
export interface SyncStatus {
  enabled: boolean;
  running: boolean;
  lastRunAt?: string;
  lastSynced: number;
  lastFailed: number;
  pending: number;
  stats: Record<string, number>;
  lastError?: string;
}

const state: SyncStatus = {
  enabled: ES_ENABLED && ES_SYNC_ENABLED,
  running: false,
  lastSynced: 0,
  lastFailed: 0,
  pending: 0,
  stats: {}
};

let timer: ReturnType<typeof setInterval> | null = null;

/** 读取同步状态（Outbox 统计来自 MySQL，异常时降级为 0，避免 /health 500） */
export async function syncStatus(): Promise<SyncStatus> {
  try {
    const [pending, stats, totals] = await Promise.all([pendingCount(), changeStats(), syncTotals()]);
    const status: SyncStatus = { ...state, pending, stats };
    // 进程重启后内存计数器归零，用变更日志里的累计值兜底，避免面板全是 0
    if (!status.lastRunAt && totals.lastProcessedAt) status.lastRunAt = totals.lastProcessedAt;
    if (status.lastSynced === 0) status.lastSynced = totals.done;
    if (status.lastFailed === 0) status.lastFailed = totals.failed;
    return status;
  } catch (error) {
    return {
      ...state,
      pending: 0,
      stats: {},
      lastError: `变更日志统计失败：${error instanceof Error ? error.message : String(error)}`
    };
  }
}

/**
 * 全量重建：清空业务索引中的 product 文档并重新灌入
 * @param recreateIndex 是否删除索引重建（结构变更时用）
 */
export async function fullReindex(recreateIndex = false): Promise<{
  total: number;
  indexed: number;
  failed: number;
  poi: number;
  lost: number;
  tookMs: number;
}> {
  const startedAt = Date.now();
  // 只重建业务索引：千万级压测索引体积大、重建代价高，绝不能被业务重建连带删除
  if (recreateIndex) {
    await es('DELETE', `/${ES_INDEX}`).catch(() => undefined);
    await es('DELETE', `/${ES_POI_INDEX}`).catch(() => undefined);
    await es('DELETE', `/${ES_LOST_INDEX}`).catch(() => undefined);
  }
  await ensureIndices(false);
  await Promise.all([ensureResultWindow(ES_INDEX), ensureResultWindow(ES_POI_INDEX), ensureResultWindow(ES_LOST_INDEX)]);

  // 删除旧的 product 文档，避免已下线商品残留
  await fetch(`${process.env.ES_URL || 'http://127.0.0.1:9200'}/${ES_INDEX}/_delete_by_query?refresh=false`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: { term: { kind: 'product' } } })
  }).catch(() => undefined);

  const products = await listProducts();
  const docs = products.map((product) => productToDoc(product));
  const result = await bulkIndex(ES_INDEX, docs, 500);

  // 景点：MySQL 不可用时跳过，不影响商品重建
  let poiCount = 0;
  try {
    const pois = await listPois({ limit: 2000 });
    const poiResult = await bulkIndex(ES_POI_INDEX, pois.map(poiToDoc), 500);
    poiCount = poiResult.indexed;
  } catch (error) {
    state.lastError = `景点索引重建跳过：${error instanceof Error ? error.message : String(error)}`;
  }

  // 失物招领：同样允许 MySQL 不可用时降级
  let lostCount = 0;
  try {
    const rows = await executeReadLostFound('SELECT * FROM lost_found ORDER BY id ASC LIMIT 5000');
    const items = (rows as unknown as LostFoundItem[]) ?? [];
    const lostResult = await bulkIndex(ES_LOST_INDEX, items.map(lostFoundToDoc), 500);
    lostCount = lostResult.indexed;
  } catch (error) {
    state.lastError = `失物招领索引重建跳过：${error instanceof Error ? error.message : String(error)}`;
  }

  // 立即刷新，保证重建后马上可搜
  await Promise.all([
    es('POST', `/${ES_INDEX}/_refresh`),
    es('POST', `/${ES_POI_INDEX}/_refresh`),
    es('POST', `/${ES_LOST_INDEX}/_refresh`)
  ]).catch(() => undefined);
  state.lastRunAt = new Date().toISOString();
  state.lastSynced = result.indexed + poiCount + lostCount;
  return { total: docs.length + poiCount + lostCount, ...result, poi: poiCount, lost: lostCount, tookMs: Date.now() - startedAt };
}

/** 消费一批变更日志并写入 ES */
export async function syncPendingChanges(batchSize = 200): Promise<{ synced: number; failed: number }> {
  const changes = await takePendingChanges(batchSize);
  if (changes.length === 0) return { synced: 0, failed: 0 };

  const doneIds: number[] = [];
  const failedIds: number[] = [];
  for (const change of changes) {
    try {
      if (change.op === 'delete') {
        await deleteDoc(ES_INDEX, change.entity_id);
      } else if (change.payload) {
        await upsertDoc(ES_INDEX, JSON.parse(change.payload) as Record<string, unknown> & { id: string | number });
      }
      doneIds.push(change.id);
    } catch {
      failedIds.push(change.id);
    }
  }
  await markChanges(doneIds, 'done');
  await markChanges(failedIds, 'failed');

  state.lastRunAt = new Date().toISOString();
  state.lastSynced = doneIds.length;
  state.lastFailed = failedIds.length;
  state.lastError = failedIds.length > 0 ? '部分变更同步失败，将在下轮重试' : undefined;
  return { synced: doneIds.length, failed: failedIds.length };
}

/**
 * 立即把一条商品同步到 ES（双写方案；失败不影响业务）
 * @param doc 商品文档
 */
export async function pushProductNow(doc: Record<string, unknown> & { id: number }): Promise<void> {
  if (!ES_ENABLED) return;
  try {
    await ensureIndices(false);
    await upsertDoc(ES_INDEX, doc);
  } catch {
    // 搜索库异常时由 Outbox worker 补偿
  }
}

/** 立即删除 ES 中的商品文档（双写方案；失败由 worker 补偿） */
export async function removeProductNow(id: number): Promise<void> {
  if (!ES_ENABLED) return;
  try {
    await deleteDoc(ES_INDEX, id);
  } catch {
    // 忽略，交由 Outbox 补偿
  }
}

/** 启动后台增量同步 worker（进程内定时任务） */
export function startSyncWorker(): void {
  if (!state.enabled || timer) return;
  state.running = true;
  timer = setInterval(() => {
    void syncPendingChanges().catch(() => undefined);
  }, ES_SYNC_INTERVAL);
  timer.unref?.();
  // eslint-disable-next-line no-console
  console.log(`[es-sync] 增量同步 worker 已启动，间隔 ${ES_SYNC_INTERVAL}ms`);
}

/** 停止 worker（测试/关闭进程用） */
export function stopSyncWorker(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
  state.running = false;
}
