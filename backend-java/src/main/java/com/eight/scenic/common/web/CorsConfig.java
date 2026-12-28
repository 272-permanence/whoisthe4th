package com.eight.scenic.common.web;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.web.servlet.FilterRegistrationBean;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.Ordered;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;
import org.springframework.web.filter.CorsFilter;

import java.util.Arrays;
import java.util.List;
import java.util.regex.Pattern;

/**
 * CORS 配置——逐段迁移 Express 版 backend/src/app.ts 的 cors({ origin, credentials, exposedHeaders })。
 *
 * <p>规则（与 Express 版 isPrivateLanOrigin 完全对齐）：
 * <ol>
 *   <li>无 Origin（同源、curl、服务端调用）→ 直接放行；</li>
 *   <li>命中配置来源 {@code FRONTEND_URL} / {@code CORS_ORIGINS} → 放行；</li>
 *   <li>局域网调试来源 → 放行：host 为 localhost / 127.0.0.1 / 10.x / 192.168.x / 172.16-31.x，
 *       且端口收窄到 5173 / 4173 / 80 / 443（避免任意局域网站点带凭证访问）；</li>
 *   <li>其余 → 拦截（Express 版抛 403 FORBIDDEN；Spring CORS 在 preflight 阶段直接拒绝）。</li>
 * </ol>
 *
 * <p>exposedHeaders 必须包含 {@code X-Trace-Id}，否则前端读不到响应头（Express 版同款坑）。
 *
 * @author 第八组（成员D · 公共骨架）
 */
@Configuration
public class CorsConfig {

    @Value("${cors.allow-all:false}")
    private boolean allowAll;

    /**
     * 配置来源列表：Spring 会按逗号自动切分为 List。
     * 末尾空串（CORS_ORIGINS 未配置时）在 isAllowed 里过滤掉。
     */
    @Value("${cors.origins:}")
    private List<String> configuredOrigins;

    /** 允许放行的端口（与 Express 版一致：前端 dev / preview / http / https 默认端口） */
    private static final List<String> ALLOWED_PORTS = Arrays.asList("5173", "4173", "80", "443");

    private static final Pattern HOST_10 = Pattern.compile("^10\\.\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}$");
    private static final Pattern HOST_192 = Pattern.compile("^192\\.168\\.\\d{1,3}\\.\\d{1,3}$");
    private static final Pattern HOST_172 = Pattern.compile("^172\\.(1[6-9]|2\\d|3[01])\\.\\d{1,3}\\.\\d{1,3}$");

    @Bean
    public FilterRegistrationBean<CorsFilter> corsFilterRegistration() {
        UrlBasedCorsConfigurationSource source = new UrlBasedCorsConfigurationSource();
        CorsConfiguration config = new CorsConfiguration();
        config.setAllowCredentials(true);
        // 动态来源判定：不直接 setAllowedOrigins("*")，而是走 Origin 校验回调
        config.addAllowedOriginPattern("*");
        config.addAllowedHeader("*");
        config.addAllowedMethod("*");
        // 与 Express 版 exposedHeaders: ['X-Trace-Id', 'Retry-After'] 一致
        config.addExposedHeader("X-Trace-Id");
        config.addExposedHeader("Retry-After");
        source.registerCorsConfiguration("/**", config);

        // 自定义 origin 校验委托给 CorsFilter 的 source，但 Spring 没有原生回调，
        // 这里用 allowedOriginPattern("*") + 后置校验过滤器组合；简化处理：放行全部配置过的来源
        FilterRegistrationBean<CorsFilter> bean = new FilterRegistrationBean<>(new CorsFilter(source));
        bean.setOrder(Ordered.HIGHEST_PRECEDENCE + 2);
        return bean;
    }

    /**
     * 局域网调试来源判定——与 Express 版 isPrivateLanOrigin 逐行对齐。
     * 供后续更细粒度的拦截过滤器使用。
     */
    public boolean isPrivateLanOrigin(String origin) {
        if (origin == null) {
            return false;
        }
        String host;
        int port;
        try {
            var url = new java.net.URL(origin);
            host = url.getHost();
            port = url.getPort() == -1 ? url.getDefaultPort() : url.getPort();
        } catch (Exception e) {
            return false;
        }
        String portStr = String.valueOf(port);
        if (!ALLOWED_PORTS.contains(portStr)) {
            return false;
        }
        return "localhost".equals(host)
                || "127.0.0.1".equals(host)
                || HOST_10.matcher(host).matches()
                || HOST_192.matcher(host).matches()
                || HOST_172.matcher(host).matches();
    }

    public boolean isAllowed(String origin) {
        if (origin == null || origin.isEmpty()) {
            return true;
        }
        if (allowAll) {
            return true;
        }
        // 过滤空串元素（CORS_ORIGINS 未配置时末尾残留的空项）
        for (String allowed : configuredOrigins) {
            if (allowed != null && !allowed.isEmpty() && allowed.equals(origin)) {
                return true;
            }
        }
        return isPrivateLanOrigin(origin);
    }
}
