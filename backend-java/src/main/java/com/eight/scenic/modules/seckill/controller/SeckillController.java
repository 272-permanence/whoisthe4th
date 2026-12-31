package com.eight.scenic.modules.seckill.controller;

import com.eight.scenic.common.api.ApiResponse;
import com.eight.scenic.modules.seckill.mapper.SeckillMapper;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.Map;

/**
 * Seckill 路由——逐路径对齐 Express 版 routes/seckill.ts 的**只读接口**：
 * <pre>
 *   GET /api/v1/seckill   公开：当前生效中的秒杀（首页特色商品顶部大卡）
 * </pre>
 *
 * <p>后台写接口（POST/PUT/DELETE + /admin 列表）依赖 requireRole('admin')，
 * 等 RBAC 接入后再补。
 *
 * @author 第八组（成员D · Seckill 模块）
 */
@RestController
@RequestMapping("/api/v1/seckill")
public class SeckillController {

    private final SeckillMapper seckillMapper;

    public SeckillController(SeckillMapper seckillMapper) {
        this.seckillMapper = seckillMapper;
    }

    /** GET /api/v1/seckill 当前生效中的秒杀 */
    @GetMapping
    public ApiResponse<List<Map<String, Object>>> active() {
        return ApiResponse.ok(seckillMapper.listActiveSeckills());
    }
}
