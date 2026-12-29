/**
 * @file 游玩攻略接口（成员D）
 * @date 2026-11-03
 *
 * ============================== 答辩速记（调用链） ==============================
 * 用户端只读接口（页面 GuideList.vue / GuideDetail.vue 调用）：
 *   fetchRoutes()      → GET /api/v1/routes[?theme=xxx]
 *                        → 后端 routes/guide.ts GET '/'（从库：route LEFT JOIN route_poi）
 *   fetchRouteDetail() → GET /api/v1/routes/:id
 *                        → 后端 routes/guide.ts GET '/:id'（路线信息 + route_poi JOIN poi 的 steps）
 * 所有请求走 apiFetch（common/apiClient.ts）：
 *   - 自动注入 Authorization: Bearer <token>（localStorage 有 token 时）
 *   - 自动注入 X-Trace-Id（getTraceId()），并把响应头 X-Trace-Id 回写 localStorage
 *   - 按 envelope 解包：code===0 返回 data，否则抛 Error(message)；401 清 token 跳 /login
 * 为什么 apiPrefix 传空字符串 PREFIX：
 *   apiFetch 默认会拼语音模块前缀 /api/v1/asr-tts，这里路径已经是完整 /api/v1/...，
 *   必须显式传 apiPrefix:'' 覆盖，否则会拼出 /api/v1/asr-tts/api/v1/routes 导致 404。
 * 后台管理接口不在这里，见 api/routeAdmin.ts。
 */
import { apiFetch } from '../common/apiClient';

export interface RouteSummary {
  id: number; name: string; theme: string; description: string | null;
  estimated_minutes: number; poi_count: number;
}
export interface PoiStep {
  poi_id: number; seq: number; stay_minutes: number;
  name: string; category: string; description: string | null; location: string | null;
}
export interface RouteDetail extends RouteSummary { steps: PoiStep[]; }

const PREFIX = '';

export function fetchRoutes(theme?: string): Promise<RouteSummary[]> {
  const q = theme ? `?theme=${theme}` : '';
  return apiFetch<RouteSummary[]>(`/api/v1/routes${q}`, { apiPrefix: PREFIX });
}
export function fetchRouteDetail(id: number): Promise<RouteDetail> {
  return apiFetch<RouteDetail>(`/api/v1/routes/${id}`, { apiPrefix: PREFIX });
}
