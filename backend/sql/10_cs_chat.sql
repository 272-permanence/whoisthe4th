-- 客服会话消息表（成员A）：消息落库，保证后端重启 / 管理员重新登录后仍能回看历史对话
-- 幂等脚本，可重复执行；时间统一用 BIGINT 毫秒，兼容 MySQL 5.5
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
