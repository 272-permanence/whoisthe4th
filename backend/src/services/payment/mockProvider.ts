/**
 * @file 模拟支付提供方（成员D · mock 支付链路）
 * @author 第八组（成员D）
 * @date 2026-12-01
 * @description 演示环境使用：收银台是前端站内页面 /pay/:orderNo，"确认支付"按钮
 *              调用 /api/v1/payments/mock/notify 模拟渠道服务器的异步通知。
 *              除回调来源不同外，订单入账流程与真实支付完全一致（markOrderPaid 幂等）。
 *
 * ============================== 答辩速记（provider 抽象） ==============================
 * 接口定义在 provider.ts（PaymentProvider）：createPayment / queryPayment / verifyNotify / refund。
 * index.ts 按 config.pay.provider（环境变量 PAY_PROVIDER，默认 mock）从 registry 选实现；
 * 业务路由 routes/order.ts、payment.ts 只依赖接口，不感知具体渠道。
 * mock 实现四个方法：
 *   createPayment(order) → 返回站内收银台 payUrl `/pay/${order_no}` 和模拟渠道单号 MOCK-xxx
 *   queryPayment(order)  → 直接返回本地订单状态
 *   verifyNotify(payload)→ mock 只校验报文结构（orderNo 存在、result 是否为 success）；真实渠道必须验签
 *   refund(order)        → mock 无资金流，空实现
 * 【答辩点】新增真实渠道（支付宝/微信）：新建一个实现 PaymentProvider 的文件 →
 *   在 services/payment/index.ts 的 registry 注册 → 改 PAY_PROVIDER 环境变量即可，业务代码零改动。
 *   真实渠道的异步通知要验签后再调用同一个 markOrderPaid 入账事务。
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
