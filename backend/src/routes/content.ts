/**
 * @file CMS 内容路由（公开接口）
 * @author 第八组（成员C）
 * @date 2026-11-03
 * @change 2026-12-08 内容表迁到 MySQL（scenic_ai.content），handler 改为异步
 * @description 只提供已发布内容的公开读取：GET /:type
 *              管理端完整接口见 routes/adminContent.ts（挂在 /api/v1/admin/content）
 */
import { Router, type Response } from 'express';
import type { RowDataPacket } from 'mysql2/promise';
import { ensureAuthSchema, type ContentType } from '../services/authDb.js';
import { executeReadMaster } from '../analytics/db.js';
import { createLogger } from '../common/logger.js';

const log = createLogger('content-route');
const router = Router();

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

/** GET /api/v1/content/:type - 公开列表（仅 published=1，按 sort_order 升序） */
router.get('/:type', async (req, res: Response) => {
  const type = req.params.type as ContentType;
  if (!TYPES.includes(type)) {
    res.status(400).json({ code: 400, message: '非法的内容类型' });
    return;
  }
  try {
    await ensureAuthSchema();
    const rows = await executeReadMaster<ContentRow[]>(
      `SELECT ${CONTENT_COLUMNS} FROM content WHERE type = ? AND published = 1 ORDER BY sort_order ASC, id ASC`,
      [type]
    );
    const out = rows.map(r => {
      const extra = r.extra_json ? (() => { try { return JSON.parse(r.extra_json!); } catch { return null; } })() : null;
      return { ...r, extra };
    });
    res.json({ code: 0, message: 'ok', data: out });
  } catch (error) {
    log.ERROR(`内容列表查询异常 type=${type}: ${String(error)}`);
    res.status(500).json({ code: 50000, message: '内容加载失败' });
  }
});

export default router;
