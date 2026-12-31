package com.eight.scenic.modules.logs.queue;

import com.eight.scenic.modules.logs.mapper.LogsMapper;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;

import java.util.*;

/**
 * 日志消息队列——对齐 Express 版 services/logQueue.ts 的核心语义：
 *
 * <pre>
 * 【生产者】enqueueLog(type, payload)
 *   - 按分区键哈希到固定分区（user_id → trace_id → type）
 *   - XADD 到 logs:stream:p{partition}
 *   - Redis 不可用时返回 false，调用方降级直写 MySQL
 *
 * 【落库】persistLog(type, payload)
 *   - 消费者与降级路径共用，两种方式落库结构完全一致
 *
 * 【队列状态】getQueueStats()
 *   - 供 /api/v1/logs/queue 展示 Stream 长度 / 死信数量
 * </pre>
 *
 * <p>本 PR 简化版：实现生产者 + 落库 + 状态查询；
 * 消费者线程（XREADGROUP 阻塞读 + XACK + 死信转移）等 Redis 本地起服务后再补，
 * 先保证 Redis 不可用时能直写 MySQL 不丢日志。
 *
 * @author 第八组（成员D · logs 模块 · Redis Stream 队列）
 */
@Component
public class LogQueue {

    private static final Logger log = LoggerFactory.getLogger(LogQueue.class);

    private static final int PARTITION_COUNT = 4;
    private static final long STREAM_MAXLEN = 100_000;

    private final StringRedisTemplate redis;
    private final LogsMapper logsMapper;
    private final ObjectMapper objectMapper;

    public LogQueue(StringRedisTemplate redis, LogsMapper logsMapper, ObjectMapper objectMapper) {
        this.redis = redis;
        this.logsMapper = logsMapper;
        this.objectMapper = objectMapper;
    }

    // ============================ 生产者 ============================

    /**
     * 生产一条日志消息：先算分区键，再 XADD 到对应分区 Stream。
     * @return true=已入队；false=Redis 不可用，调用方应降级直写 MySQL
     */
    public boolean enqueueLog(String type, Map<String, Object> payload) {
        String partitionKey = partitionKeyOf(type, payload);
        int partition = partitionOf(partitionKey);
        String streamKey = partitionStream(partition);
        try {
            Map<String, String> fields = new LinkedHashMap<>();
            fields.put("type", type);
            fields.put("payload", objectMapper.writeValueAsString(payload));
            fields.put("partitionKey", partitionKey);
            redis.opsForStream().add(streamKey, fields);
            log.debug("日志入队成功 type={} partition={}", type, partition);
            return true;
        } catch (Exception e) {
            log.error("日志入队失败 type={} partition={}: {}", type, partition, e.getMessage());
            return false;
        }
    }

    // ============================ 落库（消费者与降级共用） ============================

    /** 把一条日志消息写入 MySQL 主库 */
    public void persistLog(String type, Map<String, Object> payload) {
        switch (type) {
            case "error" -> logsMapper.insertErrorLog(
                    str(payload.get("trace_id")),
                    str(payload.get("error_type")),
                    str(payload.get("error_code")),
                    str(payload.get("stack")),
                    str(payload.get("route")),
                    str(payload.get("service")),
                    num(payload.get("user_id")) == null ? null : num(payload.get("user_id")).longValue());
            case "operation" -> logsMapper.insertOperationLog(
                    str(payload.get("trace_id")),
                    num(payload.get("user_id")) == null ? null : num(payload.get("user_id")).longValue(),
                    str(payload.get("api_path")),
                    str(payload.get("http_method")),
                    str(payload.get("request_params")),
                    num(payload.get("response_code")) == null ? 200 : num(payload.get("response_code")),
                    num(payload.get("duration_ms")),
                    str(payload.get("ip")),
                    str(payload.get("user_agent")));
            case "login" -> logsMapper.insertLoginLog(
                    str(payload.get("trace_id")),
                    str(payload.get("username")),
                    str(payload.get("ip")),
                    str(payload.get("login_result")),
                    str(payload.get("fail_reason")));
            default -> log.warn("未知日志类型: {}", type);
        }
    }

    // ============================ 分区工具 ============================

    private String partitionStream(int p) { return "logs:stream:p" + p; }
    private String deadStream(int p) { return partitionStream(p) + ":dead"; }

    /** 分区键：优先 user_id，其次 trace_id，最后 type */
    private String partitionKeyOf(String type, Map<String, Object> payload) {
        Object userId = payload.get("userId") != null ? payload.get("userId") : payload.get("user_id");
        if (userId != null && !userId.toString().isEmpty()) return "u:" + userId;
        Object traceId = payload.get("traceId") != null ? payload.get("traceId") : payload.get("trace_id");
        if (traceId != null && !traceId.toString().isEmpty()) return "t:" + traceId;
        return "type:" + type;
    }

    /** 稳定哈希：同一分区键恒定映射到同一分区（31 进制累乘） */
    private int partitionOf(String key) {
        int hash = 0;
        for (int i = 0; i < key.length(); i++) {
            hash = (hash * 31 + key.charAt(i)) & 0x7fffffff;
        }
        return hash % PARTITION_COUNT;
    }

    // ============================ 队列状态 ============================

    /** 队列运行状态（供 /api/v1/logs/queue 展示） */
    public Map<String, Object> getQueueStats() {
        Map<String, Object> stats = new LinkedHashMap<>();
        stats.put("enabled", true);
        stats.put("stream", "logs:stream");
        stats.put("group", "logs-group");
        stats.put("partitions", PARTITION_COUNT);
        long streamLength = 0, deadLetters = 0;
        try {
            for (int p = 0; p < PARTITION_COUNT; p++) {
                Long len = redis.opsForStream().size(partitionStream(p));
                if (len != null) streamLength += len;
                Long dead = redis.opsForStream().size(deadStream(p));
                if (dead != null) deadLetters += dead;
            }
        } catch (Exception e) {
            stats.put("enabled", false);
            log.warn("读取队列状态失败: {}", e.getMessage());
        }
        stats.put("streamLength", streamLength);
        stats.put("deadLetters", deadLetters);
        return stats;
    }

    // ============================ 类型工具 ============================

    private String str(Object v) { return v == null ? null : String.valueOf(v); }
    private Integer num(Object v) {
        if (v == null) return null;
        if (v instanceof Number n) return n.intValue();
        try { return Integer.parseInt(v.toString()); } catch (Exception e) { return null; }
    }
}
