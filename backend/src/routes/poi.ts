/**
 * @file 景点 POI CRUD（成员D 代补）
 * @author 第八组（成员D）
 * @date 2026-11-03
 * @description
 *   GET    /api/v1/poi              列表（管理员带禁用项，默认只看 status=1）
 *   GET    /api/v1/poi/:id          详情
 *   POST   /api/v1/poi              新增
 *   PUT    /api/v1/poi/:id          修改
 *   DELETE /api/v1/poi/:id          软删除（status=0）
 *
 * ============================== 答辩速记（调用链） ==============================
 * 1) 用户端景点列表（成员B 的页面）：PoiList.vue loadPois() → api/poi.ts listPois()
 *      → GET /api/v1/poi/list → 本文件 GET '/list' → 转调 services/poiService.ts(B)
 *      → 走 utils/db.ts 的 getDbPool()，只查 status=1，支持 category/keyword/limit。
 * 2) 用户端景点详情（成员B 的页面）：PoiDetail.vue loadDetail() → getPoiDetail(id)
 *      → GET /api/v1/poi/:id → 本文件 GET '/:id' → executeRead（从库）查 poi。
 * 3) 后台内容管理（成员D）：ContentAdmin.vue Tab2 → api/poi.ts
 *      fetchPois(true) / createPoi / updatePoi / deletePoi
 *      → GET /api/v1/poi?all=1 / POST / PUT /:id / DELETE /:id
 *      → 写接口中间件链：requireAuth → requireRole('admin')（成员C 的 middleware/auth.ts）
 *      → executeWrite（主库）INSERT / 动态 UPDATE / 软删除 UPDATE status=0。
 *
 * ============================== 数据与边界 ====================================
 * - 涉及表：poi（backend/sql/01_schema.sql，字段 name/category/description/location/
 *   longitude/latitude/status 等）；status=1 启用、status=0 软删除（下架）。
 * - 读接口公开（不挂 requireAuth）；写接口全部仅管理员。
 * - 分类白名单 VALID_CATEGORIES = attraction/facility/landmark/food/other，非法值回退默认。
 *
 * ============================== 答辩易错点 ====================================
 * - DELETE 是软删除：UPDATE poi SET status = 0，不是物理删除（保留 row 避免破坏路线关联）。
 * - GET '/?all=1' 后端只是把 WHERE 改成 1=1（返回含禁用项），当前没有额外管理员校验。
 * - GET '/list' 是成员B 的 poiService 实现，和本文件 GET '/' 是两套查询；
 *   前台列表走 /list，后台管理与详情走本文件的 GET '/'、GET '/:id'。
 * - GET '/:id' 没有过滤 status=1，停用景点按 id 仍能查到。
 */

import { Router, type Request, type Response } from 'express';
import { createLogger } from '../common/logger.js';
import { executeRead, executeWrite } from '../analytics/db.js';
import { listPois } from '../services/poiService.js';
import { requireAuth, requireRole } from '../middleware/auth.js';

type SqlParam = string | number | boolean | Date | null;

const log = createLogger('poi');
const router = Router();

const VALID_CATEGORIES = ['attraction', 'facility', 'landmark', 'food', 'other'];

interface PoiInput {
  name: string;
  category?: string;
  description?: string;
  location?: string;
  longitude?: number | null;
  latitude?: number | null;
  status?: 0 | 1;
}

// ======================== GET / 列表 ========================

router.get('/', async (req: Request, res: Response) => {
  try {
    // showAll=true（?all=1）时后台可同时看到 status=0 的停用项；默认只返回启用的 status=1。
    // 注意：当前后端对 all=1 没有额外管理员校验，只是在 SQL 里把条件换成 1=1。
    const showAll = req.query.all === '1';
    const category = (req.query.category as string)?.trim();

    const rows = await executeRead<Array<{
      id: number; name: string; category: string; description: string | null;
      location: string | null; longitude: number | null; latitude: number | null; status: number;
    }>>(
      `SELECT id, name, category, description, location, longitude, latitude, status
       FROM poi
       WHERE ${showAll ? '1=1' : 'status = 1'}
             ${category ? 'AND category = ?' : ''}
       ORDER BY status DESC, created_at DESC
       LIMIT 200`,
      category ? [category] : []
    );
    res.json({ code: 0, message: 'ok', data: rows });
  } catch (error) {
    log.ERROR(`POI 列表异常: ${String(error)}`);
    res.status(500).json({ code: 50000, message: 'POI 列表加载失败' });
  }
});

// ======================== GET /list 景色推荐（成员B） ========================

