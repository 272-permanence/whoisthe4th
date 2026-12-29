/**
 * @file 支付回调路由（成员D · mock 模式专用）
 * @author 第八组（成员D）
 * @date 2026-12-01
 * @description 前缀：/api/v1/payments，仅在 PAY_PROVIDER=mock 时挂载（见 app.ts）。
 *              演示收银台的「确认支付/失败」调用 /mock/notify，模拟渠道服务器异步通知。
 *              真实接入支付宝/微信后，各自的异步通知接口也走同一 markOrderPaid 入账流程，
 *              区别只在 verifyNotify 里做官方验签。
 *
 * ============================== 答辩速记（回调入账调用链） ==============================
 * 1) 前端 MockCashier.vue confirmPay() → mockNotifyPaid(orderNo)
 *      → POST /api/v1/payments/mock/notify，body { orderNo, result:'success' }。
 * 2) app.ts 只在 getPaymentProvider().name==='mock' && NODE_ENV!=='production' 时挂载
 *    /api/v1/payments（L228-L230），生产环境不暴露 mock 回调，防伪造入账。
 * 3) 本文件 POST /mock/notify：
 *      → getPaymentProvider().verifyNotify(...) 验签/校验通知内容（mockProvider.verifyNotify）
 *      → 调 orderStore.markOrderPaid(orderNo, providerOrderId) 入账：
 *        在一个 MySQL 事务里：
 *          ① 查订单；已是 paid 直接返回（幂等，不重复扣库存）
 *          ② 条件 UPDATE product SET stock=stock-?, sales=sales+? WHERE id=? AND stock>=?
 *             影响行数 0 表示库存不足 → 关单/reject
 *          ③ 条件 UPDATE orders SET status='paid', paid_at=NOW() WHERE order_no=? AND status='pending'
 *        提交后再异步调成员A seckillStore.addSeckillSold（秒杀销量回写，失败不影响入账）。
 * 4) 返回 { code:0, data:order } → 前端跳 /pay-result/:orderNo，PayResult 轮询查单确认状态。
 * 【为什么支付状态只认回调】订单路由没有把 pending 改成 paid 的接口；前端只能触发模拟回调，
 *   真实场景下只有渠道服务器能发通知，服务端验签后才改单。
 * 【幂等】重复回调：markOrderPaid 查到已 paid 直接返回同一订单，不会重复加销量扣库存。
 */
import { Router, type Request, type Response } from 'express';
import { HttpError } from '../utils/httpError.js';
import { ErrorCodeEnum } from '../constants/errorCodes.js';
import { getPaymentProvider } from '../services/payment/index.js';
import { closeOrder, markOrderPaid } from '../services/orderStore.js';

const router = Router();
const provider = getPaymentProvider();

router.post('/mock/notify', async (req: Request, res: Response, next) => {
  try {
    const check = provider.verifyNotify(req.body);
    if (!check.ok) {
      throw new HttpError(400, ErrorCodeEnum.INVALID_PARAM, `回调校验失败: ${check.reason}`);
    }

    if (!check.paid) {
      // 模拟支付失败/放弃：关闭待支付订单（已非 pending 则忽略）
      try {
        await closeOrder(check.orderNo);
      } catch {
        /* ignore */
      }
      res.json({ code: 0, message: '已关闭', data: null });
      return;
    }

    // 与真实渠道回调一致的入账流程（幂等：重复通知不重复扣库存）
    const result = await markOrderPaid(check.orderNo, null);
    if (!result.ok) {
      if (result.reason === 'OUT_OF_STOCK') {
        throw new HttpError(409, ErrorCodeEnum.INVALID_PARAM, '库存不足，订单已自动关闭');
      }
      if (result.reason === 'CLOSED') {
        throw new HttpError(409, ErrorCodeEnum.INVALID_PARAM, '订单已关闭');
      }
      throw new HttpError(404, ErrorCodeEnum.NOT_FOUND, '订单不存在');
    }
    res.json({ code: 0, message: 'ok', data: result.order });
  } catch (err) {
    next(err);
  }
});

export default router;
