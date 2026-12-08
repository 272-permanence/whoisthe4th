/**
 * @file 搜索同步 Outbox（变更日志）
 * @author 第八组（成员C）
 * @description 业务库（SQLite）写入时登记变更，后台 worker 消费并同步到 ES。
 *              这是“业务库 → 搜索库”自研同步链路的核心：写业务与写搜索解耦，
 *              支持断点续传、失败重试与全量重建（等效 Canal 的增量 binlog 消费）。
 */

import { getAuthDb } from '../services/authDb.js';

/** 变更操作类型 */
export type ChangeOp = 'upsert' | 'delete';

/** 一条待同步的变更 */
export interface SearchChange {
  id: number;
  entity: string;
  entity_id: string;
  op: ChangeOp;
  payload: string | null;
  status: 'pending' | 'done' | 'failed';
  retries: number;
  created_at: string;
}

/** 建表（幂等） */
export function ensureChangeLogTable(): void {
  const db = getAuthDb();
  db.exec(`
    CREATE TABLE IF NOT EXISTS search_change_log (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      entity     TEXT NOT NULL,
      entity_id  TEXT NOT NULL,
      op         TEXT NOT NULL,
      payload    TEXT,
      status     TEXT NOT NULL DEFAULT 'pending',
      retries    INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      processed_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_search_change_status ON search_change_log(status, id);
  `);
}

/**
 * 登记一条变更（业务写库成功后调用）
 * @param entity 实体类型：product / poi / content
 * @param entityId 实体主键
 * @param op 操作
 * @param payload 文档快照（delete 时可为 null）
 */
export function enqueueChange(
  entity: string,
  entityId: string | number,
  op: ChangeOp,
  payload: Record<string, unknown> | null
): void {
  try {
    ensureChangeLogTable();
    getAuthDb()
      .prepare(
        `INSERT INTO search_change_log (entity, entity_id, op, payload, status, retries, created_at)
         VALUES (?, ?, ?, ?, 'pending', 0, ?)`
      )
      .run(entity, String(entityId), op, payload ? JSON.stringify(payload) : null, new Date().toISOString());
  } catch {
    // 同步日志登记失败不能影响主业务
  }
}

/**
 * 取出待处理的变更
 * @param limit 单批条数
 */
export function takePendingChanges(limit = 200): SearchChange[] {
  ensureChangeLogTable();
  return getAuthDb()
    .prepare(
      `SELECT id, entity, entity_id, op, payload, status, retries, created_at
         FROM search_change_log
        WHERE status = 'pending' OR (status = 'failed' AND retries < 3)
        ORDER BY id ASC LIMIT ?`
    )
    .all(limit) as SearchChange[];
}

/**
 * 标记变更处理结果
 * @param ids 变更主键
 * @param status 结果
 */
export function markChanges(ids: number[], status: 'done' | 'failed'): void {
  if (ids.length === 0) return;
  const db = getAuthDb();
  const placeholders = ids.map(() => '?').join(',');
  db.prepare(
    `UPDATE search_change_log SET status = ?, processed_at = ?, retries = retries + (CASE WHEN ? = 'failed' THEN 1 ELSE 0 END)
      WHERE id IN (${placeholders})`
  ).run(status, new Date().toISOString(), status, ...ids);
}

/** 待同步条数（用于状态面板） */
export function pendingCount(): number {
  ensureChangeLogTable();
  const row = getAuthDb()
    .prepare(`SELECT COUNT(*) AS c FROM search_change_log WHERE status <> 'done'`)
    .get() as { c: number };
  return row.c;
}

/** 同步积压统计（按状态） */
export function changeStats(): Record<string, number> {
  ensureChangeLogTable();
  const rows = getAuthDb()
    .prepare(`SELECT status, COUNT(*) AS c FROM search_change_log GROUP BY status`)
    .all() as Array<{ status: string; c: number }>;
  return rows.reduce<Record<string, number>>((acc, row) => {
    acc[row.status] = row.c;
    return acc;
  }, {});
}
