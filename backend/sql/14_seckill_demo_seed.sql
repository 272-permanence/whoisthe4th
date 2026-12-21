-- =============================================================================
-- 14_seckill_demo_seed.sql —— 秒杀演示活动种子（成员A）
-- 作用：给任意一台开发机补一场「开箱即可见」的秒杀活动（取价格最高的在售商品 5.5 折，7 天有效）。
-- 幂等：仅当 product_seckill 表里一条活动都没有时才插入，重复执行不会产生多条。
-- 说明：后端启动时也会自动执行同样的补种逻辑（表为空才补），正常情况下无需手动执行本脚本。
-- 执行：mysql -uroot scenic_ai -e "source backend/sql/14_seckill_demo_seed.sql"
-- 提示：补出来的只是演示活动，管理员可在「管理后台 → 商品管理 → 秒杀活动」编辑或删除。
-- =============================================================================

SET @seckill_cnt := (SELECT COUNT(*) FROM product_seckill);

INSERT INTO product_seckill (product_id, seckill_price, start_time, end_time, limit_per_user, quota, status)
SELECT p.id, ROUND(p.price * 0.55, 2), NOW(), DATE_ADD(NOW(), INTERVAL 7 DAY), 2, 50, 1
  FROM product p
 WHERE @seckill_cnt = 0
   AND p.status = 1
   AND p.price > 0
 ORDER BY p.price DESC
 LIMIT 1;
