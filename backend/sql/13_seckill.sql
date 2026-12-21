-- =============================================================================
-- 13_seckill.sql —— 商品限时秒杀（成员A）
-- 说明：
--   1. 本脚本幂等（CREATE TABLE IF NOT EXISTS），可重复执行；
--      后端启动后首次访问秒杀接口也会自动建表，正常情况下无需手动执行。
--   2. 秒杀活动由「管理后台 → 商品管理 → 新增秒杀」维护，前台首页/列表/详情/结算按秒杀价展示与结算。
--      表为空时后端启动会自动补一场演示活动（见 14_seckill_demo_seed.sql），保证各成员机器开箱可见。
--   3. quota = 0 表示不限名额；sold 为已抢件数（后续接入下单扣减时同步累加）。
-- 执行：mysql -uroot scenic_ai -e "source backend/sql/13_seckill.sql"
-- =============================================================================

CREATE TABLE IF NOT EXISTS product_seckill (
  id             INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  product_id     INT UNSIGNED NOT NULL COMMENT '关联 product.id',
  seckill_price  DECIMAL(10,2) NOT NULL COMMENT '秒杀价，必须低于商品原价',
  start_time     DATETIME     NOT NULL COMMENT '秒杀开始时间',
  end_time       DATETIME     NOT NULL COMMENT '秒杀结束时间',
  limit_per_user INT UNSIGNED NOT NULL DEFAULT 1 COMMENT '每人限购件数',
  quota          INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '秒杀名额，0 = 不限',
  sold           INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '已抢件数',
  status         TINYINT      NOT NULL DEFAULT 1 COMMENT '1 启用 / 0 停用',
  created_at     TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at     DATETIME     DEFAULT NULL,
  KEY idx_seckill_product (product_id),
  KEY idx_seckill_window (start_time, end_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='商品限时秒杀活动（后台设置，前台特色商品展示）';
