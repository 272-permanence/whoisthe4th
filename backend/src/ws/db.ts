/**
 * @file 客服聊天 MySQL 持久化
 * @author 第八组（成员A）
 * @date 2026-12-11
 * @description 把客服会话消息落库，保证后端重启、管理员重新登录后仍能回看历史对话。
 *              1) 复用 analytics/db.ts 的 master（写）/ slave（读）连接池，不独立建池
 *              2) MySQL 未启动时所有函数只告警不抛错，客服功能退化为纯内存模式
 *              3) 表结构兼容 MySQL 5.5：时间统一用 BIGINT 毫秒，不依赖 DATETIME(3)
 */
import type { RowDataPacket } from 'mysql2/promise';
import { executeRead, executeWrite } from '../analytics/db.js';
import { createLogger } from '../common/logger.js';
import type { ChatMessage } from './types.js';

const log = createLogger('cs-db');

/** 单个会话最多回放的历史消息条数 */
const HISTORY_LIMIT = 200;

/** 工作台历史会话列表默认返回条数 */
const CONVERSATION_LIMIT = 50;

/** cs_message 表查询行 */
interface CsMessageRow extends RowDataPacket {
  id: string;
  conversation_id: string;
  role: 'user' | 'agent';
  sender_id: string;
  sender_name: string;
  content: string;
  ts_ms: number;
}

/** 会话列表查询行 */
interface CsConversationRow extends RowDataPacket {
  conversation_id: string;
  user_id: string;
  user_nickname: string;
  content: string;
  role: 'user' | 'agent';
  ts_ms: number;
}

/** 工作台左侧「历史会话」条目 */
export interface CsConversationSummary {
  /** 用户 ID（即会话归属用户） */
  userId: string;
  /** 用户昵称 */
  nickname: string;
  /** 会话 ID */
  conversationId: string;
  /** 最后一条消息内容（用于列表预览） */
  lastMessage: string;
  /** 最后一条消息时间戳 */
  lastTs: number;
  /** 最后一条消息发送角色 */
  lastRole: 'user' | 'agent';
}

/**
 * 建表（幂等），应用启动时调用
 */
export async function initCsTables(): Promise<void> {
  await executeWrite(`
    CREATE TABLE IF NOT EXISTS cs_message (
      id VARCHAR(64) PRIMARY KEY,
      conversation_id VARCHAR(128) NOT NULL,
      user_id VARCHAR(128) NOT NULL,
      user_nickname VARCHAR(64) NOT NULL DEFAULT '访客',
      role VARCHAR(16) NOT NULL,
      sender_id VARCHAR(128) NOT NULL,
      sender_name VARCHAR(64) NOT NULL,
      content TEXT NOT NULL,
      ts_ms BIGINT NOT NULL,
      INDEX idx_cs_conv_ts (conversation_id, ts_ms),
      INDEX idx_cs_ts (ts_ms)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);
  log.INFO('cs_message 表初始化成功（主库）');
}

/**
 * 保存一条会话消息
 * @param msg 消息体
 * @param userId 会话归属用户 ID
 * @param userNickname 会话归属用户昵称
 */
export async function saveCsMessage(msg: ChatMessage, userId: string, userNickname: string): Promise<void> {
  await executeWrite(
    `INSERT IGNORE INTO cs_message
       (id, conversation_id, user_id, user_nickname, role, sender_id, sender_name, content, ts_ms)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [msg.id, msg.conversationId, userId, userNickname || '访客', msg.role, msg.senderId, msg.senderName, msg.content, msg.timestamp],
  );
}

/**
 * 读取某个会话的历史消息（按时间正序）
 * @param conversationId 会话 ID
 * @param limit 最多返回条数（取最近 N 条）
 */
export async function loadCsHistory(conversationId: string, limit = HISTORY_LIMIT): Promise<ChatMessage[]> {
  const rows = await executeRead<CsMessageRow[]>(
    `SELECT id, conversation_id, role, sender_id, sender_name, content, ts_ms
       FROM cs_message
      WHERE conversation_id = ?
      ORDER BY ts_ms DESC
      LIMIT ?`,
    [conversationId, limit],
  );

  return rows
    .reverse()
    .map((row) => ({
      id: row.id,
      role: row.role,
      senderId: row.sender_id,
      senderName: row.sender_name,
      content: row.content,
      timestamp: Number(row.ts_ms),
      conversationId: row.conversation_id,
    }));
}

/**
 * 列出最近的会话（工作台左侧历史列表，含已离线用户）
 * @param limit 最多返回会话数
 */
export async function listCsConversations(limit = CONVERSATION_LIMIT): Promise<CsConversationSummary[]> {
  const rows = await executeRead<CsConversationRow[]>(
    `SELECT m.conversation_id, m.user_id, m.user_nickname, m.content, m.role, m.ts_ms
       FROM cs_message m
       JOIN (
         SELECT conversation_id, MAX(ts_ms) AS max_ts
           FROM cs_message
          GROUP BY conversation_id
       ) latest
         ON latest.conversation_id = m.conversation_id
        AND latest.max_ts = m.ts_ms
      ORDER BY m.ts_ms DESC
      LIMIT ?`,
    [limit],
  );

  // 同一毫秒可能有多条消息，按会话去重只保留第一条
  const seen = new Set<string>();
  const list: CsConversationSummary[] = [];
  for (const row of rows) {
    if (seen.has(row.conversation_id)) continue;
    seen.add(row.conversation_id);
    list.push({
      userId: row.user_id,
      nickname: row.user_nickname || '访客',
      conversationId: row.conversation_id,
      lastMessage: row.content,
      lastTs: Number(row.ts_ms),
      lastRole: row.role,
    });
  }
  return list;
}
