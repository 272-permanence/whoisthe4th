/**
 * @file 首页聚合接口（成员D）
 * @author 第八组（成员D）
 * @date 2026-11-25（重写：接 MySQL product 表 + 加点赞收藏持久化 + 加快捷入口导航/商品）
 * @description
 *   一次请求返回移动端首页所有模块。
 *   所有可配置内容存 digital_human_config（键值对 JSON），后台改 JSON 即可实时生效。
 *   管理员可通过 ContentAdmin 页面或直接改 DB 维护。
 *
 *   数据源：
 *     - banners / quickEntries：digital_human_config 表（config_key = 'home_banners' / 'home_quick_entries'）
 *     - hotPois              ：poi 表，status=1 限 6
 *     - recommendedRoutes    ：route 表，status=1 限 3
 *     - stats                ：聚合 interaction_log + sentiment_data + product
 *     - hotProducts          ：MySQL product 表（成员C商品域，全站唯一商品数据源）
 *     - like/favorite        ：MySQL product_like 表（唯一键去重 + product 计数同步）
 *
 * ============================== 答辩速记（调用链 + 模块联动） ==============================
 * 【首页进入】main.ts 首个 import bootstrap.ts → prefetchHomeData() 预发 GET /home 与 /home/products
 *   → HomePage.vue onMounted 通过 takePrefetchedHome()/takePrefetchedHomeProducts() 直接消费
 *   （若预取失败/过期再正常调 GET /api/v1/home、/api/v1/home/products）。
 * 【GET /api/v1/home】本文件 router.get('/')
 *   → 并行/分块查询：digital_human_config（banner/快捷入口）、poi（hotPois）、route（recommendedRoutes）、
 *     interaction_log + sentiment_data + product（stats）、product（hotProducts）、
 *     listActiveSeckills（成员A 秒杀，置顶秒杀商品）、getUserTopCategory（成员A 画像，按偏好重排商品）。
 *   → 每个模块用 safeRead 单独捕获降级：单个数据源异常不影响整个首页返回。
 * 【商品详情/互动】HomePage/ProductDetail → fetchHomeProductDetail(id)
 *   → GET /home/products/:id → 本文件查询 product（+ 秒杀信息来自成员A）。
 *   点赞 POST /home/products/:id/like、收藏 POST /home/products/:id/favorite
 *   → 本文件：身份 reactionIdentity(req) = 登录 uid 或游客 X-Client-Id
 *   → 调成员C 的 authDb.toggleProductReaction（product_like 唯一键去重 + product 计数同步，主库写）。
 *   我的收藏 GET /home/products/favorites → 按登录 uid 或 X-Client-Id 查收藏列表。
 * 【易错点】
 *   - 首页商品数据源是成员C 的 product 表（authDb.listHotProducts/countProducts），
 *     秒杀数据是成员A 的 seckillStore，画像品类偏好是成员A 的 profileService。
 *   - 点赞/收藏绝不信任请求体里的 userId，只认登录态 uid 或稳定的 X-Client-Id。
 *   - 首页聚合接口公开，读取走 analytics/db.ts 的 executeRead（从库）/ executeReadMaster 视查询而定。
 */

import { Router, type Request, type Response } from 'express';
import { createLogger } from '../common/logger.js';
import { executeRead } from '../analytics/db.js';
import { getUserTopCategory } from '../analytics/profileService.js';
import {
  listProducts,
  listHotProducts,
  findProductById,
  countProducts,
  toggleProductReaction,
  listFavoriteProducts,
  getProductReactionState,
} from '../services/authDb.js';
import { listActiveSeckills, getSeckillForProduct } from '../services/seckillStore.js';

const log = createLogger('home');
const router = Router();

// ======================== 兜底默认值（DB 无配置时用） ========================

const DEFAULT_BANNERS = [
  { id: 1, title: '欢迎来到西湖景区 AI 导览', image: '', color: 'linear-gradient(135deg, #526F61, #8AA094)' },
  { id: 2, title: '智慧导览 · 沉浸式体验', image: '', color: 'linear-gradient(135deg, #4E8A68, #9DC8AF)' },
  { id: 3, title: '语音交互 · 数字人陪伴', image: '', color: 'linear-gradient(135deg, #C28C43, #E8C58C)' },
];

const DEFAULT_QUICK_ENTRIES = [
  { icon: 'service-o',   label: 'AI 导览',   path: '/interaction', color: '#526F61' },
  { icon: 'location-o',  label: '景色推荐',  path: '/pois',       color: '#4E8A68' },
  { icon: 'guide-o',     label: '游玩攻略',  path: '/routes',     color: '#C28C43' },
  { icon: 'location-o',  label: 'AI 导航',   path: '/navigate',   color: '#3A6B91' },
  { icon: 'records',     label: '失物招领',  path: '/lost-found', color: '#7B5EA7' },
  { icon: 'gift-o',      label: '特色商品',  path: '/products',   color: '#C45F55' },
];


