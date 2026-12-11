/**
 * @file 画像演示数据清理脚本
 * @description 删除 demo:seed 写入的事件与画像缓存，不影响真实埋点。
 *              用法：npm run demo:reset [userId]
 */

import { executeWrite, closeDb } from '../analytics/db.js';
import { initUserProfileTable, refreshAllUserProfiles } from '../analytics/profileService.js';
import { initTables as initLogTables } from '../services/logService.js';
import { closeRedis, getRedisClient, initRedis } from '../common/redis.js';

async function main(): Promise<void> {
  const userId = Number(process.argv[2]) || 1;
  await initRedis();
  await initLogTables();
  await initUserProfileTable();

  const result = await executeWrite<{ affectedRows: number }>(
    "DELETE FROM operation_log WHERE trace_id LIKE 'demo-seed-%'"
  );
  await executeWrite('DELETE FROM user_profile WHERE user_id = ?', [userId]);

  const redis = getRedisClient();
  if (redis) {
    await redis.del(`scenic:rt:profile:${userId}`, 'scenic:hot:targets');
  }

  // 用剩余的真实事件重建画像，避免删掉演示数据后画像空白
  const saved = await refreshAllUserProfiles(7);

  console.log(`已清理演示事件 ${result.affectedRows} 条，用户 ${userId} 画像已重置`);
  console.log(`剩余真实数据重建画像 ${saved} 个用户`);
}

main()
  .catch(error => {
    console.error(`演示数据清理失败: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeRedis();
    await closeDb();
  });
