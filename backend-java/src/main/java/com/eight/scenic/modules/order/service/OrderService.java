package com.eight.scenic.modules.order.service;

import com.eight.scenic.common.api.HttpError;
import com.eight.scenic.common.api.ErrorCode;
import com.eight.scenic.modules.order.entity.Order;
import com.eight.scenic.modules.order.mapper.OrderMapper;
import com.eight.scenic.modules.order.mapper.ProductStockMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ThreadLocalRandom;

/**
 * 订单 Service——核心调用链：
 *
 * <pre>
 * 创建订单（createOrder）：
 *   1) 读商品快照（product.id/name/image/price/stock/status）
 *   2) 校验上架 + 库存充足
 *   3) 计算金额（普通价；秒杀价后续接 SeckillService 时替换）
 *   4) INSERT orders（status=pending）
 *
 * 支付成功入账（markOrderPaid）——【关键：@Transactional 回滚】：
 *   ① 查订单；已 paid 直接返回（幂等）
 *   ② 条件 UPDATE product 扣库存（stock>=quantity 才扣）
 *      影响行数 0 → 抛异常回滚（库存不足）
 *   ③ 条件 UPDATE orders SET status=paid WHERE status=pending
 *      影响行数 0 → 抛异常回滚（订单已关闭）
 * </pre>
 *
 * <p>对齐 Express 版 orderStore.ts 的事务语义：
 * 「库存扣减 + 订单状态变更」必须在同一个 MySQL 事务里，
 * 否则中途崩溃会出现「扣了库存但订单还是 pending」的脏状态。
 *
 * @author 第八组（成员D · Order 模块）
 */
@Service
public class OrderService {

    private static final Logger log = LoggerFactory.getLogger(OrderService.class);

    private final OrderMapper orderMapper;
    private final ProductStockMapper productStockMapper;

    public OrderService(OrderMapper orderMapper, ProductStockMapper productStockMapper) {
        this.orderMapper = orderMapper;
        this.productStockMapper = productStockMapper;
    }

    /** 生成订单号：WS + yyyyMMddHHmmss + 6 位随机数（对齐 Express 版 genOrderNo） */
    private String genOrderNo() {
        String ts = LocalDateTime.now().format(DateTimeFormatter.ofPattern("yyyyMMddHHmmss"));
        int rand = ThreadLocalRandom.current().nextInt(1_000_000);
        return String.format("WS%s%06d", ts, rand);
    }

    /**
     * 创建订单（对齐 Express 版 createOrder）。
     * <p>金额永远由服务端按商品现价重算，前端只传 productId + quantity。
     */
    public Order createOrder(String ownerKey, Long productId, Integer quantity) {
        if (productId == null || productId <= 0) {
            throw new HttpError(400, ErrorCode.INVALID_PARAM, "productId 非法");
        }
        if (quantity == null || quantity < 1 || quantity > 99) {
            throw new HttpError(400, ErrorCode.INVALID_PARAM, "购买数量需在 1-99 之间");
        }

        Map<String, Object> product = productStockMapper.findProductSnapshot(productId);
        if (product == null) {
            throw new HttpError(409, ErrorCode.INVALID_PARAM, "商品不存在或已下架");
        }
        // MySQL 返回的数值类型可能是 Long/Integer/Short，统一用 Number 取
        int status = ((Number) product.get("status")).intValue();
        if (status == 0) {
            throw new HttpError(409, ErrorCode.INVALID_PARAM, "商品不存在或已下架");
        }
        int stock = ((Number) product.get("stock")).intValue();
        if (stock < quantity) {
            throw new HttpError(409, ErrorCode.INVALID_PARAM, "库存不足");
        }

        // 金额服务端重算（秒杀价后续接 SeckillService 时替换）
        BigDecimal unitPrice = new BigDecimal(product.get("price").toString());
        BigDecimal amount = unitPrice.multiply(BigDecimal.valueOf(quantity));

        Order order = new Order();
        order.setOrderNo(genOrderNo());
        order.setOwnerKey(ownerKey);
        order.setProductId(productId);
        order.setProductName((String) product.get("name"));
        order.setProductImage((String) product.get("imageUrl"));
        order.setUnitPrice(unitPrice);
        order.setQuantity(quantity);
        order.setAmount(amount);
        order.setStatus("pending");
        order.setProvider("mock");
        orderMapper.insert(order);

        log.info("订单创建 {}：{} x {} = {}（{}）",
                order.getOrderNo(), order.getProductName(), quantity, amount, ownerKey);
        return order;
    }

