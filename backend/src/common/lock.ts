/**
 * @file 公共层：Redis 分布式锁
 * @description 定时任务在多实例（PM2 cluster / 多节点）部署时只允许一个节点执行。
 *              Redis 不可用时退化为本机执行，保证单机开发环境仍可正常工作。
 */

import { getRedisClient } from './redis.js';

/** 释放锁的 Lua 脚本：只有持有者才能删除，避免误删别人的锁 */
const RELEASE_SCRIPT = `
  if redis.call('get', KEYS[1]) == ARGV[1] then
    return redis.call('del', KEYS[1])
  end
  return 0
`;

/**
 * 尝试获取锁并执行任务
 * @param key 锁键名
 * @param ttlMs 锁持有时间（毫秒），需大于任务最长执行时间
 * @param task 要执行的任务
 * @returns 任务结果；未抢到锁时返回 null
 */
export async function withRedisLock<T>(
  key: string,
  ttlMs: number,
  task: () => Promise<T>
): Promise<T | null> {
  const redis = getRedisClient();
  // Redis 不可用时退化为单机执行
  if (!redis) return task();

  const token = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const acquired = await redis.set(key, token, 'PX', ttlMs, 'NX');
  if (acquired !== 'OK') return null;

  try {
    return await task();
  } finally {
    try {
      await redis.eval(RELEASE_SCRIPT, 1, key, token);
    } catch {
      // 锁过期自动释放，释放失败不影响任务结果
    }
  }
}
