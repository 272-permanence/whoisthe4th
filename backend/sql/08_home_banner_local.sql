-- ======================================================================
-- 08_home_banner_local.sql
-- 日期：2026-12-08
-- 负责人：D（首页与前端地基）
-- 说明：
--   1. 首页轮播图指向 /uploads/home/banner-1~3.jpg，图片由后端静态目录
--      backend/uploads/home/ 提供（已随仓库提交，克隆后即有图）。
--   2. 早期数据库里这三条配置存在，但 backend/uploads 目录从未入库，导致
--      所有人首页轮播 404、看不到图片；本脚本用于把配置写成可用的标准值。
--   3. 幂等：可重复执行。
-- ======================================================================

USE `scenic_ai`;

UPDATE digital_human_config
SET config_value = '[{"id":1,"title":"欢迎来到西湖景区 AI 导览","image":"/uploads/home/banner-1.jpg","color":"linear-gradient(135deg, #526F61, #8AA094)"},{"id":2,"title":"智慧导览 · 沉浸式体验","image":"/uploads/home/banner-2.jpg","color":"linear-gradient(135deg, #4E8A68, #9DC8AF)"},{"id":3,"title":"语音交互 · 数字人陪伴","image":"/uploads/home/banner-3.jpg","color":"linear-gradient(135deg, #C28C43, #E8C58C)"}]'
WHERE config_key = 'home_banners';

INSERT IGNORE INTO digital_human_config (config_key, config_value, description)
VALUES ('home_banners', '[{"id":1,"title":"欢迎来到西湖景区 AI 导览","image":"/uploads/home/banner-1.jpg","color":"linear-gradient(135deg, #526F61, #8AA094)"},{"id":2,"title":"智慧导览 · 沉浸式体验","image":"/uploads/home/banner-2.jpg","color":"linear-gradient(135deg, #4E8A68, #9DC8AF)"},{"id":3,"title":"语音交互 · 数字人陪伴","image":"/uploads/home/banner-3.jpg","color":"linear-gradient(135deg, #C28C43, #E8C58C)"}]', '首页轮播图（JSON 数组）');
