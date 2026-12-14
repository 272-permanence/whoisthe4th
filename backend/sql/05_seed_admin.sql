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

SET NAMES utf8mb4;

-- admin / admin123 —— 所有人都必须能用这个账号登录后台
INSERT INTO admin_user (username, password_hash, display_name, nickname, role, status)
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
INSERT INTO admin_user (username, password_hash, display_name, nickname, role, status)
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
