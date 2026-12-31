package com.eight.scenic.modules.order.controller;

import com.eight.scenic.common.api.ApiResponse;
import com.eight.scenic.common.api.ErrorCode;
import com.eight.scenic.common.api.HttpError;
import com.eight.scenic.modules.order.entity.Order;
import com.eight.scenic.modules.order.service.OrderService;
import org.springframework.web.bind.annotation.*;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * Order 路由——逐路径对齐 Express 版 routes/order.ts：
 * <pre>
 *   POST /api/v1/orders            下单（body: {productId, quantity}）
 *   GET  /api/v1/orders            我的订单（按 ownerKey 过滤）
 *   GET  /api/v1/orders/:orderNo   订单详情（校验归属）
 *   POST /api/v1/orders/:orderNo/pay     发起支付（返回收银台地址）
 *   POST /api/v1/orders/:orderNo/close   取消待支付订单
 * </pre>
 *
 * <p>本 PR 简化版：
 * <ul>
 *   <li>归属键直接用请求头 {@code X-Client-Id}（游客模式），登录用户等 JWT 接入后补 uid 维度</li>
 *   <li>支付状态只认 /api/v1/payments/mock/notify 回调，本路由没有改 paid 的接口</li>
 * </ul>
 *
 * @author 第八组（成员D · Order 模块）
 */
@RestController
@RequestMapping("/api/v1/orders")
public class OrderController {

    private final OrderService orderService;

    public OrderController(OrderService orderService) {
        this.orderService = orderService;
    }

    /** 从 X-Client-Id 头取归属键（游客模式：c:&lt;clientId&gt;） */
    private String ownerKey(String clientId) {
        String cid = clientId == null || clientId.isBlank() ? "anonymous" : clientId.trim();
        return "c:" + cid;
    }

    /** POST /api/v1/orders */
    @PostMapping
    public ApiResponse<Order> create(
            @RequestHeader(value = "X-Client-Id", required = false) String clientId,
            @RequestBody Map<String, Object> body) {
        Long productId = body.get("productId") == null ? null : Long.valueOf(body.get("productId").toString());
        Integer quantity = body.get("quantity") == null ? 1 : Integer.valueOf(body.get("quantity").toString());
        Order order = orderService.createOrder(ownerKey(clientId), productId, quantity);
        return ApiResponse.ok(order);
    }

    /** GET /api/v1/orders */
    @GetMapping
    public ApiResponse<List<Order>> list(
            @RequestHeader(value = "X-Client-Id", required = false) String clientId) {
        List<String> keys = new ArrayList<>();
        keys.add(ownerKey(clientId));
        return ApiResponse.ok(orderService.listByOwners(keys));
    }

    /** GET /api/v1/orders/:orderNo */
    @GetMapping("/{orderNo}")
    public ApiResponse<Order> detail(
            @RequestHeader(value = "X-Client-Id", required = false) String clientId,
            @PathVariable("orderNo") String orderNo) {
        Order order = mustGetOwnOrder(clientId, orderNo);
        return ApiResponse.ok(order);
    }

    /** POST /api/v1/orders/:orderNo/pay */
    @PostMapping("/{orderNo}/pay")
    public ApiResponse<Map<String, Object>> pay(
            @RequestHeader(value = "X-Client-Id", required = false) String clientId,
            @PathVariable("orderNo") String orderNo) {
        Order order = mustGetOwnOrder(clientId, orderNo);
        if ("paid".equals(order.getStatus())) {
            throw new HttpError(409, ErrorCode.INVALID_PARAM, "订单已支付");
        }
        if ("closed".equals(order.getStatus())) {
            throw new HttpError(409, ErrorCode.INVALID_PARAM, "订单已关闭");
        }
        // mock 渠道单号：mock-<orderNo>
        Map<String, Object> result = orderService.attachProviderOrderId(orderNo, "mock-" + orderNo);
        return ApiResponse.ok(result);
    }

    /** POST /api/v1/orders/:orderNo/close */
    @PostMapping("/{orderNo}/close")
    public ApiResponse<Order> close(
            @RequestHeader(value = "X-Client-Id", required = false) String clientId,
            @PathVariable("orderNo") String orderNo) {
        mustGetOwnOrder(clientId, orderNo);
        return ApiResponse.ok(orderService.closeOrder(orderNo));
    }

    /** 查订单 + 校验归属（游客模式：ownerKey 必须匹配） */
    private Order mustGetOwnOrder(String clientId, String orderNo) {
        Order order = orderService.findByOrderNo(orderNo);
        if (order == null) {
            throw new HttpError(404, ErrorCode.NOT_FOUND, "订单不存在");
        }
        if (!ownerKey(clientId).equals(order.getOwnerKey())) {
            throw new HttpError(403, ErrorCode.FORBIDDEN, "无权操作该订单");
        }
        return order;
    }
}
