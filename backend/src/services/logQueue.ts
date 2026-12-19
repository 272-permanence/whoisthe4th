/**
 * @file 日志消息队列（成员D · 数据洞察）日志异步落库
 * @description 用 Redis Stream 解耦「业务写日志」与「日志落库」：
 *              - 生产者：业务侧调用 saveXxxLog 时先按分区键哈希到固定分区，XADD 到该分区 Stream，立即返回，不阻塞业务响应
 *              - 消费者：每个分区一个独立消费者，XREADGROUP 拉取后逐条 await 落库再 XACK；同一分区内严格有序
 *              - 分区键：优先 user_id，其次 trace_id，最后按日志类型；同一 key 恒定落到同一分区，保证同一业务对象的日志不乱序
 *              消息结构：{ type: 'error' | 'operation' | 'login', payload: JSON 字符串, partitionKey: 分区键 }
 *              Redis 不可用时生产者返回 false，由 logService 降级为直写 MySQL。
 */

import type Redis from 'ioredis';
import { config } from '../config.js';
import { createLogger } from '../common/logger.js';
import { createRedisClient, getRedisClient } from '../common/redis.js';
import { executeWrite } from '../analytics/db.js';

const log = createLogger('log-queue');

/** 日志类型，对应三张日志表 */
export type LogType = 'error' | 'operation' | 'login';

/** 一次拉取的最大消息数 */
const READ_COUNT = 50;
/** XREADGROUP 阻塞等待毫秒数 */
const READ_BLOCK_MS = 2000;
/** 消费异常后的重试间隔 */
const RETRY_DELAY_MS = 1000;
/** Stream 近似裁剪上限：只保留最近 10 万条，防止 Redis 内存无限增长（堆积治理） */
const STREAM_MAXLEN = 100_000;
/** 消费幂等标记的保留时间（秒），需大于消息可能被重投递的时间窗口 */
const DEDUP_TTL_SECONDS = 6 * 3600;
/** pending 巡检间隔：每分钟认领一次超时未确认的消息 */
const RECLAIM_INTERVAL_MS = 60_000;
/** 判定「超时未确认」的空闲阈值：60 秒没 ACK 才认领，避免抢走正在处理的消息 */
const RECLAIM_MIN_IDLE_MS = 60_000;
/** 单条消息最大重投递次数，超过后转死信 Stream */
const MAX_RETRY = 3;
/** 死信 Stream 后缀（完整键名 = 分区 Stream + ':dead'） */
const DEAD_STREAM_SUFFIX = ':dead';
/** 分区数量：按分区键哈希到固定分区，同一分区由单消费者串行处理，从而保证有序 */
const PARTITION_COUNT = 4;

/** 每个分区一个独立消费者连接，避免多个阻塞读互相抢同一连接 */
const consumerClients: (Redis | null)[] = Array.from({ length: PARTITION_COUNT }, () => null);
let running = false;
/** pending 巡检定时器 */
let reclaimTimer: ReturnType<typeof setInterval> | null = null;

/** 分区 Stream 键名 */
function partitionStream(partition: number): string {
  return `${config.redis.logStream}:p${partition}`;
}

/** 分区消费组名 */
function partitionGroup(partition: number): string {
  return `${config.redis.logGroup}:p${partition}`;
}

/** 分区消费者名，多节点时按进程区分，便于排查消息归属 */
function consumerName(partition: number): string {
  return `node-${process.pid}-p${partition}`;
}

/** 分区死信 Stream 键名 */
function deadStreamKey(partition: number): string {
  return `${partitionStream(partition)}${DEAD_STREAM_SUFFIX}`;
}

/** 消费幂等键：带分区前缀，避免不同分区的消息 id 相同导致误判 */
function dedupKey(partition: number, id: string): string {
  return `${partitionStream(partition)}:done:${id}`;
}

/** 重试计数键：带分区前缀 */
function retryKey(partition: number, id: string): string {
  return `${partitionStream(partition)}:retry:${id}`;
}

/**
 * 分区键提取：优先 user_id，其次 trace_id，最后退回日志类型。
 * 同一用户 / 同一请求链路 / 同类日志落到固定分区；分区内单消费者串行落库，因此消息有序。
 */
