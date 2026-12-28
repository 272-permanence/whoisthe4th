package com.eight.scenic.common.web;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;

/**
 * 安全响应头——迁移自 Express 版 backend/src/app.ts 全局中间件：
 * <pre>
 *   X-Content-Type-Options: nosniff      防 MIME 嗅探
 *   X-Frame-Options: DENY                防点击劫持
 *   Referrer-Policy: no-referrer         防 Referer 泄露
 *   Permissions-Policy: geolocation=(self), microphone=(self), camera=()
 * </pre>
 * 本项目 API 只返回 JSON、页面由前端/Nginx 托管，故不下发 CSP（避免误伤静态资源）。
 *
 * @author 第八组（成员D · 公共骨架）
 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE + 1)
public class SecurityHeadersFilter extends OncePerRequestFilter {

    @Override
    protected void doFilterInternal(HttpServletRequest request,
                                    HttpServletResponse response,
                                    FilterChain filterChain) throws ServletException, IOException {
        response.setHeader("X-Content-Type-Options", "nosniff");
        response.setHeader("X-Frame-Options", "DENY");
        response.setHeader("Referrer-Policy", "no-referrer");
        response.setHeader("Permissions-Policy", "geolocation=(self), microphone=(self), camera=()");
        filterChain.doFilter(request, response);
    }
}
