/**
 * @file 模拟支付提供方（成员D · mock 支付链路）
 * @author 第八组（成员D）
 * @date 2026-12-01
 * @description 演示环境使用：收银台是前端站内页面 /pay/:orderNo，"确认支付"按钮
 *              调用 /api/v1/payments/mock/notify 模拟渠道服务器的异步通知。
 *              除回调来源不同外，订单入账流程与真实支付完全一致（markOrderPaid 幂等）。
 */
import type { PaymentProvider } from './provider.js';

export const mockProvider: PaymentProvider = {
  name: 'mock',
  displayName: '模拟支付（演示环境）',

  async createPayment(order) {
    return {
      // 站内收银台路由；真实实现这里换成渠道返回的支付链接/二维码
      payUrl: `/pay/${order.order_no}`,
      providerOrderId: `MOCK-${order.order_no}`,
    };
  },

  async queryPayment(order) {
    // mock 的渠道状态就是本地订单状态
    return order.status;
  },

  verifyNotify(payload) {
    // 真实实现这里必须验签；mock 只校验报文结构
    const body = payload as { orderNo?: unknown; result?: unknown } | null;
    if (!body || typeof body.orderNo !== 'string' || body.orderNo === '') {
      return { ok: false, reason: '缺少 orderNo' };
    }
    return { ok: true, orderNo: body.orderNo, paid: body.result === 'success' };
  },

  async refund(_order) {
    // mock 无资金流，退款直接视为成功
  },
};
