package com.eight.scenic.common.web;

import com.eight.scenic.common.api.ApiResponse;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;

/**
 * 健康检查——对齐 Express 版 backend/src/app.ts 的 {@code GET /health}：
 * <pre>{ status: 'ok', message: '景区导览 AI 后端 (Node.js) 运行中' }</pre>
 * Java 版把 Node.js 字样换成 Java 运行中，便于一眼区分两套后端是否启动。
 *
 * <p>《开工手册》P0 验收标准第一条：/health 返回 200。
 *
 * @author 第八组（成员D · 公共骨架）
 */
@RestController
public class HealthController {

    @GetMapping("/health")
    public ApiResponse<Map<String, String>> health() {
        return ApiResponse.ok(Map.of(
                "status", "ok",
                "message", "景区导览 AI 后端 (Java/Spring Boot) 运行中"
        ));
    }
}
