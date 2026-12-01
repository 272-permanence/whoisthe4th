/**
 * @file 支付提供方抽象接口（成员D · mock 支付链路）
 * @author 第八组（成员D）
 * @date 2026-12-01
 * @description 订单业务只依赖本接口，不感知具体渠道。当前只有 mock 实现；
 *              接入真实渠道时新增实现并在 index.ts 注册，业务代码零改动：
 *
 *              支付宝（个人可用沙箱，无需营业执照）：
 *                1. open.alipay.com 创建沙箱应用，拿到 APPID / 应用私钥 / 支付宝公钥
 *                2. createPayment → alipay.trade.page.pay 返回的表单跳转地址
 *                3. verifyNotify → 用支付宝公钥验签官方异步通知（trade_status=TRADE_SUCCESS）
 *                4. index.ts 注册后 PAY_PROVIDER=alipay 切换
 *
 *              微信支付（需营业执照注册商户号，个人不可用）：
 *                createPayment → Native 下单拿 code_url 生成二维码，
 *                verifyNotify → 解密回调报文并用 APIv3 密钥验签。
 *
 *              上方两种真实实现与 mock 走同一个 markOrderPaid 入账流程（幂等）。
 */
import type { Order, OrderStatus } from '../orderStore.js';

export interface CreatePaymentResult {
  /** 收银台地址：站内路由（mock）或渠道支付链接（真实实现） */
  payUrl: string;
  /** 渠道侧订单号 */
  providerOrderId: string;
}

export type NotifyCheckResult =
  | { ok: true; orderNo: string; paid: boolean }
  | { ok: false; reason: string };

export interface PaymentProvider {
  readonly name: string;
  readonly displayName: string;
  /** 发起支付：创建渠道单并返回收银台地址 */
  createPayment(order: Order): Promise<CreatePaymentResult>;
  /** 主动查单（对账/兜底轮询用） */
  queryPayment(order: Order): Promise<OrderStatus>;
  /** 校验异步回调并解析订单号；真实实现必须在此验签 */
  verifyNotify(payload: unknown): NotifyCheckResult;
  /** 退款（预留）：真实实现调用渠道退款接口 */
  refund(order: Order): Promise<void>;
}
