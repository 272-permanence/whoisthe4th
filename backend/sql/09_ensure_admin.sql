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

SET NAMES utf8mb4;

-- bcrypt('admin123', 10) 的固定哈希，离线可用
SET @admin_username = 'admin';
SET @admin_hash     = '$2b$10$hVzOzuCocdCwflsxcppyw.mW6xednAX2W5ykJhKvJBDYgJX1snms.';

INSERT INTO admin_user (username, password_hash, role, nickname, status)
VALUES (@admin_username, @admin_hash, 'admin', '超级管理员', 'active')
ON DUPLICATE KEY UPDATE
  password_hash = @admin_hash,
  role          = 'admin',
  nickname      = COALESCE(nickname, '超级管理员'),
  status        = 'active';

-- 打印结果让队友确认
SELECT id, username, role, status, nickname AS display FROM admin_user ORDER BY id;
