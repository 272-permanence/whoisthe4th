/**
 * @file 搜索路由
 * @author 第八组（成员C）
 * @description 前缀：/api/v1/search
 *              - GET  /                全文/语义/纠错检索（?q=&mode=&category=&page=&size=）
 *              - GET  /suggest         搜索联想
 *              - GET  /deep            千万级深分页（?from=4100000&size=10&mode=from|after）
 *              - GET  /health          索引与同步状态
 *              - POST /admin/reindex   全量重建业务索引（admin）
 *              - POST /admin/seed      灌千万级测试数据（admin，后台执行）
 */

import { Router, type Request, type Response } from 'express';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { seedStatus, startSeedInBackground } from './bigData.js';
import { ES_ENABLED, ES_INDEX, ES_BIG_INDEX, ES_POI_INDEX, ES_LOST_INDEX, esHealth, type EsError } from './esClient.js';
import { ensureIndices, ensureResultWindow } from './schema.js';
import { deepPage, fuzzySearch, fullTextSearch, indexStats, semanticSearch, smartSearch, suggest } from './searchService.js';
import { fullReindex, startSyncWorker, syncPendingChanges, syncStatus } from './sync.js';

const router = Router();

/** 统一错误响应 */
function fail(res: Response, error: unknown): void {
  const status = (error as EsError)?.status;
  res.status(status === 404 ? 404 : 500).json({
    code: 500,
    message: error instanceof Error ? error.message : String(error)
  });
}

/** ES 未启用时的提示 */
function requireEs(res: Response): boolean {
  if (ES_ENABLED) return true;
  res.status(503).json({ code: 503, message: 'ES 未启用：请在 backend/.env 设置 ES_ENABLED=true 并启动 Elasticsearch' });
  return false;
}

/** 全文 / 语义 / 纠错检索 */
router.get('/', async (req: Request, res: Response) => {
  if (!requireEs(res)) return;
  const q = typeof req.query.q === 'string' ? req.query.q : '';
  if (!q.trim()) {
    res.status(400).json({ code: 400, message: '缺少查询词 q' });
    return;
  }
  // 默认 smart：一次请求内自动纠错 + 语义扩展 + 模糊匹配，前端无需暴露模式选择
  const modeRaw = String(req.query.mode || 'smart');
  const mode = ['smart', 'fulltext', 'semantic', 'fuzzy'].includes(modeRaw) ? modeRaw : 'smart';
  const category = typeof req.query.category === 'string' && req.query.category ? req.query.category : undefined;
  const kind = ['product', 'poi', 'lost'].includes(String(req.query.kind)) ? String(req.query.kind) : undefined;
  const page = Number(req.query.page || 1);
  const size = Number(req.query.size || 10);
  try {
    const params = { q, category, page, size, kind };
    const data =
      mode === 'fulltext'
        ? await fullTextSearch(params)
        : mode === 'semantic'
          ? await semanticSearch(params)
          : mode === 'fuzzy'
            ? await fuzzySearch(params)
            : await smartSearch(params);
    res.json({ code: 0, message: 'ok', data });
  } catch (error) {
    fail(res, error);
  }
});

/** 搜索联想 */
router.get('/suggest', async (req: Request, res: Response) => {
  if (!requireEs(res)) return;
  const q = typeof req.query.q === 'string' ? req.query.q : '';
  // limit 必须夹紧，避免透传超大 size 直接打 ES
  const rawLimit = Number(req.query.limit || 8);
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.trunc(rawLimit), 1), 20) : 8;
  const kind = ['product', 'poi', 'lost'].includes(String(req.query.kind)) ? String(req.query.kind) : undefined;
  if (!q.trim()) {
    res.json({ code: 0, message: 'ok', data: [] });
    return;
  }
  try {
    res.json({ code: 0, message: 'ok', data: await suggest(q, limit, kind) });
  } catch (error) {
    fail(res, error);
  }
});

