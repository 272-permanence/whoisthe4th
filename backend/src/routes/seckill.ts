/**
 * @file 商品秒杀路由
 * @author 第八组（成员A）
 * @date 2026-12-20
 * @description 前缀：/api/v1/seckill
 *              - GET  /          公开：当前展示中的秒杀（首页「特色商品」顶部大卡用）
 *              - GET  /admin     后台：全部秒杀活动列表
 *              - POST /          后台：新增秒杀（选择现有商品，或先建商品再挂秒杀）
 *              - PUT  /:id       后台：修改秒杀价 / 时间 / 限购 / 名额 / 启停
 *              - DELETE /:id     后台：删除秒杀活动
 */
import { Router, type Request, type Response } from 'express';
import { requireRole } from '../middleware/auth.js';
import { createLogger } from '../common/logger.js';
import { ErrorCodeEnum } from '../constants/errorCodes.js';
import { findProductById } from '../services/authDb.js';
import {
  createSeckill,
  deleteSeckill,
  findSeckillById,
  listActiveSeckills,
  listSeckills,
  updateSeckill,
  type SeckillInput
} from '../services/seckillStore.js';

const log = createLogger('seckill-route');
const router = Router();

/** 时间字符串归一为 MySQL DATETIME 可接受格式 */
function normalizeTime(value: string): string {
  return value.replace('T', ' ').slice(0, 19);
}

/**
 * 校验秒杀时间窗
 * @returns 错误提示，合法时返回 null
 */
function checkWindow(startTime: string, endTime: string): string | null {
  const start = new Date(normalizeTime(startTime).replace(' ', 'T')).getTime();
  const end = new Date(normalizeTime(endTime).replace(' ', 'T')).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end)) return '时间格式不正确';
  if (end <= start) return '结束时间必须晚于开始时间';
  return null;
}

/**
 * 校验秒杀价必须低于商品现价
 * @returns 错误提示，合法时返回 null
 */
async function checkPrice(productId: number, seckillPrice: number): Promise<string | null> {
  const product = await findProductById(productId);
  if (!product) return '商品不存在';
  if (product.status === 0) return '商品已下架，无法设置秒杀';
  if (!(seckillPrice > 0)) return '秒杀价必须大于 0';
  if (seckillPrice >= product.price) return '秒杀价必须低于商品原价';
  return null;
}

/** 公开：当前全部生效中的秒杀（首页/列表页置顶展示） */
router.get('/', async (_req: Request, res: Response) => {
  try {
    res.json({ code: 0, message: 'ok', data: await listActiveSeckills() });
  } catch (error) {
    log.ERROR(`秒杀查询异常: ${String(error)}`);
    res.status(500).json({ code: ErrorCodeEnum.INTERNAL_ERROR, message: '秒杀信息加载失败' });
  }
});

/** 后台：全部活动 */
router.get('/admin', requireRole('admin'), async (_req: Request, res: Response) => {
  try {
    res.json({ code: 0, message: 'ok', data: await listSeckills() });
  } catch (error) {
    log.ERROR(`秒杀列表查询异常: ${String(error)}`);
    res.status(500).json({ code: ErrorCodeEnum.INTERNAL_ERROR, message: '秒杀列表加载失败' });
  }
});

/** 后台：新增秒杀 */
router.post('/', requireRole('admin'), async (req: Request, res: Response) => {
  const body = (req.body ?? {}) as Partial<SeckillInput> & { productId?: number | string };
  const productId = Number(body.productId);
  const seckillPrice = Number(body.seckillPrice);
  const startTime = typeof body.startTime === 'string' ? body.startTime : '';
  const endTime = typeof body.endTime === 'string' ? body.endTime : '';
  const limitPerUser = body.limitPerUser === undefined ? 1 : Number(body.limitPerUser);
  const quota = body.quota === undefined ? 0 : Number(body.quota);

  if (!Number.isInteger(productId) || productId <= 0) {
    res.status(400).json({ code: ErrorCodeEnum.INVALID_PARAM, message: '请选择要秒杀的商品' });
    return;
  }
  if (!startTime || !endTime) {
    res.status(400).json({ code: ErrorCodeEnum.INVALID_PARAM, message: '请设置秒杀开始与结束时间' });
    return;
  }
  const windowError = checkWindow(startTime, endTime);
  if (windowError) {
    res.status(400).json({ code: ErrorCodeEnum.INVALID_PARAM, message: windowError });
    return;
  }
  if (!Number.isInteger(limitPerUser) || limitPerUser < 1) {
    res.status(400).json({ code: ErrorCodeEnum.INVALID_PARAM, message: '每人限购至少 1 件' });
    return;
  }
  if (!Number.isInteger(quota) || quota < 0) {
    res.status(400).json({ code: ErrorCodeEnum.INVALID_PARAM, message: '秒杀名额不能为负' });
    return;
  }

  try {
    const priceError = await checkPrice(productId, seckillPrice);
    if (priceError) {
      res.status(400).json({ code: ErrorCodeEnum.INVALID_PARAM, message: priceError });
      return;
    }
    const id = await createSeckill({
      productId,
      seckillPrice,
      startTime,
      endTime,
      limitPerUser,
      quota,
      status: 1
    });
    res.status(201).json({ code: 0, message: '秒杀活动创建成功', data: await findSeckillById(id) });
  } catch (error) {
    log.ERROR(`秒杀创建异常: ${String(error)}`);
    res.status(500).json({ code: ErrorCodeEnum.INTERNAL_ERROR, message: '秒杀活动创建失败' });
  }
});

