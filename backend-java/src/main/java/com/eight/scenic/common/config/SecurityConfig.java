package com.eight.scenic.common.config;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.web.SecurityFilterChain;

/**
 * Spring Security 基础配置——P0 阶段只放行所有路由、关闭 CSRF、无状态会话。
 *
 * <p>《开工手册》明确：成员C 的 RBAC（登录认证、接口级权限、角色增删改、JWT）
 * **必须用 Spring Security Filter 链实现**（不只是 jjwt 裸解析）。
 * 本类先把骨架立起来：关闭 CSRF、无状态（JWT 不用 session）、放行全部路径；
 * 成员C 接手后在此追加 JWT Filter + requireRole 规则（对齐 Express 版
 * middleware/auth.ts 的 requireAuth / requireRole）。
 *
 * @author 第八组（成员D · 公共骨架，成员C 后续接管）
 */
@Configuration
@EnableWebSecurity
public class SecurityConfig {

    @Bean
    public SecurityFilterChain securityFilterChain(HttpSecurity http) throws Exception {
        http
                // JWT 无状态，不创建 HttpSession
                .sessionManagement(s -> s.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                // 前后端分离 + JWT，关闭 CSRF（Express 版也没开）
                .csrf(csrf -> csrf.disable())
                // P0 阶段：全部放行，成员C 在此之后追加鉴权规则
                .authorizeHttpRequests(auth -> auth.anyRequest().permitAll());
        return http.build();
    }
}
