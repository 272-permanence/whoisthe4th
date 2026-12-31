package com.eight.scenic.modules.order.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.Data;

import java.math.BigDecimal;
import java.time.LocalDateTime;

/**
 * 订单实体——对齐 Express 版 orderStore.ts 第 86-106 行 orders 表。
 *
 * <p>状态机：pending → paid / closed（只能通过回调 markOrderPaid 转 paid）。
 *
 * @author 第八组（成员D · Order 模块）
 */
@Data
@TableName("orders")
public class Order {

    @TableId(type = IdType.AUTO)
    private Long id;

    /** 订单号 WS+时间戳+6 位随机数 */
    private String orderNo;

    /** 归属键：登录用户 u:&lt;uid&gt;；游客 c:&lt;clientId&gt; */
    private String ownerKey;

    private Long productId;

    /** 下单时的商品名快照 */
    private String productName;

    private String productImage;

    /** 下单时的单价快照（普通价或秒杀价） */
    private BigDecimal unitPrice;

    private Integer quantity;

    /** 服务端重算金额 = unitPrice × quantity */
    private BigDecimal amount;

    /** pending / paid / closed */
    private String status;

    /** mock / alipay / wechat */
    private String provider;

    /** 渠道支付单号 */
    private String providerOrderId;

    private LocalDateTime createdAt;

    private LocalDateTime paidAt;

    private LocalDateTime closedAt;
}
