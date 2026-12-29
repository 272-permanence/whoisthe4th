/**
 * @file 前端埋点工具（成员D）
 * @description 统一的前端日志采集：手动埋点、自动 data-track 绑定、JS 错误上报。
 *              每条日志自动携带 traceId（全链路关联）、当前路由、时间戳。
 *              统一 POST 到后端 `/api/v1/logs/operation`（D 负责实现的接口）。
 * @author 第八组（成员D）
 * @date 2026-11-07
 *
 * ============================== 答辩速记（调用链） ==============================
 * 【行为埋点】
 *   页面调用 trackClick / trackLike / trackFavorite / trackShare / trackDwell / trackPurchase
 *     → trackEvent(action, resourceId, resourceType, extra) 组装 TrackLogPayload
 *     → sendLog(LOG_ENDPOINT, payload) 用原生 fetch 发 POST /api/v1/logs/operation
 *       请求头：Content-Type: application/json + X-Trace-Id: getTraceId()
 *       keepalive: true（页面关闭也能尽量发出去），不解析响应，失败只 console.warn
 *     → 后端 routes/logs.ts POST '/operation'（限流 30 次/分，公开接口）
 *     → saveOperationLog → logService.dispatch → logQueue.enqueueLog → Redis Stream
 *     → 消费者 persistLog 写 MySQL operation_log
 * 【自动绑定】
 *   trackAutoBind() 在 document 上注册一次点击事件委托，任何带 data-track 属性的元素
 *   （约定格式 data-track="resourceType:resourceId"）被点击都会自动 trackClick。
 * 【错误上报】
 *   main.ts 的 Vue errorHandler / window.onerror / unhandledrejection → trackError(error, extra)
 *     → sendLog(ERROR_LOG_ENDPOINT, ...) POST /api/v1/logs/error
 *     → 后端 routes/logs.ts POST '/error' → saveErrorLog → error_log。
 * 【为什么用裸 fetch 不用 apiClient/axios】
 *   埋点是旁路 best-effort 请求：不带 token（后端公开接口），不能触发 401 跳登录，
 *   也不因失败影响业务；失败只 warn，避免再触发错误上报形成死循环。
 * 【易错点】
 *   - 后端只认请求头 X-Trace-Id，body 里的 traceId 不生效（sendLog 已显式带 header）。
 *   - 当前用户 ID 兼容 whoisthe4th_user 和 user 两套 localStorage，未登录返回 0（游客）。
 */
import { getTraceId } from '../common/apiClient';
import { API_BASE_URL } from '../constants/apiConstants';

/** 埋点后端接口：操作日志（直接用 fetch，不走 apiFetch 的 envelope 解包） */
const LOG_ENDPOINT = `${API_BASE_URL}/api/v1/logs/operation`;

/** 埋点后端接口：错误日志 */
const ERROR_LOG_ENDPOINT = `${API_BASE_URL}/api/v1/logs/error`;

/** 支持的行为类型：点击 / 点赞 / 收藏 / 分享 / 停留 / 购买 */
export type TrackAction = 'click' | 'like' | 'favorite' | 'share' | 'dwell' | 'purchase';

/** 每条埋点日志的通用结构 */
export interface TrackLogPayload {
  traceId: string;
  userId: number;
  action: TrackAction;
  resourceId: string;
  resourceType: string;
  pagePath: string;
  timestamp: number;
  extra?: Record<string, unknown>;
}

/**
 * 获取当前页面路径（包含 querystring，排除 hash 避免单页应用 hash 路由干扰）
 */
function getCurrentPagePath(): string {
  return `${window.location.pathname}${window.location.search}`;
}

/**
 * 获取当前用户 ID：兼容模拟登录（whoisthe4th_user）与真实登录（user），未登录返回 0（游客）
 */
function getCurrentUserId(): number {
  const keys = ['whoisthe4th_user', 'user'];
  for (const key of keys) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as { id?: unknown } | null;
      const id = Number(parsed?.id);
      if (Number.isFinite(id) && id >= 0) return id;
    } catch {
      // 单个 key 解析失败时继续尝试下一个
    }
  }
  return 0;
}

/**
 * 统一发送埋点（内部方法，对外通过 trackClick / trackError 间接调用）
 * 用 fetch 直接发送，不走 apiFetch 的 envelope 解包，因为埋点是 best-effort 的旁路请求。
 * @param endpoint 目标接口地址
 * @param payload 日志内容
 */
async function sendLog(endpoint: string, payload: unknown): Promise<void> {
  try {
    await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        // 后端只认请求头里的 traceId（body.traceId 不生效），这里必须显式带上
        'X-Trace-Id': getTraceId(),
      },
      body: JSON.stringify(payload),
      // 忽略响应（埋点不阻塞业务逻辑，页面关闭时也能发出）
      keepalive: true,
    });
  } catch (e) {
    // 埋点失败只打 console，不向上抛，避免触发错误上报的死循环
    console.warn('[track] 埋点上报失败', e);
  }
}

