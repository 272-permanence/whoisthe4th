/**
 * @file 路线管理接口封装（成员D）
 * @date 2026-11-03
 *
 * ============================== 答辩速记（调用链） ==============================
 * 调用方：后台 views/admin/ContentAdmin.vue 的 Tab2「POI/路线 CRUD」（成员D 的部分）
 *   fetchRoutesAdmin(all)  → GET  /api/v1/routes[?all=1]  后台列表（all=1 含 status=0 的停用路线）
 *   createRoute(data)      → POST /api/v1/routes          新增路线，返回 { id }
 *   updateRoute(id, data)  → PUT  /api/v1/routes/:id      修改路线（传 status:0/1 即上下架）
 *   deleteRoute(id)        → DELETE /api/v1/routes/:id    软删除（后端 UPDATE status=0）
 *   replaceRouteSteps(id)  → PUT /api/v1/routes/:id/steps 整体替换途经步骤 { steps:[{poi_id,stay_minutes}] }
 * 所有写接口到后端都会经过 requireAuth → requireRole('admin')（成员C 中间件）：
 *   未登录 401，非管理员 403，管理员才放行到 routes/guide.ts。
 * apiFetch 会自动带 Authorization 和 X-Trace-Id，并解包 envelope；
 * apiPrefix:'' 用于覆盖默认语音前缀，避免 URL 拼成 /api/v1/asr-tts/...
 * 注意：后端 PUT /:id/steps 是先删后插且当前无事务；前端提交的是完整有序 steps 数组。
 */
import { apiFetch } from '../common/apiClient';

export interface RouteAdminItem {
  id: number; name: string; theme: string; description?: string | null;
  estimated_minutes: number; status: number; poi_count: number;
}
const PREFIX = '';

export function fetchRoutesAdmin(all = false): Promise<RouteAdminItem[]> {
  return apiFetch<RouteAdminItem[]>(`/api/v1/routes${all ? '?all=1' : ''}`, { apiPrefix: PREFIX });
}
export function createRoute(data: Partial<RouteAdminItem>): Promise<{ id: number }> {
  return apiFetch<{ id: number }>('/api/v1/routes', { apiPrefix: PREFIX, method: 'POST', body: JSON.stringify(data), headers: { 'Content-Type': 'application/json' } });
}
export function updateRoute(id: number, data: Partial<RouteAdminItem>): Promise<{ id: number }> {
  return apiFetch<{ id: number }>(`/api/v1/routes/${id}`, { apiPrefix: PREFIX, method: 'PUT', body: JSON.stringify(data), headers: { 'Content-Type': 'application/json' } });
}
export function deleteRoute(id: number): Promise<void> {
  return apiFetch<void>(`/api/v1/routes/${id}`, { apiPrefix: PREFIX, method: 'DELETE' });
}
export interface StepInput { poi_id: number; stay_minutes?: number; }
export function replaceRouteSteps(id: number, steps: StepInput[]): Promise<{ count: number }> {
  return apiFetch<{ count: number }>(`/api/v1/routes/${id}/steps`, { apiPrefix: PREFIX, method: 'PUT', body: JSON.stringify({ steps }), headers: { 'Content-Type': 'application/json' } });
}