export function partitionKeyOf(type: LogType, payload: Record<string, unknown>): string {
  const userId = payload.user_id ?? payload.userId;
  if ((typeof userId === 'string' || typeof userId === 'number') && userId !== '') return `u:${String(userId)}`;
  const traceId = payload.trace_id ?? payload.traceId;
  if (typeof traceId === 'string' && traceId) return `t:${traceId}`;
  return `type:${type}`;
}

/**
 * 稳定哈希：同一分区键恒定映射到同一分区（0..PARTITION_COUNT-1）。
 * 31 进制累乘，纯字符串计算、无随机性，进程重启后分区结果不变。
 */
export function partitionOf(key: string): number {
  let hash = 0;
  for (let i = 0; i < key.length; i += 1) {
    hash = (Math.imul(hash, 31) + key.charCodeAt(i)) >>> 0;
  }
  return hash % PARTITION_COUNT;
}

/**
 * 生产一条日志消息：先算分区键，再写入对应分区 Stream
 * @returns true 表示已入队；false 表示 Redis 不可用，调用方应自行降级
 */
export async function enqueueLog(type: LogType, payload: Record<string, unknown>): Promise<boolean> {
  const client = getRedisClient();
  if (!client) return false;

  const partitionKey = partitionKeyOf(type, payload);
  const partition = partitionOf(partitionKey);
  try {
    // MAXLEN ~ 近似裁剪：生产端限长，避免消费者长时间挂掉把 Redis 撑爆
    await client.xadd(
      partitionStream(partition),
      'MAXLEN', '~', STREAM_MAXLEN,
      '*',
      'type', type,
      'payload', JSON.stringify(payload),
      'partitionKey', partitionKey
    );
    return true;
  } catch (error) {
    log.ERROR(`日志入队失败 type=${type} partition=${partition}: ${String(error)}`);
    return false;
  }
}

/**
 * 把一条日志消息写入 MySQL 主库
 * 消费者与降级路径共用，保证两种方式落库结构完全一致
 */
export async function persistLog(type: LogType, payload: Record<string, unknown>): Promise<void> {
  switch (type) {
    case 'error':
      await executeWrite(
        `INSERT INTO error_log
          (trace_id, error_type, error_code, stack, route, service, user_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          param(payload.trace_id),
          param(payload.error_type),
          param(payload.error_code),
          param(payload.stack),
          param(payload.route),
          param(payload.service),
          param(payload.user_id)
        ]
      );
      return;

    case 'operation':
      await executeWrite(
        `INSERT INTO operation_log
          (trace_id, user_id, api_path, http_method, request_params,
           response_code, duration_ms, ip, user_agent)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          param(payload.trace_id),
          param(payload.user_id),
          param(payload.api_path),
          param(payload.http_method),
          param(payload.request_params),
          param(payload.response_code),
          param(payload.duration_ms),
          param(payload.ip),
          param(payload.user_agent)
        ]
      );
      return;

    case 'login':
      await executeWrite(
        `INSERT INTO login_log
          (trace_id, username, ip, login_result, fail_reason)
         VALUES (?, ?, ?, ?, ?)`,
        [
          param(payload.trace_id),
          param(payload.username),
          param(payload.ip),
          param(payload.login_result),
          param(payload.fail_reason)
        ]
      );
      return;
  }
}

/**
 * 启动日志消费者（应用启动时调用，须在日志表初始化之后）
 * 为每个分区建一个消费组 + 一条独立连接 + 一个串行消费循环
 */
export async function startLogQueueConsumer(): Promise<void> {
  if (running) return;

  // 第一步：用一个连接创建所有分区的 Stream 与消费组
  const bootstrap = createRedisClient('log-consumer-bootstrap');
  try {
    await bootstrap.connect();
    for (let p = 0; p < PARTITION_COUNT; p += 1) {
      try {
        await bootstrap.xgroup('CREATE', partitionStream(p), partitionGroup(p), '$', 'MKSTREAM');
      } catch (error) {
        // 消费组已存在会抛 BUSYGROUP，属于正常情况
        if (!String(error).includes('BUSYGROUP')) throw error;
      }
    }
  } catch (error) {
    bootstrap.disconnect();
    log.ERROR(`日志消费者初始化失败: ${String(error)}`);
    return;
  }
  bootstrap.disconnect();

  // 第二步：每个分区一条独立连接，各自阻塞读取并串行落库
  running = true;
  for (let p = 0; p < PARTITION_COUNT; p += 1) {
    const client = createRedisClient(`log-consumer-p${p}`);
    try {
      await client.connect();
      consumerClients[p] = client;
      void consumeLoop(p, client);
    } catch (error) {
      log.ERROR(`日志消费者分区 ${p} 连接失败: ${String(error)}`);
    }
  }

  // pending 巡检：消费者中途崩溃/落库失败的消息不会永远卡在 pending
  reclaimTimer = setInterval(() => {
    void recoverPending();
  }, RECLAIM_INTERVAL_MS);
  log.INFO(
    `日志消费者已启动 partitions=${PARTITION_COUNT} baseStream=${config.redis.logStream} group=${config.redis.logGroup}`
  );
}