/**
 * 通用行为埋点
 * @param action 行为类型：click / like / favorite / share / dwell
 * @param resourceId 资源 ID，如 '11'、'navigate:start-plan'
 * @param resourceType 资源类型，如 'poi'、'navigate'、'button'
 * @param extra 额外自定义字段，会合并到 payload.extra 中
 */
export function trackEvent(
  action: TrackAction,
  resourceId: string,
  resourceType: string,
  extra?: Record<string, unknown>,
): void {
  const payload: TrackLogPayload = {
    traceId: getTraceId(),
    userId: getCurrentUserId(),
    action,
    resourceId,
    resourceType,
    pagePath: getCurrentPagePath(),
    timestamp: Date.now(),
    extra,
  };
  void sendLog(LOG_ENDPOINT, payload);
}

/**
 * 手动埋点：记录一次用户点击/交互
 * @param resourceId  资源 ID，如 'poi-card:11'、'navigate:start-plan'
 * @param resourceType 资源类型，如 'poi-card'、'navigate'、'button'
 * @param extra 额外自定义字段，会合并到 payload.extra 中
 */
export function trackClick(
  resourceId: string,
  resourceType: string,
  extra?: Record<string, unknown>,
): void {
  trackEvent('click', resourceId, resourceType, extra);
}

/** 点赞 */
export function trackLike(resourceId: string, resourceType: string, extra?: Record<string, unknown>): void {
  trackEvent('like', resourceId, resourceType, extra);
}

/** 收藏 */
export function trackFavorite(resourceId: string, resourceType: string, extra?: Record<string, unknown>): void {
  trackEvent('favorite', resourceId, resourceType, extra);
}

/** 分享 */
export function trackShare(resourceId: string, resourceType: string, extra?: Record<string, unknown>): void {
  trackEvent('share', resourceId, resourceType, extra);
}

/**
 * 停留时长（秒），页面离开或关闭弹层时调用
 * @param durationSeconds 本次停留秒数，小于 1 秒会被修正为 1
 */
export function trackDwell(
  resourceId: string,
  resourceType: string,
  durationSeconds: number,
  extra?: Record<string, unknown>,
): void {
  trackEvent('dwell', resourceId, resourceType, {
    duration: Math.max(1, Math.round(durationSeconds)),
    ...extra,
  });
}

/**
 * 购买转化（支付成功后调用，标记漏斗终点）
 * @param resourceId  商品 ID
 * @param resourceType 资源类型，如 'product'
 * @param extra 建议带 quantity / amount / category / orderNo 等
 */
export function trackPurchase(
  resourceId: string,
  resourceType: string,
  extra?: Record<string, unknown>,
): void {
  trackEvent('purchase', resourceId, resourceType, extra);
}

/**
 * 自动绑定 data-track 属性的点击事件
 * 约定：元素上加 `data-track="resourceType:resourceId"`，例如
 *   <button data-track="navigate:start-plan">开始规划</button>
 *   <article data-track="poi-card:11">雷峰塔</article>
 * 挂载后，document 上所有带 data-track 的元素点击时都会自动触发 trackClick。
 * 支持动态新增的元素（事件委托在 document 上）。
 */
export function trackAutoBind(): void {
  // 防止重复绑定
  if ((document as unknown as { __trackAutoBound?: boolean }).__trackAutoBound) {
    return;
  }
  (document as unknown as { __trackAutoBound?: boolean }).__trackAutoBound = true;

  document.addEventListener('click', (event: MouseEvent) => {
    const target = event.target as HTMLElement | null;
    if (!target) return;

    // 沿 DOM 向上查找最近的带 data-track 属性的元素（支持嵌套）
    const trackedEl = target.closest('[data-track]') as HTMLElement | null;
    if (!trackedEl) return;

    const value = trackedEl.getAttribute('data-track');
    if (!value) return;

    // 解析格式："resourceType:resourceId" 或 "resourceType"
    const colonIdx = value.indexOf(':');
    let resourceType: string;
    let resourceId: string;
    if (colonIdx >= 0) {
      resourceType = value.slice(0, colonIdx);
      resourceId = value.slice(colonIdx + 1);
    } else {
      resourceType = value;
      resourceId = trackedEl.id || trackedEl.getAttribute('aria-label') || value;
    }

    trackClick(resourceId, resourceType);
  });
}

/**
 * JS 错误上报（全局捕获用），发往后端错误日志接口 /api/v1/logs/error
 * @param error 捕获到的 Error 对象
 * @param extra 额外自定义字段
 */
export function trackError(error: Error, extra?: Record<string, unknown>): void {
  const { source, ...rest } = extra ?? {};
  const payload = {
    traceId: getTraceId(),
    errorName: error.name || 'Error',
    errorMessage: error.message,
    stack: error.stack,
    pagePath: getCurrentPagePath(),
    source: typeof source === 'string' ? source : undefined,
    timestamp: Date.now(),
    extra: rest,
  };
  void sendLog(ERROR_LOG_ENDPOINT, payload);
}
