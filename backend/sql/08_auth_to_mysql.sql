-- =============================================================================
-- 08_auth_to_mysql.sql
-- 文件：backend/sql/08_auth_to_mysql.sql
-- 作者：第八组（成员C）
-- 日期：2026-12-08
-- 说明：
--   成员C 的 authDb.ts 从 SQLite（whoisthe4th-auth.db）迁到 MySQL（scenic_ai）后，
--   本脚本负责把 MySQL 侧的 admin_user 表补齐到新结构，并新建 content 表。
--   1. 幂等：全部先查 information_schema 再决定是否 ALTER，可重复执行；
--   2. 不 DROP、不清库、不改动已有数据（role / status 只做类型与取值归一）；
--   3. 商品数据不在本脚本里灌，基准数据见 06_product_mysql_seed.sql；
--   4. 后端启动时 authDb.ts 也会做一遍同样的幂等补列/改类型，本脚本是「双保险」，
--      全新环境或手工初始化数据库时执行一次即可。
--   执行：mysql -h127.0.0.1 -P3307 -uroot scenic_ai < backend/sql/08_auth_to_mysql.sql
-- =============================================================================

USE `scenic_ai`;
SET NAMES utf8mb4;

-- -----------------------------------------------------------------------------
-- 1. admin_user 补齐统一认证用的外部身份列
--    nickname / email / phone / wechat_openid / sso_uid / cert_fingerprint
-- -----------------------------------------------------------------------------
SET @col_exists := (
  SELECT COUNT(*) FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'admin_user' AND column_name = 'nickname'
);
SET @alter_sql := IF(@col_exists = 0,
  'ALTER TABLE admin_user ADD COLUMN nickname VARCHAR(64) DEFAULT NULL COMMENT ''显示名称'' AFTER display_name',
  'SELECT ''admin_user.nickname 已存在，跳过'' AS msg'
);
PREPARE stmt FROM @alter_sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @col_exists := (
  SELECT COUNT(*) FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'admin_user' AND column_name = 'email'
);
SET @alter_sql := IF(@col_exists = 0,
  'ALTER TABLE admin_user ADD COLUMN email VARCHAR(128) DEFAULT NULL COMMENT ''邮箱通道''',
  'SELECT ''admin_user.email 已存在，跳过'' AS msg'
);
PREPARE stmt FROM @alter_sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @col_exists := (
  SELECT COUNT(*) FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'admin_user' AND column_name = 'phone'
);
SET @alter_sql := IF(@col_exists = 0,
  'ALTER TABLE admin_user ADD COLUMN phone VARCHAR(32) DEFAULT NULL COMMENT ''手机号通道''',
  'SELECT ''admin_user.phone 已存在，跳过'' AS msg'
);
PREPARE stmt FROM @alter_sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @col_exists := (
  SELECT COUNT(*) FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'admin_user' AND column_name = 'wechat_openid'
);
SET @alter_sql := IF(@col_exists = 0,
  'ALTER TABLE admin_user ADD COLUMN wechat_openid VARCHAR(128) DEFAULT NULL COMMENT ''微信 openid''',
  'SELECT ''admin_user.wechat_openid 已存在，跳过'' AS msg'
);
PREPARE stmt FROM @alter_sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @col_exists := (
  SELECT COUNT(*) FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'admin_user' AND column_name = 'sso_uid'
);
SET @alter_sql := IF(@col_exists = 0,
  'ALTER TABLE admin_user ADD COLUMN sso_uid VARCHAR(128) DEFAULT NULL COMMENT ''统一认证学号/工号''',
  'SELECT ''admin_user.sso_uid 已存在，跳过'' AS msg'
);
PREPARE stmt FROM @alter_sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @col_exists := (
  SELECT COUNT(*) FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'admin_user' AND column_name = 'cert_fingerprint'
);
SET @alter_sql := IF(@col_exists = 0,
  'ALTER TABLE admin_user ADD COLUMN cert_fingerprint VARCHAR(128) DEFAULT NULL COMMENT ''证书指纹''',
  'SELECT ''admin_user.cert_fingerprint 已存在，跳过'' AS msg'
);
PREPARE stmt FROM @alter_sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- -----------------------------------------------------------------------------
-- 2. 外部身份唯一索引（MySQL 的唯一索引允许多个 NULL，一个账号可绑多个通道）
-- -----------------------------------------------------------------------------
SET @idx_exists := (
  SELECT COUNT(*) FROM information_schema.statistics
  WHERE table_schema = DATABASE() AND table_name = 'admin_user' AND index_name = 'uk_admin_user_email'
);
SET @alter_sql := IF(@idx_exists = 0,
  'ALTER TABLE admin_user ADD UNIQUE KEY uk_admin_user_email (email)',
  'SELECT ''索引 uk_admin_user_email 已存在，跳过'' AS msg'
);
PREPARE stmt FROM @alter_sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @idx_exists := (
  SELECT COUNT(*) FROM information_schema.statistics
  WHERE table_schema = DATABASE() AND table_name = 'admin_user' AND index_name = 'uk_admin_user_phone'
);
SET @alter_sql := IF(@idx_exists = 0,
  'ALTER TABLE admin_user ADD UNIQUE KEY uk_admin_user_phone (phone)',
  'SELECT ''索引 uk_admin_user_phone 已存在，跳过'' AS msg'
);
PREPARE stmt FROM @alter_sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @idx_exists := (
  SELECT COUNT(*) FROM information_schema.statistics
  WHERE table_schema = DATABASE() AND table_name = 'admin_user' AND index_name = 'uk_admin_user_wechat'
);
SET @alter_sql := IF(@idx_exists = 0,
  'ALTER TABLE admin_user ADD UNIQUE KEY uk_admin_user_wechat (wechat_openid)',
  'SELECT ''索引 uk_admin_user_wechat 已存在，跳过'' AS msg'
);
PREPARE stmt FROM @alter_sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @idx_exists := (
  SELECT COUNT(*) FROM information_schema.statistics
  WHERE table_schema = DATABASE() AND table_name = 'admin_user' AND index_name = 'uk_admin_user_sso'
);
SET @alter_sql := IF(@idx_exists = 0,
  'ALTER TABLE admin_user ADD UNIQUE KEY uk_admin_user_sso (sso_uid)',
  'SELECT ''索引 uk_admin_user_sso 已存在，跳过'' AS msg'
);
PREPARE stmt FROM @alter_sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @idx_exists := (
  SELECT COUNT(*) FROM information_schema.statistics
  WHERE table_schema = DATABASE() AND table_name = 'admin_user' AND index_name = 'uk_admin_user_cert'
);
SET @alter_sql := IF(@idx_exists = 0,
  'ALTER TABLE admin_user ADD UNIQUE KEY uk_admin_user_cert (cert_fingerprint)',
  'SELECT ''索引 uk_admin_user_cert 已存在，跳过'' AS msg'
);
PREPARE stmt FROM @alter_sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- -----------------------------------------------------------------------------
-- 3. role / status 类型统一
--    role  ：enum('admin','operator') → VARCHAR(20) DEFAULT 'user'（代码会写 user / operator / admin）
--    status：tinyint(1)               → VARCHAR(20) DEFAULT 'active'（代码判断 status = 'disabled'）
-- -----------------------------------------------------------------------------
SET @col_type := (
  SELECT DATA_TYPE FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'admin_user' AND column_name = 'role'
);
SET @alter_sql := IF(@col_type <> 'varchar',
  'ALTER TABLE admin_user MODIFY COLUMN role VARCHAR(20) NOT NULL DEFAULT ''user'' COMMENT ''角色：admin / operator / user''',
  'SELECT ''admin_user.role 已是 VARCHAR，跳过'' AS msg'
);
PREPARE stmt FROM @alter_sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @col_type := (
  SELECT DATA_TYPE FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'admin_user' AND column_name = 'status'
);
SET @alter_sql := IF(@col_type <> 'varchar',
  'ALTER TABLE admin_user MODIFY COLUMN status VARCHAR(20) NOT NULL DEFAULT ''active'' COMMENT ''账号状态：active / disabled''',
  'SELECT ''admin_user.status 已是 VARCHAR，跳过'' AS msg'
);
PREPARE stmt FROM @alter_sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- 历史 1/0 归一成 active/disabled（幂等：已是文本值的不会被改动）
UPDATE admin_user
   SET status = CASE
     WHEN status IN ('1') THEN 'active'
     WHEN status IN ('0') THEN 'disabled'
     WHEN status IS NULL OR status = '' THEN 'active'
     ELSE status
   END;

