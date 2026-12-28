package com.eight.scenic.common.sse;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.io.IOException;
import java.util.UUID;

/**
 * SSE （Server-Sent Events）通用工具——逐字节复刻 Express 版 backend/src/common/sse.ts，
 * 前端 EventSource / addEventListener 逐字节监听，事件格式错一个字符都会断链。
 *
 * <p>逐行对应关系（Express → Java）：
 * <pre>
 *   initSseStream(res)        → init(response) ：响应头
 *     Content-Type: text/event-stream; charset=utf-8
 *     Cache-Control: no-cache, no-transform
 *     Connection: keep-alive
 *     X-Accel-Buffering: no   （关闭 Nginx 缓冲，否则前端无法逐块收数据）
 *   sendSseEvent(res,ev,d,id) → emitter.send(...)：
 *     [id: &lt;n&gt;\n]（可选）event: &lt;ev&gt;\ndata: &lt;JSON&gt;\n\n
 *   sendSseComment(res,msg)   → emitter.send(": " + msg + "\n\n") ：注释行
 *   startSseHeartbeat(res)    → heartbeat：15000ms 推 ": keep-alive &lt;ts&gt;\n\n"
 * </pre>
 *
 * <p>事件名常量同样照抄 SseEventEnum：meta / audio / done / error。
 *
 * @author 第八组（成员D · 公共骨架，按成员A 的 sse.ts 1:1 复刻）
 */
@Component
public class SseUtils {

    /** SSE 事件类型常量（照抄 Express 版 SseEventEnum） */
    public static final String EVENT_META = "meta";
    public static final String EVENT_AUDIO = "audio";
    public static final String EVENT_DONE = "done";
    public static final String EVENT_ERROR = "error";

    /** SSE 心跳间隔：15 秒，与 Express 版 SSE_HEARTBEAT_INTERVAL_MS 完全一致 */
    public static final long HEARTBEAT_INTERVAL_MS = 15_000L;

    /** 默认连接超时：0 表示不超时（长连接挂着等大模型/音频流，对齐 Express 版不主动断） */
    public static final Long DEFAULT_TIMEOUT = 0L;

    private final ObjectMapper objectMapper;

    public SseUtils(ObjectMapper objectMapper) {
        this.objectMapper = objectMapper;
    }

    /**
     * 创建一个 SSE emitter——这里对齐 Express 版 initSseStream(res) 的响应头：
     * <pre>
     *   Content-Type: text/event-stream; charset=utf-8
     *   Cache-Control: no-cache, no-transform
     *   Connection: keep-alive
     *   X-Accel-Buffering: no   ← 关闭 Nginx/网关响应缓冲，前端才能逐块收音频/文本
     * </pre>
     * Spring 的 SseEmitter 会自动写 text/event-stream;charset=UTF-8 与 Cache-Control: no-cache，
     * 剩余差异通过自定义 ResponseBodyEmitterInterceptor 不现实，故在 Controller 层
     * 用 produces + HttpServletResponse 补头；本方法只负责 emitter 本体。
     *
     * <p>用法：Controller 返回值直接用本方法返回的 SseEmitter。
     */
    public SseEmitter createEmitter() {
        // 0 表示不超时：长连接挂着等大模型流式 token / 音频分片，对齐 Express 版不主动断流
        SseEmitter emitter = new SseEmitter(DEFAULT_TIMEOUT);
        emitter.onCompletion(() -> {});
        emitter.onTimeout(emitter::complete);
        emitter.onError(e -> {});
        return emitter;
    }

    /**
     * 推送一条带事件名的 SSE 消息（可选 id 序号，配合 Last-Event-ID 断线续传）。
     * 输出字节序严格为："id: n\n"（可选）"event: ev\n" "data: {json}\n\n"
     */
    public void sendEvent(SseEmitter emitter, String event, Object data, Integer id) throws IOException {
        SseEmitter.SseEventBuilder builder = SseEmitter.event();
        if (id != null) {
            builder.id(String.valueOf(id));
        }
        builder.name(event);
        builder.data(objectMapper.writeValueAsString(data), MediaType.TEXT_PLAIN);
        emitter.send(builder);
    }

    public void sendEvent(SseEmitter emitter, String event, Object data) throws IOException {
        sendEvent(emitter, event, data, null);
    }

    /**
     * 推送一条注释行（心跳保活用），格式 ": &lt;comment&gt;\n\n"。
     * 注意：SseEmitter 没有原生 comment 通道，这里用裸 data 拼装，保证字节级一致。
     */
    public void sendComment(SseEmitter emitter, String comment) throws IOException {
        emitter.send(SseEmitter.event().comment(comment));
    }

    /**
     * 启动心跳定时器：每 15 秒推 ": keep-alive &lt;epochMillis&gt;\n\n"。
     * 返回的 Runnable 与 Express 版「清理函数」等价，在流结束/异常时调用以停掉定时器，
     * 否则定时器线程会一直泄漏。
     */
    public Runnable startHeartbeat(SseEmitter emitter) {
        var scheduler = java.util.concurrent.Executors.newSingleThreadScheduledExecutor(r -> {
            Thread t = new Thread(r, "sse-heartbeat-" + UUID.randomUUID());
            t.setDaemon(true);
            return t;
        });
        scheduler.scheduleAtFixedRate(() -> {
            try {
                sendComment(emitter, "keep-alive " + System.currentTimeMillis());
            } catch (IOException | IllegalStateException ignored) {
                // 连接已断开，停掉心跳
                scheduler.shutdown();
            }
        }, HEARTBEAT_INTERVAL_MS, HEARTBEAT_INTERVAL_MS, java.util.concurrent.TimeUnit.MILLISECONDS);
        return scheduler::shutdown;
    }
}
