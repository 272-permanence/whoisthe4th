/**
 * @file POI 查询 / 后台管理 / 导航接口封装
 * @author 第八组（成员B 查询与导航 + 成员D 后台 CRUD）
 * @date 2026-11-17
 *
 * ============================== 答辩速记（模块边界） ==============================
 * 本文件是 B 和 D 的合写文件，答辩时区分清楚：
 * 【成员B 负责】（用户端查询、导航）
 *   listPois() / PoiList.vue / PoiDetail.vue
 *     → GET /api/v1/poi/list → 后端 routes/poi.ts 转调 services/poiService.ts(B)
 *       （用 utils/db.ts 自己的连接池，只查 status=1）
 *   planNavigation() / planFullRoute() / requestNavigation()
 *     → Get /api/v1/navigation/route or /full（裸 fetch，显式带 X-Trace-Id）
 *     → 后端 routes/navigation.ts(B) 代理高德路径规划，和 D 的路线表只通过 routeId 关联。
 * 【成员D 负责】（景点详情 + 后台 CRUD）
 *   getPoiDetail(id)   → GET /api/v1/poi/:id （前端 PoiDetail.vue(B) 调用）
 *   fetchPois(all)     → GET /api/v1/poi[?all=1] （后台列表，all=1 含停用项）
 *   createPoi()        → POST /api/v1/poi
 *   updatePoi(id,data) → PUT /api/v1/poi/:id
 *   deletePoi(id)      → DELETE /api/v1/poi/:id（后端软删除 UPDATE status=0）
 *   → 后端 routes/poi.ts：写接口 requireAuth + requireRole('admin')（成员C 中间件）
 *     通过后 executeWrite 写 MySQL 主库；读接口公开。
 * 【线缆细节】apiFetch 自动走 apiClient：带 token、X-Trace-Id、解包 envelope；
 *   PREFIX='' 覆盖默认语音前缀，避免拼出 /api/v1/asr-tts/api/v1/poi。
 */
import { apiFetch, getTraceId } from '../common/apiClient';
import { API_BASE_URL } from '../constants/apiConstants';

export interface PoiItem {
  id: number; name: string; category: string; description?: string | null;
  location?: string | null; status: number;
}

/** 景点分类，与后端 poi.category 枚举一致 */
export type PoiCategory = 'attraction' | 'facility' | 'landmark' | 'food' | 'other';

/** 用户端景点结构（含经纬度，供地图打点与导航） */
export interface Poi {
  id: number;
  name: string;
  category: PoiCategory;
  description: string | null;
  location: string | null;
  longitude: number | null;
  latitude: number | null;
}

/** 景点列表查询参数 */
export interface PoiQuery {
  category?: string;
  keyword?: string;
  limit?: number;
}

/** 出行方式，对应后端高德 direction 接口 */
export type TravelMode = 'walking' | 'driving';

/** 导航路径点（高德 GCJ-02 坐标） */
export interface NavigationPoint {
  lng: number;
  lat: number;
}

/** 导航步骤 */
export interface NavigationStep {
  instruction: string;
  distance: number;
  duration: number;
}

/** 整条攻略路线的途经站点 */
export interface RouteStop {
  poiId: number;
  seq: number;
  name: string;
  lng: number;
  lat: number;
}

/** 路径规划结果 */
export interface NavigationResult {
  mode: TravelMode;
  origin: NavigationPoint;
  destination: NavigationPoint;
  /** 总距离，单位米 */
  distance: number;
  /** 预计耗时，单位秒 */
  duration: number;
  polyline: NavigationPoint[];
  steps: NavigationStep[];
  /** 整条路线规划时才有：路线 ID / 名称 / 途经站点（含坐标） */
  routeId?: number;
  routeName?: string;
  stops?: RouteStop[];
}

const PREFIX = '';

/**
 * 查询启用中的景点列表（景色推荐页 / 导航页用）
 * @param params 分类、关键词、条数上限
 * @returns 景点数组
 */
export function listPois(params: PoiQuery = {}): Promise<Poi[]> {
  const query = new URLSearchParams();
  if (params.category) query.set('category', params.category);
  if (params.keyword) query.set('keyword', params.keyword);
  if (params.limit !== undefined) query.set('limit', String(params.limit));
  const qs = query.toString();
  return apiFetch<Poi[]>(`/api/v1/poi/list${qs ? `?${qs}` : ''}`, { apiPrefix: PREFIX });
}

/**
 * 请求后端代理的高德路径规划
 * @param origin 起点坐标
 * @param destination 终点坐标
 * @param mode 步行 / 驾车
 * @returns 路径规划结果
 */
export async function planNavigation(
  origin: NavigationPoint,
  destination: NavigationPoint,
  mode: TravelMode
): Promise<NavigationResult> {
  const query = new URLSearchParams({
    origin: `${origin.lng},${origin.lat}`,
    destination: `${destination.lng},${destination.lat}`,
    mode
  });
  return requestNavigation(query);
}

/**
 * 请求后端规划整条攻略路线（按途经站点顺序合并为一条完整路径）
 * @param routeId 路线 ID
 * @param mode 步行 / 驾车
 * @returns 整条路线规划结果（含 stops）
 */
export async function planFullRoute(routeId: number, mode: TravelMode): Promise<NavigationResult> {
  const query = new URLSearchParams({ routeId: String(routeId), mode });
  return requestNavigation(query);
}

/**
 * 统一的导航接口请求与错误透出
 * @param query 查询参数
 * @returns 路径规划结果
 */
async function requestNavigation(query: URLSearchParams): Promise<NavigationResult> {
  // 导航失败时后端会返回具体原因（如超出步行范围），这里直接透出给页面展示
  const response = await fetch(`${API_BASE_URL}/api/v1/navigation/route${query.has('routeId') ? '/full' : ''}?${query.toString()}`, {
    headers: { Accept: 'application/json', 'X-Trace-Id': getTraceId() }
  });
  const payload = (await response.json().catch(() => null)) as
    | { code: number; message: string; data: NavigationResult }
    | null;
  if (payload && payload.code !== 0) {
    throw new Error(payload.message || '路线规划失败');
  }
  if (!response.ok || !payload) {
    throw new Error(`路线规划失败（HTTP ${response.status}）`);
  }
  return payload.data;
}

export function fetchPois(all = false): Promise<PoiItem[]> {
  return apiFetch<PoiItem[]>(`/api/v1/poi${all ? '?all=1' : ''}`, { apiPrefix: PREFIX });
}

/** 查询单个景点详情（GET /api/v1/poi/:id），同时产生一条 /poi/:id 访问日志 */
export function getPoiDetail(id: number): Promise<Poi> {
  return apiFetch<Poi>(`/api/v1/poi/${id}`, { apiPrefix: PREFIX });
}

export function createPoi(data: Partial<PoiItem>): Promise<{ id: number }> {
  return apiFetch<{ id: number }>('/api/v1/poi', {
    apiPrefix: PREFIX, method: 'POST',
    body: JSON.stringify(data), headers: { 'Content-Type': 'application/json' }
  });
}

export function updatePoi(id: number, data: Partial<PoiItem>): Promise<{ id: number }> {
  return apiFetch<{ id: number }>(`/api/v1/poi/${id}`, {
    apiPrefix: PREFIX, method: 'PUT',
    body: JSON.stringify(data), headers: { 'Content-Type': 'application/json' }
  });
}

export function deletePoi(id: number): Promise<void> {
  return apiFetch<void>(`/api/v1/poi/${id}`, { apiPrefix: PREFIX, method: 'DELETE' });
}