/**
 * 停止日志消费者（应用退出时调用）
 */
export async function stopLogQueueConsumer(): Promise<void> {
  running = false;
  if (reclaimTimer) {
    clearInterval(reclaimTimer);
    reclaimTimer = null;
  }
  for (let p = 0; p < PARTITION_COUNT; p += 1) {
    const client = consumerClients[p];
    consumerClients[p] = null;
    if (!client) continue;
    try {
      await client.quit();
    } catch {
      client.disconnect();
    }
  }
  log.INFO('日志消费者已停止');
}

/** 分区消费主循环：阻塞读取 → 落库 → XACK；同一分区内逐条 await，保证有序 */
async function consumeLoop(partition: number, client: Redis): Promise<void> {
  const stream = partitionStream(partition);
  const group = partitionGroup(partition);
  while (running) {
    try {
      // ioredis 未给 XREADGROUP 标注返回类型，这里按协议结构断言
      const reply = (await client.xreadgroup(//从redis stream读取消息
        'GROUP', group, consumerName(partition),
        'COUNT', READ_COUNT,
        'BLOCK', READ_BLOCK_MS,
        'STREAMS', stream, '>'
      )) as [string, [string, string[]][]][] | null;

      for (const [, messages] of reply ?? []) {
        for (const [id, fields] of messages) {
          await handleMessage(client, partition, id, fields);//处理消息 写进sql
        }
      }
    } catch (error) {
      if (!running) return;
      log.ERROR(`日志消费异常 partition=${partition}，${RETRY_DELAY_MS}ms 后重试: ${String(error)}`);
      await sleep(RETRY_DELAY_MS);
    }
  }
}

/**
 * 处理单条消息：幂等去重 → 落库 → XACK
 * 去重键用 SET NX 抢占，保证同一条消息被重复投递时只写一次库
 */
async function handleMessage(client: Redis, partition: number, id: string, fields: string[]): Promise<void> {
  const message = parseMessage(fields);
  if (!message) {
    log.WARN(`日志消息格式非法，已丢弃 partition=${partition} id=${id}`);
    await client.xack(partitionStream(partition), partitionGroup(partition), id);
    return;
  }

  const key = dedupKey(partition, id);
  const first = await client.set(key, '1', 'EX', DEDUP_TTL_SECONDS, 'NX');
  if (first !== 'OK') {
    // 已经处理过（重复消费），直接确认，不再落库
    await client.xack(partitionStream(partition), partitionGroup(partition), id);
    return;
  }

  try {
    await persistLog(message.type, message.payload);//持久化
    await client.xack(partitionStream(partition), partitionGroup(partition), id);
  } catch (error) {
    // 落库失败：撤掉去重标记并故意不 ACK，消息留在 pending，由 recoverPending 认领重试
    await client.del(key).catch(() => undefined);
    log.ERROR(`日志落库失败 partition=${partition} id=${id}，保留在待确认队列: ${String(error)}`);
  }
}

/**
 * pending 巡检：认领超时未 ACK 的消息并重试，超过上限转入死信 Stream
 * 对应标准里「消息丢失」的兜底手段（三端确认 + 重投递 + 死信）
 */
