/**
 * @file 对话历史 + RAG 引用来源的 MySQL 持久化
 * @author 第八组（成员B）
 * @date 2026-10-20
 * @description 封装 conversation / rag_source 两张表的 CRUD。
 *              MySQL 不可用时（未装、未配置）自动降级为内存存储，chat 路由不会崩。
 *              全组改成读写分离后，SELECT 走从库（getSlavePool），INSERT/UPDATE 走主库（getDbPool）。
 */

import { randomUUID } from 'node:crypto';
import { getDbPool, getSlavePool } from '../utils/db.js';
import { createLogger } from '../common/logger.js';

const log = createLogger('conversation-store');

/** 一条对话记录 */
export interface ConversationRow {
  id: number;
  sessionId: string;
  /** 归属用户 uid（NULL 表示匿名/历史数据） */
  uid: number | null;
  role: 'user' | 'assistant' | 'system';
  content: string;
  ragUsed: boolean;
  createdAt: Date;
}

/** 一条 RAG 引用来源 */
export interface RagSourceRow {
  id?: number;
  convId: number;
  docName: string;
  snippet: string;
  score?: number;
}

/** 内存回退存储（MySQL 不可用时用） */
const memoryFallback: ConversationRow[] = [];

/**
 * 生成唯一会话 ID（前端没有 sessionId 时自动生成）
 */
export function newSessionId(): string {
  return randomUUID();
}

/**
 * 确保 chat_session 表中存在该会话记录（不存在则创建）
 * 对应 D 建表脚本中的 chat_session 表（成员B 负责写入）
 * @param sessionId 会话唯一标识
 * @param userId 游客标识（可选）
 * @param title 会话标题（可选，取首条用户消息摘要）
 */
export async function ensureSession(
  sessionId: string,
  userId?: string,
  title?: string
): Promise<void> {
  try {
    const pool = getDbPool();
    await pool.execute(
      'INSERT IGNORE INTO chat_session (session_id, user_id, status, title) VALUES (?, ?, ?, ?)',
      [sessionId, userId ?? null, 'active', title ?? null]
    );
  } catch (err) {
    log.WARN(`chat_session 写入失败（可能 MySQL 未配置或表不存在）: ${err instanceof Error ? err.message : err}`);
  }
}

/**
 * 保存一条消息到 conversation 表（走主库）
 * @returns 插入的自增 ID（MySQL 可用时）或 -1（内存回退）
 */
export async function saveConversation(
  sessionId: string,
  role: 'user' | 'assistant' | 'system',
  content: string,
  ragUsed = false,
  uid: number | null = null
): Promise<number> {
  try {
    const pool = getDbPool();
    // 先确保 chat_session 存在（多轮对话共用同一 session_id）
    await pool.execute(
      'INSERT IGNORE INTO chat_session (session_id, status) VALUES (?, ?)',
      [sessionId, 'active']
    );
    const [rows] = await pool.execute(
      'INSERT INTO conversation (session_id, uid, role, content, rag_used) VALUES (?, ?, ?, ?, ?)',
      [sessionId, uid, role, content, ragUsed ? 1 : 0]
    );
    return (rows as { insertId: number }).insertId;
  } catch (err) {
    // MySQL 不可用时降级为内存
    const row: ConversationRow = {
      id: -1,
      sessionId,
      uid,
      role,
      content,
      ragUsed,
      createdAt: new Date()
    };
    memoryFallback.push(row);
    log.WARN(`MySQL 不可用，降级内存存储: ${err instanceof Error ? err.message : err}`);
    return -1;
  }
}

/**
 * 批量保存 RAG 引用来源
 * @param convId conversation 表的自增 ID（如果 MySQL 不可用则跳过）
 */
export async function saveRagSources(convId: number, sources: RagSourceRow[]): Promise<void> {
  if (convId <= 0 || sources.length === 0) return;

  try {
    const pool = getDbPool();
    const values = sources.map(s => [convId, s.docName, s.snippet, s.score ?? null]);
    await pool.query(
      'INSERT INTO rag_source (conv_id, doc_name, snippet, score) VALUES ?',
      [values]
    );
  } catch (err) {
    log.WARN(`rag_source 保存失败（可能 MySQL 未配置）: ${err instanceof Error ? err.message : err}`);
  }
}

/**
 * 查询某个会话的全部历史（供多轮对话上下文用，走从库）
 * @param sessionId 会话 ID
 * @param uid 当前登录用户 uid；传入后只返回该用户的记录（匿名传 null 时保持兼容）
 */
export async function loadSessionHistory(
  sessionId: string,
  uid: number | null = null
): Promise<ConversationRow[]> {
  try {
    const pool = getSlavePool();
    const [rows] = await pool.execute(
      `SELECT id, session_id, uid, role, content, rag_used, created_at
       FROM conversation
       WHERE session_id = ? AND (uid = ? OR ? IS NULL)
       ORDER BY id ASC`,
      [sessionId, uid, uid]
    );
    return (rows as Array<Record<string, unknown>>).map(r => ({
      id: Number(r.id),
      sessionId: String(r.session_id),
      uid: r.uid === null || r.uid === undefined ? null : Number(r.uid),
      role: r.role as ConversationRow['role'],
      content: String(r.content),
      ragUsed: Boolean(r.rag_used),
      createdAt: new Date(String(r.created_at))
    }));
  } catch (err) {
    // MySQL 不可用（未装 / 缺列）时退回内存记录，同一进程内多轮上下文仍然可用；
    // 这里必须打日志，否则缺列导致的“AI 没有记忆”会被静默吞掉，很难排查
    log.WARN(`读取会话历史失败，降级内存记录: ${err instanceof Error ? err.message : err}`);
    return memoryFallback.filter(row => row.sessionId === sessionId);
  }
}
