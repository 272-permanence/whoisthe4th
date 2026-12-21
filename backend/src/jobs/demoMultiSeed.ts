/**
 * 多用户演示数据脚本：给用户 1、2、3、4 都造一批行为，方便大屏切换看不同画像。
 * 用法：$env:DB_USER='scenic'; $env:DB_PASSWORD='root'; npm run demo:multi
 */

import { executeRead, executeWrite, closeDb } from '../analytics/db.js';
import { initUserProfileTable, refreshAllUserProfiles, refreshRealtimeFeatures } from '../analytics/profileService.js';
import { initTables as initLogTables } from '../services/logService.js';
import { listProducts } from '../services/authDb.js';
import { closeRedis, initRedis } from '../common/redis.js';

type Action = 'click' | 'like' | 'favorite' | 'share' | 'dwell';

interface UserSeed {
  userId: number;
  /** 历史事件数 */
  history: number;
  /** 最近5分钟实时事件数 */
  realtime: number;
  /** 行为池 */
  actions: Action[];
  /** 行为偏好（注释用） */
  tag: string;
  /** 数据来源：商品占比 0~1，0 表示全景点 */
  productRatio: number;
}

const USER_SEEDS: UserSeed[] = [
  { userId: 1, history: 200, realtime: 35, actions: ['click','click','click','like','like','like','like','favorite','favorite','favorite','share','dwell','dwell'], tag: '高频活跃、偏好点赞、收藏倾向', productRatio: 0.7 },
  { userId: 2, history: 150, realtime: 22, actions: ['click','click','dwell','dwell','dwell','dwell','share','share','share','favorite','like'], tag: '深度浏览、偏好分享', productRatio: 0.5 },
  { userId: 3, history: 90, realtime: 12, actions: ['click','click','favorite','favorite','favorite','favorite','favorite','like','share','dwell'], tag: '收藏倾向、偏好商品', productRatio: 0.9 },
  { userId: 4, history: 45, realtime: 5, actions: ['click','click','click','like','like','dwell','share'], tag: '景点导向、偶尔点赞', productRatio: 0.1 },
];

async function main(): Promise<void> {
  await initRedis();
  await initLogTables();
  await initUserProfileTable();

  // 幂等保护：容器每次启动都会执行，已有演示数据则跳过，避免重复堆叠
  const existing = await executeRead<Array<{ cnt: number }>>(
    "SELECT COUNT(*) AS cnt FROM operation_log WHERE user_agent LIKE 'demo-multi%'"
  ).catch(() => [{ cnt: 0 }]);
  if (Number(existing[0]?.cnt ?? 0) > 0) {
    console.log('已存在演示数据，跳过本次造数');
    return;
  }

  const products = await listProducts();
  const pois = await executeRead<Array<{ id: number; name: string }>>(
    'SELECT id, name FROM poi ORDER BY id LIMIT 10'
  ).catch(() => []);

  if (products.length === 0 && pois.length === 0) {
    console.error('没有商品或景点，请先造基础数据');
    return;
  }

  const now = Date.now();
  let inserted = 0;

  for (const seed of USER_SEEDS) {
    console.log(`[user${seed.userId}] 造数：历史 ${seed.history} 条 + 实时 ${seed.realtime} 条（${seed.tag}）`);
    // 两批：历史事件（近7天随机）和实时事件（近5分钟）
    const batches: Array<{ count: number; windowMinutes: number }> = [
      { count: seed.history, windowMinutes: 7 * 24 * 60 },
      { count: seed.realtime, windowMinutes: 5 },
    ];

    for (const batch of batches) {
      for (let i = 0; i < batch.count; i += 1) {
        const action = seed.actions[Math.floor(Math.random() * seed.actions.length)];
        // productRatio 决定走商品还是景点
        const useProduct = products.length > 0 && (pois.length === 0 || Math.random() < seed.productRatio);
        const product = useProduct ? products[Math.floor(Math.random() * products.length)] : null;
        const poi = useProduct ? null : pois[Math.floor(Math.random() * pois.length)];
        const createdAt = new Date(now - Math.floor(Math.random() * batch.windowMinutes * 60 * 1000));
        const duration = action === 'dwell' ? 15 + Math.floor(Math.random() * 80) : undefined;

        await executeWrite(
          `INSERT INTO operation_log
             (trace_id, user_id, api_path, http_method, request_params, response_code, duration_ms, ip, user_agent, created_at)
           VALUES (?, ?, ?, 'CLICK', ?, 200, ?, '127.0.0.1', 'demo-multi', ?)`,
          [
            `demo-multi-${seed.userId}-${batch.windowMinutes}-${i}`,
            seed.userId,
            product ? `/shop/${product.id}` : `/poi/${poi!.id}`,
            JSON.stringify({
              action,
              resourceType: product ? 'product' : 'poi',
              resourceId: String(product ? product.id : poi!.id),
              category: product ? product.category ?? '未分类' : undefined,
              page: product ? 'detail' : 'poi',
              duration,
              extra: duration ? { duration } : undefined,
              client_ts: createdAt.getTime(),
            }),
            duration ?? null,
            createdAt,
          ]
        );
        inserted += 1;
      }
    }
  }

  const realtimeUsers = await refreshRealtimeFeatures(5);
  const saved = await refreshAllUserProfiles(7);

  console.log(`多用户数据写入完成：4 个用户，共 ${inserted} 条事件`);
  console.log(`实时特征覆盖 ${realtimeUsers} 个用户，画像落库 ${saved} 个用户`);
  console.log('大屏用户画像切换用户1/2/3/4 即可看到不同画像');
}

main()
  .catch(err => { console.error(err instanceof Error ? err.message : String(err)); process.exitCode = 1; })
  .finally(async () => { await closeRedis(); await closeDb(); process.exit(process.exitCode ?? 0); });