/**
 * 从 digital_human_config 表读 JSON 配置
 * 找不到或 JSON 非法 → 返回 fallback
 */
async function readJsonConfig<T>(key: string, fallback: T): Promise<T> {
  try {
    const [row] = await executeRead<Array<{ config_value: string | null }>>(
      `SELECT config_value FROM digital_human_config WHERE config_key = ? LIMIT 1`,
      [key]
    );
    if (!row?.config_value) return fallback;
    return JSON.parse(row.config_value) as T;
  } catch {
    return fallback;
  }
}

// ======================== GET / 首页聚合 ========================

/** MySQL 分区读取：MySQL 不可用时返回兜底值，保证首页其余模块照常返回 */
async function safeRead<T>(sql: string, fallback: T): Promise<T> {
  try {
    return await executeRead<T>(sql);
  } catch (error) {
    log.WARN(`首页 MySQL 分区降级: ${error instanceof Error ? error.message : String(error)}`);
    return fallback;
  }
}

router.get('/', async (req: Request, res: Response) => {
  try {
    // ---- 画像驱动：有登录用户且画像里有品类偏好 → 把偏好品类顶到商品推荐最前 ----
    const uid = Number(req.user?.uid);
    let topCategory: string | null = null;
    if (Number.isFinite(uid) && uid > 0) {
      topCategory = await getUserTopCategory(uid);
    }

    // ---- 可配置模块：从 DB 读，失败用兜底值 ----
    const banners = await readJsonConfig('home_banners', DEFAULT_BANNERS);
    let quickEntries = await readJsonConfig('home_quick_entries', DEFAULT_QUICK_ENTRIES);

    // 兜底：确保快捷入口至少 6 个（导航 + 商品必须在）
    if (!Array.isArray(quickEntries) || quickEntries.length < 6) {
      quickEntries = DEFAULT_QUICK_ENTRIES;
    }

    // ---- 热门景点（MySQL，不可用则空） ----
    const hotPois = await safeRead<Array<{
      id: number; name: string; category: string; description?: string | null;
    }>>(
      `SELECT id, name, category, description
       FROM poi WHERE status = 1 ORDER BY created_at DESC LIMIT 6`,
      []
    );

    // ---- 推荐路线（MySQL，不可用则空） ----
    const recommendedRoutes = await safeRead<Array<{
      id: number; name: string; theme: string; description?: string | null; estimated_minutes: number;
    }>>(
      `SELECT id, name, theme, description, estimated_minutes
       FROM route WHERE status = 1 ORDER BY created_at DESC LIMIT 3`,
      []
    );

    // ---- 商品推荐（MySQL product 表，与 /api/v1/products 同一数据源） ----
    const hotProducts = await listHotProducts(6, topCategory);

    // ---- 限时秒杀（后台设置，可有多场；表不可用或未配置时为空数组） ----
    const seckills = await listActiveSeckills().catch((error) => {
      log.WARN(`秒杀数据降级: ${error instanceof Error ? error.message : String(error)}`);
      return [];
    });

    // 秒杀商品统一置顶：即使不在热门推荐里也补到前面，保证首页格子能看到全部秒杀商品
    type HotProduct = Awaited<ReturnType<typeof listHotProducts>>[number];
    const seckillIds = new Set(seckills.map((s) => s.productId));
    const seckillFirst = seckills.map(
      (s) =>
        ({
          id: s.productId,
          name: s.productName,
          price: s.originalPrice,
          description: s.description ?? '',
          image_url: s.imageUrl ?? ''
        }) as unknown as HotProduct
    );
    const hotProductsWithSeckill = [
      ...seckillFirst,
      ...hotProducts.filter((p) => !seckillIds.has(p.id))
    ].slice(0, 8);

    // ---- 运营统计（MySQL，不可用则 0） ----
    const [interactionsStat] = await safeRead<Array<{ total: number }>>(
      `SELECT COUNT(*) AS total FROM interaction_log`,
      []
    );
    const [todayStat] = await safeRead<Array<{ total: number }>>(
      `SELECT COUNT(*) AS total FROM interaction_log WHERE DATE(created_at) = CURDATE()`,
      []
    );
    const [positiveStat] = await safeRead<Array<{ rate: number | null }>>(
      `SELECT ROUND(
         SUM(CASE WHEN label = 'positive' THEN 1 ELSE 0 END) / NULLIF(COUNT(*), 0),
         2
       ) AS rate FROM sentiment_data`,
      []
    );

    res.json({
      code: 0,
      message: 'ok',
      data: {
        banners,
        quickEntries,
        hotPois,
        recommendedRoutes,
        hotProducts: hotProductsWithSeckill,
        seckills,
        stats: {
          totalInteractions: interactionsStat?.total ?? 0,
          todayInteractions: todayStat?.total ?? 0,
          positiveRate: positiveStat?.rate ?? 0,
          totalProducts: await countProducts(),
        },
      },
    });
  } catch (error) {
    log.ERROR(`首页聚合接口异常: ${String(error)}`);
    res.status(500).json({ code: 50000, message: '首页数据加载失败' });
  }
});

