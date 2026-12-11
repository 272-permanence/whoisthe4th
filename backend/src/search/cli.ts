/**
 * @file 搜索模块命令行工具
 * @author 第八组（成员C）
 * @description 用法（在 backend 目录）：
 *   node dist/search/cli.js health
 *   node dist/search/cli.js reindex [--recreate]
 *   node dist/search/cli.js sync
 *   node dist/search/cli.js seed [--count=10000000] [--batch=2000] [--reset=true]
 */

import { seedBigData } from './bigData.js';
import { es, esHealth, ES_BIG_INDEX, ES_INDEX } from './esClient.js';
import { ensureIndices } from './schema.js';
import { fullReindex, syncPendingChanges } from './sync.js';
import { indexStats } from './searchService.js';

/** 读取 --key=value 形式的参数 */
function arg(name: string, fallback?: string): string | undefined {
  const hit = process.argv.find((item) => item.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
}

async function main(): Promise<void> {
  const command = process.argv[2] || 'health';

  if (command === 'health') {
    const health = await esHealth();
    const stats = health.ok ? await indexStats() : { business: 0, big: 0 };
    console.log(JSON.stringify({ health, stats }, null, 2));
    return;
  }

  if (command === 'reindex') {
    const recreate = arg('recreate') === 'true';
    if (recreate) {
      // 与 fullReindex 保持一致：只重建业务索引
      await es('DELETE', `/${ES_INDEX}`).catch(() => undefined);
    }
    await ensureIndices(false);
    console.log(JSON.stringify(await fullReindex(recreate), null, 2));
    return;
  }

  if (command === 'sync') {
    console.log(JSON.stringify(await syncPendingChanges(1000), null, 2));
    return;
  }

  if (command === 'seed') {
    const count = Number(arg('count', '10000000'));
    const batch = Number(arg('batch', '2000'));
    // --reset=true：清空压测索引后从第 0 条开始灌（默认按已有条数断点续传）
    if (arg('reset') === 'true') {
      await es('DELETE', `/${ES_BIG_INDEX}`).catch(() => undefined);
      await ensureIndices(false);
      console.log(`已清空压测索引 ${ES_BIG_INDEX}`);
    }
    console.log(`开始灌数：${count.toLocaleString()} 条，每批 ${batch} 条`);
    const result = await seedBigData(count, batch, (message) => console.log(`  ${message}`));
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  console.log('未知命令，可用：health | reindex | sync | seed');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
