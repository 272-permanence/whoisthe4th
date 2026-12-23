-- =============================================================================
-- 西湖景区导览 AI 数字人系统 —— 数据库初始化脚本（期末提交版）
-- 数据库：scenic_ai | 字符集：utf8mb4 | 引擎：InnoDB | 目标：MySQL 8.x
-- 制定团队：第八组技术团队 | 更新日期：2026-12-23 | 版本：1.0.0
--
-- 组成：CREATE DATABASE + 31 张业务表结构（来自期末答辩库真实结构，
--       含 RBAC 四表）+ 基础数据初始化（幂等 INSERT IGNORE）。
-- 执行：mysql -h127.0.0.1 -P3306 -uroot -p < scenic_ai_init.sql
-- 规约：全部 CREATE TABLE IF NOT EXISTS，可重复执行，不丢数据。
-- =============================================================================

SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

CREATE DATABASE IF NOT EXISTS `scenic_ai` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE `scenic_ai`;

-- -----------------------------------------------------------------------------
-- 一、数据库对象创建（表结构）
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS `admin_user` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `username` varchar(64) NOT NULL,
  `password_hash` varchar(255) NOT NULL,
  `display_name` varchar(64) DEFAULT NULL,
  `role` varchar(20) NOT NULL DEFAULT 'user' COMMENT '角色：admin / operator / user',
  `status` varchar(20) NOT NULL DEFAULT 'active' COMMENT '账号状态：active / disabled',
  `last_login_at` datetime DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NULL DEFAULT NULL,
  `nickname` varchar(64) DEFAULT NULL COMMENT '显示名称',
  `email` varchar(128) DEFAULT NULL COMMENT '邮箱通道',
  `phone` varchar(32) DEFAULT NULL COMMENT '手机号通道',
  `wechat_openid` varchar(128) DEFAULT NULL COMMENT '微信 openid',
  `sso_uid` varchar(128) DEFAULT NULL COMMENT '统一认证学号/工号',
  `cert_fingerprint` varchar(128) DEFAULT NULL COMMENT '证书指纹',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_admin_user_username` (`username`),
  UNIQUE KEY `uk_admin_user_email` (`email`),
  UNIQUE KEY `uk_admin_user_phone` (`phone`),
  UNIQUE KEY `uk_admin_user_wechat` (`wechat_openid`),
  UNIQUE KEY `uk_admin_user_sso` (`sso_uid`),
  UNIQUE KEY `uk_admin_user_cert` (`cert_fingerprint`)
) ENGINE=MyISAM AUTO_INCREMENT=10 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `asr_result` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `request_id` varchar(64) NOT NULL,
  `audio_log_id` bigint DEFAULT NULL,
  `provider` varchar(64) NOT NULL,
  `text` text,
  `duration_ms` int DEFAULT NULL,
  `status` varchar(16) NOT NULL DEFAULT 'success',
  `error_message` text,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_asr_result_request_id` (`request_id`),
  KEY `idx_asr_result_created_at` (`created_at`),
  KEY `idx_asr_result_provider` (`provider`),
  KEY `idx_asr_result_status` (`status`),
  KEY `fk_asr_result_audio_log` (`audio_log_id`)
) ENGINE=MyISAM DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `audio_log` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `request_id` varchar(64) NOT NULL,
  `filename` varchar(255) NOT NULL,
  `mime_type` varchar(128) DEFAULT NULL,
  `size_bytes` bigint DEFAULT NULL,
  `duration_ms` int DEFAULT NULL,
  `sampling_rate` int DEFAULT NULL,
  `channels` tinyint DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_audio_log_request_id` (`request_id`),
  KEY `idx_audio_log_created_at` (`created_at`)
) ENGINE=MyISAM DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `chat_session` (
  `session_id` varchar(64) NOT NULL,
  `user_id` varchar(64) DEFAULT NULL,
  `status` enum('active','closed') NOT NULL DEFAULT 'active',
  `title` varchar(128) DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`session_id`),
  KEY `idx_chat_session_user_id` (`user_id`),
  KEY `idx_chat_session_created_at` (`created_at`)
) ENGINE=MyISAM DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `chunk_index` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `chunk_id` varchar(128) NOT NULL,
  `doc_id` bigint NOT NULL,
  `chunk_no` int NOT NULL,
  `content` mediumtext NOT NULL,
  `vector_id` varchar(64) NOT NULL DEFAULT '',
  `char_count` int NOT NULL DEFAULT '0',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_chunk_index_chunk_id` (`chunk_id`),
  KEY `idx_chunk_index_doc_id` (`doc_id`,`chunk_no`)
) ENGINE=MyISAM DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `content` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `type` varchar(32) NOT NULL,
  `title` varchar(255) NOT NULL,
  `subtitle` varchar(255) DEFAULT NULL,
  `content` mediumtext,
  `image_url` varchar(500) DEFAULT NULL,
  `extra_json` mediumtext,
  `sort_order` int NOT NULL DEFAULT '0',
  `published` tinyint NOT NULL DEFAULT '1',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_content_type` (`type`),
  KEY `idx_content_published` (`published`)
) ENGINE=MyISAM AUTO_INCREMENT=7 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='CMS 内容（成员C）';

CREATE TABLE IF NOT EXISTS `conversation` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `session_id` varchar(64) NOT NULL,
  `uid` bigint DEFAULT NULL COMMENT '归属用户 uid（NULL 表示匿名/历史数据）',
  `role` enum('user','assistant','system') NOT NULL,
  `content` mediumtext NOT NULL,
  `rag_used` tinyint(1) NOT NULL DEFAULT '0',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_conversation_session_id` (`session_id`,`id`),
  KEY `idx_conversation_created_at` (`created_at`),
  KEY `idx_conversation_uid_session` (`uid`,`session_id`,`id`)
) ENGINE=MyISAM AUTO_INCREMENT=131 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `cs_message` (
  `id` varchar(64) NOT NULL,
  `conversation_id` varchar(128) NOT NULL,
  `user_id` varchar(128) NOT NULL,
  `user_nickname` varchar(64) NOT NULL DEFAULT '访客',
  `role` varchar(16) NOT NULL,
  `sender_id` varchar(128) NOT NULL,
  `sender_name` varchar(64) NOT NULL,
  `content` text NOT NULL,
  `ts_ms` bigint NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_cs_conv_ts` (`conversation_id`,`ts_ms`),
  KEY `idx_cs_ts` (`ts_ms`)
) ENGINE=MyISAM DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `digital_human_config` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `config_key` varchar(64) NOT NULL,
  `config_value` text,
  `description` varchar(255) DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NULL DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_digital_human_config_key` (`config_key`)
) ENGINE=MyISAM AUTO_INCREMENT=3 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `error_log` (
  `id` bigint NOT NULL AUTO_INCREMENT COMMENT '自增主键',
  `trace_id` varchar(64) NOT NULL COMMENT '全链路追踪 ID',
  `error_type` varchar(32) NOT NULL COMMENT '错误类型：business / system / dependency',
  `error_code` varchar(64) DEFAULT NULL COMMENT '错误码（来自 ErrorCodeEnum）',
  `stack` mediumtext COMMENT '错误堆栈',
  `route` varchar(255) DEFAULT NULL COMMENT '触发错误的路由',
  `service` varchar(128) DEFAULT NULL COMMENT '触发错误的服务',
  `user_id` bigint DEFAULT NULL COMMENT '关联用户 ID（可空）',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
  PRIMARY KEY (`id`),
  KEY `idx_error_log_trace_id` (`trace_id`),
  KEY `idx_error_log_error_type` (`error_type`),
  KEY `idx_error_log_created_at` (`created_at`),
  KEY `idx_error_log_user_id` (`user_id`)
) ENGINE=MyISAM AUTO_INCREMENT=464 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='错误日志（成员D）';