async function recoverPending(): Promise<void> {
  if (!running) return;

  for (let p = 0; p < PARTITION_COUNT; p += 1) {
    const client = consumerClients[p];
    if (!client) continue;
    const stream = partitionStream(p);
    const group = partitionGroup(p);

    try {
      // XAUTOCLAIM 返回 [下一个游标, 认领到的消息, 已被删除的消息 id]
      const reply = (await client.xautoclaim(
        stream,
        group,
        consumerName(p),
        RECLAIM_MIN_IDLE_MS,
        '0-0',
        'COUNT',
        READ_COUNT
      )) as [string, [string, string[]][]?, string[]?] | null;

      const messages = reply?.[1] ?? [];
      if (messages.length === 0) continue;

      for (const [id, fields] of messages) {
        const message = parseMessage(fields);
        if (!message) {
          await client.xack(stream, group, id);
          continue;
        }

        const key = retryKey(p, id);
        const attempts = await client.incr(key);
        await client.expire(key, DEDUP_TTL_SECONDS);

        if (attempts > MAX_RETRY) {
          // 重试耗尽：转死信 Stream 保留现场，ACK 原消息避免无限占用 pending
          await client.xadd(
            deadStreamKey(p),
            '*',
            'type', message.type,
            'payload', JSON.stringify(message.payload),
            'failed_id', id,
            'reason', 'retry-exhausted'
          );
          await client.xack(stream, group, id);
          await client.del(key);
          log.ERROR(`日志消息重试 ${MAX_RETRY} 次仍失败，已转死信 partition=${p} id=${id}`);
          continue;
        }

        try {
          await persistLog(message.type, message.payload);
          await client.set(dedupKey(p, id), '1', 'EX', DEDUP_TTL_SECONDS);
          await client.xack(stream, group, id);
          await client.del(key);
        } catch (error) {
          log.ERROR(`日志消息重试第 ${attempts} 次仍失败 partition=${p} id=${id}: ${String(error)}`);
        }
      }

      log.INFO(`pending 巡检：分区 ${p} 认领并重试 ${messages.length} 条超时消息`);
    } catch (error) {
      if (!running) return;
      log.WARN(`pending 巡检异常 partition=${p}: ${String(error)}`);
    }
  }
}

/** 队列运行状态（堆积治理的可观测入口，供 /api/v1/logs/queue 展示） */
export interface LogQueueStats {
  /** Redis 是否可用（false 表示已降级为直写 MySQL） */
  enabled: boolean;
  stream: string;
  group: string;
  /** 分区数量（分区键哈希空间） */
  partitions: number;
  /** 所有分区 Stream 消息总数 */
  streamLength: number;
  /** 所有分区已投递但未 ACK 的消息数 */
  pendingCount: number;
  /** 所有分区死信消息数 */
  deadLetters: number;
}

/** 读取所有分区的队列长度 / pending / 死信数量并汇总 */
export async function getQueueStats(): Promise<LogQueueStats> {
  const stats: LogQueueStats = {
    enabled: false,
    stream: config.redis.logStream,
    group: config.redis.logGroup,
    partitions: PARTITION_COUNT,
    streamLength: 0,
    pendingCount: 0,
    deadLetters: 0
  };

  const client = getRedisClient();
  if (!client) return stats;
  stats.enabled = true;

  try {
    for (let p = 0; p < PARTITION_COUNT; p += 1) {
      stats.streamLength += Number(await client.xlen(partitionStream(p))) || 0;
      const pending = (await client.xpending(
        partitionStream(p),
        partitionGroup(p)
      )) as unknown[];
      stats.pendingCount += Number(Array.isArray(pending) ? pending[0] : 0) || 0;
      stats.deadLetters += Number(await client.xlen(deadStreamKey(p))) || 0;
    }
  } catch (error) {
    log.WARN(`读取日志队列状态失败: ${String(error)}`);
  }

  return stats;
}

/** 解析 Stream 字段数组 ['type','error','payload','{...}','partitionKey','u:1'] */
function parseMessage(fields: string[]): { type: LogType; payload: Record<string, unknown> } | null {
  let type = '';
  let rawPayload = '';
  for (let i = 0; i + 1 < fields.length; i += 2) {
    if (fields[i] === 'type') type = fields[i + 1];
    if (fields[i] === 'payload') rawPayload = fields[i + 1];
  }

  if (type !== 'error' && type !== 'operation' && type !== 'login') return null;
  try {
    const payload = JSON.parse(rawPayload) as Record<string, unknown>;
    return { type, payload };
  } catch {
    return null;
  }
}

/** 把消息中的任意值转成 SQL 参数（对象统一序列化为 JSON 字符串） */
function param(value: unknown): string | number | boolean | Date | null {
  if (value === undefined || value === null) return null;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' || value instanceof Date) {
    return value;
  }
  return JSON.stringify(value);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
