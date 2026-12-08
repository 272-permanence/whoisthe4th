/**
 * @file 画像演示数据生成脚本
 * @description 向 operation_log 写入一批带 demo-seed- 前缀的行为事件（景点 + 商品），
 *              并立即刷新实时特征和用户画像，方便现场演示。
 *              用法：npm run demo:seed [userId]
 */

import { executeRead, executeWrite, closeDb } from '../analytics/db.js';
import {
  initUserProfileTable,
  refreshAllUserProfiles,
  refreshRealtimeFeatures,
} from '../analytics/profileService.js';
import { initTables as initLogTables } from '../services/logService.js';
import { listProducts } from '../services/authDb.js';
import { closeRedis, initRedis } from '../common/redis.js';

type Action = 'click' | 'like' | 'favorite' | 'share' | 'dwell';

const ACTION_POOL: Action[] = [
  'click', 'click', 'click', 'click',
  'like', 'like', 'like',
  'favorite', 'favorite',
  'share', 'share',
  'dwell', 'dwell', 'dwell',
];

function randomItem<T>(items: T[]): T {
  return items[Math.floor(Math.random() * items.length)];
}

async function main(): Promise<void> {
  const userId = Number(process.argv[2]) || 1;
  await initRedis();
  await initLogTables();
  await initUserProfileTable();

  const products = await listProducts();
  // 全新数据库可能还没建 poi 表，演示数据允许只走商品行为
  let pois: Array<{ id: number; name: string }> = [];
  try {
    pois = await executeRead<Array<{ id: number; name: string }>>(
      'SELECT id, name FROM poi ORDER BY id LIMIT 10'
    );
  } catch {
    pois = [];
  }

  if (products.length === 0 && pois.length === 0) {
    console.error('没有可用的商品或景点数据，请先初始化商品/景点表');
    return;
  }

  const now = Date.now();
  let inserted = 0;

  // 历史事件：最近 7 天，用于画像统计
  for (let i = 0; i < 120; i += 1) {
    const action = randomItem(ACTION_POOL);
    const useProduct = products.length > 0 && (pois.length === 0 || Math.random() < 0.6);
    const product = useProduct ? randomItem(products) : null;
    const poi = useProduct ? null : randomItem(pois);
    const createdAt = new Date(now - Math.floor(Math.random() * 7 * 24 * 60 * 60 * 1000));
    const duration = action === 'dwell' ? 20 + Math.floor(Math.random() * 90) : undefined;

    await insertEvent({
      userId,
      action,
      resourceType: product ? 'product' : 'poi',
      resourceId: String(product ? product.id : poi!.id),
      category: product ? product.category ?? '未分类' : null,
      apiPath: product ? `/shop/${product.id}` : `/poi/${poi!.id}`,
      createdAt,
      duration,
      index: i,
    });
    inserted += 1;
  }

  // 实时事件：最近 5 分钟，保证大屏“最近 5 分钟”有数据
  for (let i = 0; i < 30; i += 1) {
    const action = randomItem(ACTION_POOL);
    const useProduct = products.length > 0 && (pois.length === 0 || Math.random() < 0.6);
    const product = useProduct ? randomItem(products) : null;
    const poi = useProduct ? null : randomItem(pois);
    const createdAt = new Date(now - Math.floor(Math.random() * 5 * 60 * 1000));
    const duration = action === 'dwell' ? 10 + Math.floor(Math.random() * 40) : undefined;

    await insertEvent({
      userId,
      action,
      resourceType: product ? 'product' : 'poi',
      resourceId: String(product ? product.id : poi!.id),
      category: product ? product.category ?? '未分类' : null,
      apiPath: product ? `/shop/${product.id}` : `/poi/${poi!.id}`,
      createdAt,
      duration,
      index: 1000 + i,
    });
    inserted += 1;
  }

  const realtimeUsers = await refreshRealtimeFeatures(5);
  const saved = await refreshAllUserProfiles(7);

  console.log(`演示数据写入完成：用户 ${userId}，事件 ${inserted} 条`);
  console.log(`实时特征覆盖 ${realtimeUsers} 个用户，画像落库 ${saved} 个用户`);
  console.log('打开大屏 → 用户画像 即可查看效果');
}

interface DemoEvent {
  userId: number;
  action: Action;
  resourceType: 'product' | 'poi';
  resourceId: string;
  category: string | null;
  apiPath: string;
  createdAt: Date;
  duration?: number;
  index: number;
}

async function insertEvent(event: DemoEvent): Promise<void> {
  const params = {
    action: event.action,
    resourceType: event.resourceType,
    resourceId: event.resourceId,
    category: event.category ?? undefined,
    page: event.resourceType === 'product' ? 'detail' : 'poi',
    duration: event.duration,
    extra: event.duration ? { duration: event.duration } : undefined,
    client_ts: event.createdAt.getTime(),
  };

  await executeWrite(
    `INSERT INTO operation_log
       (trace_id, user_id, api_path, http_method, request_params, response_code, duration_ms, ip, user_agent, created_at)
     VALUES (?, ?, ?, 'CLICK', ?, 200, ?, '127.0.0.1', 'demo-seed', ?)`,
    [
      `demo-seed-${event.createdAt.getTime()}-${event.index}`,
      event.userId,
      event.apiPath,
      JSON.stringify(params),
      event.duration ?? null,
      event.createdAt,
    ]
  );
}

main()
  .catch(error => {
    console.error(`演示数据生成失败: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeRedis();
    await closeDb();
  });
