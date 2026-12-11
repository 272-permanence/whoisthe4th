/**
 * @file 用户画像与实时特征服务
 * @description
 *   - 画像聚合：把 operation_log 里的埋点事件聚合成五类行为、停留时长、活跃时段、偏好对象、品类偏好、标签
 *   - 画像持久化：结果写入 MySQL user_profile 表，供每日定时任务落库、页面快速读取
 *   - 实时特征：按最近 N 分钟窗口聚合，写入 Redis，供大屏展示“最近 5 分钟”的实时行为
 */

import { executeRead, executeWrite } from './db.js';
import { findProductById } from '../services/authDb.js';
import { getRedisClient } from '../common/redis.js';
import { createLogger } from '../common/logger.js';

const log = createLogger('profile-service');

/** 实时特征在 Redis 中的缓存键前缀 */
const RT_KEY_PREFIX = 'scenic:rt:profile:';
/** 实时特征缓存有效期（秒），需要大于定时刷新间隔 */
const RT_TTL_SECONDS = 120;

export interface TrackEventRow {
  trace_id: string;
  user_id: number | null;
  api_path: string;
  request_params: string | null;
  created_at: string | Date;
}

export interface TopTarget {
  resourceType: string;
  resourceId: string;
  name: string;
  count: number;
}

export interface UserProfileData {
  userId: number;
  days: number;
  totalEvents: number;
  clickCount: number;
  likeCount: number;
  favoriteCount: number;
  shareCount: number;
  dwellCount: number;
  purchaseCount: number;
  totalPurchaseAmount: number;
  avgDwellSeconds: number;
  lastActiveAt: string | Date | null;
  activeHours: number[];
  topTargets: TopTarget[];
  categoryPreferences: Array<{ category: string; count: number }>;
  tags: Array<{ label: string; weight: number }>;
  recentEvents: Array<{
    action: string;
    resourceType: string;
    resourceId: string;
    pagePath: string;
    createdAt: string | Date;
  }>;
  updatedAt: string;
}

export interface RealtimeFeature {
  available: true;
  userId: number;
  windowMinutes: number;
  eventCount: number;
  clickCount: number;
  likeCount: number;
  favoriteCount: number;
  shareCount: number;
  dwellCount: number;
  purchaseCount: number;
  totalPurchaseAmount: number;
  avgDwellSeconds: number;
  topCategory: string | null;
  updatedAt: string;
}

/** 安全解析 request_params（历史数据可能是坏 JSON） */
export function parseTrackParams(raw: TrackEventRow['request_params']): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** 商品信息缓存，避免同一商品重复查 MySQL */
function createProductResolver(): (id: number) => Promise<{ name: string; category: string | null } | null> {
  const cache = new Map<number, Promise<{ name: string; category: string | null } | null>>();
  return (id: number) => {
    let hit = cache.get(id);
    if (!hit) {
      hit = findProductById(id).then((product) =>
        product ? { name: product.name, category: product.category } : null
      );
      cache.set(id, hit);
    }
    return hit;
  };
}

/**
 * 聚合单个用户最近 N 天的行为画像（不落库）
 */
