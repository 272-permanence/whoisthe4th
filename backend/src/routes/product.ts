/**
 * @file 商品管理 CRUD 路由
 * @author 第八组（成员C）
 * @date 2026-11-03
 * @change 2026-12-08 商品存储迁到 MySQL，handler 改为异步；ES 双写 + Outbox 逻辑保持不变
 * @description 前缀：/api/v1/products，所有写操作需要 admin 权限
 */
import { Router, type Request, type Response } from 'express';
import { requireRole } from '../middleware/auth.js';
import {
  listProducts,
  findProductById,
  createProduct,
  updateProduct,
  deleteProduct,
  type ProductInput
} from '../services/authDb.js';
import { createLogger } from '../common/logger.js';
import { ErrorCodeEnum } from '../constants/errorCodes.js';
// 搜索同步：业务写库 → Outbox → ES（双写 + 增量补偿）
import { enqueueChange } from '../search/outbox.js';
import { productToDoc } from '../search/searchService.js';
import { pushProductNow, removeProductNow } from '../search/sync.js';

const log = createLogger('product-route');
const router = Router();

/** 公开：商品列表（可选 category 过滤） */
router.get('/', async (req: Request, res: Response) => {
  try {
    const category = typeof req.query.category === 'string' ? req.query.category : undefined;
    res.json({ code: 0, message: 'ok', data: await listProducts(category) });
  } catch (error) {
    log.ERROR(`商品列表查询异常: ${String(error)}`);
    res.status(500).json({ code: ErrorCodeEnum.INTERNAL_ERROR, message: '商品列表加载失败' });
  }
});

/** 公开：商品详情 */
router.get('/:id', async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id) || id <= 0) {
    res.status(400).json({ code: ErrorCodeEnum.INVALID_PARAM, message: 'id 非法' });
    return;
  }
  try {
    const product = await findProductById(id);
    if (!product) {
      res.status(404).json({ code: 404, message: '商品不存在' });
      return;
    }
    res.json({ code: 0, message: 'ok', data: product });
  } catch (error) {
    log.ERROR(`商品详情查询异常 id=${id}: ${String(error)}`);
    res.status(500).json({ code: ErrorCodeEnum.INTERNAL_ERROR, message: '商品详情加载失败' });
  }
});

/** 创建商品（需要 admin） */
router.post('/', requireRole('admin'), async (req: Request, res: Response) => {
  const body = (req.body ?? {}) as ProductInput;
  if (!body.name || body.price === undefined || body.stock === undefined) {
    res.status(400).json({ code: ErrorCodeEnum.INVALID_PARAM, message: 'name / price / stock 必填' });
    return;
  }
  if (body.price < 0 || body.stock < 0) {
    res.status(400).json({ code: ErrorCodeEnum.INVALID_PARAM, message: 'price / stock 不能为负' });
    return;
  }
  try {
    const id = await createProduct({
      name: body.name,
      description: body.description,
      price: body.price,
      stock: body.stock,
      category: body.category,
      imageUrl: body.imageUrl
    });
    // 商品先落库，再双写 ES + 登记变更（失败不影响商品创建，worker 会补偿）
    const created = await findProductById(id);
    if (created) {
      const doc = productToDoc(created);
      await enqueueChange('product', id, 'upsert', doc);
      void pushProductNow(doc);
    }
    res.status(201).json({ code: 0, message: '创建成功', data: { id } });
  } catch (error) {
    log.ERROR(`商品创建异常: ${String(error)}`);
    res.status(500).json({ code: ErrorCodeEnum.INTERNAL_ERROR, message: '商品创建失败' });
  }
});

/** 更新商品（需要 admin） */
router.put('/:id', requireRole('admin'), async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id) || id <= 0) {
    res.status(400).json({ code: ErrorCodeEnum.INVALID_PARAM, message: 'id 非法' });
    return;
  }
  const body = (req.body ?? {}) as Partial<ProductInput>;
  // 价格 / 库存合法性：拒绝负数、NaN、非整数库存，避免脏数据进库和前端展示异常
  if (body.price !== undefined) {
    const price = Number(body.price);
    if (!Number.isFinite(price) || price < 0 || price > 1_000_000) {
      res.status(400).json({ code: ErrorCodeEnum.INVALID_PARAM, message: '价格必须为 0-1000000 之间的数字' });
      return;
    }
  }
  if (body.stock !== undefined) {
    const stock = Number(body.stock);
    if (!Number.isInteger(stock) || stock < 0 || stock > 10_000_000) {
      res.status(400).json({ code: ErrorCodeEnum.INVALID_PARAM, message: '库存必须为 0-10000000 之间的整数' });
      return;
    }
  }
  try {
    const changed = await updateProduct(id, body);
    if (changed === 0) {
      res.status(404).json({ code: 404, message: '商品不存在' });
      return;
    }
    const updated = await findProductById(id);
    if (updated) {
      const doc = productToDoc(updated);
      await enqueueChange('product', id, 'upsert', doc);
      void pushProductNow(doc);
    }
    res.json({ code: 0, message: '更新成功' });
  } catch (error) {
    log.ERROR(`商品更新异常 id=${id}: ${String(error)}`);
    res.status(500).json({ code: ErrorCodeEnum.INTERNAL_ERROR, message: '商品更新失败' });
  }
});

/** 删除商品（需要 admin） */
router.delete('/:id', requireRole('admin'), async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id) || id <= 0) {
    res.status(400).json({ code: ErrorCodeEnum.INVALID_PARAM, message: 'id 非法' });
    return;
  }
  try {
    const changed = await deleteProduct(id);
    if (changed === 0) {
      res.status(404).json({ code: 404, message: '商品不存在' });
      return;
    }
    await enqueueChange('product', id, 'delete', null);
    void removeProductNow(id);
    res.json({ code: 0, message: '删除成功' });
  } catch (error) {
    log.ERROR(`商品删除异常 id=${id}: ${String(error)}`);
    res.status(500).json({ code: ErrorCodeEnum.INTERNAL_ERROR, message: '商品删除失败' });
  }
});

export default router;