/** 后台：修改秒杀 */
router.put('/:id', requireRole('admin'), async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ code: ErrorCodeEnum.INVALID_PARAM, message: 'id 非法' });
    return;
  }
  const body = (req.body ?? {}) as Partial<SeckillInput>;
  try {
    const current = await findSeckillById(id);
    if (!current) {
      res.status(404).json({ code: 404, message: '秒杀活动不存在' });
      return;
    }

    const nextProductId = body.productId === undefined ? current.productId : Number(body.productId);
    const nextPrice = body.seckillPrice === undefined ? current.seckillPrice : Number(body.seckillPrice);
    const nextStart = body.startTime ?? current.startTime;
    const nextEnd = body.endTime ?? current.endTime;

    if (!Number.isInteger(nextProductId) || nextProductId <= 0) {
      res.status(400).json({ code: ErrorCodeEnum.INVALID_PARAM, message: '商品 id 非法' });
      return;
    }
    const windowError = checkWindow(nextStart, nextEnd);
    if (windowError) {
      res.status(400).json({ code: ErrorCodeEnum.INVALID_PARAM, message: windowError });
      return;
    }
    if (body.limitPerUser !== undefined && (!Number.isInteger(Number(body.limitPerUser)) || Number(body.limitPerUser) < 1)) {
      res.status(400).json({ code: ErrorCodeEnum.INVALID_PARAM, message: '每人限购至少 1 件' });
      return;
    }
    if (body.quota !== undefined && (!Number.isInteger(Number(body.quota)) || Number(body.quota) < 0)) {
      res.status(400).json({ code: ErrorCodeEnum.INVALID_PARAM, message: '秒杀名额不能为负' });
      return;
    }
    const priceError = await checkPrice(nextProductId, nextPrice);
    if (priceError) {
      res.status(400).json({ code: ErrorCodeEnum.INVALID_PARAM, message: priceError });
      return;
    }

    await updateSeckill(id, {
      productId: nextProductId,
      seckillPrice: nextPrice,
      startTime: nextStart,
      endTime: nextEnd,
      limitPerUser: body.limitPerUser === undefined ? undefined : Number(body.limitPerUser),
      quota: body.quota === undefined ? undefined : Number(body.quota),
      status: body.status === undefined ? undefined : Number(body.status)
    });
    res.json({ code: 0, message: '秒杀活动已更新', data: await findSeckillById(id) });
  } catch (error) {
    log.ERROR(`秒杀更新异常 id=${id}: ${String(error)}`);
    res.status(500).json({ code: ErrorCodeEnum.INTERNAL_ERROR, message: '秒杀活动更新失败' });
  }
});

/** 后台：删除秒杀 */
router.delete('/:id', requireRole('admin'), async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ code: ErrorCodeEnum.INVALID_PARAM, message: 'id 非法' });
    return;
  }
  try {
    const changed = await deleteSeckill(id);
    if (changed === 0) {
      res.status(404).json({ code: 404, message: '秒杀活动不存在' });
      return;
    }
    res.json({ code: 0, message: '秒杀活动已删除' });
  } catch (error) {
    log.ERROR(`秒杀删除异常 id=${id}: ${String(error)}`);
    res.status(500).json({ code: ErrorCodeEnum.INTERNAL_ERROR, message: '秒杀活动删除失败' });
  }
});

export default router;
