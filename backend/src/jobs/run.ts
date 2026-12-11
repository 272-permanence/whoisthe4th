/**
 * @file 定时任务手动执行入口
 * @description 现场演示时不用等到凌晨 2 点，可直接：
 *   npm run job:daily     # 全量重算画像
 *   npm run job:realtime  # 刷新最近 5 分钟实时特征
 *   npm run job:hot       # 刷新热门对象缓存
 *   npm run job:all       # 依次执行以上全部
 */

import { initTables as initLogTables } from '../services/logService.js';
import { initUserProfileTable } from '../analytics/profileService.js';
import { closeDb } from '../analytics/db.js';
import { closeRedis, initRedis } from '../common/redis.js';
import { runDailyJob, runHotTargetsJob, runRealtimeJob } from './scheduler.js';

async function main(): Promise<void> {
  const command = (process.argv[2] ?? 'all').toLowerCase();

  await initRedis();
  await initLogTables();
  await initUserProfileTable();

  switch (command) {
    case 'daily': {
      const saved = await runDailyJob('cli');
      console.log(`每日画像任务完成，写入 ${saved ?? 0} 个用户`);
      break;
    }
    case 'realtime': {
      const users = await runRealtimeJob('cli');
      console.log(`实时特征任务完成，覆盖 ${users ?? 0} 个用户`);
      break;
    }
    case 'hot': {
      const count = await runHotTargetsJob('cli');
      console.log(`热门对象任务完成，写入 ${count ?? 0} 条`);
      break;
    }
    case 'all': {
      const users = await runRealtimeJob('cli');
      const hot = await runHotTargetsJob('cli');
      const saved = await runDailyJob('cli');
      console.log(`全部任务完成：实时特征 ${users ?? 0} 个用户，热门对象 ${hot ?? 0} 条，画像 ${saved ?? 0} 个用户`);
      break;
    }
    default:
      console.error(`未知任务: ${command}，可选 daily | realtime | hot | all`);
      process.exitCode = 1;
  }
}

main()
  .catch(error => {
    console.error(`定时任务执行失败: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeRedis();
    await closeDb();
  });
