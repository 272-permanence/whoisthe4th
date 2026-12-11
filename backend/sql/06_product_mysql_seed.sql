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

USE `scenic_ai`;

INSERT INTO product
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