    /** 我的订单列表 */
    public List<Order> listByOwners(List<String> ownerKeys) {
        return orderMapper.listByOwnerKeys(ownerKeys);
    }

    /** 按订单号查（含权限校验由 controller 做） */
    public Order findByOrderNo(String orderNo) {
        return orderMapper.findByOrderNo(orderNo);
    }

    /** 发起支付：记录渠道单号，返回收银台地址（mock 模式本地链接） */
    public Map<String, Object> attachProviderOrderId(String orderNo, String providerOrderId) {
        int updated = orderMapper.attachProviderOrderId(orderNo, providerOrderId);
        if (updated == 0) {
            throw new HttpError(404, ErrorCode.NOT_FOUND, "订单不存在");
        }
        Order order = orderMapper.findByOrderNo(orderNo);
        return Map.of(
                "payUrl", "/mock-cashier/" + orderNo,
                "provider", "mock",
                "order", order
        );
    }

    /** 关闭待支付订单 */
    public Order closeOrder(String orderNo) {
        int updated = orderMapper.closeIfPending(orderNo);
        if (updated == 0) {
            throw new HttpError(409, ErrorCode.INVALID_PARAM, "订单已支付或已关闭");
        }
        return orderMapper.findByOrderNo(orderNo);
    }

    /**
     * 支付成功入账（mock 回调调用）——【关键：@Transactional】。
     *
     * <p>事务边界：扣库存 + 改订单状态在同一个事务里，任何一步失败都回滚。
     * 对齐 Express 版 markOrderPaid 的语义：
     * 「重复回调幂等（已 paid 直接返回）、库存不足关单、订单已关拒绝入账」。
     */
    @Transactional(rollbackFor = Exception.class)
    public Order markOrderPaid(String orderNo) {
        Order order = orderMapper.findByOrderNo(orderNo);
        if (order == null) {
            throw new HttpError(404, ErrorCode.NOT_FOUND, "订单不存在");
        }
        // 幂等：重复回调不重复扣库存
        if ("paid".equals(order.getStatus())) {
            log.info("重复回调忽略：{} 已 paid", orderNo);
            return order;
        }
        if ("closed".equals(order.getStatus())) {
            throw new HttpError(409, ErrorCode.INVALID_PARAM, "订单已关闭");
        }

        // ① 条件扣库存：stock >= quantity 才扣，影响行数 0 表示库存不足
        int deducted = productStockMapper.deductStockIfEnough(order.getProductId(), order.getQuantity());
        if (deducted == 0) {
            // 库存不足：把订单关掉（不再抛出，让外层能正常返回关闭结果）
            orderMapper.closeIfPending(orderNo);
            throw new HttpError(409, ErrorCode.INVALID_PARAM, "库存不足，订单已自动关闭");
        }

        // ② 条件改订单状态：仅 pending 可转 paid
        int marked = orderMapper.markPaidIfPending(orderNo);
        if (marked == 0) {
            // 并发：别的回调/请求已经把订单改了状态 → 回滚库存扣减
            throw new HttpError(409, ErrorCode.INVALID_PARAM, "订单状态已变更，入账失败");
        }

        Order paid = orderMapper.findByOrderNo(orderNo);
        log.info("订单入账成功：{} 扣库存 {} x {}，订单转 paid", orderNo, order.getProductId(), order.getQuantity());
        return paid;
    }
}
