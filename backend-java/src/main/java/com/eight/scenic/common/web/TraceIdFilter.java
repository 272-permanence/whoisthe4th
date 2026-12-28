package com.eight.scenic.common.web;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.slf4j.MDC;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.util.UUID;
import java.util.regex.Pattern;

/**
 * traceId 过滤器——逐行迁移 Express 版 backend/src/middleware/traceId.ts（成员D 原实现）。
 *
 * <p>规则（与 Express 版逐条对齐）：
 * <ol>
 *   <li>请求头带 {@code X-Trace-Id} 且合法 → 沿用（前端全链路传递的核心，
 *       登录→点景点→导航→出错全程共用同一个 traceId）；</li>
 *   <li>没带 / 非法 → 后端生成一个 UUID；</li>
 *   <li>合法性：去空白后非空、长度 ≤ 64（与数据库 trace_id VARCHAR(64) 对齐）、
 *       只允许字母数字和 - _ .（防止日志注入）；</li>
 *   <li>写入响应头 {@code X-Trace-Id} 与 MDC（slf4j），
 *       Logback pattern 中用 %X{traceId} 即可在每条日志自动携带，
 *       对应 Express 版 extendContext({traceId})。</li>
 * </ol>
 *
 * <p>注意：CORS 必须 exposeHeaders 这个头，否则浏览器读不到（见 WebCorsConfig）。
 *
 * @author 第八组（成员D · 公共骨架）
 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE)
public class TraceIdFilter extends OncePerRequestFilter {

    /** 响应头名，前端 apiClient / track 工具以此为准（与 Express 版 TRACE_ID_HEADER 一致） */
    public static final String TRACE_ID_HEADER = "X-Trace-Id";

    /** traceId 最大长度，与数据库 trace_id VARCHAR(64) 对齐 */
    private static final int MAX_TRACE_ID_LENGTH = 64;

    /** 合法字符：字母数字与 - _ . （防日志注入） */
    private static final Pattern SAFE_PATTERN = Pattern.compile("^[A-Za-z0-9._-]+$");

    @Override
    protected void doFilterInternal(HttpServletRequest request,
                                    HttpServletResponse response,
                                    FilterChain filterChain) throws ServletException, IOException {
        String traceId = normalize(request.getHeader(TRACE_ID_HEADER));
        if (traceId == null) {
            traceId = UUID.randomUUID().toString();
        }
        // Express 版写 req.traceId；Java 侧等价于 MDC + request attribute
        MDC.put("traceId", traceId);
        request.setAttribute("traceId", traceId);
        response.setHeader(TRACE_ID_HEADER, traceId);
        try {
            filterChain.doFilter(request, response);
        } finally {
            // 线程池复用：必须清理，否则下一个请求会串到上一个 traceId
            MDC.remove("traceId");
        }
    }

    /**
     * 归一化请求头里的 traceId：去空白、限制长度、只保留安全字符。
     * @param raw 原始请求头值
     * @returns 合法 traceId，非法时返回 null
     */
    private String normalize(String raw) {
        if (raw == null) {
            return null;
        }
        String trimmed = raw.trim();
        if (trimmed.isEmpty() || trimmed.length() > MAX_TRACE_ID_LENGTH) {
            return null;
        }
        return SAFE_PATTERN.matcher(trimmed).matches() ? trimmed : null;
    }
}
