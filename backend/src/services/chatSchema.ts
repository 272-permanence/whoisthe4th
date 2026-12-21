/**
 * @file 对话相关表结构的启动期幂等迁移
 * @author 第八组（成员A）
 * @date 2026-12-21
 * @description 各成员本机的 scenic_ai 库大多是早期版本建的，而 01_schema.sql 里的
 *              CREATE TABLE IF NOT EXISTS 不会给已存在的表补新增列：
 *                - conversation.uid 缺失 → 多轮对话历史写不进也读不出（静默降级内存），
 *                  表现就是「AI 没有记忆、聊天记录不入库」；
 *                - chat_session.title 缺失 → 会话标题写入失败。
 *              这里在启动时按 information_schema 检查并补齐对话链路依赖的表/列/索引，
 *              任何人拉代码后直接 npm run dev 即自动修复，无需手动执行 SQL。
 *              表结构与 backend/sql/01_schema.sql 保持一致，改动时请同步。
 */
import type { Pool } from 'mysql2/promise';
import { getDbPool } from '../utils/db.js';
import { createLogger } from '../common/logger.js';

const log = createLogger('chat-schema');

/**
 * 对话链路依赖的三张表（不存在时才创建，已存在则原样保留数据）
 * 顺序不能调整：rag_source 外键依赖 conversation
 */
const CREATE_TABLE_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS chat_session (
    session_id VARCHAR(64) NOT NULL                                   COMMENT '会话唯一标识，主键',
    user_id    VARCHAR(64) DEFAULT NULL                               COMMENT '游客标识（匿名 / 已登录）',
    status     ENUM('active', 'closed') NOT NULL DEFAULT 'active'     COMMENT '会话状态',
    title      VARCHAR(128) DEFAULT NULL                              COMMENT '会话标题（扩展字段，可取首条用户消息摘要）',
    created_at DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP         COMMENT '创建时间',
    PRIMARY KEY (session_id),
    KEY idx_chat_session_user_id (user_id),
    KEY idx_chat_session_created_at (created_at)
  ) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COMMENT = '会话记录（成员B）'`,
  `CREATE TABLE IF NOT EXISTS conversation (
    id         BIGINT      NOT NULL AUTO_INCREMENT                    COMMENT '自增主键，供 rag_source.conv_id 关联',
    session_id VARCHAR(64) NOT NULL                                   COMMENT '会话标识，同一轮多轮对话共用一个',
    uid        BIGINT      DEFAULT NULL                               COMMENT '归属用户 uid（NULL 表示匿名/历史数据）',
    role       ENUM('user', 'assistant', 'system') NOT NULL           COMMENT '发言角色：用户 / 数字人 / 系统',
    content    MEDIUMTEXT  NOT NULL                                   COMMENT '消息内容',
    rag_used   TINYINT(1)  NOT NULL DEFAULT 0                         COMMENT '是否走了 RAG 检索：1 是 0 否',
    created_at DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP         COMMENT '创建时间',
    PRIMARY KEY (id),
    KEY idx_conversation_session_id (session_id, id),
    KEY idx_conversation_uid_session (uid, session_id, id),
    KEY idx_conversation_created_at (created_at)
  ) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COMMENT = '对话历史（成员B）'`,
  `CREATE TABLE IF NOT EXISTS rag_source (
    id         BIGINT       NOT NULL AUTO_INCREMENT                   COMMENT '自增主键',
    conv_id    BIGINT       NOT NULL                                  COMMENT '关联 conversation.id（数字人的那条回答）',
    doc_name   VARCHAR(255) NOT NULL                                  COMMENT '命中的知识库文档名',
    snippet    TEXT         NOT NULL                                  COMMENT '命中的原文片段',
    score      DECIMAL(5,4) DEFAULT NULL                              COMMENT '相似度得分，取值 0 ~ 1',
    created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP        COMMENT '创建时间',
    PRIMARY KEY (id),
    KEY idx_rag_source_conv_id (conv_id),
    CONSTRAINT fk_rag_source_conversation
      FOREIGN KEY (conv_id) REFERENCES conversation (id) ON DELETE CASCADE
  ) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COMMENT = 'RAG 引用来源（成员B）'`,
];

/** 当前库里某张表的列名集合（MySQL 不支持 ADD COLUMN IF NOT EXISTS，只能用 information_schema 判断） */
async function listColumns(pool: Pool, table: string): Promise<Set<string>> {
  const [rows] = await pool.execute(
    `SELECT COLUMN_NAME AS column_name
       FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?`,
    [table]
  );
  return new Set(
    (rows as Array<{ column_name: string }>).map(row => String(row.column_name).toLowerCase())
  );
}

/**
 * 幂等补列
 * @param table 表名
 * @param column 列名
 * @param ddl 列定义（类型 + 默认值 + 注释）
 */
async function addColumnIfMissing(pool: Pool, table: string, column: string, ddl: string): Promise<void> {
  const columns = await listColumns(pool, table);
  if (columns.has(column.toLowerCase())) return;
  await pool.query(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
  log.INFO(`补列 ${table}.${column}（旧库缺列会导致多轮对话与聊天记录静默失效）`);
}

/**
 * 幂等补索引
 * @param table 表名
 * @param index 索引名
 * @param columns 索引列（逗号分隔）
 */
async function addIndexIfMissing(pool: Pool, table: string, index: string, columns: string): Promise<void> {
  const [rows] = await pool.execute(
    `SELECT 1 FROM information_schema.STATISTICS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ? LIMIT 1`,
    [table, index]
  );
  if ((rows as unknown[]).length > 0) return;
  await pool.query(`ALTER TABLE ${table} ADD KEY ${index} (${columns})`);
  log.INFO(`补索引 ${table}.${index}`);
}

/**
 * 确保对话相关表结构就绪（建表 + 补列 + 补索引），可重复执行
 * 由 app.ts 启动流程调用；MySQL 不可用时抛错由调用方降级为告警，不阻断服务启动
 */
export async function ensureChatSchema(): Promise<void> {
  const pool = getDbPool();

  for (const sql of CREATE_TABLE_STATEMENTS) {
    await pool.query(sql);
  }

  // 增量列：老库建表时还没有这些字段
  await addColumnIfMissing(
    pool,
    'conversation',
    'uid',
    "BIGINT DEFAULT NULL COMMENT '归属用户 uid（NULL 表示匿名/历史数据）' AFTER session_id"
  );
  await addColumnIfMissing(
    pool,
    'chat_session',
    'title',
    "VARCHAR(128) DEFAULT NULL COMMENT '会话标题（扩展字段，可取首条用户消息摘要）'"
  );

  // 增量索引：多轮对话按 uid + session_id 读历史
  await addIndexIfMissing(pool, 'conversation', 'idx_conversation_uid_session', 'uid, session_id, id');

  log.INFO('对话相关表结构已就绪（chat_session / conversation / rag_source）');
}
