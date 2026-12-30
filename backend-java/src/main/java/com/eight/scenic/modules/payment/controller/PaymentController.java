package com.eight.scenic.modules.payment.controller;

import com.eight.scenic.common.api.ApiResponse;
import com.eight.scenic.common.api.ErrorCode;
import com.eight.scenic.common.api.HttpError;
import com.eight.scenic.modules.order.entity.Order;
import com.eight.scenic.modules.order.service.OrderService;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

/**
 * Payment 路由——对齐 Express 版 routes/payment.ts：
 * <pre>
 *   POST /api/v1/payments/mock/notify   mock 收银台「确认支付/失败」回调
 * </pre>
 *
 * <p><b>关键设计</b>：支付状态只认这个回调（前端永远改不了支付状态）。
 * 真实接入支付宝/微信时，各自的异步通知接口也走同一个
 * {@link OrderService#markOrderPaid} 入账流程，区别只在验签。
 *
 * <p>对齐 Express 版语义：
 * <ul>
 *   <li>{@code result=success} → markOrderPaid（事务扣库存 + 改订单 paid）</li>
 *   <li>{@code result=fail}    → closeOrder（关闭待支付订单）</li>
 *   <li>重复回调：已 paid 直接返回同一订单（幂等）</li>
 * </ul>
 *
 * @author 第八组（成员D · Payment 模块）
 */
@RestController
@RequestMapping("/api/v1/payments")
public class PaymentController {

    private final OrderService orderService;

    public PaymentController(OrderService orderService) {
        this.orderService = orderService;
    }

    /**
     * POST /api/v1/payments/mock/notify
     * body: { orderNo: string, result: 'success' | 'fail' }
     */
    @PostMapping("/mock/notify")
    public ApiResponse<Order> mockNotify(@RequestBody Map<String, Object> body) {
        String orderNo = body.get("orderNo") == null ? null : String.valueOf(body.get("orderNo"));
        String result = body.get("result") == null ? null : String.valueOf(body.get("result"));

        if (orderNo == null || orderNo.isBlank()) {
            throw new HttpError(400, ErrorCode.INVALID_PARAM, "orderNo 必填");
        }
        if (!"success".equals(result) && !"fail".equals(result)) {
            throw new HttpError(400, ErrorCode.INVALID_PARAM, "result 必须是 success 或 fail");
        }

        if ("fail".equals(result)) {
            // 模拟支付失败/放弃：关闭待支付订单（已非 pending 则忽略）
            try {
                orderService.closeOrder(orderNo);
            } catch (HttpError ignored) {
                /* 已非 pending 忽略 */
            }
            return ApiResponse.ok(null);
        }

        // 成功：走事务入账（扣库存 + 改订单 paid）
        Order paid = orderService.markOrderPaid(orderNo);
        return ApiResponse.ok(paid);
    }
}
