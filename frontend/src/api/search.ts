/**
 * @file 搜索前端 API
 * @author 第八组（成员C）
 * @date 2026-12-02（2026-12-08 增加 kind 业务类型过滤 + admin 重建/同步接口）
 */
import { API_BASE_URL } from '../constants/apiConstants';
import { getCachedToken } from './auth';

const PREFIX = '/api/v1/search';

/** 业务类型（商品 / 景点 / 失物招领） */
export type SearchKind = 'product' | 'poi' | 'lost';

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
  highlight: {
    title?: string;
    summary?: string;
    description?: string;
    tags?: string[];
    city?: string;
    'category.text'?: string[];
  };
}

/** 搜索结果 */
export interface SearchResult {
  total: number;
  took: number;
  page: number;
  size: number;
  /** 后端实际使用的检索模式，默认 smart */
  mode: string;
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
  indices: {
    business: string;
    poi: string;
    lost: string;
    big: string;
    businessCount: number;
    poiCount: number;
    lostCount: number;
    bigCount: number;
  };
  sync: {
    enabled: boolean;
    running: boolean;
    pending: number;
    stats: Record<string, number>;
    lastRunAt?: string;
    lastSynced: number;
    lastFailed: number;
    lastError?: string;
  };
  seed: {
    running: boolean;
    total: number;
    done: number;
    index: string;
    startedAt?: string;
    finishedAt?: string;
    error?: string;
  };
}

/** 全量重建结果 */
export interface ReindexResult {
  total: number;
  indexed: number;
  failed: number;
  poi: number;
  lost: number;
  tookMs: number;
}

/** 增量同步结果 */
export interface SyncResult {
  synced: number;
  failed: number;
}

async function getJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const payload = await res.json();
  if (payload.code !== 0) throw new Error(payload.message || `HTTP ${res.status}`);
  return payload.data as T;
}

/** admin 接口鉴权头（token 由登录体系写入 localStorage） */
function authHeaders(): Record<string, string> {
  const token = getCachedToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

/** 搜索联想 */
export async function suggestApi(q: string, limit = 8, kind?: SearchKind): Promise<string[]> {
  const qs = new URLSearchParams({ q, limit: String(limit) });
  if (kind) qs.set('kind', kind);
  return getJson<string[]>(`${API_BASE_URL}${PREFIX}/suggest?${qs.toString()}`);
}

/**
 * 智能检索：全文 + 语义 + 纠错由后端默认处理，前端不传 mode
 * @param params 关键词、业务类型、分类、分页
 * @returns 含 fixes / intents / didYouMean / highlight 的结果
 */
export async function searchApi(params: {
  q: string;
  kind?: SearchKind;
  category?: string;
  page?: number;
  size?: number;
}): Promise<SearchResult> {
  const qs = new URLSearchParams({ q: params.q });
  if (params.kind) qs.set('kind', params.kind);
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

/** 全量重建业务索引（admin） */
export async function reindexApi(): Promise<ReindexResult> {
  return getJson<ReindexResult>(`${API_BASE_URL}${PREFIX}/admin/reindex`, {
    method: 'POST',
    headers: authHeaders()
  });
}

/** 立即执行一次增量同步（admin） */
export async function syncApi(): Promise<SyncResult> {
  return getJson<SyncResult>(`${API_BASE_URL}${PREFIX}/admin/sync`, {
    method: 'POST',
    headers: authHeaders()
  });
}

/** 千万级压测索引灌数进度 */
export interface SeedResult {
  running: boolean;
  total: number;
  done: number;
  index: string;
  startedAt?: string;
  finishedAt?: string;
  error?: string;
}

/**
 * 启动千万级压测数据灌入（admin，后台执行，支持断点续传）
 * @param count 目标总条数，默认 1000 万
 */
export async function seedApi(count = 10_000_000): Promise<SeedResult> {
  return getJson<SeedResult>(`${API_BASE_URL}${PREFIX}/admin/seed?count=${count}`, {
    method: 'POST',
    headers: authHeaders()
  });
}

/**
 * 高亮 HTML 安全化：先整体转义，再恢复后端返回的 <em> 标签
 * @param text 后端 highlight 片段
 * @returns 可安全交给 v-html 的字符串
 */
export function safeHighlight(text?: string): string {
  if (!text) return '';
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/&lt;em&gt;/g, '<em>')
    .replace(/&lt;\/em&gt;/g, '</em>');
}

/**
 * 取一条命中里除标题外的高亮片段
 * 语义扩展 / 错别字模糊命中时，标题里可能没有原关键词，
 * 此时用摘要、描述、标签、分类上的高亮，避免“结果有、但看不到高亮”。
 */
export function matchedFragment(h?: SearchHit['highlight'] | null): string | undefined {
  if (!h) return undefined;
  return h.summary || h.description || h.tags?.[0] || h['category.text']?.[0] || h.city;
}
