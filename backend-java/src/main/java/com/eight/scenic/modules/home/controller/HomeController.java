package com.eight.scenic.modules.home.controller;

import com.eight.scenic.common.api.ApiResponse;
import com.eight.scenic.modules.home.service.HomeService;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;

/**
 * Home（首页聚合）路由——对齐 Express 版 routes/home.ts 的 GET / 主接口。
 *
 * <p>本 PR 是简化只读版，商品/秒杀等成员 A/C 模块先返回空占位。
 *
 * @author 第八组（成员D · Home 模块）
 */
@RestController
@RequestMapping("/api/v1/home")
public class HomeController {

    private final HomeService homeService;

    public HomeController(HomeService homeService) {
        this.homeService = homeService;
    }

    /** GET /api/v1/home 一次返回首页所有模块 */
    @GetMapping
    public ApiResponse<Map<String, Object>> home() {
        return ApiResponse.ok(homeService.aggregate());
    }
}
