package com.eight.scenic.modules.logs.controller;

import com.eight.scenic.common.api.ApiResponse;
import com.eight.scenic.common.api.ErrorCode;
import com.eight.scenic.common.api.HttpError;
import com.eight.scenic.modules.logs.mapper.LogsMapper;
import com.eight.scenic.modules.logs.mapper.LogsQueryMapper;
import com.eight.scenic.modules.logs.queue.LogQueue;
import org.springframework.web.bind.annotation.*;

import java.util.*;

/**
 * Logs 路由——逐路径对齐 Express 版 routes/logs.ts：
 *
 * <pre>
 * 【埋点上报 · 公开】
 *   POST /api/v1/logs/operation   前端 trackClick → operation_log
 *   POST /api/v1/logs/error       前端 trackError → error_log
 *
 * 【日志查询 · 管理员】（简化版：本 PR 暂不做 requireRole 守卫，等 RBAC 接入）
 *   GET /api/v1/logs/operation    分页查操作日志
 *   GET /api/v1/logs/error        分页查错误日志
 *   GET /api/v1/logs/login        分页查登录日志
 *   GET /api/v1/logs/trace/:traceId  按 traceId 串联三类日志
 *   GET /api/v1/logs/queue        队列运行状态
 * </pre>
 *
 * @author 第八组（成员D · logs 模块）
 */
@RestController
@RequestMapping("/api/v1/logs")
public class LogsController {

    private final LogQueue logQueue;
    private final LogsMapper logsMapper;
    private final LogsQueryMapper logsQueryMapper;

    public LogsController(LogQueue logQueue, LogsMapper logsMapper, LogsQueryMapper logsQueryMapper) {
        this.logQueue = logQueue;
        this.logsMapper = logsMapper;
        this.logsQueryMapper = logsQueryMapper;
    }

    // ============================ 埋点上报（公开） ============================

    /** POST /api/v1/logs/operation */
    @PostMapping("/operation")
    public ApiResponse<Map<String, Object>> reportOperation(@RequestBody Map<String, Object> body,
                                                             @RequestHeader(value = "X-Trace-Id", required = false) String traceId,
                                                             @RequestHeader(value = "X-Forwarded-For", required = false) String ip) {
        String resourceId = clip(body.get("resourceId"), 128);
        String resourceType = clip(body.get("resourceType"), 128);
        if (resourceId == null || resourceType == null) {
            throw new HttpError(400, ErrorCode.INVALID_PARAM, "resourceId / resourceType 不能为空");
        }
        Map<String, Object> payload = new HashMap<>();
        payload.put("trace_id", traceId != null ? traceId : "unknown");
        payload.put("user_id", body.get("userId"));
        payload.put("api_path", clip(body.get("pagePath"), 256) != null ? clip(body.get("pagePath"), 256) : "/");
        payload.put("http_method", "CLICK");
        payload.put("request_params", body); // 整个 body 当 params
        payload.put("response_code", 200);
        payload.put("ip", ip);
        payload.put("user_agent", null);

        // 优先投递 Redis Stream，失败降级直写 MySQL
        boolean enqueued = logQueue.enqueueLog("operation", payload);
        if (!enqueued) {
            try { logQueue.persistLog("operation", payload); } catch (Exception ignored) {}
        }
        return ApiResponse.ok(Map.of("accepted", true));
    }

    /** POST /api/v1/logs/error */
    @PostMapping("/error")
    public ApiResponse<Map<String, Object>> reportError(@RequestBody Map<String, Object> body,
                                                         @RequestHeader(value = "X-Trace-Id", required = false) String traceId) {
        String errorMessage = clip(body.get("errorMessage"), 512);
        if (errorMessage == null) {
            throw new HttpError(400, ErrorCode.INVALID_PARAM, "errorMessage 必填");
        }
        Map<String, Object> payload = new HashMap<>();
        payload.put("trace_id", traceId != null ? traceId : "unknown");
        payload.put("error_type", "system");
        payload.put("error_code", clip(body.get("errorName"), 64) != null ? clip(body.get("errorName"), 64) : "Error");
        payload.put("stack", clip(body.get("stack"), 4096));
        payload.put("route", clip(body.get("pagePath"), 256) != null ? clip(body.get("pagePath"), 256) : "/");
        payload.put("service", clip(body.get("source"), 64) != null ? clip(body.get("source"), 64) : "frontend");
        payload.put("user_id", body.get("userId"));

        boolean enqueued = logQueue.enqueueLog("error", payload);
        if (!enqueued) {
            try { logQueue.persistLog("error", payload); } catch (Exception ignored) {}
        }
        return ApiResponse.ok(Map.of("accepted", true));
    }

    // ============================ 日志查询（简化版：暂不鉴权） ============================

