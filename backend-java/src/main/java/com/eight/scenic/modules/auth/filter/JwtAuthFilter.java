package com.eight.scenic.modules.auth.filter;

import com.eight.scenic.modules.auth.service.JwtService;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;

/**
 * JWT 认证过滤器——逐行迁移 Express 版 middleware/auth.ts 的全局 JWT 解析：
 * <pre>
 *   有 Authorization: Bearer &lt;token&gt; 且合法 → 解析出 uid 注入 request.setAttribute("uid", uid)
 *   有 token 但篡改/过期 → 不抛 401，只是不注入 uid（由 @RequireAuth 语义的接口自己判）
 *   无 token → 直接放行（匿名接口可访问）
 * </pre>
 *
 * <p>注意与 Express 版的对齐点：黑盒测试「GET /auth/me 用被篡改的 token → 401」，
 * 所以这里解析失败时不注入 uid，/me 接口发现 uid==null 就抛 401。
 *
 * @author 第八组（成员D · P1 auth 模块）
 */
@Component
public class JwtAuthFilter extends OncePerRequestFilter {

    private final JwtService jwtService;

    public JwtAuthFilter(JwtService jwtService) {
        this.jwtService = jwtService;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request,
                                    HttpServletResponse response,
                                    FilterChain chain) throws ServletException, IOException {
        String header = request.getHeader("Authorization");
        if (header != null && header.startsWith("Bearer ")) {
            String token = header.substring(7);
            Long uid = jwtService.parseUid(token);
            if (uid != null) {
                request.setAttribute("uid", uid);
            }
        }
        chain.doFilter(request, response);
    }
}
