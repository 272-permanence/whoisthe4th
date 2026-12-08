/**
 * @file CMS 内容管理路由（admin 专属，挂在 /api/v1/admin/content）
 * @author 第八组（成员C）
 * @date 2026-11-03
 * @change 2026-12-08 内容表迁到 MySQL（scenic_ai.content），handler 改为异步
 */
import { Router, type NextFunction, type Request, type Response } from 'express';
import type { RowDataPacket, ResultSetHeader } from 'mysql2/promise';
import { ensureAuthSchema, type ContentType } from '../services/authDb.js';
import { executeReadMaster, executeWrite, type SqlParam } from '../analytics/db.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { HttpError } from '../utils/httpError.js';
import { ErrorCodeEnum } from '../constants/errorCodes.js';

const router = Router();
router.use(requireAuth, requireRole('admin'));

/** Express 4 不自动捕获 async handler 的 throw，统一转给 app.ts 的错误中间件 */
function wrap(fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>) {
  return (req: Request, res: Response, next: NextFunction): void => {
    void fn(req, res, next).catch(next);
  };
}

interface ContentRow extends RowDataPacket {
  id: number; type: string; title: string; subtitle: string | null;
  content: string | null; image_url: string | null; extra_json: string | null;
  sort_order: number; published: number; created_at: string; updated_at: string;
}

const TYPES: ContentType[] = ['carousel', 'scenic', 'route', 'announcement', 'about'];

/** 时间统一格式化成 YYYY-MM-DD HH:mm:ss 字符串，保持与迁移前（SQLite 文本时间）一致 */
const CONTENT_COLUMNS = `id, type, title, subtitle, content, image_url, extra_json, sort_order, published,
  DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s') AS created_at,
  DATE_FORMAT(updated_at, '%Y-%m-%d %H:%i:%s') AS updated_at`;

/** GET / - 全量列表（含未发布，可按 type 过滤） */
router.get('/', wrap(async (req, res) => {
  const type = req.query.type as string | undefined;
  await ensureAuthSchema();
  const rows = type && TYPES.includes(type as ContentType)
    ? await executeReadMaster<ContentRow[]>(
        `SELECT ${CONTENT_COLUMNS} FROM content WHERE type = ? ORDER BY published DESC, sort_order ASC, id DESC`,
        [type]
      )
    : await executeReadMaster<ContentRow[]>(
        `SELECT ${CONTENT_COLUMNS} FROM content ORDER BY type ASC, published DESC, sort_order ASC, id DESC`
      );
  res.json({ code: 0, message: 'ok', data: rows });
}));

/** POST / - 新建 */
router.post('/', wrap(async (req: Request, res: Response) => {
  const { type, title, subtitle, content, image_url, extra_json, sort_order, published } = req.body ?? {};
  if (!type || !title) throw new HttpError(400, ErrorCodeEnum.INVALID_PARAM, 'type / title 必填');
  if (!TYPES.includes(type as ContentType)) throw new HttpError(400, ErrorCodeEnum.INVALID_PARAM, '非法的内容类型');
  await ensureAuthSchema();
  const result = await executeWrite<ResultSetHeader>(`
    INSERT INTO content (type, title, subtitle, content, image_url, extra_json, sort_order, published)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `, [
    String(type), String(title),
    subtitle ? String(subtitle) : null,
    content !== undefined ? String(content) : null,
    image_url ? String(image_url) : null,
    extra_json !== undefined ? JSON.stringify(extra_json) : null,
    Number(sort_order ?? 0),
    published !== undefined ? (published ? 1 : 0) : 1
  ]);
  const rows = await executeReadMaster<ContentRow[]>(`SELECT ${CONTENT_COLUMNS} FROM content WHERE id = ?`, [result.insertId]);
  res.status(201).json({ code: 0, message: 'ok', data: rows[0] });
}));

/** PUT /:id - 更新 */
router.put('/:id', wrap(async (req, res) => {
  const id = Number(req.params.id);
  await ensureAuthSchema();
  const existing = await executeReadMaster<RowDataPacket[]>('SELECT id FROM content WHERE id = ? LIMIT 1', [id]);
  if (existing.length === 0) throw new HttpError(404, ErrorCodeEnum.INVALID_PARAM, '内容不存在');
  const fields = ['type', 'title', 'subtitle', 'content', 'image_url', 'extra_json', 'sort_order', 'published'];
  const sets: string[] = [];
  const vals: SqlParam[] = [];
  const body = req.body ?? {};
  for (const f of fields) {
    if (body[f] === undefined) continue;
    if (f === 'published') { sets.push('published = ?'); vals.push(body[f] ? 1 : 0); }
    else if (f === 'sort_order') { sets.push('sort_order = ?'); vals.push(Number(body[f])); }
    else if (f === 'extra_json') { sets.push('extra_json = ?'); vals.push(body[f] !== null ? JSON.stringify(body[f]) : null); }
    else { sets.push(`${f} = ?`); vals.push(body[f] ?? null); }
  }
  if (sets.length > 0) {
    sets.push('updated_at = CURRENT_TIMESTAMP');
    vals.push(id);
    await executeWrite(`UPDATE content SET ${sets.join(', ')} WHERE id = ?`, vals);
  }
  const rows = await executeReadMaster<ContentRow[]>(`SELECT ${CONTENT_COLUMNS} FROM content WHERE id = ?`, [id]);
  res.json({ code: 0, message: 'ok', data: rows[0] });
}));

/** DELETE /:id - 软删除（置 published=0） */
router.delete('/:id', wrap(async (req, res) => {
  await ensureAuthSchema();
  const r = await executeWrite<ResultSetHeader>(
    'UPDATE content SET published = 0, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
    [Number(req.params.id)]
  );
  if (r.affectedRows === 0) throw new HttpError(404, ErrorCodeEnum.INVALID_PARAM, '内容不存在');
  res.json({ code: 0, message: 'ok', data: null });
}));

/** POST /:id/publish - 切换上下架 */
router.post('/:id/publish', wrap(async (req, res) => {
  const id = Number(req.params.id);
  await ensureAuthSchema();
  const rows = await executeReadMaster<RowDataPacket[]>('SELECT published FROM content WHERE id = ? LIMIT 1', [id]);
  const existing = rows[0] as { published: number } | undefined;
  if (!existing) throw new HttpError(404, ErrorCodeEnum.INVALID_PARAM, '内容不存在');
  const next = existing.published ? 0 : 1;
  await executeWrite('UPDATE content SET published = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [next, id]);
  res.json({ code: 0, message: 'ok', data: { id, published: !!next } });
}));

export default router;
