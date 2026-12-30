package com.eight.scenic.modules.auth.controller;

import com.eight.scenic.common.api.ApiResponse;
import com.eight.scenic.common.api.ErrorCode;
import com.eight.scenic.common.api.HttpError;
import com.eight.scenic.modules.auth.dto.SafeUser;
import com.eight.scenic.modules.auth.service.AuthService;
import com.eight.scenic.modules.auth.service.CaptchaService;
import com.eight.scenic.modules.auth.service.JwtService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

/**
 * 认证路由——逐路径对齐 Express 版 routes/auth.ts：
 * <pre>
 *   GET  /api/v1/auth/captcha           → { captchaId, svg }
 *   POST /api/v1/auth/register          → 201 SafeUser
 *   POST /api/v1/auth/login             → { token, user }
 *   GET  /api/v1/auth/check-username/:u → { exists }
 *   GET  /api/v1/auth/me                → SafeUser（需 token）
 *   POST /api/v1/auth/logout            → null
 * </pre>
 *
 * @author 第八组（成员D · P1 auth 模块）
 */
@RestController
@RequestMapping("/api/v1/auth")
public class AuthController {

    private final AuthService authService;
    private final CaptchaService captchaService;
    private final JwtService jwtService;

    public AuthController(AuthService authService, CaptchaService captchaService, JwtService jwtService) {
        this.authService = authService;
        this.captchaService = captchaService;
        this.jwtService = jwtService;
    }

    /** 图形验证码 FIRST（在密码校验之前，防撞库） */
    private void assertCaptcha(String captchaId, String captchaCode) {
        if (captchaService.isSkip()) {
            return;
        }
        if (captchaId == null || captchaCode == null || captchaId.isBlank() || captchaCode.isBlank()) {
            throw new HttpError(400, ErrorCode.CAPTCHA_INVALID, "验证码必填");
        }
        if (!captchaService.verify(captchaId, captchaCode)) {
            throw new HttpError(401, ErrorCode.CAPTCHA_INVALID, "验证码错误或已过期");
        }
    }

    /** GET /api/v1/auth/captcha */
    @GetMapping("/captcha")
    public ApiResponse<Map<String, String>> captcha() {
        return ApiResponse.ok(captchaService.generate());
    }

    /** POST /api/v1/auth/register（黑盒断言 201，不能返回 200） */
    @PostMapping("/register")
    public org.springframework.http.ResponseEntity<ApiResponse<SafeUser>> register(@RequestBody Map<String, Object> body) {
        String username = str(body.get("username"));
        String password = str(body.get("password"));
        String nickname = str(body.get("nickname"));
        assertCaptcha(str(body.get("captchaId")), str(body.get("captchaCode")));
        SafeUser user = authService.register(username, password, nickname);
        return org.springframework.http.ResponseEntity.status(201).body(ApiResponse.ok(user));
    }

    /** POST /api/v1/auth/login */
    @PostMapping("/login")
    public ApiResponse<Map<String, Object>> login(@RequestBody Map<String, Object> body) {
        String username = str(body.get("username"));
        String password = str(body.get("password"));
        if (username == null || username.isBlank() || password == null || password.isBlank()) {
            throw new HttpError(400, ErrorCode.INVALID_PARAM, "username / password 必填");
        }
        assertCaptcha(str(body.get("captchaId")), str(body.get("captchaCode")));
        return ApiResponse.ok(authService.login(username, password));
    }

    /** GET /api/v1/auth/check-username/:username */
    @GetMapping("/check-username/{username}")
    public ApiResponse<Map<String, Object>> checkUsername(@PathVariable String username) {
        return ApiResponse.ok(authService.checkUsername(username));
    }

    /** GET /api/v1/auth/me（从 JWT Filter 注入的请求属性里取 uid） */
    @GetMapping("/me")
    public ApiResponse<SafeUser> me(HttpServletRequest request) {
        Long uid = (Long) request.getAttribute("uid");
        if (uid == null) {
            throw new HttpError(401, ErrorCode.UNAUTHORIZED, "未登录或登录已过期");
        }
        return ApiResponse.ok(authService.me(uid));
    }

    /** POST /api/v1/auth/logout */
    @PostMapping("/logout")
    public ApiResponse<Void> logout() {
        // P1 简化：token 无状态，前端丢弃即可；后续接 token_version 黑名单
        return ApiResponse.ok();
    }

    private static String str(Object o) {
        return o == null ? null : String.valueOf(o);
    }
}
