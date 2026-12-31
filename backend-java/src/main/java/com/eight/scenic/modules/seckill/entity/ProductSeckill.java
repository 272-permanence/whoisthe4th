package com.eight.scenic.modules.seckill.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.Data;

import java.math.BigDecimal;
import java.time.LocalDateTime;

/**
 * 秒杀活动实体——对齐 backend/sql/13_seckill.sql 第 12 行 product_seckill 表。
 *
 * @author 第八组（成员D · Seckill 模块）
 */
@Data
@TableName("product_seckill")
public class ProductSeckill {

    @TableId(type = IdType.AUTO)
    private Long id;

    /** 关联 product.id */
    private Long productId;

    /** 秒杀价（必须低于商品原价） */
    private BigDecimal seckillPrice;

    private LocalDateTime startTime;

    private LocalDateTime endTime;

    /** 每人限购件数 */
    private Integer limitPerUser;

    /** 秒杀名额，0 = 不限 */
    private Integer quota;

    /** 已抢件数 */
    private Integer sold;

    /** 1 启用 / 0 停用 */
    private Integer status;

    private LocalDateTime createdAt;

    private LocalDateTime updatedAt;
}