CREATE TABLE IF NOT EXISTS `interaction_log` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `user_id` varchar(64) NOT NULL,
  `message` text NOT NULL,
  `response` text,
  `scenic_spot` varchar(128) DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_interaction_log_created_at` (`created_at`),
  KEY `idx_interaction_log_user_id` (`user_id`)
) ENGINE=MyISAM AUTO_INCREMENT=438 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `knowledge_doc` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `document_id` varchar(64) NOT NULL,
  `file_name` varchar(255) NOT NULL,
  `extension` varchar(16) NOT NULL,
  `file_path` varchar(512) NOT NULL,
  `size_bytes` bigint NOT NULL DEFAULT '0',
  `char_count` int NOT NULL DEFAULT '0',
  `page_count` int NOT NULL DEFAULT '0',
  `chunk_count` int NOT NULL DEFAULT '0',
  `status` enum('processing','ready','failed') NOT NULL DEFAULT 'processing',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NULL DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_knowledge_doc_document_id` (`document_id`),
  KEY `idx_knowledge_doc_status` (`status`),
  KEY `idx_knowledge_doc_created_at` (`created_at`)
) ENGINE=MyISAM DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `login_log` (
  `id` bigint NOT NULL AUTO_INCREMENT COMMENT '自增主键',
  `trace_id` varchar(64) NOT NULL COMMENT '全链路追踪 ID',
  `username` varchar(64) DEFAULT NULL COMMENT '脱敏后的用户名',
  `ip` varchar(64) DEFAULT NULL COMMENT '客户端 IP',
  `login_result` varchar(32) NOT NULL COMMENT '登录结果：success / fail_wrong_password / fail_user_not_found / fail_locked',
  `fail_reason` varchar(255) DEFAULT NULL COMMENT '失败原因（可空）',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
  PRIMARY KEY (`id`),
  KEY `idx_login_log_trace_id` (`trace_id`),
  KEY `idx_login_log_username` (`username`),
  KEY `idx_login_log_ip` (`ip`),
  KEY `idx_login_log_login_result` (`login_result`),
  KEY `idx_login_log_created_at` (`created_at`)
) ENGINE=MyISAM AUTO_INCREMENT=100 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='登录日志（成员D）';

CREATE TABLE IF NOT EXISTS `lost_found` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `type` enum('lost','found') NOT NULL,
  `category` varchar(32) NOT NULL DEFAULT 'other',
  `title` varchar(128) NOT NULL,
  `description` text,
  `location` varchar(255) DEFAULT NULL,
  `image_url` varchar(512) DEFAULT NULL,
  `contact` varchar(128) DEFAULT NULL,
  `publisher_name` varchar(64) DEFAULT NULL,
  `user_id` varchar(64) DEFAULT NULL,
  `status` enum('open','resolved','expired') NOT NULL DEFAULT 'open',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NULL DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_lf_type` (`type`),
  KEY `idx_lf_status` (`status`),
  KEY `idx_lf_category` (`category`),
  KEY `idx_lf_created_at` (`created_at`)
) ENGINE=MyISAM AUTO_INCREMENT=30 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `operation_log` (
  `id` bigint NOT NULL AUTO_INCREMENT COMMENT '自增主键',
  `trace_id` varchar(64) NOT NULL COMMENT '全链路追踪 ID',
  `user_id` bigint DEFAULT NULL COMMENT '用户 ID（未登录可空）',
  `api_path` varchar(255) NOT NULL COMMENT 'API 路径',
  `http_method` varchar(16) NOT NULL COMMENT 'HTTP 方法：GET / POST / PUT / DELETE',
  `request_params` text COMMENT '脱敏后的请求参数（JSON 字符串）',
  `response_code` int NOT NULL COMMENT 'HTTP 响应状态码',
  `duration_ms` int DEFAULT NULL COMMENT '请求耗时（毫秒）',
  `ip` varchar(64) DEFAULT NULL COMMENT '客户端 IP',
  `user_agent` varchar(512) DEFAULT NULL COMMENT '客户端 User-Agent',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
  PRIMARY KEY (`id`),
  KEY `idx_operation_log_trace_id` (`trace_id`),
  KEY `idx_operation_log_user_id` (`user_id`),
  KEY `idx_operation_log_api_path` (`api_path`(250)),
  KEY `idx_operation_log_created_at` (`created_at`)
) ENGINE=MyISAM AUTO_INCREMENT=12340 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='操作日志（成员D）';

CREATE TABLE IF NOT EXISTS `orders` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `order_no` varchar(40) NOT NULL,
  `owner_key` varchar(80) NOT NULL,
  `product_id` int unsigned NOT NULL,
  `product_name` varchar(200) NOT NULL,
  `product_image` varchar(500) DEFAULT NULL,
  `unit_price` decimal(10,2) NOT NULL DEFAULT '0.00',
  `quantity` int NOT NULL DEFAULT '1',
  `amount` decimal(10,2) NOT NULL DEFAULT '0.00',
  `status` varchar(16) NOT NULL DEFAULT 'pending',
  `provider` varchar(32) NOT NULL DEFAULT 'mock',
  `provider_order_id` varchar(128) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `paid_at` datetime DEFAULT NULL,
  `closed_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_orders_order_no` (`order_no`),
  KEY `idx_orders_owner` (`owner_key`),
  KEY `idx_orders_status` (`status`)
) ENGINE=InnoDB AUTO_INCREMENT=30 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='商品订单（成员D · mock 支付链路）';

CREATE TABLE IF NOT EXISTS `poi` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `name` varchar(128) NOT NULL,
  `category` enum('attraction','facility','landmark','food','other') NOT NULL DEFAULT 'attraction',
  `description` text,
  `location` varchar(255) DEFAULT NULL,
  `image_url` varchar(512) DEFAULT NULL,
  `longitude` decimal(10,6) DEFAULT NULL,
  `latitude` decimal(10,6) DEFAULT NULL,
  `status` tinyint(1) NOT NULL DEFAULT '1',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NULL DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_poi_category` (`category`),
  KEY `idx_poi_status` (`status`)
) ENGINE=MyISAM AUTO_INCREMENT=25 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `product` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `name` varchar(200) NOT NULL,
  `description` mediumtext,
  `price` decimal(10,2) NOT NULL DEFAULT '0.00',
  `stock` int unsigned NOT NULL DEFAULT '0',
  `category` varchar(100) DEFAULT NULL,
  `image_url` varchar(500) DEFAULT NULL,
  `like_count` int unsigned NOT NULL DEFAULT '0',
  `favorite_count` int unsigned NOT NULL DEFAULT '0',
  `sales` int unsigned NOT NULL DEFAULT '0',
  `status` tinyint NOT NULL DEFAULT '1',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_product_category` (`category`),
  KEY `idx_product_status` (`status`),
  KEY `idx_product_like` (`like_count`)
) ENGINE=MyISAM AUTO_INCREMENT=32 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='商品表（成员D · 首页展示 + 点赞收藏持久化）';

CREATE TABLE IF NOT EXISTS `product_like` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `product_id` int unsigned NOT NULL,
  `user_id` varchar(100) NOT NULL DEFAULT 'anonymous',
  `action` enum('like','favorite') NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_product_user_action` (`product_id`,`user_id`,`action`),
  KEY `idx_product_like_pid` (`product_id`)
) ENGINE=MyISAM AUTO_INCREMENT=21 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='商品点赞/收藏记录（成员D · 去重持久化）';

