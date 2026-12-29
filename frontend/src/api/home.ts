/**
 * @file 首页聚合接口 + 商品相关（成员D）
 * @date 2026-11-25（扩展：商品列表 / 详情 / 点赞 / 收藏，走 /api/v1/home/products MySQL 版）
 *
 * ============================== 答辩速记（调用链） ==============================
 * 基础封装：apiFetch（common/apiClient.ts）
 *   - 自动注入 Authorization: Bearer（有 token）+ X-Trace-Id（getTraceId()）
 *   - 响应头 X-Trace-Id 回写 localStorage；code===0 解包 data，非 0 抛错；401 清 token 跳登录
 *   - 所有函数都传 apiPrefix:''：因为 apiFetch 默认前缀是语音模块 /api/v1/asr-tts，
 *     不覆盖会拼成 /api/v1/asr-tts/api/v1/home 导致 404（文件内 L66-L71 有说明）。
 * 接口对应：
 *   fetchHome()            → GET /api/v1/home            → 后端 routes/home.ts 首页聚合
 *   fetchHomeProducts()    → GET /api/v1/home/products   → 商品列表（商城/首页共用 MySQL product）
 *   fetchHomeProductDetail() → GET /api/v1/home/products/:id（含 liked/favorited/seckill）
 *   toggleProductLike()    → POST /api/v1/home/products/:id/like
 *   toggleProductFavorite()→ POST /api/v1/home/products/:id/favorite
 *   fetchFavoriteProducts()→ GET /api/v1/home/products/favorites
 * 预取优化（bootstrap.ts 调用 prefetchHomeData）：
 *   应用启动时并行预发 /home 与 /home/products，结果缓存在 homePrefetch/homeProductsPrefetch；
 *   HomePage.vue 挂载时 takePrefetchedHome()/takePrefetchedHomeProducts() 消费后清空缓存，
 *   失败时 catch 清空缓存供下次重试，并消化 rejection 避免 unhandledrejection。
 * 【易错点】
 *   - 首页数据来源：home.ts 聚合了 pois/routes/product/interaction_log/sentiment_data，
 *     商品是成员C 的 product 表、秒杀与画像偏好来自成员A；D 负责聚合、降级 safeRead 与前端展示。
 *   - 点赞/收藏后端用 reactionIdentity 取登录 uid 或 X-Client-Id，不信任请求体 userId。
 */
import { apiFetch } from '../common/apiClient';

export interface HomeBanner { id: number; title: string; image?: string; color?: string; }
export interface HomeQuickEntry { icon: string; label: string; path: string; color: string; }
export interface HomePoi { id: number; name: string; category: string; description?: string | null; }
export interface HomeRoute { id: number; name: string; theme: string; description?: string | null; estimated_minutes: number; }
export interface HomeStats {
  totalInteractions: number;
  todayInteractions: number;
  positiveRate: number;
  totalProducts?: number;
}
export interface HomeProduct {
  id: number;
  name: string;
  price: number;
  description?: string | null;
  image_url?: string | null;
  category?: string | null;
  like_count?: number;
  favorite_count?: number;
  sales?: number;
  stock?: number;
  /** 详情接口带 userId 时回显 */
  liked?: boolean;
  favorited?: boolean;
  /** 该商品生效中的秒杀（详情接口返回，无活动为 null） */
  seckill?: HomeSeckill | null;
}

export interface HomeSeckill {
  id: number;
  productId: number;
  productName: string;
  description?: string | null;
  imageUrl?: string | null;
  originalPrice: number;
  seckillPrice: number;
  discountText: string;
  startTime: string;
  endTime: string;
  limitPerUser: number;
  quota: number;
  sold: number;
  remaining: number | null;
  state: 'ongoing' | 'upcoming' | 'ended' | 'disabled';
}

export interface HomeResponse {
  banners: HomeBanner[];
  quickEntries: HomeQuickEntry[];
  hotPois: HomePoi[];
  recommendedRoutes: HomeRoute[];
  stats: HomeStats;
  hotProducts: HomeProduct[];
  /** 全部生效中的秒杀（可多场）：秒杀商品统一置顶在 hotProducts 最前面 */
  seckills?: HomeSeckill[];
}

const PREFIX = '/api/v1/home';

