/**
 * @file 失物招领 CRUD 路由（成员D）
 * @author 第八组（成员D）
 * @date 2026-10-27
 * @description 列表（多条件筛选）、详情、创建、更新、改状态、删除
 *
 * ============================== 答辩速记（调用链） ==============================
 * 1) 列表：LostFoundList.vue loadList() → api/index.ts getLostFoundList()
 *          → axios(request.ts) → GET /api/v1/lost-found
 *          → 全局中间件 traceId(D) → authMiddleware(C，可选解析 req.user)
 *          → operationLog(B，响应结束后异步记日志) → 本文件 router.get('/')
 *          → 动态 WHERE + 参数绑定 → executeSql(=从库 executeRead)
 *          → COUNT(*) 取 total + SELECT ... ORDER BY created_at DESC LIMIT ? OFFSET ?
 *          → { code:0, data:{ list, pagination } } → 前端列表渲染 / 上拉加载
 * 2) 发布：LostFoundPublish.vue onSubmit() → api/index.ts createLostFound()
 *          → POST /api/v1/lost-found → 本文件 router.post('/')
 *          → INSERT（主库 executeWrite）→ 按 insertId 回读 → 返回新记录
 * 3) 详情：LostFoundDetail.vue loadDetail() → getLostFoundById(id) → GET /:id → 从库查询
 * 4) 改状态：LostFoundList.vue markResolved() → updateLostFoundStatus()
 *          → PATCH /:id/status → requireAuth(强制登录) → assertOwnerOrAdmin → UPDATE 主库
 * 5) 删除：LostFoundList.vue doDelete() → deleteLostFound()
 *          → DELETE /:id → requireAuth → assertOwnerOrAdmin → DELETE 主库（物理删除）
 *
 * ============================== 权限与边界 ====================================
 * - 读/发布接口公开；修改/改状态/删除必须登录，且只允许发布者本人或 admin。
 * - 归属校验在 assertOwnerOrAdmin()；前端 LostFoundList.canManage() 用同一口径控制按钮显隐。
 * - 发布人 user_id 只从 req.user.uid 取，绝不采信请求体传入的 user_id。
 * - 涉及表：lost_found（见 lostFound/db.ts 的 initTables，含 BEFORE UPDATE 触发器）。
 *
 * ============================== 答辩易错点 ====================================
 * - DELETE 是物理删除，不是软删除（景点/路线才是 status=0 软删除）。
 * - POST '/' 后端没有挂 requireAuth（允许游客发布、user_id 置空）；移动端发布页会先引导登录。
 * - POST 成功后的回读用的是 executeSql（从库）；只有 PUT 用了 executeReadAfterWrite（强制主库）。
 * - mine=1 时未登录直接返回 401，而不是空列表，方便前端清登录态并提示重新登录。
 */

import { Router, type Request, type Response } from 'express';
import mysql from 'mysql2/promise';
import { ErrorCodeEnum } from '../common/errorCodes.js';
import { createLogger } from '../common/logger.js';
import { executeSql, executeWrite, executeReadAfterWrite } from '../lostFound/db.js';
import { requireAuth } from '../middleware/auth.js';

const log = createLogger('lostfound');
const router = Router();
const DEFAULT_PAGE_SIZE = 10;
const MAX_PAGE_SIZE = 50;

// ======================== 类型声明 ========================

export interface LostFoundInput {
  type: 'lost' | 'found';
  category?: string;
  title: string;
  description?: string;
  location?: string;
  image_url?: string;
  contact?: string;
  publisher_name?: string;
  user_id?: string;
}

/**
 * 校验当前用户是否有权修改/删除该记录：发布者本人或管理员。
 * 返回 false 时已写入响应（404 记录不存在 / 403 无权操作）。
 */
async function assertOwnerOrAdmin(req: Request, res: Response, id: number): Promise<boolean> {
  const [row] = await executeSql<mysql.RowDataPacket[]>(
    'SELECT user_id FROM lost_found WHERE id = ?',
    [id]
  );
  if (!row) {
    res.status(404).json({ code: ErrorCodeEnum.NOT_FOUND, message: '记录不存在' });
    return false;
  }
  const isOwner = row.user_id !== null && row.user_id !== undefined && String(row.user_id) === String(req.user!.uid);
  if (!isOwner && req.user!.role !== 'admin') {
    res.status(403).json({ code: ErrorCodeEnum.FORBIDDEN, message: '无权操作他人发布的记录' });
    return false;
  }
  return true;
}

// ======================== POST / 创建 ========================