/** 千万级深分页 */
router.get('/deep', async (req: Request, res: Response) => {
  if (!requireEs(res)) return;
  const from = Number(req.query.from || 4100000);
  const rawSize = Number(req.query.size || 10);
  // size 夹紧，配合路由级限流避免深分页被当作 DoS 放大器
  const size = Number.isFinite(rawSize) ? Math.min(Math.max(Math.trunc(rawSize), 1), 50) : 10;
  const mode = req.query.mode === 'after' ? 'after' : 'from';
  if (!Number.isFinite(from) || from < 0) {
    res.status(400).json({ code: 400, message: 'from 参数非法' });
    return;
  }
  try {
    res.json({ code: 0, message: 'ok', data: await deepPage({ from, size, mode }) });
  } catch (error) {
    fail(res, error);
  }
});

/** 索引 + 同步状态 */
router.get('/health', async (_req: Request, res: Response) => {
  const es = await esHealth();
  const stats = es.ok
    ? await indexStats().catch(() => ({ business: 0, poi: 0, lost: 0, big: 0 }))
    : { business: 0, poi: 0, lost: 0, big: 0 };
  res.json({
    code: 0,
    message: 'ok',
    data: {
      enabled: ES_ENABLED,
      es,
      indices: {
        business: ES_INDEX,
        poi: ES_POI_INDEX,
        lost: ES_LOST_INDEX,
        big: ES_BIG_INDEX,
        businessCount: stats.business,
        poiCount: stats.poi,
        lostCount: stats.lost,
        bigCount: stats.big
      },
      sync: await syncStatus(),
      seed: seedStatus()
    }
  });
});

/** 全量重建业务索引（双写之外的第二条链路） */
router.post('/admin/reindex', requireAuth, requireRole('admin'), async (req: Request, res: Response) => {
  if (!requireEs(res)) return;
  try {
    const recreate = req.query.recreate === 'true';
    // 只重建三个业务索引：fullReindex 内部已处理删除/创建与深分页设置，
    // 不能再调 ensureIndices(recreate)，否则会连带删除千万级压测索引 scenic_docs_v1
    const result = await fullReindex(recreate);
    res.json({ code: 0, message: 'ok', data: result });
  } catch (error) {
    fail(res, error);
  }
});

/** 手动触发一次增量同步（便于演示 Canal 式消费） */
router.post('/admin/sync', requireAuth, requireRole('admin'), async (_req: Request, res: Response) => {
  if (!requireEs(res)) return;
  try {
    res.json({ code: 0, message: 'ok', data: await syncPendingChanges() });
  } catch (error) {
    fail(res, error);
  }
});

/** 启动千万级数据灌入（后台执行，轮询 /admin/seed/status 看进度） */
router.post('/admin/seed', requireAuth, requireRole('admin'), (req: Request, res: Response) => {
  if (!requireEs(res)) return;
  const count = Number(req.query.count || 10_000_000);
  if (!Number.isFinite(count) || count <= 0) {
    res.status(400).json({ code: 400, message: 'count 参数非法' });
    return;
  }
  if (seedStatus().running) {
    res.json({ code: 0, message: '已在执行中', data: seedStatus() });
    return;
  }
  res.json({ code: 0, message: '已开始灌数', data: startSeedInBackground(count) });
});

/** 灌数进度（admin，与 /admin/seed 同权限） */
router.get('/admin/seed/status', requireAuth, requireRole('admin'), (_req: Request, res: Response) => {
  res.json({ code: 0, message: 'ok', data: seedStatus() });
});

/** 启动时调用：初始化索引 + 启动增量 worker */
export async function initSearchModule(): Promise<void> {
  if (!ES_ENABLED) {
    // eslint-disable-next-line no-console
    console.log('[es] ES_ENABLED=false，搜索模块未启用');
    return;
  }
  const health = await esHealth();
  if (!health.ok) {
    // eslint-disable-next-line no-console
    console.warn(`[es] Elasticsearch 不可用，搜索接口将降级报错：${health.error}`);
    return;
  }
  await ensureIndices(false).catch(() => undefined);
  await Promise.all([
    ensureResultWindow(ES_INDEX),
    ensureResultWindow(ES_POI_INDEX),
    ensureResultWindow(ES_LOST_INDEX)
  ]).catch(() => undefined);
  startSyncWorker();
  // eslint-disable-next-line no-console
  console.log(`[es] 搜索模块就绪：${health.version} / 索引 ${ES_INDEX}`);
}

export default router;
