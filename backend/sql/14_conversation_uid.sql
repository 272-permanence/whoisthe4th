-- ======================================================================
-- 14_conversation_uid.sql
-- 日期：2026-12-21
-- 负责人：B（智能问答会话越权修复）
-- 说明：
--   1. conversation 表新增 uid 列，记录消息归属的登录用户 uid，用于多轮会话
--      读取时按 uid 过滤，防止拿到/猜到他人 sessionId 后越权读取并续聊。
--   2. 历史数据的 uid 为 NULL，匿名/历史会话保持兼容；新消息写入时落 req.user.uid。
--   3. 只在空库执行一次；已有 uid 列的库不要重复执行。
-- ======================================================================

USE `scenic_ai`;

ALTER TABLE conversation
  ADD COLUMN uid BIGINT DEFAULT NULL COMMENT '归属用户 uid（NULL 表示匿名/历史数据）' AFTER session_id;

ALTER TABLE conversation
  ADD INDEX idx_conversation_uid_session (uid, session_id, id);