-- 老库用 display_name 存显示名，回填到 nickname（幂等，不覆盖已有 nickname）
UPDATE admin_user
   SET nickname = display_name
 WHERE (nickname IS NULL OR nickname = '') AND display_name IS NOT NULL AND display_name <> '';

-- -----------------------------------------------------------------------------
-- 4. content 表（MySQL 侧原本没有，等价迁移自 SQLite 版 DDL）
--    封面图 / 轮播 / 景点介绍 / 路线说明 / 公告 / 关于我们，均由 content 路由读写
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS content (
  id         BIGINT       NOT NULL AUTO_INCREMENT                COMMENT '自增主键',
  type       VARCHAR(32)  NOT NULL                               COMMENT '内容类型：carousel / scenic / route / announcement / about',
  title      VARCHAR(255) NOT NULL                               COMMENT '标题',
  subtitle   VARCHAR(255) DEFAULT NULL                           COMMENT '副标题',
  content    MEDIUMTEXT   DEFAULT NULL                           COMMENT '正文',
  image_url  VARCHAR(500) DEFAULT NULL                           COMMENT '图片地址',
  extra_json MEDIUMTEXT   DEFAULT NULL                           COMMENT '扩展字段（JSON 文本）',
  sort_order INT          NOT NULL DEFAULT 0                     COMMENT '同类型内排序，越小越靠前',
  published  TINYINT      NOT NULL DEFAULT 1                     COMMENT '是否发布：1 发布 0 下线',
  created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP     COMMENT '创建时间',
  updated_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP
             ON UPDATE CURRENT_TIMESTAMP                         COMMENT '更新时间',
  PRIMARY KEY (id),
  INDEX idx_content_type (type),
  INDEX idx_content_published (published)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='CMS 内容（成员C）';

-- -----------------------------------------------------------------------------
-- 5. 执行结果自检（可选）
-- -----------------------------------------------------------------------------
-- SELECT column_name, column_type FROM information_schema.columns
--   WHERE table_schema = 'scenic_ai' AND table_name = 'admin_user' ORDER BY ordinal_position;
-- SELECT COUNT(*) FROM scenic_ai.content;
