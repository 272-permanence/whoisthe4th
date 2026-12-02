/**
 * @file 搜索前端 API
 * @author 第八组（成员C）
 * @date 2026-12-02
 */
import { API_BASE_URL } from '../constants/apiConstants';

const PREFIX = '/api/v1/search';

/** 搜索模式 */
export type SearchMode = 'fulltext' | 'semantic' | 'fuzzy';

/** 单条命中 */
export interface SearchHit {
  id: number;
  kind: string;
  title: string;
  summary: string;
  category: string;
  price: number | null;
  rating: number | null;
  popularity: number;
  highlight: { title?: string; summary?: string };
}

/** 搜索结果 */
export interface SearchResult {
  total: number;
  took: number;
  page: number;
  size: number;
  mode: SearchMode;
  intents?: string[];
  expanded?: string[];
  fixes?: Array<{ from: string; to: string }>;
  didYouMean?: string;
  hits: SearchHit[];
}

/** 深分页结果 */
export interface DeepPageResult {
  mode: string;
  from: number;
  size: number;
  total: number;
  took: number;
  docs: Array<{ id: number; title: string; category: string; city: string }>;
}

/** 搜索健康状态 */
export interface SearchHealth {
  enabled: boolean;
  es: { ok: boolean; version?: string; cluster?: string; error?: string };
  indices: { business: string; big: string; businessCount: number; bigCount: number };
  sync: { pending: number; stats: Record<string, number>; lastRunAt?: string; lastSynced: number };
  seed: { running: boolean; total: number; done: number };
}

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  const payload = await res.json();
  if (payload.code !== 0) throw new Error(payload.message || `HTTP ${res.status}`);
  return payload.data as T;
}

/** 搜索联想 */
export async function suggestApi(q: string, limit = 8): Promise<string[]> {
  return getJson<string[]>(`${API_BASE_URL}${PREFIX}/suggest?q=${encodeURIComponent(q)}&limit=${limit}`);
}

/** 全文 / 语义 / 纠错检索 */
export async function searchApi(params: {
  q: string;
  mode?: SearchMode;
  category?: string;
  page?: number;
  size?: number;
}): Promise<SearchResult> {
  const qs = new URLSearchParams({ q: params.q, mode: params.mode || 'fulltext' });
  if (params.category) qs.set('category', params.category);
  if (params.page) qs.set('page', String(params.page));
  if (params.size) qs.set('size', String(params.size));
  return getJson<SearchResult>(`${API_BASE_URL}${PREFIX}?${qs.toString()}`);
}

/** 千万级深分页 */
export async function deepPageApi(params: { from: number; size: number; mode: 'from' | 'after' }): Promise<DeepPageResult> {
  const qs = new URLSearchParams({
    from: String(params.from),
    size: String(params.size),
    mode: params.mode
  });
  return getJson<DeepPageResult>(`${API_BASE_URL}${PREFIX}/deep?${qs.toString()}`);
}

/** 索引与同步状态 */
export async function searchHealthApi(): Promise<SearchHealth> {
  return getJson<SearchHealth>(`${API_BASE_URL}${PREFIX}/health`);
}
