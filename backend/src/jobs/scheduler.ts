/**
 * @file 定时任务调度器（node-cron）
 * @description
 *   1. 每天 02:00 重新计算全部用户画像并落库 user_profile
 *   2. 每 5 分钟刷新热门景点/商品缓存（Redis）
 *   3. 每 10 秒刷新最近 5 分钟实时特征（滑动窗口的微批实现）
 *   所有任务通过 Redis 分布式锁保证多实例下只执行一次。
 */

import cron, { type ScheduledTask } from 'node-cron';
import { executeRead } from '../analytics/db.js';
import {
  refreshAllUserProfiles,
  refreshRealtimeFeatures,
  warmupRealtimeFeatures,
  type TrackEventRow,
} from '../analytics/profileService.js';
import { getRedisClient } from '../common/redis.js';
import { withRedisLock } from '../common/lock.js';
import { createLogger } from '../common/logger.js';

const log = createLogger('scheduler');

/** 热门对象缓存的 Redis 键 */
const HOT_TARGETS_KEY = 'scenic:hot:targets';
/** 热门对象缓存有效期（秒） */
const HOT_TARGETS_TTL = 600;

let tasks: ScheduledTask[] = [];
let started = false;

/** 每日画像聚合（凌晨 2 点） */
export async function runDailyJob(source = 'cron'): Promise<number | null> {
  return withRedisLock('scenic:job:daily-profile', 10 * 60 * 1000, async () => {
    log.INFO(`[${source}] 开始每日画像聚合`);
    const saved = await refreshAllUserProfiles(7);
    await refreshRealtimeFeatures(5);
    log.INFO(`[${source}] 每日画像聚合结束，写入 ${saved} 个用户`);
    return saved;
  });
}

/** 实时特征刷新（每 10 秒） */
export async function runRealtimeJob(source = 'cron'): Promise<number | null> {
  return withRedisLock('scenic:job:realtime', 25 * 1000, async () => {
    const users = await refreshRealtimeFeatures(5);
    log.DEBUG(`[${source}] 实时特征刷新完成，覆盖 ${users} 个用户`);
    return users;
  });
}

/** 热门对象刷新（每 5 分钟） */
export async function runHotTargetsJob(source = 'cron'): Promise<number | null> {
  return withRedisLock('scenic:job:hot-targets', 60 * 1000, async () => {
    const rows = await executeRead<TrackEventRow[]>(
      `SELECT trace_id, user_id, api_path, request_params, created_at
       FROM operation_log
       WHERE http_method = 'CLICK'
         AND created_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR)
       ORDER BY created_at DESC
       LIMIT 5000`
    );

    const targetMap = new Map<string, { resourceType: string; resourceId: string; count: number }>();
    for (const row of rows) {
      let params: Record<string, unknown> = {};
      try {
        const parsed: unknown = row.request_params ? JSON.parse(row.request_params) : {};
        if (parsed && typeof parsed === 'object') params = parsed as Record<string, unknown>;
      } catch {
        params = {};
      }
      const resourceType = String(params.resourceType ?? '');
      const resourceId = String(params.resourceId ?? '');
      if (!resourceType || !resourceId) continue;
      const key = `${resourceType}:${resourceId}`;
      const item = targetMap.get(key) ?? { resourceType, resourceId, count: 0 };
      item.count += 1;
      targetMap.set(key, item);
    }

    const hotTargets = [...targetMap.values()]
      .sort((a, b) => b.count - a.count)
      .slice(0, 10);

    const redis = getRedisClient();
    if (redis) {
      await redis.set(HOT_TARGETS_KEY, JSON.stringify(hotTargets), 'EX', HOT_TARGETS_TTL);
    }
    log.INFO(`[${source}] 热门对象刷新完成：${hotTargets.length} 条`);
    return hotTargets.length;
  });
}

/** 启动调度器（应用启动时调用一次，MySQL 不可用时不启动） */
export function startJobScheduler(): void {
  if (started) return;
  started = true;

  // 每天 02:00 全量重算画像
  tasks.push(cron.schedule('0 2 * * *', () => {
    void runDailyJob().catch(error => log.ERROR(`每日画像任务失败: ${String(error)}`));
  }));

  // 每 5 分钟刷新热门对象缓存
  tasks.push(cron.schedule('*/5 * * * *', () => {
    void runHotTargetsJob().catch(error => log.ERROR(`热门对象任务失败: ${String(error)}`));
  }));

  // 每 10 秒刷新最近 5 分钟实时特征
  tasks.push(cron.schedule('*/10 * * * * *', () => {
    void runRealtimeJob().catch(error => log.ERROR(`实时特征任务失败: ${String(error)}`));
  }));

  // 启动时预热一次，避免大屏第一次打开没有实时数据
  void warmupRealtimeFeatures();

  log.INFO('定时任务已启动：每日画像 02:00 / 热门对象每 5 分钟 / 实时特征每 10 秒');
}

/** 停止调度器（应用关闭时调用） */
export function stopJobScheduler(): void {
  for (const task of tasks) task.stop();
  tasks = [];
  started = false;
  log.INFO('定时任务已停止');
}
