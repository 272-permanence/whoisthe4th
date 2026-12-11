/**
 * @file 千万级测试数据灌入（深分页演示用）
 * @author 第八组（成员C）
 * @description 分批生成确定性语料写入 ES，支持断点续传（按已有文档数继续）、
 *              进度查询与后台异步执行。
 */

import { bulkIndex, countDocs, ES_BIG_INDEX, es } from './esClient.js';
import { ensureIndices, ensureResultWindow } from './schema.js';

/** 灌数进度 */
export interface SeedProgress {
  running: boolean;
  total: number;
  done: number;
  index: string;
  startedAt?: string;
  finishedAt?: string;
  error?: string;
}

let progress: SeedProgress = { running: false, total: 0, done: 0, index: ES_BIG_INDEX };

/** 读取当前进度 */
export function seedStatus(): SeedProgress {
  return { ...progress };
}

const CITIES = ['杭州', '苏州', '南京', '上海', '成都', '西安', '厦门', '青岛', '长沙', '昆明'];
const SCENICS = ['西湖', '灵隐寺', '雷峰塔', '千岛湖', '宋城', '西溪湿地', '拙政园', '夫子庙', '鼓浪屿', '栈桥'];
const CATEGORIES = ['景点', '餐饮', '住宿', '文创', '演艺', '服务'];
const SUFFIXES = ['景区', '文化馆', '体验中心', '游客中心', '主题馆', '街区分部'];

/**
 * 生成第 i 条语料（确定性，便于断点续传与结果复现）
 * @param i 序号
 */
export function makeDoc(i: number): Record<string, unknown> & { id: number } {
  const city = CITIES[i % CITIES.length];
  const scenic = SCENICS[Math.floor(i / 7) % SCENICS.length];
  const category = CATEGORIES[Math.floor(i / 11) % CATEGORIES.length];
  const suffix = SUFFIXES[Math.floor(i / 13) % SUFFIXES.length];
  const day = (i % 28) + 1;
  return {
    id: i,
    title: `${city}${scenic}${suffix}${i % 997}`,
    summary: `${city}${scenic}${suffix}，编号 ${i}，${category}场景，距市中心 ${(i % 50) + 1} 公里，评分 ${(4 + (i % 10) / 10).toFixed(1)}。`,
    category,
    city,
    rating: 4 + (i % 10) / 10,
    popularity: i % 100000,
    updated_at: `2026-${String((i % 12) + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}T08:00:00Z`
  };
}

/**
 * 灌入测试数据
 * @param total 目标总条数（默认一千万）
 * @param batchSize 每批条数
 * @param onLog 日志回调
 */
export async function seedBigData(
  total = 10_000_000,
  batchSize = 2000,
  onLog: (message: string) => void = () => undefined
): Promise<SeedProgress> {
  if (progress.running) {
    throw new Error('已有灌数任务在执行中');
  }
  progress = {
    running: true,
    total,
    done: 0,
    index: ES_BIG_INDEX,
    startedAt: new Date().toISOString()
  };

  try {
    await ensureIndices(false);
    await ensureResultWindow(ES_BIG_INDEX);

    // 灌数期间关闭刷新，写入完成后再恢复，吞吐可提升数倍
    await es('PUT', `/${ES_BIG_INDEX}/_settings`, { index: { refresh_interval: '-1' } }).catch(() => undefined);
    const existing = await countDocs(ES_BIG_INDEX);
    let written = Math.min(existing, total);
    progress.done = written;
    if (existing > 0) {
      onLog(`检测到已有 ${existing} 条，从第 ${written} 条继续（断点续传）`);
    }

    while (written < total) {
      const end = Math.min(written + batchSize, total);
      const docs: Array<Record<string, unknown> & { id: number }> = [];
      for (let i = written; i < end; i += 1) {
        docs.push(makeDoc(i));
      }
      await bulkIndex(ES_BIG_INDEX, docs, batchSize);
      written = end;
      progress.done = written;
      if (written % 100000 === 0 || written === total) {
        onLog(`已写入 ${written.toLocaleString()} / ${total.toLocaleString()}`);
      }
    }

    progress.finishedAt = new Date().toISOString();
    return { ...progress };
  } catch (error) {
    progress.error = error instanceof Error ? error.message : String(error);
    throw error;
  } finally {
    progress.running = false;
    // 恢复实时刷新，保证灌数结束后可立即检索到新数据
    await es('PUT', `/${ES_BIG_INDEX}/_settings`, { index: { refresh_interval: '1s' } })
      .then(() => es('POST', `/${ES_BIG_INDEX}/_refresh`))
      .catch(() => undefined);
  }
}

/** 后台启动灌数（不阻塞 HTTP 请求） */
export function startSeedInBackground(total: number, batchSize = 2000): SeedProgress {
  void seedBigData(total, batchSize, (message) => {
    // eslint-disable-next-line no-console
    console.log(`[es-seed] ${message}`);
  }).catch((error) => {
    // eslint-disable-next-line no-console
    console.error('[es-seed] 失败：', error instanceof Error ? error.message : error);
  });
  return seedStatus();
}
