/**
 * @file 日志队列分区键单元测试
 * @description 验证「消息不乱序（分区键）」的核心保证：
 *              同一业务 key 恒定映射到同一分区，分区内由单消费者串行落库，因此同一 key 的消息有序。
 *              纯函数直测：只测 partitionKeyOf / partitionOf，不连 Redis、不连数据库。
 */

import { describe, it, expect } from 'vitest';
import { partitionKeyOf, partitionOf } from '../logQueue.js';

describe('日志队列分区键', () => {
  describe('partitionKeyOf - 分区键提取', () => {
    it('有 user_id 时优先用 user_id 作为分区键', () => {
      expect(partitionKeyOf('login', { user_id: 42, trace_id: 't-1' })).toBe('u:42');
    });

    it('无 user_id 时用 trace_id 作为分区键', () => {
      expect(partitionKeyOf('operation', { trace_id: 't-9' })).toBe('t:t-9');
    });

    it('都没有时退回日志类型作为分区键', () => {
      expect(partitionKeyOf('error', {})).toBe('type:error');
    });
  });

  describe('partitionOf - 稳定哈希分区', () => {
    it('同一分区键恒定落到同一分区（重复多次结果一致）', () => {
      const key = 'u:42';
      const first = partitionOf(key);
      for (let i = 0; i < 100; i += 1) {
        expect(partitionOf(key)).toBe(first);
      }
    });

    it('分区号始终落在 0..PARTITION_COUNT-1 范围内', () => {
      for (let i = 0; i < 200; i += 1) {
        const p = partitionOf(`user-${i}`);
        expect(p).toBeGreaterThanOrEqual(0);
        expect(p).toBeLessThan(4);
      }
    });

    it('不同分区键会分散到多个分区（不是全部挤在一个分区）', () => {
      const buckets = new Set<number>();
      for (let i = 0; i < 200; i += 1) {
        buckets.add(partitionOf(`user-${i}`));
      }
      expect(buckets.size).toBeGreaterThan(1);
    });

    it('同一用户的不同类型日志落到同一分区（保证同一用户日志有序）', () => {
      const loginKey = partitionKeyOf('login', { user_id: 7 });
      const opKey = partitionKeyOf('operation', { user_id: 7 });
      const errKey = partitionKeyOf('error', { user_id: 7 });
      expect(partitionOf(loginKey)).toBe(partitionOf(opKey));
      expect(partitionOf(opKey)).toBe(partitionOf(errKey));
    });
  });
});
