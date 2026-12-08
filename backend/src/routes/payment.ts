/**
 * @file 支付回调路由（成员D · mock 模式专用）
 * @author 第八组（成员D）
 * @date 2026-12-01
 * @description 前缀：/api/v1/payments，仅在 PAY_PROVIDER=mock 时挂载（见 app.ts）。
 *              演示收银台的「确认支付/失败」调用 /mock/notify，模拟渠道服务器异步通知。
 *              真实接入支付宝/微信后，各自的异步通知接口也走同一 markOrderPaid 入账流程，
 *              区别只在 verifyNotify 里做官方验签。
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