router.get('/products', async (req: Request, res: Response) => {
  const category = typeof req.query.category === 'string' ? req.query.category : undefined;
  try {
    res.json({ code: 0, message: 'ok', data: await listProducts(category) });
  } catch (error) {
    log.ERROR(`首页商品列表异常: ${String(error)}`);
    res.status(500).json({ code: 50000, message: '商品列表加载失败' });
  }
});

// ======================== GET /products/favorites 我的收藏（注意必须放在 /products/:id 之前，否则被 :id 吞掉） ========================
router.get('/products/favorites', async (req: Request, res: Response) => {
  // 已登录用户统一按登录态 uid 读取，同时兼容登录前同浏览器的游客收藏
  const userIds = reactionKeys(req);
  try {
    res.json({ code: 0, message: 'ok', data: await listFavoriteProducts(userIds) });
  } catch (error) {
    log.ERROR(`我的收藏查询异常: ${String(error)}`);
    res.status(500).json({ code: 50000, message: '收藏列表加载失败' });
  }
});

// ======================== GET /products/:id 商品详情（公开，带 userId 时回显点赞/收藏状态） ========================
router.get('/products/:id', async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id) || id <= 0) {
    res.status(400).json({ code: 40000, message: 'id 非法' });
    return;
  }
  try {
    const product = await findProductById(id);
    if (!product) {
      res.status(404).json({ code: 40400, message: '商品不存在' });
      return;
    }
    const userIds = reactionKeys(req);
    const state = userIds.length > 0 ? await getProductReactionState(id, userIds) : { liked: false, favorited: false };
    // 秒杀进行中时详情页也要按秒杀价展示（与首页/列表同源）
    const seckill = await getSeckillForProduct(id).catch(() => null);
    res.json({ code: 0, message: 'ok', data: { ...product, ...state, seckill } });
  } catch (error) {
    log.ERROR(`商品详情查询异常 id=${id}: ${String(error)}`);
    res.status(500).json({ code: 50000, message: '商品详情加载失败' });
  }
});

/**
 * 互动身份：登录用户按 uid，游客按 X-Client-Id（与 order.ts 的 ownerKey 一致）。
 * 不采信请求体里的 userId，避免冒充他人点赞/收藏。
 */
function reactionIdentity(req: Request): string {
  if (req.user) return String(req.user.uid);
  const clientId = (req.get('x-client-id') ?? '').trim().slice(0, 64);
  return clientId || 'anonymous';
}

/** 读取互动身份集合：登录用户为 uid + 同浏览器游客身份；游客按 X-Client-Id / userId 兼容 */
function reactionKeys(req: Request): string[] {
  const clientId = (req.get('x-client-id') ?? '').trim().slice(0, 64);
  if (req.user) {
    const keys = [String(req.user.uid)];
    if (clientId && clientId !== 'anonymous') keys.push(clientId);
    return keys;
  }
  if (typeof req.query.userId === 'string' && req.query.userId) return [req.query.userId];
  return [clientId || 'anonymous'];
}

/** 登录用户操作时携带的同浏览器游客身份，用于取消登录前的游客互动 */
function guestReactionId(req: Request): string | undefined {
  if (!req.user) return undefined;
  return (req.get('x-client-id') ?? '').trim().slice(0, 64) || undefined;
}

// ======================== POST /products/:id/like 点赞（MySQL 持久化 + 去重） ========================
router.post('/products/:id/like', async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id) || id <= 0) {
    res.status(400).json({ code: 40000, message: 'id 非法' });
    return;
  }
  try {
    if (!(await findProductById(id))) {
      res.status(404).json({ code: 40400, message: '商品不存在' });
      return;
    }
    const userId = reactionIdentity(req);
    const { active, count } = await toggleProductReaction(id, userId, 'like', guestReactionId(req));
    res.json({
      code: 0,
      message: active ? '点赞成功' : '已取消点赞',
      data: { liked: active, likeCount: count },
    });
  } catch (error) {
    log.ERROR(`商品点赞异常 id=${id}: ${String(error)}`);
    res.status(500).json({ code: 50000, message: '点赞失败' });
  }
});

// ======================== POST /products/:id/favorite 收藏（MySQL 持久化 + 去重） ========================
router.post('/products/:id/favorite', async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id) || id <= 0) {
    res.status(400).json({ code: 40000, message: 'id 非法' });
    return;
  }
  try {
    if (!(await findProductById(id))) {
      res.status(404).json({ code: 40400, message: '商品不存在' });
      return;
    }
    const userId = reactionIdentity(req);
    const { active, count } = await toggleProductReaction(id, userId, 'favorite', guestReactionId(req));
    res.json({
      code: 0,
      message: active ? '收藏成功' : '已取消收藏',
      data: { favorited: active, favoriteCount: count },
    });
  } catch (error) {
    log.ERROR(`商品收藏异常 id=${id}: ${String(error)}`);
    res.status(500).json({ code: 50000, message: '收藏失败' });
  }
});

export default router;
