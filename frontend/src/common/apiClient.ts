/**
 * @file 公共层：API 请求封装
 * @description 封装 fetch，自动拼 baseURL、统一错误处理、支持 AbortController、
 *              自动注入 JWT Authorization header + 自动注入/提取 X-Trace-Id 请求头，
 *              实现全链路 traceId 传递。收到 401 时自动清 token 并跳转 /login。
 *              所有后端 HTTP 请求（REST 类型）应从这里出发，避免散落的裸 fetch。
 *              EventSource 不在此封装（它只能 GET，且 URL 拼装逻辑不同）。
 * @author 第八组（成员A / 成员D traceId 改造）
 * @date 2026-10-20
 *
 * ============================== 答辩速记（成员D 的 traceId 改造） ==============================
 * 本文件原本是成员A 的统一 fetch 封装，D 在其上加了全链路 traceId 透传：
 * 1) 生成/存储：TRACE_ID_KEY='traceId'，generateTraceId() 用“时间戳-8位随机串”；
 *    getTraceId()：localStorage 没有就生成并写入，返回当前 traceId（对外导出供 track.ts 用）。
 * 2) 请求注入（apiFetch L84-L91）：
 *      autoHeaders['X-Trace-Id'] = getTraceId();        // 每次请求都带
 *      非 skipAuth 且有 token 时加 Authorization: Bearer <token>。
 * 3) 响应回写（L103-L107）：
 *      读取响应头 X-Trace-Id → 写回 localStorage。
 *      后端 traceIdMiddleware 若判定前端 traceId 非法会生成新 UUID 并写在响应头，
 *      前端下一次请求就用新值，保证前后端始终一致。
 * 4) 对应后端：middleware/traceId.ts（校验≤64字符、只允许 A-Za-z0-9._-，否则 randomUUID）
 *    + app.ts CORS exposedHeaders 必须暴露 X-Trace-Id，否则浏览器 JS 读不到该响应头。
 * 5) 埋点：utils/track.ts 调 getTraceId() 把同一个 traceId 放进埋点请求头，
 *    因此“业务请求 → 埋点/报错 → 日志表”可用同一个 traceId 串起来；
 *    管理员在 LogCenter 的全链路追踪按 traceId 查三表时间线。
 * 6) 对比：common/request.ts 的 axios 封装没有注入 X-Trace-Id（后端会自动生成），
 *    答辩时区分 apiFetch 路径和 axios 路径。
 */
import { API_BASE_URL, INTERACTION_API_PREFIX } from '../constants/apiConstants';

/** traceId 在 localStorage 中的键名 */
const TRACE_ID_KEY = 'traceId';

/**
 * 生成一个 traceId：时间戳 + 8位随机串
 */
function generateTraceId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * 获取当前 traceId：localStorage 中没有则生成一个并写入
 * 供埋点工具等外部模块调用
 */
export function getTraceId(): string {
  let traceId = localStorage.getItem(TRACE_ID_KEY);
  if (!traceId) {
    traceId = generateTraceId();
    localStorage.setItem(TRACE_ID_KEY, traceId);
  }
  return traceId;
}

/** 后端统一响应体结构（全组必须遵守） */
export interface ApiEnvelope<T = unknown> {
  code: number;
  message: string;
  data: T;
}

/** 请求选项（比原生 fetch 多了 baseUrl / apiPrefix 可选覆盖） */
export interface ApiRequestOptions extends Omit<RequestInit, 'body'> {
  /** 请求体，fetch 原生 body 支持的类型 */
  body?: BodyInit;
  /** 自定义 baseUrl，不填则用 VITE_API_BASE_URL */
  baseUrl?: string;
  /** API 前缀，不填则用 INTERACTION_API_PREFIX */
  apiPrefix?: string;
  /** 跳过自动注入 Authorization header（公开接口用） */
  skipAuth?: boolean;
}

/** 从 localStorage 读取 token（兼容 userStore 与旧版 api/auth 两套存储键） */
function getToken(): string | null {
  return localStorage.getItem('whoisthe4th_token') || localStorage.getItem('token');
}

/** 清 token 并跳转登录页（401 兜底） */
function forceLogout(): void {
  localStorage.removeItem('token');
  localStorage.removeItem('user');
  localStorage.removeItem('whoisthe4th_token');
  localStorage.removeItem('whoisthe4th_user');
  if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/login')) {
    window.location.replace(`/login?redirect=${encodeURIComponent(window.location.pathname + window.location.search)}`);
  }
}

/**
 * 统一 API 请求：自动拼 URL、注入 JWT、注入 traceId、解析 envelope、处理 401 自动登出
 * @param path 相对路径，如 '/asr'、'/stats'
 * @param options 请求选项
 * @returns 解包后的 envelope.data
 * @throws {Error} HTTP 非 2xx（401 除外自动跳转）或业务码非 0 时抛出
 */
export async function apiFetch<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  const baseUrl = options.baseUrl ?? API_BASE_URL;
  const prefix = options.apiPrefix ?? INTERACTION_API_PREFIX;
  const fullUrl = `${baseUrl}${prefix}${path}`;

  // 合并 headers：skipAuth 为 true 时不自动加 token；自动注入 traceId
  const autoHeaders: Record<string, string> = {
    Accept: 'application/json',
    'X-Trace-Id': getTraceId(),
  };
  if (!options.skipAuth) {
    const token = getToken();
    if (token) autoHeaders['Authorization'] = `Bearer ${token}`;
  }

  const response = await fetch(fullUrl, {
    ...options,
    // 禁用 HTTP 缓存，避免重复请求被 304 命中后 response.ok 为 false
    cache: options.cache ?? 'no-store',
    headers: {
      ...autoHeaders,
      ...(options.headers ?? {})
    }
  });

  // 响应时：从后端 X-Trace-Id 响应头提取 traceId 并存入 localStorage（实现全链路传递）
  const respTraceId = response.headers.get('X-Trace-Id');
  if (respTraceId) {
    localStorage.setItem(TRACE_ID_KEY, respTraceId);
  }

  // 401 兜底：清 token 跳 /login
  if (response.status === 401) {
    forceLogout();
    throw new Error('登录已过期，请重新登录');
  }
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} ${response.statusText}`);
  }
  const payload = (await response.json()) as ApiEnvelope<T>;
  if (payload.code !== 0) {
    throw new Error(payload.message === '' ? `业务错误（code=${payload.code}）` : payload.message);
  }
  return payload.data;
}