CREATE TABLE IF NOT EXISTS `product_seckill` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `product_id` int unsigned NOT NULL,
  `seckill_price` decimal(10,2) NOT NULL,
  `start_time` datetime NOT NULL,
  `end_time` datetime NOT NULL,
  `limit_per_user` int unsigned NOT NULL DEFAULT '1',
  `quota` int unsigned NOT NULL DEFAULT '0',
  `sold` int unsigned NOT NULL DEFAULT '0',
  `status` tinyint NOT NULL DEFAULT '1',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_seckill_product` (`product_id`),
  KEY `idx_seckill_window` (`start_time`,`end_time`)
) ENGINE=InnoDB AUTO_INCREMENT=2 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='商品限时秒杀活动（后台设置，前台特色商品展示）';

CREATE TABLE IF NOT EXISTS `rag_source` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `conv_id` bigint NOT NULL,
  `doc_name` varchar(255) NOT NULL,
  `snippet` text NOT NULL,
  `score` decimal(5,4) DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_rag_source_conv_id` (`conv_id`)
) ENGINE=MyISAM DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `repl_health` (
  `id` int NOT NULL,
  `note` varchar(64) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `ts` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `route` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `name` varchar(128) NOT NULL,
  `theme` varchar(32) NOT NULL DEFAULT 'general',
  `description` text,
  `estimated_minutes` int NOT NULL DEFAULT '0',
  `status` tinyint(1) NOT NULL DEFAULT '1',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NULL DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_route_theme` (`theme`),
  KEY `idx_route_status` (`status`)
) ENGINE=MyISAM AUTO_INCREMENT=11 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `route_poi` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `route_id` bigint NOT NULL,
  `poi_id` bigint NOT NULL,
  `seq` int NOT NULL,
  `stay_minutes` int NOT NULL DEFAULT '0',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_route_poi_route_seq` (`route_id`,`seq`),
  UNIQUE KEY `uk_route_poi_route_poi` (`route_id`,`poi_id`),
  KEY `idx_route_poi_poi_id` (`poi_id`)
) ENGINE=MyISAM AUTO_INCREMENT=25 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `search_change_log` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `entity` varchar(32) NOT NULL,
  `entity_id` varchar(64) NOT NULL,
  `op` varchar(16) NOT NULL,
  `payload` mediumtext,
  `status` varchar(16) NOT NULL DEFAULT 'pending',
  `retries` int NOT NULL DEFAULT '0',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `processed_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_search_change_status` (`status`,`id`)
) ENGINE=InnoDB AUTO_INCREMENT=3 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='搜索同步变更日志（成员C）';

