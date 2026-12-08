-- ============================================================================
-- 景区导览 AI 数字人 - 管理员账号 seed
-- 第八组  2026-12-01
--
-- 说明：
--   1. 演示用第二个管理员账号（用于展示「多个管理员共享同一客服会话」）
--   2. 密码以 bcrypt 哈希存储（明文 wy123456 不落库）
--   3. 幂等：重复执行只会刷新密码/角色/状态，不会报主键冲突
--   4. 后端启动时会把本表缺少的账号同步到登录认证库（src/services/authService.ts），
--      执行本脚本后重启后端即可用 wy / wy123456 登录 /login
--
-- 执行方式：
--   mysql -h127.0.0.1 -P3306 -uroot scenic_ai < backend/sql/05_seed_admin.sql
-- ============================================================================

SET NAMES utf8mb4;

INSERT INTO admin_user (username, password_hash, display_name, role, status)
VALUES (
  'wy',
  '$2b$10$xpt84WCB/GbgC51VwRNc5ezlJMcpZ6qrBtv6/uyUA.P5NaO7yc5Be',
  '王迎',
  'admin',
  1
)
ON DUPLICATE KEY UPDATE
  password_hash = VALUES(password_hash),
  display_name  = VALUES(display_name),
  role          = VALUES(role),
  status        = VALUES(status);