router.post('/', async (req: Request, res: Response) => {
  const input = req.body as LostFoundInput;

  // 基础校验
  if (!input.title || !input.title.trim()) {
    res.status(400).json({ code: ErrorCodeEnum.INVALID_PARAM, message: '标题不能为空' });
    return;
  }
  if (!input.type || !['lost', 'found'].includes(input.type)) {
    res.status(400).json({ code: ErrorCodeEnum.INVALID_PARAM, message: 'type 必须为 lost 或 found' });
    return;
  }

  try {
    const result = await executeWrite<{ insertId: number }>(
      `INSERT INTO lost_found
        (type, category, title, description, location, image_url, contact, publisher_name, user_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        input.type,
        input.category || 'other',
        input.title.trim(),
        input.description ?? null,
        input.location ?? null,
        input.image_url ?? null,
        input.contact ?? null,
        input.publisher_name ?? null,
        // 发布人只认登录态，绝不采信请求体里的 user_id；未登录发布置 null
        req.user ? String(req.user.uid) : null,
      ]
    );

    // 按自增主键把刚插入的记录读回来返回给前端。
    // 注意：executeSql 在 lostFound/db.ts 里是 executeRead 的别名 → 走从库；
    // 若本地配了真实主从且存在复制延迟，这里理论上可能读到旧数据（PUT 才强制读主库）。
    const rows = await executeSql<mysql.RowDataPacket[]>(
      'SELECT * FROM lost_found WHERE id = ?',
      [result.insertId]
    );

    // 统一响应 envelope：code=0 表示成功，axios 响应拦截器会把 data 解包后返回给页面
    res.json({
      code: 0,
      message: 'ok',
      data: rows[0],
    });
  } catch (error) {
    log.ERROR(`创建失物招领失败: ${String(error)}`);
    res.status(500).json({ code: ErrorCodeEnum.INTERNAL_ERROR, message: '服务器内部错误' });
  }
});

// ======================== GET / 列表（多条件筛选） ========================

router.get('/', async (req: Request, res: Response) => {
  try {
    const { type, category, status, keyword, page, size, mine } = req.query as {
      type?: string; category?: string; status?: string; keyword?: string;
      page?: string; size?: string; mine?: string;
    };

    const pageNum = Math.max(1, Number(page) || 1);
    const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, Number(size) || DEFAULT_PAGE_SIZE));

    // 动态拼 WHERE
    const conditions: string[] = [];
    const params: (string | number)[] = [];

    if (type && ['lost', 'found'].includes(type)) {
      conditions.push('type = ?');
      params.push(type);
    }
    if (category && category !== '') {
      conditions.push('category = ?');
      params.push(category);
    }
    if (status && ['open', 'resolved', 'expired'].includes(status)) {
      conditions.push('status = ?');
      params.push(status);
    }
    if (keyword && keyword.trim()) {
      conditions.push('(title LIKE ? OR description LIKE ? OR location LIKE ?)');
      const kw = `%${keyword.trim()}%`;
      params.push(kw, kw, kw);
    }
    // 「我的发布」：必须带有效登录态，按 uid 过滤；token 无效返回 401 让前端清态并提示重登
    if (mine === '1') {
      if (!req.user) {
        res.status(401).json({
          code: ErrorCodeEnum.UNAUTHORIZED,
          message: '登录已过期，请重新登录后查看我的发布',
        });
        return;
      }
      conditions.push('user_id = ?');
      params.push(String(req.user.uid));
    }

    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const offset = (pageNum - 1) * pageSize;

    // 1) 总数
    const [countRow] = await executeSql<mysql.RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM lost_found ${whereSql}`,
      params
    );
    const total = Number((countRow as mysql.RowDataPacket).total);

    // 2) 分页数据
    const rows = await executeSql<mysql.RowDataPacket[]>(
      `SELECT * FROM lost_found ${whereSql} ORDER BY created_at DESC LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    res.json({
      code: 0,
      message: 'ok',
      data: {
        list: rows,
        pagination: { page: pageNum, size: pageSize, total, totalPages: Math.ceil(total / pageSize) },
      },
    });
  } catch (error) {
    log.ERROR(`查询失物招领列表失败: ${String(error)}`);
    res.status(500).json({ code: ErrorCodeEnum.INTERNAL_ERROR, message: '服务器内部错误' });
  }
});

// ======================== GET /:id 详情 ========================

router.get('/:id', async (req: Request, res: Response) => {
  try {
    const id = Number(req.params.id);
    if (!id || id < 1) {
      res.status(400).json({ code: ErrorCodeEnum.INVALID_PARAM, message: 'id 非法' });
      return;
    }
    const rows = await executeSql<mysql.RowDataPacket[]>(
      'SELECT * FROM lost_found WHERE id = ?',
      [id]
    );
    if (!rows.length) {
      res.status(404).json({ code: ErrorCodeEnum.NOT_FOUND, message: '记录不存在' });
      return;
    }
    res.json({ code: 0, message: 'ok', data: rows[0] });
  } catch (error) {
    log.ERROR(`查询失物招领详情失败: ${String(error)}`);
    res.status(500).json({ code: ErrorCodeEnum.INTERNAL_ERROR, message: '服务器内部错误' });
  }
});

// ======================== PUT /:id 更新 ========================

router.put('/:id', requireAuth, async (req: Request, res: Response) => {
  try {
    const id = Number(req.params.id);
    if (!id || id < 1) {
      res.status(400).json({ code: ErrorCodeEnum.INVALID_PARAM, message: 'id 非法' });
      return;
    }

    if (!(await assertOwnerOrAdmin(req, res, id))) return;

    const input = req.body as Partial<LostFoundInput>;
    const fields: string[] = [];
    const params: unknown[] = [];

    const allowedFields: Record<string, (v: unknown) => boolean> = {
      type: (v) => ['lost', 'found'].includes(String(v)),
      category: () => true,
      title: (v) => typeof v === 'string' && v.trim() !== '',
      description: () => true,
      location: () => true,
      image_url: () => true,
      contact: () => true,
      publisher_name: () => true,
    };

    for (const [field, validator] of Object.entries(allowedFields)) {
      if (input[field as keyof LostFoundInput] !== undefined && validator(input[field as keyof LostFoundInput])) {
        fields.push(`${field} = ?`);
        params.push(input[field as keyof LostFoundInput]);
      }
    }

    if (fields.length === 0) {
      res.status(400).json({ code: ErrorCodeEnum.INVALID_PARAM, message: '没有可更新的字段' });
      return;
    }

    params.push(id);
    await executeWrite(
      `UPDATE lost_found SET ${fields.join(', ')} WHERE id = ?`,
      params as (string | number | boolean | null | Date)[]
    );

    // UPDATE 之后立刻要查回更新结果 —— 强制读主库，避免主从复制延迟导致读旧数据
    const [updated] = await executeReadAfterWrite<mysql.RowDataPacket[]>(
      'SELECT * FROM lost_found WHERE id = ?',
      [id]
    );
    res.json({ code: 0, message: 'ok', data: updated });
  } catch (error) {
    log.ERROR(`更新失物招领失败: ${String(error)}`);
    res.status(500).json({ code: ErrorCodeEnum.INTERNAL_ERROR, message: '服务器内部错误' });
  }
});

// ======================== PATCH /:id/status 改状态 ========================

router.patch('/:id/status', requireAuth, async (req: Request, res: Response) => {
  try {
    const id = Number(req.params.id);
    const { status } = req.body || {};
    if (!id || !['open', 'resolved', 'expired'].includes(String(status))) {
      res.status(400).json({ code: ErrorCodeEnum.INVALID_PARAM, message: '参数非法' });
      return;
    }
    if (!(await assertOwnerOrAdmin(req, res, id))) return;
    const result = await executeWrite<{ affectedRows: number }>(
      'UPDATE lost_found SET status = ? WHERE id = ?',
      [status, id]
    );
    if (!result.affectedRows) {
      res.status(404).json({ code: ErrorCodeEnum.NOT_FOUND, message: '记录不存在' });
      return;
    }
    res.json({ code: 0, message: 'ok', data: { id, status } });
  } catch (error) {
    log.ERROR(`更新状态失败: ${String(error)}`);
    res.status(500).json({ code: ErrorCodeEnum.INTERNAL_ERROR, message: '服务器内部错误' });
  }
});

// ======================== DELETE /:id 删除 ========================

router.delete('/:id', requireAuth, async (req: Request, res: Response) => {
  try {
    const id = Number(req.params.id);
    if (!id || id < 1) {
      res.status(400).json({ code: ErrorCodeEnum.INVALID_PARAM, message: 'id 非法' });
      return;
    }
    if (!(await assertOwnerOrAdmin(req, res, id))) return;
    const result = await executeWrite<{ affectedRows: number }>(
      'DELETE FROM lost_found WHERE id = ?',
      [id]
    );
    if (!result.affectedRows) {
      res.status(404).json({ code: ErrorCodeEnum.NOT_FOUND, message: '记录不存在' });
      return;
    }
    res.json({ code: 0, message: 'ok', data: { id } });
  } catch (error) {
    log.ERROR(`删除失物招领失败: ${String(error)}`);
    res.status(500).json({ code: ErrorCodeEnum.INTERNAL_ERROR, message: '服务器内部错误' });
  }
});

export default router;