router.get('/list', async (req: Request, res: Response) => {
  try {
    const category = typeof req.query.category === 'string' ? req.query.category.trim() : '';
    const keyword = typeof req.query.keyword === 'string' ? req.query.keyword.trim() : '';
    const limit = Number(req.query.limit);

    const data = await listPois({
      category: category || undefined,
      keyword: keyword || undefined,
      limit: Number.isFinite(limit) && limit > 0 ? limit : undefined,
    });
    res.json({ code: 0, message: 'ok', data });
  } catch (error) {
    log.ERROR(`POI 推荐列表异常: ${String(error)}`);
    res.status(500).json({ code: 50000, message: '景点列表加载失败' });
  }
});

// ======================== GET /:id 详情 ========================

router.get('/:id', async (req: Request, res: Response) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isFinite(id) || id <= 0) {
      res.status(400).json({ code: 40001, message: 'POI ID 无效' });
      return;
    }
    const [row] = await executeRead<Array<Record<string, unknown>>>(
      `SELECT * FROM poi WHERE id = ?`, [id]
    );
    if (!row) {
      res.status(404).json({ code: 40401, message: 'POI 不存在' });
      return;
    }
    res.json({ code: 0, message: 'ok', data: row });
  } catch (error) {
    log.ERROR(`POI 详情异常 id=${req.params.id}: ${String(error)}`);
    res.status(500).json({ code: 50000, message: 'POI 详情加载失败' });
  }
});

// ======================== POST / 新增 ========================

router.post('/', requireAuth, requireRole('admin'), async (req: Request, res: Response) => {
  try {
    const input = req.body as PoiInput;
    if (!input.name?.trim()) {
      res.status(400).json({ code: 40001, message: 'POI 名称必填' });
      return;
    }
    const category = input.category && VALID_CATEGORIES.includes(input.category) ? input.category : 'attraction';

    const result = await executeWrite<{ insertId: number }>(
      `INSERT INTO poi (name, category, description, location, longitude, latitude, status)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        input.name.trim(), category,
        input.description ?? null, input.location ?? null,
        input.longitude ?? null, input.latitude ?? null,
        input.status ?? 1,
      ]
    );
    res.json({ code: 0, message: 'ok', data: { id: result.insertId } });
  } catch (error) {
    log.ERROR(`POI 新增异常: ${String(error)}`);
    res.status(500).json({ code: 50000, message: 'POI 新增失败' });
  }
});

// ======================== PUT /:id 修改 ========================

router.put('/:id', requireAuth, requireRole('admin'), async (req: Request, res: Response) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isFinite(id) || id <= 0) {
      res.status(400).json({ code: 40001, message: 'POI ID 无效' });
      return;
    }
    const input = req.body as Partial<PoiInput>;
    const sets: string[] = [];
    const params: unknown[] = [];

    if (input.name !== undefined) { sets.push('name = ?'); params.push(input.name.trim()); }
    if (input.category !== undefined && VALID_CATEGORIES.includes(input.category)) { sets.push('category = ?'); params.push(input.category); }
    if (input.description !== undefined) { sets.push('description = ?'); params.push(input.description); }
    if (input.location !== undefined) { sets.push('location = ?'); params.push(input.location); }
    if (input.longitude !== undefined) { sets.push('longitude = ?'); params.push(input.longitude); }
    if (input.latitude !== undefined) { sets.push('latitude = ?'); params.push(input.latitude); }
    if (input.status !== undefined) {
      if (input.status !== 0 && input.status !== 1) {
        res.status(400).json({ code: 40001, message: 'status 必须是 0 或 1' });
        return;
      }
      sets.push('status = ?'); params.push(input.status);
    }
    if (sets.length === 0) {
      res.json({ code: 0, message: 'ok', data: { id } });
      return;
    }

    params.push(id);
    await executeWrite(`UPDATE poi SET ${sets.join(', ')} WHERE id = ?`, params as SqlParam[]);
    res.json({ code: 0, message: 'ok', data: { id } });
  } catch (error) {
    log.ERROR(`POI 修改异常 id=${req.params.id}: ${String(error)}`);
    res.status(500).json({ code: 50000, message: 'POI 修改失败' });
  }
});

// ======================== DELETE /:id 软删除 ========================

router.delete('/:id', requireAuth, requireRole('admin'), async (req: Request, res: Response) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isFinite(id) || id <= 0) {
      res.status(400).json({ code: 40001, message: 'POI ID 无效' });
      return;
    }
    // 软删除（下架）：只把 status 置 0，不物理删行。
    // 原因：该景点可能被 route_poi 引用，保留数据可不破坏路线步骤并支持恢复；
    // 用户端列表只查 status=1，所以自动看不到；后台 ?all=1 仍能看到。
    await executeWrite(`UPDATE poi SET status = 0 WHERE id = ?`, [id]);
    res.json({ code: 0, message: 'ok' });
  } catch (error) {
    log.ERROR(`POI 删除异常 id=${req.params.id}: ${String(error)}`);
    res.status(500).json({ code: 50000, message: 'POI 删除失败' });
  }
});

export default router;