/**
 * 注意：apiFetch 默认会加 INTERACTION_API_PREFIX = '/api/v1/asr-tts'（成员A语音专用），
 *      home 等模块路径已经是完整的 `/api/v1/...`，必须显式 apiPrefix: '' 覆盖掉，
 *      否则 URL 会变成 `/api/v1/asr-tts/api/v1/home` 导致 404。
 *      —— 成员D 2026-12-01 修复
 */

/** 首页聚合 */
export function fetchHome(): Promise<HomeResponse> {
  return apiFetch<HomeResponse>(PREFIX, { apiPrefix: '' });
}

/** 商品列表（公开，可选 category 过滤） */
export function fetchHomeProducts(category?: string): Promise<HomeProduct[]> {
  const qs = category ? `?category=${encodeURIComponent(category)}` : '';
  return apiFetch<HomeProduct[]>(`${PREFIX}/products${qs}`, { apiPrefix: '' });
}

// ============ 首页数据预取：让数据请求与大体积框架代码并行加载 ============
// 由 bootstrap.ts 在应用启动时调用，避免两条请求排在整个模块依赖链末尾才发出
// （Lighthouse「网络依赖关系树 / 避免链接关键请求」）。HomePage 挂载后用 take* 复用结果。
let homePrefetch: Promise<HomeResponse> | null = null;
let homeProductsPrefetch: Promise<HomeProduct[]> | null = null;

export function prefetchHomeData(): void {
  if (!homePrefetch) {
    homePrefetch = fetchHome();
    // 失败时清缓存供下次重试；这里同时消化 rejection，避免启动阶段触发 unhandledrejection
    homePrefetch.catch(() => { homePrefetch = null; });
  }
  if (!homeProductsPrefetch) {
    homeProductsPrefetch = fetchHomeProducts();
    homeProductsPrefetch.catch(() => { homeProductsPrefetch = null; });
  }
}

/** 取预取结果（每个预取只消费一次；无预取或已消费时回退为正常请求） */
export function takePrefetchedHome(): Promise<HomeResponse> {
  const p = homePrefetch;
  homePrefetch = null;
  return p ?? fetchHome();
}

export function takePrefetchedHomeProducts(): Promise<HomeProduct[]> {
  const p = homeProductsPrefetch;
  homeProductsPrefetch = null;
  return p ?? fetchHomeProducts();
}

/** 同浏览器游客身份，用于登录前互动在登录后仍可继承/取消（与订单口径共用 pay_client_id） */
const CLIENT_ID_KEY = 'pay_client_id';
function clientId(): string {
  let id = localStorage.getItem(CLIENT_ID_KEY);
  if (!id) {
    id = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
    localStorage.setItem(CLIENT_ID_KEY, id);
  }
  return id;
}
function clientHeaders(): Record<string, string> {
  return { 'X-Client-Id': clientId() };
}

/** 商品详情（带 userId 时回显点赞/收藏状态；登录后服务端按 uid 合并游客身份） */
export function fetchHomeProductDetail(id: number, userId?: string | number): Promise<HomeProduct> {
  const qs = userId !== undefined ? `?userId=${encodeURIComponent(String(userId))}` : '';
  return apiFetch<HomeProduct>(`${PREFIX}/products/${id}${qs}`, { apiPrefix: '', headers: clientHeaders() });
}

/** 我的收藏（返回收藏的上架商品，登录后自动包含登录前同浏览器的游客收藏） */
export function fetchFavoriteProducts(userId: string | number = 'anonymous'): Promise<HomeProduct[]> {
  return apiFetch<HomeProduct[]>(`${PREFIX}/products/favorites?userId=${encodeURIComponent(String(userId))}`, {
    apiPrefix: '',
    headers: clientHeaders(),
  });
}

/** 商品点赞（toggle，持久化） */
export async function toggleProductLike(id: number, userId = 'anonymous'): Promise<{ liked: boolean; likeCount: number }> {
  return apiFetch<{ liked: boolean; likeCount: number }>(`${PREFIX}/products/${id}/like`, {
    apiPrefix: '',
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...clientHeaders() },
    body: JSON.stringify({ userId }),
  });
}

/** 商品收藏（toggle，持久化） */
export async function toggleProductFavorite(id: number, userId = 'anonymous'): Promise<{ favorited: boolean; favoriteCount: number }> {
  return apiFetch<{ favorited: boolean; favoriteCount: number }>(`${PREFIX}/products/${id}/favorite`, {
    apiPrefix: '',
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...clientHeaders() },
    body: JSON.stringify({ userId }),
  });
}