CREATE TABLE IF NOT EXISTS `sentiment_data` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `log_id` bigint NOT NULL,
  `score` decimal(4,2) NOT NULL DEFAULT '0.00',
  `label` enum('positive','neutral','negative') NOT NULL DEFAULT 'neutral',
  `model` varchar(64) NOT NULL DEFAULT 'lexicon-v1',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_sentiment_data_log_id` (`log_id`),
  KEY `idx_sentiment_data_label` (`label`),
  KEY `idx_sentiment_data_created_at` (`created_at`)
) ENGINE=MyISAM AUTO_INCREMENT=438 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `user_profile` (
  `user_id` bigint NOT NULL,
  `days` int NOT NULL DEFAULT '7',
  `total_events` int NOT NULL DEFAULT '0',
  `click_count` int NOT NULL DEFAULT '0',
  `like_count` int NOT NULL DEFAULT '0',
  `favorite_count` int NOT NULL DEFAULT '0',
  `share_count` int NOT NULL DEFAULT '0',
  `dwell_count` int NOT NULL DEFAULT '0',
  `purchase_count` int NOT NULL DEFAULT '0',
  `total_purchase_amount` decimal(12,2) NOT NULL DEFAULT '0.00',
  `avg_dwell_seconds` int NOT NULL DEFAULT '0',
  `active_hours` longtext,
  `top_targets` longtext,
  `category_preferences` longtext,
  `tags` longtext,
  `last_active_at` timestamp NULL DEFAULT NULL,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`user_id`),
  KEY `idx_user_profile_updated_at` (`updated_at`)
) ENGINE=MyISAM DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='用户画像快照（成员B）';

CREATE TABLE IF NOT EXISTS `t_role` (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT '角色ID',
  code        VARCHAR(32)  NOT NULL                COMMENT '角色编码，程序内引用用，如 admin/operator',
  name        VARCHAR(64)  NOT NULL                COMMENT '角色显示名，如 系统管理员',
  description VARCHAR(255) NOT NULL DEFAULT ''     COMMENT '角色说明',
  is_admin    TINYINT(1)   NOT NULL DEFAULT 0      COMMENT '是否超级管理员：1=拥有全部权限，校验时直接短路（对应禅道 $app->user->admin）',
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uk_role_code (code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='角色表（对应禅道 zt_group）';

CREATE TABLE IF NOT EXISTS `t_user_role` (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  account    VARCHAR(64)     NOT NULL COMMENT '用户账号（登录体系未建，当前与前端 x-account 头一致）',
  role_id    BIGINT UNSIGNED NOT NULL COMMENT '角色ID',
  created_at DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  -- 同禅道 zt_usergroup 的 UNIQUE(account, `group`)：防重复授权
  UNIQUE KEY uk_account_role (account, role_id),
  KEY idx_role (role_id),
  CONSTRAINT fk_user_role_role FOREIGN KEY (role_id) REFERENCES t_role (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='用户-角色关联（对应禅道 zt_usergroup）';

CREATE TABLE IF NOT EXISTS `t_role_priv` (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  role_id    BIGINT UNSIGNED NOT NULL COMMENT '角色ID',
  module     VARCHAR(64)     NOT NULL COMMENT '模块名，与后端路由模块一致：chat/kb/analytics/asr-tts/auth',
  method     VARCHAR(64)     NOT NULL COMMENT '操作名，如 read/upload/delete；* 表示该模块全部操作',
  created_at DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  -- 同禅道 zt_grouppriv 的 UNIQUE(`group`, module, method)：同一角色同一权限点只存一行
  UNIQUE KEY uk_role_module_method (role_id, module, method),
  CONSTRAINT fk_role_priv_role FOREIGN KEY (role_id) REFERENCES t_role (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='角色-权限点（对应禅道 zt_grouppriv）';

CREATE TABLE IF NOT EXISTS `t_user_acl` (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  account     VARCHAR(64)     NOT NULL                    COMMENT '用户账号',
  object_type VARCHAR(32)     NOT NULL                    COMMENT '对象类型，如 kb_document',
  object_id   VARCHAR(64)     NOT NULL                    COMMENT '对象ID（用字符串兼容业务方的主键类型）',
  acl_type    ENUM('whitelist','blacklist') NOT NULL DEFAULT 'whitelist' COMMENT '白名单=仅名单内可见；黑名单=名单内不可见（对应禅道 zt_acl.type）',
  created_at  DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uk_account_object (account, object_type, object_id),
  KEY idx_object (object_type, object_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='对象级访问控制（对应禅道 zt_acl）';

-- -----------------------------------------------------------------------------
-- 二、基础数据初始化（景点 / 路线 / 管理员 / 商品 / 秒杀 / RBAC）
-- -----------------------------------------------------------------------------

-- 来源：backend/sql/02_poi_route_seed.sql
-- -----------------------------------------------------------------------------
-- 西湖景点与游览路线初始化数据（成员B · 需求 3.2.2 景区导览与路线推荐）
-- 依赖：01_schema.sql 中的 poi / route / route_poi 三张表
-- 说明：脚本可重复执行。已存在的同名景点/路线会被补齐或更新（例如补全经纬度），
--       不会产生重复数据，也不会删除任何已有内容。
-- 坐标采用高德坐标系（GCJ-02），可直接用于高德地图打点。
-- 执行方式：mysql -u<user> -p -P3307 scenic_ai -e "source 02_poi_route_seed.sql"
-- -----------------------------------------------------------------------------


-- ============================ 1. 景点 / POI ============================
DROP TEMPORARY TABLE IF EXISTS poi_seed;
CREATE TEMPORARY TABLE poi_seed (
  name        VARCHAR(128) NOT NULL,
  category    VARCHAR(32)  NOT NULL,
  description TEXT,
  location    VARCHAR(255),
  longitude   DECIMAL(10,6),
  latitude    DECIMAL(10,6)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT INTO poi_seed (name, category, description, location, longitude, latitude) VALUES
('断桥残雪', 'landmark', '西湖十景之一，位于白堤东端。冬日雪后桥面雪融一半，远望似断非断，因而得名，也是《白蛇传》中许仙与白娘子相会之地。', '白堤东端，北山街旁', 120.151500, 30.259300),
('白堤', 'landmark', '连接断桥与孤山的长堤，全长约 1 公里，原名白沙堤。唐代白居易任杭州刺史时疏浚西湖留下佳话。', '孤山东侧至断桥', 120.146000, 30.256700),
('平湖秋月', 'landmark', '西湖十景之一，位于孤山南麓。秋夜月色与湖光相映，是赏月的经典位置。', '孤山南麓，白堤西端', 120.145500, 30.251700),
('孤山', 'attraction', '西湖中最大的岛屿，海拔约 38 米，岛上汇集西泠印社、浙江省博物馆等文化景点，被誉为"西湖的明珠"。', '西湖北部湖中', 120.143800, 30.253600),
('西泠印社', 'landmark', '创建于 1904 年，是中国成立最早的金石篆刻学术团体，被誉为"天下第一名社"，社址坐落于孤山之上。', '孤山西麓', 120.144200, 30.253400),
('浙江省博物馆孤山馆区', 'facility', '位于孤山南麓，馆藏以书画、陶瓷、钱币见长，是了解浙江历史文化的重要场所。', '孤山南麓', 120.143000, 30.253000),
('曲院风荷', 'attraction', '西湖十景之一，以夏日荷花与酒坊旧址闻名，园内亭桥错落，是赏荷的最佳去处。', '西湖北岸，苏堤北端', 120.135000, 30.247000),
('苏堤春晓', 'attraction', '西湖十景之首。北宋苏轼疏浚西湖时以淤泥堆筑而成，全长约 2.8 公里，春日桃柳夹岸，景色宜人。', '西湖南北纵贯', 120.139500, 30.240500),
('花港观鱼', 'attraction', '西湖十景之一，位于苏堤南段西侧，以红鱼池与牡丹园著称，可观赏成群锦鲤。', '苏堤南段西侧', 120.137800, 30.233900),
('三潭印月', 'attraction', '西湖十景之一，位于小瀛洲岛南侧湖面。三座石塔围成"品"字，月夜塔中点灯可映出多轮月影。', '小瀛洲岛南侧湖面', 120.141900, 30.240200),
('雷峰塔', 'landmark', '西湖十景"雷峰夕照"所在，始建于五代吴越国，2002 年重建。塔高约 71 米，可俯瞰全湖。', '西湖南岸夕照山', 120.148700, 30.231700),
('南屏晚钟', 'landmark', '西湖十景之一，源自南屏山净慈寺的钟声，傍晚钟鸣回荡山谷，意境悠远。', '西湖南岸南屏山净慈寺', 120.146000, 30.228000),
('柳浪闻莺', 'attraction', '西湖十景之一，位于西湖东岸，柳荫深碧、莺啼婉转，是沿湖散步的好去处。', '西湖东南岸', 120.159000, 30.240000),
('湖滨音乐喷泉', 'facility', '位于湖滨三公园湖面，夜间喷泉配合灯光与音乐表演，是西湖东岸的热门夜游项目。', '湖滨三公园湖面', 120.162000, 30.250000),
('岳王庙', 'landmark', '南宋抗金名将岳飞的纪念庙宇，始建于 1221 年，内有岳飞墓与忠烈祠，是重要的爱国主义教育基地。', '西湖北岸栖霞岭下', 120.133000, 30.251000),
('灵隐寺', 'landmark', '始建于东晋咸和元年（326 年），是杭州最古老的佛教寺院之一，与飞来峰造像共同构成著名景区。', '西湖西北麓飞来峰旁', 120.101000, 30.241000),
('六和塔', 'landmark', '位于钱塘江畔月轮山，始建于北宋开宝三年（970 年），塔高近 60 米，是观赏钱塘江大桥的最佳位置。', '钱塘江畔月轮山', 120.129000, 30.199000),
('中国茶叶博物馆', 'facility', '国家级茶文化专题博物馆，展陈茶史、茶俗与茶具，可体验龙井茶冲泡。', '西湖西南龙井路', 120.118000, 30.235000),
('万松书院', 'landmark', '始建于明弘治十一年，是明清时期杭州规模最大的书院，相传梁山伯与祝英台曾在此同窗。', '西湖东南万松岭', 120.154000, 30.228000),
('河坊街', 'food', '杭州历史街区，保留清末民初建筑风貌，汇集杭帮小吃、老字号与手工艺品，适合傍晚逛吃。', '吴山广场北侧', 120.169000, 30.242000);

-- 同名景点：补齐分类、简介、位置与经纬度
UPDATE poi p JOIN poi_seed s ON p.name = s.name
SET p.category    = s.category,
    p.description = s.description,
    p.location    = s.location,
    p.longitude   = s.longitude,
    p.latitude    = s.latitude,
    p.status      = 1;

-- 不存在的景点：新增
INSERT INTO poi (name, category, description, location, longitude, latitude, status)
SELECT s.name, s.category, s.description, s.location, s.longitude, s.latitude, 1
FROM poi_seed s
WHERE NOT EXISTS (SELECT 1 FROM poi p WHERE p.name = s.name);

-- ============================ 2. 游览路线 ============================
DROP TEMPORARY TABLE IF EXISTS route_seed;
CREATE TEMPORARY TABLE route_seed (
  name              VARCHAR(128) NOT NULL,
  theme             VARCHAR(32)  NOT NULL,
  description       TEXT,
  estimated_minutes INT          NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT INTO route_seed (name, theme, description, estimated_minutes) VALUES
('西湖十景经典线', 'general', '一次走遍西湖十景中最具代表性的八处，从断桥出发沿湖环行，适合首次来杭州的游客。', 240),
('历史文化线', 'history', '串联岳王庙、灵隐寺、西泠印社与省博物馆，重点感受杭州的佛教、金石与南宋历史。', 300),
('西湖漫步休闲线', 'nature', '沿东岸到南岸的轻松步行线，湖滨喷泉、柳浪闻莺、苏堤一路湖景，适合慢节奏游览。', 180),
('亲子研学线', 'family', '以茶文化与自然观察为主，行程宽松、停留时间充足，适合带孩子出行。', 210);

UPDATE route r JOIN route_seed s ON r.name = s.name
SET r.theme = s.theme,
    r.description = s.description,
    r.estimated_minutes = s.estimated_minutes,
    r.status = 1;

INSERT INTO route (name, theme, description, estimated_minutes, status)
SELECT s.name, s.theme, s.description, s.estimated_minutes, 1
FROM route_seed s
WHERE NOT EXISTS (SELECT 1 FROM route r WHERE r.name = s.name);

-- ============================ 3. 路线途经点 ============================
DROP TEMPORARY TABLE IF EXISTS route_poi_seed;
CREATE TEMPORARY TABLE route_poi_seed (
  route_name   VARCHAR(128) NOT NULL,
  poi_name     VARCHAR(128) NOT NULL,
  seq          INT          NOT NULL,
  stay_minutes INT          NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT INTO route_poi_seed (route_name, poi_name, seq, stay_minutes) VALUES
('西湖十景经典线', '断桥残雪', 1, 30),
('西湖十景经典线', '白堤', 2, 30),
('西湖十景经典线', '平湖秋月', 3, 30),
('西湖十景经典线', '曲院风荷', 4, 40),
('西湖十景经典线', '苏堤春晓', 5, 50),
('西湖十景经典线', '花港观鱼', 6, 40),
('西湖十景经典线', '三潭印月', 7, 50),
('西湖十景经典线', '雷峰塔', 8, 40),
('历史文化线', '岳王庙', 1, 50),
('历史文化线', '灵隐寺', 2, 90),
('历史文化线', '西泠印社', 3, 40),
('历史文化线', '浙江省博物馆孤山馆区', 4, 60),
('历史文化线', '雷峰塔', 5, 40),
('历史文化线', '南屏晚钟', 6, 30),
('西湖漫步休闲线', '湖滨音乐喷泉', 1, 20),
('西湖漫步休闲线', '柳浪闻莺', 2, 40),
('西湖漫步休闲线', '花港观鱼', 3, 40),
('西湖漫步休闲线', '苏堤春晓', 4, 50),
('西湖漫步休闲线', '曲院风荷', 5, 30),
('亲子研学线', '中国茶叶博物馆', 1, 60),
('亲子研学线', '花港观鱼', 2, 40),
('亲子研学线', '三潭印月', 3, 50),
('亲子研学线', '雷峰塔', 4, 40),
('亲子研学线', '万松书院', 5, 30);

INSERT INTO route_poi (route_id, poi_id, seq, stay_minutes)
SELECT r.id, p.id, s.seq, s.stay_minutes
FROM route_poi_seed s
JOIN route r ON r.name = s.route_name
JOIN poi p ON p.name = s.poi_name
ON DUPLICATE KEY UPDATE stay_minutes = VALUES(stay_minutes);

DROP TEMPORARY TABLE IF EXISTS poi_seed;
DROP TEMPORARY TABLE IF EXISTS route_seed;
DROP TEMPORARY TABLE IF EXISTS route_poi_seed;

-- 来源：backend/sql/03_seed_home_guide.sql
-- =============================================================================
-- 首页 + 游玩攻略 种子数据（成员D）
-- 文件：backend/sql/03_seed_home_guide.sql
-- 日期：2026-11-03
--
-- 说明：
--   1. 必须在 backend/sql/01_schema.sql 执行完之后再跑（依赖 poi / route / route_poi / digital_human_config 表）
--   2. 幂等：INSERT 使用 INSERT ... ON DUPLICATE KEY UPDATE，可重复执行
--   3. 跑完后，首页的 Banner、快捷入口、热门景点、推荐路线、游玩攻略页全部有真实数据
--   4. 后续修改方式：
--      - 后台管理页面（ContentAdmin.vue）在线改
--      - 或直接改 SQL 再跑一次
--      - 或改数据库对应行
--
--   mysql -h127.0.0.1 -P3307 -uroot scenic_ai < backend/sql/03_seed_home_guide.sql
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. digital_human_config：首页 Banner + 快捷入口（JSON）
-- -----------------------------------------------------------------------------

INSERT IGNORE INTO digital_human_config (config_key, config_value, description) VALUES
('home_banners', JSON_ARRAY(
  JSON_OBJECT('id', 1, 'title', '欢迎来到西湖景区 AI 导览', 'image', '', 'color', 'linear-gradient(135deg, #1989fa, #4db8ff)'),
  JSON_OBJECT('id', 2, 'title', '智慧导览 · 沉浸式体验',   'image', '', 'color', 'linear-gradient(135deg, #07c160, #65d67c)'),
  JSON_OBJECT('id', 3, 'title', '语音交互 · 数字人陪伴',   'image', '', 'color', 'linear-gradient(135deg, #ff976a, #ffc77a)')
), '首页轮播图（JSON 数组）'),

('home_quick_entries', JSON_ARRAY(
  JSON_OBJECT('icon', 'service-o',  'label', 'AI 导览',   'path', '/interaction',   'color', '#526F61'),
  JSON_OBJECT('icon', 'location-o', 'label', '景色推荐',  'path', '/pois',          'color', '#4E8A68'),
  JSON_OBJECT('icon', 'guide-o',    'label', '游玩攻略',  'path', '/routes',       'color', '#C28C43'),
  JSON_OBJECT('icon', 'location-o', 'label', 'AI 导航',   'path', '/navigate',     'color', '#3A6B91'),
  JSON_OBJECT('icon', 'records',    'label', '失物招领',  'path', '/lost-found',   'color', '#7B5EA7'),
  JSON_OBJECT('icon', 'gift-o',     'label', '特色商品',  'path', '/products',     'color', '#C45F55')
), '首页快捷入口（JSON 数组）')

ON DUPLICATE KEY UPDATE
  config_value = VALUES(config_value),
  description  = VALUES(description),
  updated_at   = CURRENT_TIMESTAMP;

-- -----------------------------------------------------------------------------
-- 2. POI（景点/兴趣点）—— 西湖景区 8 个标志性景点
-- -----------------------------------------------------------------------------

INSERT INTO poi (name, category, description, location, status) VALUES
('雷峰塔',   'landmark',  '西湖十景之"雷峰夕照"，始建于吴越国时期，2002 年重建。登塔可俯瞰整个西湖。', '杭州市西湖区南山路 15 号', 1),
('苏堤春晓', 'attraction', '西湖十景之首，苏东坡疏浚西湖时所筑。全长约 2.8 公里，六桥烟柳。',        '杭州市西湖区苏堤', 1),
('白堤断桥', 'attraction', '西湖十景之"断桥残雪"，白娘子与许仙相遇的传说地。',                 '杭州市西湖区白堤东端', 1),
('灵隐寺',   'landmark',  '江南著名古刹，始建于东晋咸和元年（326 年），距今已有近 1700 年历史。', '杭州市西湖区灵隐路法云弄 1 号', 1),
('三潭印月', 'attraction', '西湖十景之一，西湖中最大的岛屿，又名小瀛洲。三座石塔立于水中。',       '杭州市西湖区西湖中央', 1),
('花港观鱼', 'attraction', '西湖十景之一，以鱼池、红鱼、牡丹闻名。公园内有蒋庄、马一浮纪念馆。',   '杭州市西湖区西山路 1 号', 1),
('龙井茶园', 'food',     '西湖龙井原产地，可参观茶园、品茗。每年清明前后是最佳采茶季。',          '杭州市西湖区龙井村', 1),
('宋城景区', 'attraction', '以"给我一天，还你千年"为主题的大型主题公园，宋文化主题。',              '杭州市西湖区之江路 148 号', 1)

ON DUPLICATE KEY UPDATE name = VALUES(name);

-- -----------------------------------------------------------------------------
-- 3. Route（游览路线）—— 3 条主题路线
-- -----------------------------------------------------------------------------

INSERT INTO route (name, theme, description, estimated_minutes, status) VALUES
('历史文化精华线', 'history', '覆盖雷峰塔、苏堤、灵隐寺三大标志性文化景点，适合第一次来西湖的游客。', 180, 1),
('自然风光经典线', 'nature',  '西湖十景中的自然风光精品：苏堤春晓、白堤断桥、三潭印月、花港观鱼。',     240, 1),
('亲子休闲慢游线', 'family',  '轻松不累，兼顾人文与娱乐：雷峰塔登塔 + 花港喂鱼 + 宋城主题公园。',     300, 1)

ON DUPLICATE KEY UPDATE name = VALUES(name);

-- -----------------------------------------------------------------------------
-- 4. route_poi（路线-景点关联 + 顺序 + 停留时长）
-- -----------------------------------------------------------------------------
-- 先清旧数据再插新的（保证幂等）

-- 路线 1: 历史文化精华线（POI id 分别是雷峰塔=1, 灵隐寺=4, 苏堤=2）
INSERT INTO route_poi (route_id, poi_id, seq, stay_minutes) VALUES
(1, 1, 1, 45),   -- 雷峰塔 45 分钟
(1, 4, 2, 90),   -- 灵隐寺 90 分钟
(1, 2, 3, 45);   -- 苏堤步行 45 分钟

-- 路线 2: 自然风光经典线（白堤=3, 三潭印月=5, 花港观鱼=6, 苏堤=2）
INSERT INTO route_poi (route_id, poi_id, seq, stay_minutes) VALUES
(2, 3, 1, 40),   -- 白堤断桥 40 分钟
(2, 5, 2, 60),   -- 三潭印月（需坐船）60 分钟
(2, 6, 3, 50),   -- 花港观鱼 50 分钟
(2, 2, 4, 50);   -- 苏堤 50 分钟

-- 路线 3: 亲子休闲慢游线（雷峰塔=1, 花港=6, 龙井=7, 宋城=8）
INSERT INTO route_poi (route_id, poi_id, seq, stay_minutes) VALUES
(3, 1, 1, 45),
(3, 6, 2, 60),
(3, 7, 3, 60),
(3, 8, 4, 120);

-- -----------------------------------------------------------------------------
-- 验证（可选）
-- -----------------------------------------------------------------------------
-- SELECT 'digital_human_config' AS t, COUNT(*) AS c FROM digital_human_config WHERE config_key LIKE 'home_%'
-- UNION ALL
-- SELECT 'poi', COUNT(*) FROM poi
-- UNION ALL
-- SELECT 'route', COUNT(*) FROM route
-- UNION ALL
-- SELECT 'route_poi', COUNT(*) FROM route_poi;

-- 来源：backend/sql/05_seed_admin.sql
-- ============================================================================
-- 景区导览 AI 数字人 - 管理员账号 seed
-- 第八组  2026-12-01（2026-12-08 补 admin / admin123）
--
-- 说明：
--   1. 幂等：重复执行只会刷新密码/角色/状态，不会报主键冲突
--   2. 包含两个管理员：
--        admin / admin123 —— 前端登录页默认提示，所有人必须能用这个登录后台
--        wy / wy123456    —— 王迎的管理员账号，演示多管理员共享客服会话
--   3. 密码以 bcrypt 哈希存储，离线可用（无需联网生成）
--
-- 执行方式：
--   mysql -h127.0.0.1 -P3306 -uroot scenic_ai < backend/sql/05_seed_admin.sql
-- ============================================================================


-- admin / admin123 —— 所有人都必须能用这个账号登录后台
INSERT IGNORE INTO admin_user (username, password_hash, display_name, nickname, role, status)
VALUES (
  'admin',
  '$2b$10$hVzOzuCocdCwflsxcppyw.mW6xednAX2W5ykJhKvJBDYgJX1snms.',
  '超级管理员',
  '超级管理员',
  'admin',
  'active'
)
ON DUPLICATE KEY UPDATE
  password_hash = VALUES(password_hash),
  display_name  = VALUES(display_name),
  nickname      = VALUES(nickname),
  role          = VALUES(role),
  status        = VALUES(status);

-- wy / wy123456 —— 王迎的管理员账号
INSERT IGNORE INTO admin_user (username, password_hash, display_name, nickname, role, status)
VALUES (
  'wy',
  '$2b$10$xpt84WCB/GbgC51VwRNc5ezlJMcpZ6qrBtv6/uyUA.P5NaO7yc5Be',
  '王迎',
  '王迎',
  'admin',
  'active'
)
ON DUPLICATE KEY UPDATE
  password_hash = VALUES(password_hash),
  display_name  = VALUES(display_name),
  nickname      = VALUES(nickname),
  role          = VALUES(role),
  status        = VALUES(status);

-- 来源：backend/sql/06_product_mysql_seed.sql
-- ======================================================================
-- 06_product_mysql_seed.sql
-- 日期：2026-12-08
-- 负责人：D（数据库统一负责人）
-- 说明：
--   1. 把 MySQL 版 product 表的数据对齐到当前演示基准（与成员C 的 SQLite
--      product 表逐字段一致：库存、销量、点赞数、收藏数）。
--   2. 幂等：INSERT ... ON DUPLICATE KEY UPDATE，可重复执行，不删除其他商品行。
--   3. 用途：成员C 把 authDb.ts 从 SQLite 切到 MySQL 后，页面数据与演示基准一致；
--      迁移完成前执行本脚本也不会影响页面（页面此时仍读 SQLite）。
--   4. 依赖：04_product_like.sql 已创建 product 表。
-- ======================================================================


INSERT IGNORE INTO product
  (id, name, description, price, stock, category, image_url,
   like_count, favorite_count, sales, status, created_at, updated_at)
VALUES
  (1, '西湖龙井茶叶礼盒', '特级明前龙井 100g 礼盒装，适合伴手礼', 388.00, 200, '特产', '/images/products/longjing-tea.png', 42, 18, 76, 1, '2026-12-07 11:21:27', '2026-12-07 11:21:27'),
  (2, '王星记扇子', '杭州老字号王星记真丝手绘折扇', 128.00, 500, '纪念品', '/images/products/wangxingji-fan.png', 23, 11, 132, 1, '2026-12-07 11:21:27', '2026-12-07 11:21:27'),
  (3, '西湖绸伞', '杭州特色丝绸伞，西湖十景图案', 218.00, 150, '纪念品', '/images/products/silk-umbrella.png', 31, 15, 58, 1, '2026-12-07 11:21:27', '2026-12-07 11:21:27'),
  (4, '张小泉剪刀套装', '百年老字号张小泉家用剪刀四件套', 99.00, 800, '日用品', '/images/products/scissors-set.png', 17, 6, 201, 1, '2026-12-07 11:21:27', '2026-12-07 11:21:27'),
  (5, '龙井茶糕', '龙井绿茶风味传统糕点，伴手礼首选', 58.00, 299, '食品', '/images/products/tea-cake.png', 28, 9, 156, 1, '2026-12-07 11:21:27', '2026-12-07 11:21:27'),
  (6, '西湖十景明信片', '手绘版西湖十景明信片套装 10张', 38.00, 1000, '文创', '/images/products/postcards.png', 15, 4, 312, 1, '2026-12-07 11:21:27', '2026-12-07 11:21:27')
ON DUPLICATE KEY UPDATE
  name           = VALUES(name),
  description    = VALUES(description),
  price          = VALUES(price),
  stock          = VALUES(stock),
  category       = VALUES(category),
  image_url      = VALUES(image_url),
  like_count     = VALUES(like_count),
  favorite_count = VALUES(favorite_count),
  sales          = VALUES(sales),
  status         = VALUES(status);

-- 来源：backend/sql/09_ensure_admin.sql
-- ============================================================================
-- 景区导览 AI 数字人 - 确保 admin 管理员账号存在
-- 第八组（成员D）  2026-12-08
--
-- 背景：
--   队友可能先跑了 05_seed_admin.sql（只插 wy），导致 admin_user 表不为空，
--   代码里的 bootstrapDefaultAdmin() 就不会再创建 admin 账号。
--   前端登录页写着 admin / admin123，但队友库里根本没有 admin，当然登不上。
--
-- 效果：
--   1. admin 不存在 → 自动创建，密码 admin123（bcrypt 哈希已硬编码，无需联网）
--   2. admin 已存在但密码不对 → 强制重置为 admin123（幂等）
--   3. status 不是 active → 改为 active（防止被禁用）
--
-- 执行方式：
--   C:\Program Files\MySQL\MySQL Server 8.4\bin\mysql.exe -uroot scenic_ai < backend/sql/09_ensure_admin.sql
-- ============================================================================


-- bcrypt('admin123', 10) 的固定哈希，离线可用
SET @admin_username = 'admin';
SET @admin_hash     = '$2b$10$hVzOzuCocdCwflsxcppyw.mW6xednAX2W5ykJhKvJBDYgJX1snms.';

INSERT IGNORE INTO admin_user (username, password_hash, role, nickname, status)
VALUES (@admin_username, @admin_hash, 'admin', '超级管理员', 'active')
ON DUPLICATE KEY UPDATE
  password_hash = @admin_hash,
  role          = 'admin',
  nickname      = COALESCE(nickname, '超级管理员'),
  status        = 'active';

-- 打印结果让队友确认
SELECT id, username, role, status, nickname AS display FROM admin_user ORDER BY id;

-- 来源：backend/sql/12_product_more_seed.sql
-- ======================================================================
-- 12_product_more_seed.sql
-- 日期：2026-12-15
-- 负责人：D（数据库统一负责人）
-- 说明：
--   1. 在原有 6 个商品（id 1-6）基础上，追加 24 个西湖/杭州主题商品（id 7-30），
--      让首页推荐、商城列表、后台商品管理有足够数据用于演示与分页。
--   2. 幂等：INSERT ... ON DUPLICATE KEY UPDATE，可重复执行，不删除既有商品行。
--   3. 图片：/images/products/<slug>.webp，已随代码提交到
--      frontend/public/images/products/ 目录。
--   4. 依赖：04_product_like.sql 已创建 product 表。
--   5. 执行后需重新同步搜索索引，商品才会出现在搜索结果中：
--      在 backend 目录执行 npx tsx src/search/cli.ts reindex
-- ======================================================================


INSERT IGNORE INTO product
  (id, name, description, price, stock, category, image_url,
   like_count, favorite_count, sales, status, created_at, updated_at)
VALUES
  (7,  '西湖藕粉礼盒', '三家村传统手削藕粉 300g，冲泡即食，杭州经典伴手礼', 68.00, 260, '食品', '/images/products/lotus-root-starch.webp', 19, 7, 88, 1, '2026-12-15 10:00:00', '2026-12-15 10:00:00'),
  (8,  '三潭印月陶瓷摆件', '青瓷三潭印月景观摆件，书房桌面装饰', 158.00, 90, '文创', '/images/products/santan-moon-ornament.webp', 26, 12, 47, 1, '2026-12-15 10:00:00', '2026-12-15 10:00:00'),
  (9,  '雷峰塔黄铜书签', '黄铜镂空雷峰塔造型书签，配真丝流苏', 45.00, 480, '文创', '/images/products/leifeng-bookmark.webp', 33, 14, 215, 1, '2026-12-15 10:00:00', '2026-12-15 10:00:00'),
  (10, '西湖十景帆布袋', '加厚纯棉帆布袋，水墨西湖十景印花', 69.00, 320, '文创', '/images/products/westlake-tote-bag.webp', 41, 22, 178, 1, '2026-12-15 10:00:00', '2026-12-15 10:00:00'),
  (11, '龙井茶具套装', '一壶两杯配木托盘，附明前龙井 50g', 268.00, 60, '茶具', '/images/products/longjing-tea-set.webp', 30, 16, 52, 1, '2026-12-15 10:00:00', '2026-12-15 10:00:00'),
  (12, '苏堤春晓真丝折扇', '真丝扇面手绘苏堤春晓，竹骨十二档', 128.00, 200, '纪念品', '/images/products/sudi-fan.webp', 22, 9, 96, 1, '2026-12-15 10:00:00', '2026-12-15 10:00:00'),
  (13, '杭州桂花糖桂花酱', '满觉陇金桂熬制，240g 玻璃瓶装', 39.00, 500, '食品', '/images/products/osmanthus-jam.webp', 18, 6, 264, 1, '2026-12-15 10:00:00', '2026-12-15 10:00:00'),
  (14, '杭州丝绸长巾', '桑蚕丝双面印花长巾，墨绿莲花纹样', 298.00, 120, '服饰', '/images/products/silk-scarf.webp', 47, 25, 63, 1, '2026-12-15 10:00:00', '2026-12-15 10:00:00'),
  (15, '西湖手绘导览地图', '宣纸手绘西湖全图，可装裱收藏', 45.00, 350, '文创', '/images/products/westlake-map.webp', 29, 13, 141, 1, '2026-12-15 10:00:00', '2026-12-15 10:00:00'),
  (16, '断桥残雪冰箱贴', '珐琅工艺断桥残雪冰箱贴，杭州记忆', 25.00, 800, '纪念品', '/images/products/broken-bridge-magnet.webp', 12, 5, 388, 1, '2026-12-15 10:00:00', '2026-12-15 10:00:00'),
  (17, '灵隐祈福香囊', '传统锦缎香囊，内置桂花艾草香料', 35.00, 400, '纪念品', '/images/products/lingyin-sachet.webp', 24, 10, 176, 1, '2026-12-15 10:00:00', '2026-12-15 10:00:00'),
  (18, '龙井茶手工皂', '冷制手工茶皂两块装，温和清洁', 49.00, 300, '日用品', '/images/products/longjing-tea-soap.webp', 20, 8, 132, 1, '2026-12-15 10:00:00', '2026-12-15 10:00:00'),
  (19, '杭州定胜糕', '传统米粉定胜糕六枚装，蒸热即食', 32.00, 260, '食品', '/images/products/dingsheng-cake.webp', 16, 7, 203, 1, '2026-12-15 10:00:00', '2026-12-15 10:00:00'),
  (20, '龙井茶酥', '龙井茶香酥饼礼盒，酥脆不腻', 42.00, 340, '食品', '/images/products/longjing-cookie.webp', 21, 9, 249, 1, '2026-12-15 10:00:00', '2026-12-15 10:00:00'),
  (21, '西湖荷花青瓷杯', '手工青瓷品茗杯，浮雕荷瓣纹', 88.00, 180, '茶具', '/images/products/lotus-teacup.webp', 27, 11, 118, 1, '2026-12-15 10:00:00', '2026-12-15 10:00:00'),
  (22, '宋韵点茶套装', '建盏茶碗、竹茶筅、茶粉筛三件套', 198.00, 70, '茶具', '/images/products/song-diancha-set.webp', 34, 17, 41, 1, '2026-12-15 10:00:00', '2026-12-15 10:00:00'),
  (23, '西湖竹编收纳篮', '手工竹编带盖收纳篮，天然毛竹', 118.00, 150, '日用品', '/images/products/bamboo-basket.webp', 15, 6, 74, 1, '2026-12-15 10:00:00', '2026-12-15 10:00:00'),
  (24, '曲院风荷香薰蜡烛', '大豆蜡手作香薰，荷花清香 180g', 79.00, 220, '文创', '/images/products/lotus-candle.webp', 38, 19, 95, 1, '2026-12-15 10:00:00', '2026-12-15 10:00:00'),
  (25, '西湖油纸伞', '传统手工油纸伞，水墨荷花伞面', 168.00, 100, '纪念品', '/images/products/oil-paper-umbrella.webp', 25, 12, 68, 1, '2026-12-15 10:00:00', '2026-12-15 10:00:00'),
  (26, '明前龙井茶罐装', '明前特级龙井 125g 马口铁罐装', 268.00, 160, '特产', '/images/products/longjing-tea-can.webp', 45, 23, 87, 1, '2026-12-15 10:00:00', '2026-12-15 10:00:00'),
  (27, '杭州织锦手提包', '织锦缎面复古手提包，金属搭扣', 238.00, 80, '服饰', '/images/products/brocade-handbag.webp', 31, 15, 39, 1, '2026-12-15 10:00:00', '2026-12-15 10:00:00'),
  (28, '孤山梅花水墨小屏风', '两扇折叠小屏风，水墨梅花画面', 148.00, 110, '文创', '/images/products/plum-blossom-screen.webp', 23, 11, 46, 1, '2026-12-15 10:00:00', '2026-12-15 10:00:00'),
  (29, '西湖桂花糕', '手工桂花糕八块装，软糯清甜', 36.00, 380, '食品', '/images/products/osmanthus-cake.webp', 19, 8, 231, 1, '2026-12-15 10:00:00', '2026-12-15 10:00:00'),
  (30, '六和塔木雕摆件', '胡桃木雕刻六和塔摆件，带实木底座', 288.00, 60, '纪念品', '/images/products/liuhe-pagoda-woodcarving.webp', 28, 14, 33, 1, '2026-12-15 10:00:00', '2026-12-15 10:00:00')
ON DUPLICATE KEY UPDATE
  name           = VALUES(name),
  description    = VALUES(description),
  price          = VALUES(price),
  stock          = VALUES(stock),
  category       = VALUES(category),
  image_url      = VALUES(image_url),
  like_count     = VALUES(like_count),
  favorite_count = VALUES(favorite_count),
  sales          = VALUES(sales),
  status         = VALUES(status);

-- 来源：backend/sql/14_seckill_demo_seed.sql
-- =============================================================================
-- 14_seckill_demo_seed.sql —— 秒杀演示活动种子（成员A）
-- 作用：给任意一台开发机补一场「开箱即可见」的秒杀活动（取价格最高的在售商品 5.5 折，7 天有效）。
-- 幂等：仅当 product_seckill 表里一条活动都没有时才插入，重复执行不会产生多条。
-- 说明：后端启动时也会自动执行同样的补种逻辑（表为空才补），正常情况下无需手动执行本脚本。
-- 执行：mysql -uroot scenic_ai -e "source backend/sql/14_seckill_demo_seed.sql"
-- 提示：补出来的只是演示活动，管理员可在「管理后台 → 商品管理 → 秒杀活动」编辑或删除。
-- =============================================================================

SET @seckill_cnt := (SELECT COUNT(*) FROM product_seckill);

INSERT IGNORE INTO product_seckill (product_id, seckill_price, start_time, end_time, limit_per_user, quota, status)
SELECT p.id, ROUND(p.price * 0.55, 2), NOW(), DATE_ADD(NOW(), INTERVAL 7 DAY), 2, 50, 1
  FROM product p
 WHERE @seckill_cnt = 0
   AND p.status = 1
   AND p.price > 0
 ORDER BY p.price DESC
 LIMIT 1;

-- 来源：backend/sql/rbac.sql（t_role）
INSERT IGNORE INTO t_role (code, name, description, is_admin) VALUES
  ('admin',    '系统管理员', '拥有全部权限，校验短路', 1),
  ('operator', '景区运营',   '知识库文档维护与数据查看', 0),
  ('viewer',   '只读用户',   '仅查看数据看板与知识库', 0)
ON DUPLICATE KEY UPDATE name = VALUES(name);

-- 来源：backend/sql/rbac.sql（t_role_priv）
INSERT IGNORE INTO t_role_priv (role_id, module, method)
SELECT r.id, p.module, p.method
FROM t_role r
JOIN (
  SELECT 'operator' AS code, 'kb'        AS module, 'read'   AS method
  UNION ALL SELECT 'operator', 'kb',        'upload'
  UNION ALL SELECT 'operator', 'kb',        'delete'
  UNION ALL SELECT 'operator', 'analytics', 'view'
  UNION ALL SELECT 'viewer',   'analytics', 'view'
  UNION ALL SELECT 'viewer',   'kb',        'read'
) p ON p.code = r.code
ON DUPLICATE KEY UPDATE role_id = VALUES(role_id);

SET FOREIGN_KEY_CHECKS = 1;

-- 初始化完成。