    /** GET /api/v1/logs/operation?page=1&pageSize=20&traceId=&userId=&apiPath=&method=&start=&end= */
    @GetMapping("/operation")
    public ApiResponse<Map<String, Object>> pageOperation(
            @RequestParam(defaultValue = "1") int page,
            @RequestParam(defaultValue = "20") int pageSize,
            @RequestParam(required = false) String traceId,
            @RequestParam(required = false) Long userId,
            @RequestParam(required = false) String apiPath,
            @RequestParam(required = false) String method,
            @RequestParam(required = false) String start,
            @RequestParam(required = false) String end) {
        int limit = Math.min(100, Math.max(1, pageSize));
        int offset = Math.max(0, (page - 1) * limit);
        List<Map<String, Object>> list = logsQueryMapper.pageOperationLogs(
                traceId, userId, apiPath, method, start, end, limit, offset);
        long total = logsQueryMapper.countOperationLogs(traceId, userId, apiPath, method, start, end);
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("list", list);
        data.put("total", total);
        data.put("page", page);
        data.put("pageSize", limit);
        return ApiResponse.ok(data);
    }

    /** GET /api/v1/logs/error */
    @GetMapping("/error")
    public ApiResponse<Map<String, Object>> pageError(
            @RequestParam(defaultValue = "1") int page,
            @RequestParam(defaultValue = "20") int pageSize,
            @RequestParam(required = false) String traceId,
            @RequestParam(required = false) String errorType,
            @RequestParam(required = false) String start,
            @RequestParam(required = false) String end) {
        int limit = Math.min(100, Math.max(1, pageSize));
        int offset = Math.max(0, (page - 1) * limit);
        List<Map<String, Object>> list = logsQueryMapper.pageErrorLogs(traceId, errorType, start, end, limit, offset);
        long total = logsQueryMapper.countErrorLogs(traceId, errorType, start, end);
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("list", list);
        data.put("total", total);
        data.put("page", page);
        data.put("pageSize", limit);
        return ApiResponse.ok(data);
    }

    /** GET /api/v1/logs/login */
    @GetMapping("/login")
    public ApiResponse<Map<String, Object>> pageLogin(
            @RequestParam(defaultValue = "1") int page,
            @RequestParam(defaultValue = "20") int pageSize,
            @RequestParam(required = false) String username,
            @RequestParam(required = false) String loginResult,
            @RequestParam(required = false) String start,
            @RequestParam(required = false) String end) {
        int limit = Math.min(100, Math.max(1, pageSize));
        int offset = Math.max(0, (page - 1) * limit);
        List<Map<String, Object>> list = logsQueryMapper.pageLoginLogs(username, loginResult, start, end, limit, offset);
        long total = logsQueryMapper.countLoginLogs(username, loginResult, start, end);
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("list", list);
        data.put("total", total);
        data.put("page", page);
        data.put("pageSize", limit);
        return ApiResponse.ok(data);
    }

    /** GET /api/v1/logs/trace/:traceId */
    @GetMapping("/trace/{traceId}")
    public ApiResponse<Map<String, Object>> trace(@PathVariable String traceId) {
        if (traceId == null || traceId.isBlank()) {
            throw new HttpError(400, ErrorCode.INVALID_PARAM, "traceId 不能为空");
        }
        List<Map<String, Object>> operations = logsQueryMapper.findOperationsByTraceId(traceId);
        List<Map<String, Object>> errors = logsQueryMapper.findErrorsByTraceId(traceId);
        List<Map<String, Object>> logins = logsQueryMapper.findLoginsByTraceId(traceId);

        // 合并三类日志，加 log_type 标记，按时间排序
        List<Map<String, Object>> timeline = new ArrayList<>();
        operations.forEach(r -> { r.put("log_type", "operation"); timeline.add(r); });
        errors.forEach(r -> { r.put("log_type", "error"); timeline.add(r); });
        logins.forEach(r -> { r.put("log_type", "login"); timeline.add(r); });
        timeline.sort(Comparator.comparing(r -> String.valueOf(r.get("created_at"))));

        Map<String, Object> data = new LinkedHashMap<>();
        data.put("traceId", traceId);
        data.put("operationCount", operations.size());
        data.put("errorCount", errors.size());
        data.put("loginCount", logins.size());
        data.put("timeline", timeline);
        return ApiResponse.ok(data);
    }

    /** GET /api/v1/logs/queue */
    @GetMapping("/queue")
    public ApiResponse<Map<String, Object>> queue() {
        return ApiResponse.ok(logQueue.getQueueStats());
    }

    // ============================ 工具 ============================

    /** 截断字符串，超长返回 null */
    private String clip(Object value, int max) {
        if (value == null) return null;
        String s = String.valueOf(value).trim();
        if (s.isEmpty() || s.length() > max) return null;
        return s;
    }
}
