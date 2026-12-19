/**
 * @file 搜索同步 Outbox（变更日志，MySQL 版）
 * @author 第八组（成员C）
 * @change 2026-12-08 从 auth.db（SQLite）迁到 MySQL 的 search_change_log 表，接口改为异步
 * @description 业务库（MySQL）写入时登记变更，后台 worker 消费并同步到 ES。
 *              这是“业务库 → 搜索库”自研同步链路的核心：写业务与写搜索解耦，
 *              支持断点续传、失败重试与全量重建（等效 Canal 的增量 binlog 消费）。
 */

import { executeReadMaster, executeWrite, type SqlParam } from '../analytics/db.js';
import { createLogger } from '../common/logger.js';
import type { RowDataPacket } from 'mysql2/promise';

const log = createLogger('search-outbox');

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

let tableReady: Promise<void> | null = null;

/** 建表（幂等，进程内只跑一次） */
export function ensureChangeLogTable(): Promise<void> {
  if (!tableReady) {
    tableReady = (async () => {
      await executeWrite(`
        CREATE TABLE IF NOT EXISTS search_change_log (
          id           BIGINT      NOT NULL AUTO_INCREMENT,
          entity       VARCHAR(32) NOT NULL,
          entity_id    VARCHAR(64) NOT NULL,
          op           VARCHAR(16) NOT NULL,
          payload      MEDIUMTEXT  DEFAULT NULL,
          status       VARCHAR(16) NOT NULL DEFAULT 'pending',
          retries      INT         NOT NULL DEFAULT 0,
          created_at   DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
          processed_at DATETIME    DEFAULT NULL,
          PRIMARY KEY (id),
          INDEX idx_search_change_status (status, id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='搜索同步变更日志（成员C）'
      `);
    })().catch((error: unknown) => {
      tableReady = null; // 失败允许下次重试
      throw error;
    });
  }
  return tableReady;
}

/**
 * 登记一条变更（业务写库成功后调用）
 * 登记失败不能影响主业务，这里内部吞掉异常只记日志。
 * @param entity 实体类型：product / poi / content
 * @param entityId 实体主键
 * @param op 操作
 * @param payload 文档快照（delete 时可为 null）
 */
export async function enqueueChange(
  entity: string,
  entityId: string | number,
  op: ChangeOp,
  payload: Record<string, unknown> | null
): Promise<void> {
  try {
    await ensureChangeLogTable();
    await executeWrite(
      `INSERT INTO search_change_log (entity, entity_id, op, payload, status, retries, created_at)
       VALUES (?, ?, ?, ?, 'pending', 0, NOW())`,
      [entity, String(entityId).slice(0, 64), op, payload ? JSON.stringify(payload) : null]
    );
  } catch (error) {
    // 同步日志登记失败不能影响主业务
    log.WARN(`变更登记失败 entity=${entity} id=${entityId} op=${op}: ${String(error)}`);
  }
}

/**
 * 取出待处理的变更
 * @param limit 单批条数
 */
export async function takePendingChanges(limit = 200): Promise<SearchChange[]> {
  await ensureChangeLogTable();
  const safeLimit = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 200;
  const rows = await executeReadMaster<RowDataPacket[]>(
    `SELECT id, entity, entity_id, op, payload, status, retries, created_at
       FROM search_change_log
      WHERE status = 'pending' OR (status = 'failed' AND retries < 3)
      ORDER BY id ASC LIMIT ${safeLimit}`
  );
  return rows.map((row) => ({
    id: Number(row.id),
    entity: String(row.entity),
    entity_id: String(row.entity_id),
    op: row.op as ChangeOp,
    payload: row.payload === null ? null : String(row.payload),
    status: row.status as SearchChange['status'],
    retries: Number(row.retries ?? 0),
    created_at: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at ?? '')
  }));
}

/**
 * 标记变更处理结果
 * @param ids 变更主键
 * @param status 结果
 */
export async function markChanges(ids: number[], status: 'done' | 'failed'): Promise<void> {
  if (ids.length === 0) return;
  await ensureChangeLogTable();
  const placeholders = ids.map(() => '?').join(',');
  const params: SqlParam[] = [status, status, ...ids];
  await executeWrite(
    `UPDATE search_change_log
        SET status = ?, processed_at = NOW(), retries = retries + (CASE WHEN ? = 'failed' THEN 1 ELSE 0 END)
      WHERE id IN (${placeholders})`,
    params
  );
}

/** 待同步条数（用于状态面板） */
export async function pendingCount(): Promise<number> {
  await ensureChangeLogTable();
  const rows = await executeReadMaster<RowDataPacket[]>(
    `SELECT COUNT(*) AS c FROM search_change_log WHERE status <> 'done'`
  );
  return Number(rows[0]?.c ?? 0);
}

/** 同步积压统计（按状态） */
export async function changeStats(): Promise<Record<string, number>> {
  await ensureChangeLogTable();
  const rows = await executeReadMaster<RowDataPacket[]>(
    `SELECT status, COUNT(*) AS c FROM search_change_log GROUP BY status`
  );
  return rows.reduce<Record<string, number>>((acc, row) => {
    acc[String(row.status)] = Number(row.c ?? 0);
    return acc;
  }, {});
}

/**
 * 累计同步结果（供状态面板展示）
 * @description 进程内计数器重启即归零，这里从变更日志取累计值兜底，
 *              避免面板重启后全部显示 0 造成误解
 */
export async function syncTotals(): Promise<{ done: number; failed: number; lastProcessedAt: string | null }> {
  await ensureChangeLogTable();
  const rows = await executeReadMaster<RowDataPacket[]>(
    `SELECT
        SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END)   AS done_count,
        SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed_count,
        MAX(processed_at)                                  AS last_processed
       FROM search_change_log`
  );
  const row = rows[0] ?? {};
  const last = row.last_processed;
  return {
    done: Number(row.done_count ?? 0),
    failed: Number(row.failed_count ?? 0),
    lastProcessedAt: last instanceof Date ? last.toISOString() : last ? String(last) : null
  };
}