export async function buildUserProfile(userId: number, days: number): Promise<UserProfileData> {
  const rows = await executeRead<TrackEventRow[]>(
    `SELECT trace_id, user_id, api_path, request_params, created_at
     FROM operation_log
     WHERE http_method = 'CLICK'
       AND user_id = ?
       AND created_at >= DATE_SUB(NOW(), INTERVAL ${days} DAY)
     ORDER BY created_at DESC
     LIMIT 5000`,
    [userId]
  );

  const actions: Record<string, number> = { click: 0, like: 0, favorite: 0, share: 0, dwell: 0, purchase: 0 };
  const targetMap = new Map<string, { resourceType: string; resourceId: string; count: number }>();
  /** 商品品类聚合：category -> 事件数 */
  const categoryMap = new Map<string, number>();
  const resolveProduct = createProductResolver();
  const activeHours = new Array<number>(24).fill(0);
  let dwellTotal = 0;
  let dwellCount = 0;
  let purchaseTotalAmount = 0;

  for (const row of rows) {
    const params = parseTrackParams(row.request_params);
    const action = String(params.action ?? 'click').toLowerCase();
    // 六类显式行为 + 其他未知动作统一归入 click
    if (['like', 'favorite', 'share', 'dwell', 'purchase'].includes(action)) {
      actions[action] += 1;
    } else {
      actions.click += 1;
    }

    if (action === 'dwell') {
      const extra = params.extra && typeof params.extra === 'object'
        ? (params.extra as Record<string, unknown>)
        : {};
      const duration = Number(params.duration ?? extra.duration ?? 0);
      if (Number.isFinite(duration) && duration > 0) {
        dwellTotal += duration;
        dwellCount += 1;
      }
    }

    if (action === 'purchase') {
      // 购买埋点的 amount 在 extra 里（也可能在顶层）
      const extra = params.extra && typeof params.extra === 'object'
        ? (params.extra as Record<string, unknown>)
        : {};
      const amount = Number(params.amount ?? extra.amount ?? 0);
      if (Number.isFinite(amount) && amount > 0) {
        purchaseTotalAmount += amount;
      }
    }

    const resourceType = String(params.resourceType ?? 'unknown');
    // 兼容历史数据里的 poi-1001 形式，统一成数字 ID 方便关联景点名称
    const resourceId = String(params.resourceId ?? '').replace(/^poi-/, '');
    if (resourceId) {
      const key = `${resourceType}:${resourceId}`;
      const item = targetMap.get(key) ?? { resourceType, resourceId, count: 0 };
      item.count += 1;
      targetMap.set(key, item);
    }

    // 商品行为额外按 category 聚合，用于“品类偏好”标签
    if (resourceType === 'product' && /^\d+$/.test(resourceId)) {
      const product = await resolveProduct(Number(resourceId));
      const category = String(params.category ?? product?.category ?? '未分类');
      categoryMap.set(category, (categoryMap.get(category) ?? 0) + 1);
    }

    const created = row.created_at instanceof Date ? row.created_at : new Date(String(row.created_at));
    const hour = created.getHours();
    if (Number.isFinite(hour) && hour >= 0 && hour < 24) activeHours[hour] += 1;
  }

  // 资源 ID 是数字时补齐 POI 名称，画像里展示更直观
  const poiIds = [...new Set(
    [...targetMap.values()]
      .filter(t => ['poi', 'poi-card', 'spot'].includes(t.resourceType) && /^\d+$/.test(t.resourceId))
      .map(t => Number(t.resourceId))
      .filter(id => Number.isFinite(id) && id > 0)
  )];
  const poiNameMap = new Map<number, string>();
  if (poiIds.length > 0) {
    const placeholders = poiIds.map(() => '?').join(',');
    const poiRows = await executeRead<Array<{ id: number; name: string }>>(
      `SELECT id, name FROM poi WHERE id IN (${placeholders})`,
      poiIds
    );
    for (const poi of poiRows) poiNameMap.set(Number(poi.id), poi.name);
  }

  // 商品行为补齐商品名，并输出品类偏好
  const productNameMap = new Map<number, string>();
  for (const target of targetMap.values()) {
    if (target.resourceType === 'product' && /^\d+$/.test(target.resourceId)) {
      const product = await resolveProduct(Number(target.resourceId));
      if (product) productNameMap.set(Number(target.resourceId), product.name);
    }
  }
  const categoryPreferences = [...categoryMap.entries()]
    .map(([category, count]) => ({ category, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 6);

  const totalEvents = rows.length;
  const rate = (count: number): number => totalEvents > 0 ? Math.round((count / totalEvents) * 100) : 0;

  const topTargets = [...targetMap.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, 8)
    .map(t => {
      let name = poiNameMap.get(Number(t.resourceId));
      if (!name && t.resourceType === 'product') {
        name = productNameMap.get(Number(t.resourceId)) ?? `商品#${t.resourceId}`;
      }
      if (!name) name = t.resourceType === 'poi' ? `景点#${t.resourceId}` : t.resourceType;
      return { ...t, name };
    });

  const avgDwellSeconds = dwellCount > 0 ? Math.round(dwellTotal / dwellCount) : 0;

  const tags: Array<{ label: string; weight: number }> = [];
  if (totalEvents >= 10) tags.push({ label: '高频活跃', weight: Math.min(100, totalEvents * 5) });
  if (actions.like > 0) tags.push({ label: '偏好点赞', weight: rate(actions.like) });
  if (actions.favorite > 0) tags.push({ label: '收藏倾向', weight: rate(actions.favorite) });
  if (actions.share > 0) tags.push({ label: '分享传播', weight: rate(actions.share) });
  if (avgDwellSeconds >= 30) tags.push({ label: '深度浏览', weight: Math.min(100, avgDwellSeconds) });
  if (actions.purchase >= 3) tags.push({ label: '复购用户', weight: Math.min(100, 60 + actions.purchase * 5) });
  else if (actions.purchase >= 1) tags.push({ label: '付费用户', weight: Math.min(100, 50 + purchaseTotalAmount * 2) });
  if (purchaseTotalAmount >= 200) tags.push({ label: '高价值', weight: Math.min(100, 40 + purchaseTotalAmount) });
  if (topTargets[0]) tags.push({ label: `偏好${topTargets[0].name}`, weight: rate(topTargets[0].count) });
  if (categoryPreferences[0]) tags.push({ label: `偏好${categoryPreferences[0].category}`, weight: rate(categoryPreferences[0].count) });
  tags.sort((a, b) => b.weight - a.weight);

  return {
    userId,
    days,
    totalEvents,
    clickCount: actions.click,
    likeCount: actions.like,
    favoriteCount: actions.favorite,
    shareCount: actions.share,
    dwellCount: actions.dwell,
    purchaseCount: actions.purchase,
    totalPurchaseAmount: Math.round(purchaseTotalAmount * 100) / 100,
    avgDwellSeconds,
    lastActiveAt: rows[0]?.created_at ?? null,
    activeHours,
    topTargets,
    categoryPreferences,
    tags,
    recentEvents: rows.slice(0, 10).map(r => {
      const params = parseTrackParams(r.request_params);
      return {
        action: String(params.action ?? 'click'),
        resourceType: String(params.resourceType ?? ''),
        resourceId: String(params.resourceId ?? ''),
        pagePath: r.api_path,
        createdAt: r.created_at,
      };
    }),
    updatedAt: new Date().toISOString(),
  };
}

/**
 * 有埋点数据的用户列表（按事件数倒序），供大屏画像 Tab 选择
 */
export async function listTrackedUserIds(days: number): Promise<Array<{ userId: number; eventCount: number; lastActive: string | Date }>> {
  const rows = await executeRead<Array<{ user_id: number; event_count: number; last_active: string | Date }>>(
    `SELECT user_id,
            COUNT(*) AS event_count,
            MAX(created_at) AS last_active
     FROM operation_log
     WHERE http_method = 'CLICK'
       AND user_id IS NOT NULL
       AND user_id != 0
       AND created_at >= DATE_SUB(NOW(), INTERVAL ${days} DAY)
     GROUP BY user_id
     ORDER BY event_count DESC
     LIMIT 100`
  );
  return rows.map(r => ({
    userId: Number(r.user_id),
    eventCount: Number(r.event_count),
    lastActive: r.last_active,
  }));
}

/** 初始化 user_profile 表（幂等） */
export async function initUserProfileTable(): Promise<void> {
  await executeWrite(`
    CREATE TABLE IF NOT EXISTS user_profile (
      user_id                BIGINT       NOT NULL,
      days                   INT          NOT NULL DEFAULT 7,
      total_events           INT          NOT NULL DEFAULT 0,
      click_count            INT          NOT NULL DEFAULT 0,
      like_count             INT          NOT NULL DEFAULT 0,
      favorite_count         INT          NOT NULL DEFAULT 0,
      share_count            INT          NOT NULL DEFAULT 0,
      dwell_count            INT          NOT NULL DEFAULT 0,
      purchase_count         INT          NOT NULL DEFAULT 0,
      total_purchase_amount  DECIMAL(12,2) NOT NULL DEFAULT 0,
      avg_dwell_seconds      INT          NOT NULL DEFAULT 0,
      active_hours           LONGTEXT     DEFAULT NULL,
      top_targets            LONGTEXT     DEFAULT NULL,
      category_preferences   LONGTEXT     DEFAULT NULL,
      tags                   LONGTEXT     DEFAULT NULL,
      last_active_at         TIMESTAMP    NULL DEFAULT NULL,
      updated_at             TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (user_id),
      KEY idx_user_profile_updated_at (updated_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='用户画像快照（成员B）'
  `);
}

/** 从 user_profile 表读取某用户的品类偏好 Top1；无画像或无偏好返回 null */
export async function getUserTopCategory(userId: number): Promise<string | null> {
  if (!Number.isFinite(userId) || userId <= 0) return null;
  try {
    const rows = await executeRead<Array<{ category_preferences: string | null }>>(
      'SELECT category_preferences FROM user_profile WHERE user_id = ? LIMIT 1',
      [userId]
    );
    const raw = rows[0]?.category_preferences;
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Array<{ category: string; count: number }>;
    if (!Array.isArray(parsed) || parsed.length === 0) return null;
    return parsed[0].category || null;
  } catch {
    return null;
  }
}

/** 把一次画像聚合结果写入/更新 user_profile 表 */
export async function saveUserProfileSnapshot(profile: UserProfileData): Promise<void> {
  const lastActive = profile.lastActiveAt ? new Date(profile.lastActiveAt) : null;
  const validLastActive = lastActive && !Number.isNaN(lastActive.getTime()) ? lastActive : null;

  await executeWrite(
    `INSERT INTO user_profile
       (user_id, days, total_events, click_count, like_count, favorite_count, share_count,
        dwell_count, purchase_count, total_purchase_amount, avg_dwell_seconds, active_hours,
        top_targets, category_preferences, tags, last_active_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       days = VALUES(days),
       total_events = VALUES(total_events),
       click_count = VALUES(click_count),
       like_count = VALUES(like_count),
       favorite_count = VALUES(favorite_count),
       share_count = VALUES(share_count),
       dwell_count = VALUES(dwell_count),
       purchase_count = VALUES(purchase_count),
       total_purchase_amount = VALUES(total_purchase_amount),
       avg_dwell_seconds = VALUES(avg_dwell_seconds),
       active_hours = VALUES(active_hours),
       top_targets = VALUES(top_targets),
       category_preferences = VALUES(category_preferences),
       tags = VALUES(tags),
       last_active_at = VALUES(last_active_at)`,
    [
      profile.userId,
      profile.days,
      profile.totalEvents,
      profile.clickCount,
      profile.likeCount,
      profile.favoriteCount,
      profile.shareCount,
      profile.dwellCount,
      profile.purchaseCount,
      profile.totalPurchaseAmount,
      profile.avgDwellSeconds,
      JSON.stringify(profile.activeHours),
      JSON.stringify(profile.topTargets),
      JSON.stringify(profile.categoryPreferences),
      JSON.stringify(profile.tags),
      validLastActive,
    ]
  );
}

/**
 * 重新计算所有有行为数据的用户画像并落库
 * @returns 成功写入的用户数
 */
export async function refreshAllUserProfiles(days = 7): Promise<number> {
  const users = await listTrackedUserIds(days);
  let saved = 0;
  for (const user of users) {
    try {
      const profile = await buildUserProfile(user.userId, days);
      await saveUserProfileSnapshot(profile);
      saved += 1;
    } catch (error) {
      log.WARN(`用户 ${user.userId} 画像落库失败: ${String(error)}`);
    }
  }
  log.INFO(`画像定时聚合完成：扫描 ${users.length} 个用户，写入 ${saved} 条`);
  return saved;
}

/**
 * 计算最近 N 分钟的实时特征，并写入 Redis
 * 采用微批窗口（每 10 秒刷新一次），等价于 Spark 微批 / Flink 滑动窗口的轻量实现
 */
export async function refreshRealtimeFeatures(windowMinutes = 5): Promise<number> {
  const window = Math.min(60, Math.max(1, Math.floor(windowMinutes)));
  const rows = await executeRead<TrackEventRow[]>(
    `SELECT trace_id, user_id, api_path, request_params, created_at
     FROM operation_log
     WHERE http_method = 'CLICK'
       AND user_id IS NOT NULL
       AND created_at >= DATE_SUB(NOW(), INTERVAL ${window} MINUTE)
     ORDER BY created_at DESC
     LIMIT 10000`
  );

  const resolveProduct = createProductResolver();
  const buckets = new Map<number, {
    eventCount: number;
    clickCount: number;
    likeCount: number;
    favoriteCount: number;
    shareCount: number;
    dwellCount: number;
    purchaseCount: number;
    totalPurchaseAmount: number;
    dwellTotal: number;
    categoryMap: Map<string, number>;
  }>();

  for (const row of rows) {
    const userId = Number(row.user_id);
    if (!Number.isFinite(userId)) continue;
    const params = parseTrackParams(row.request_params);
    const action = String(params.action ?? 'click').toLowerCase();
    const bucket = buckets.get(userId) ?? {
      eventCount: 0,
      clickCount: 0,
      likeCount: 0,
      favoriteCount: 0,
      shareCount: 0,
      dwellCount: 0,
      purchaseCount: 0,
      totalPurchaseAmount: 0,
      dwellTotal: 0,
      categoryMap: new Map<string, number>(),
    };
    bucket.eventCount += 1;
    if (action === 'like') bucket.likeCount += 1;
    else if (action === 'favorite') bucket.favoriteCount += 1;
    else if (action === 'share') bucket.shareCount += 1;
    else if (action === 'purchase') {
      bucket.purchaseCount += 1;
      const extra = params.extra && typeof params.extra === 'object'
        ? (params.extra as Record<string, unknown>)
        : {};
      const amount = Number(params.amount ?? extra.amount ?? 0);
      if (Number.isFinite(amount) && amount > 0) bucket.totalPurchaseAmount += amount;
    } else if (action === 'dwell') {
      bucket.dwellCount += 1;
      const extra = params.extra && typeof params.extra === 'object'
        ? (params.extra as Record<string, unknown>)
        : {};
      const duration = Number(params.duration ?? extra.duration ?? 0);
      if (Number.isFinite(duration) && duration > 0) bucket.dwellTotal += duration;
    } else {
      bucket.clickCount += 1;
    }

    if (String(params.resourceType ?? '') === 'product') {
      const productId = String(params.resourceId ?? '');
      const product = /^\d+$/.test(productId) ? await resolveProduct(Number(productId)) : null;
      const category = String(params.category ?? product?.category ?? '未分类');
      bucket.categoryMap.set(category, (bucket.categoryMap.get(category) ?? 0) + 1);
    }
    buckets.set(userId, bucket);
  }

  const redis = getRedisClient();
  const now = new Date().toISOString();
  if (!redis) {
    log.WARN('Redis 不可用，实时特征仅计算未缓存');
    return buckets.size;
  }

  const pipeline = redis.pipeline();
  for (const [userId, bucket] of buckets) {
    const topCategory = [...bucket.categoryMap.entries()]
      .sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    const feature: RealtimeFeature = {
      available: true,
      userId,
      windowMinutes: window,
      eventCount: bucket.eventCount,
      clickCount: bucket.clickCount,
      likeCount: bucket.likeCount,
      favoriteCount: bucket.favoriteCount,
      shareCount: bucket.shareCount,
      dwellCount: bucket.dwellCount,
      purchaseCount: bucket.purchaseCount,
      totalPurchaseAmount: Math.round(bucket.totalPurchaseAmount * 100) / 100,
      avgDwellSeconds: bucket.dwellCount > 0 ? Math.round(bucket.dwellTotal / bucket.dwellCount) : 0,
      topCategory,
      updatedAt: now,
    };
    pipeline.set(`${RT_KEY_PREFIX}${userId}`, JSON.stringify(feature), 'EX', RT_TTL_SECONDS);
  }
  await pipeline.exec();
  log.INFO(`实时特征刷新完成：窗口 ${window} 分钟，覆盖 ${buckets.size} 个用户`);
  return buckets.size;
}

/** 读取某个用户的实时特征缓存 */
export async function getRealtimeFeature(userId: number): Promise<RealtimeFeature | null> {
  const redis = getRedisClient();
  if (!redis) return null;
  try {
    const raw = await redis.get(`${RT_KEY_PREFIX}${userId}`);
    if (!raw) return null;
    return JSON.parse(raw) as RealtimeFeature;
  } catch {
    return null;
  }
}

/** 启动时预热一次实时特征（不阻塞启动流程） */
export async function warmupRealtimeFeatures(): Promise<void> {
  try {
    await refreshRealtimeFeatures(5);
  } catch (error) {
    log.WARN(`实时特征预热失败: ${String(error)}`);
  }
}
