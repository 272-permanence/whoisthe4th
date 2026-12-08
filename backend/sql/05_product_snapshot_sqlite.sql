-- 05_product_snapshot_sqlite.sql
-- 本机 SQLite 商品快照：与当前首页、商城、后台商品管理使用的数据库一致。
-- 使用方式：在 backend 目录执行 node scripts/sync-products.mjs
-- 注意：会清空本机 product / product_like 数据，再写入这份快照。

BEGIN IMMEDIATE;

DELETE FROM product_like;
DELETE FROM product;

INSERT INTO product (
  id, name, description, price, stock, category, image_url,
  created_at, updated_at, like_count, favorite_count, sales, status
) VALUES
  (1, '西湖龙井茶叶礼盒', '特级明前龙井 100g 礼盒装，适合伴手礼', 388.00, 200, '特产', '/images/products/longjing-tea.png', '2026-12-07 11:21:27', '2026-12-07 11:21:27', 42, 18, 76, 1),
  (2, '王星记扇子', '杭州老字号王星记真丝手绘折扇', 128.00, 500, '纪念品', '/images/products/wangxingji-fan.png', '2026-12-07 11:21:27', '2026-12-07 11:21:27', 23, 11, 132, 1),
  (3, '西湖绸伞', '杭州特色丝绸伞，西湖十景图案', 218.00, 150, '纪念品', '/images/products/silk-umbrella.png', '2026-12-07 11:21:27', '2026-12-07 11:21:27', 31, 15, 58, 1),
  (4, '张小泉剪刀套装', '百年老字号张小泉家用剪刀四件套', 99.00, 800, '日用品', '/images/products/scissors-set.png', '2026-12-07 11:21:27', '2026-12-07 11:21:27', 17, 6, 201, 1),
  (5, '龙井茶糕', '龙井绿茶风味传统糕点，伴手礼首选', 58.00, 299, '食品', '/images/products/tea-cake.png', '2026-12-07 11:21:27', '2026-12-07 11:21:27', 28, 9, 156, 1),
  (6, '西湖十景明信片', '手绘版西湖十景明信片套装 10张', 38.00, 1000, '文创', '/images/products/postcards.png', '2026-12-07 11:21:27', '2026-12-07 11:21:27', 15, 4, 312, 1);

DELETE FROM sqlite_sequence WHERE name IN ('product', 'product_like');
INSERT INTO sqlite_sequence (name, seq) VALUES ('product', 6), ('product_like', 0);

COMMIT;
