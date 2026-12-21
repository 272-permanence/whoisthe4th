/**
 * @file 订单路由（成员D · mock 支付链路）
 * @author 第八组（成员D）
 * @date 2026-12-01
 * @description 前缀：/api/v1/orders
 *              - 金额一律服务端按商品现价重算，前端只传 productId + quantity
 *              - 订单归属：登录用户按 uid，游客按 X-Client-Id（前端 localStorage 生成）
 *              - 支付成功只认「回调」（/api/v1/payments/...），前端永远改不了支付状态
 */
import { Router, type NextFunction, type Request, type Response } from 'express';
import { HttpError } from '../utils/httpError.js';
import { ErrorCodeEnum } from '../constants/errorCodes.js';
import {
  OrderError,
  attachProviderOrderId,
  closeOrder,
  createOrder,
  findOrderByNo,
  listOrdersByOwner,
  type Order,
} from '../services/orderStore.js';
import { getPaymentProvider } from '../services/payment/index.js';

const router = Router();
const provider = getPaymentProvider();

/** Express 4 不自动捕获 async handler 的 throw，统一转给 app.ts 的错误中间件 */
function wrap(fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>) {
  return (req: Request, res: Response, next: NextFunction): void => {
    void fn(req, res, next).catch(next);
  };
}

/** 订单归属键：登录用户 u:<uid>；游客 c:<clientId>（同一浏览器稳定） */
function ownerKey(req: Request): string {
  if (req.user) return `u:${req.user.uid}`;
  const clientId = (req.get('x-client-id') ?? 'anonymous').slice(0, 64);
  return `c:${clientId}`;
}

/** 同浏览器游客归属键（登录后用于兼容登录前下的单） */
function guestOwnerKey(req: Request): string | null {
  const clientId = (req.get('x-client-id') ?? '').trim().slice(0, 64);
  if (!clientId || clientId === 'anonymous') return null;
  return `c:${clientId}`;
}

/** 当前请求可访问的归属键：登录账号 + 同浏览器游客订单（登录前下单/收藏在登录后可继续查看） */
function accessibleOwnerKeys(req: Request): string[] {
  const keys = [ownerKey(req)];
  if (req.user) {
    const guest = guestOwnerKey(req);
    if (guest) keys.push(guest);
  }
  return keys;
}

/** 订单领域的错误翻译成 HTTP 错误（非 HttpError 原样抛给全局错误处理） */
function rethrow(err: unknown): never {
  if (err instanceof OrderError) {
    if (err.code === 'NOT_FOUND') throw new HttpError(404, ErrorCodeEnum.NOT_FOUND, err.message);
    throw new HttpError(409, ErrorCodeEnum.INVALID_PARAM, err.message);
  }
  throw err;
}

/** 取订单并校验归属（admin 可查看/操作任意订单，其余只能操作自己的） */
async function mustGetOwnOrder(req: Request): Promise<Order> {
  const order = await findOrderByNo(String(req.params.orderNo));
  if (!order) throw new HttpError(404, ErrorCodeEnum.NOT_FOUND, '订单不存在');
  const isAdmin = req.user?.role === 'admin';
  if (!isAdmin && !accessibleOwnerKeys(req).includes(order.owner_key)) {
    throw new HttpError(403, ErrorCodeEnum.FORBIDDEN, '无权操作该订单');
  }
  return order;
}

/** 创建订单 */
router.post('/', wrap(async (req: Request, res: Response) => {
  const productId = Number((req.body as { productId?: unknown } | undefined)?.productId);
  const quantity = Number((req.body as { quantity?: unknown } | undefined)?.quantity ?? 1);
  if (!Number.isInteger(productId) || productId <= 0) {
    throw new HttpError(400, ErrorCodeEnum.INVALID_PARAM, 'productId 非法');
  }
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99) {
    throw new HttpError(400, ErrorCodeEnum.INVALID_PARAM, '购买数量需在 1-99 之间');
  }
  try {
    const order = await createOrder({ ownerKey: ownerKey(req), productId, quantity, provider: provider.name });
    res.status(201).json({ code: 0, message: '下单成功', data: order });
  } catch (err) {
    rethrow(err);
  }
}));

/** 我的订单列表 */
router.get('/', wrap(async (req: Request, res: Response) => {
  res.json({ code: 0, message: 'ok', data: await listOrdersByOwner(accessibleOwnerKeys(req)) });
}));

/** 订单详情（收银台/结果页查询，以服务端状态为准） */
router.get('/:orderNo', wrap(async (req: Request, res: Response) => {
  const order = await mustGetOwnOrder(req);
  res.json({ code: 0, message: 'ok', data: order });
}));

/** 发起支付：创建渠道支付单，返回收银台地址 */
router.post('/:orderNo/pay', (req: Request, res: Response, next) => {
  void (async () => {
    try {
      const order = await mustGetOwnOrder(req);
      if (order.status === 'paid') throw new HttpError(409, ErrorCodeEnum.INVALID_PARAM, '订单已支付');
      if (order.status === 'closed') throw new HttpError(409, ErrorCodeEnum.INVALID_PARAM, '订单已关闭');

      const payment = await provider.createPayment(order);
      await attachProviderOrderId(order.order_no, payment.providerOrderId);
      res.json({
        code: 0,
        message: 'ok',
        data: { payUrl: payment.payUrl, provider: provider.name, order: await findOrderByNo(order.order_no) },
      });
    } catch (err) {
      next(err);
    }
  })();
});

/** 取消待支付订单 */
router.post('/:orderNo/close', wrap(async (req: Request, res: Response) => {
  const order = await mustGetOwnOrder(req);
  try {
    res.json({ code: 0, message: '订单已关闭', data: await closeOrder(order.order_no) });
  } catch (err) {
    rethrow(err);
  }
}));

export default router;
