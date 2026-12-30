package com.eight.scenic.modules.guide.controller;

import com.eight.scenic.common.api.ApiResponse;
import com.eight.scenic.common.api.ErrorCode;
import com.eight.scenic.common.api.HttpError;
import com.eight.scenic.modules.guide.mapper.GuideMapper;
import org.springframework.web.bind.annotation.*;

import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Guide（路线）路由——逐路径对齐 Express 版 routes/guide.ts 的**只读接口**：
 * <pre>
 *   GET /api/v1/routes        列表（?all=1 含禁用项，?theme= 过滤）
 *   GET /api/v1/routes/:id    详情 + steps 途经 POI 链
 * </pre>
 *
 * <p>写接口（POST/PUT/DELETE/PUT /:id/steps）后续随后台管理模块一起补。
 *
 * @author 第八组（成员D · Guide 模块）
 */
@RestController
@RequestMapping("/api/v1/routes")
public class GuideController {

    private final GuideMapper guideMapper;

    public GuideController(GuideMapper guideMapper) {
        this.guideMapper = guideMapper;
    }

    /** GET /api/v1/routes?all=1&theme=nature */
    @GetMapping
    public ApiResponse<List<Map<String, Object>>> list(
            @RequestParam(value = "all", required = false) String all,
            @RequestParam(value = "theme", required = false) String theme) {
        boolean showAll = "1".equals(all);
        String t = theme == null || theme.isBlank() ? null : theme.trim();
        return ApiResponse.ok(guideMapper.listRoutes(showAll, t));
    }

    /** GET /api/v1/routes/:id 详情（含 steps） */
    @GetMapping("/{id}")
    public ApiResponse<Map<String, Object>> detail(@PathVariable("id") Long id) {
        if (id == null || id <= 0) {
            throw new HttpError(400, ErrorCode.INVALID_PARAM, "路线 ID 无效");
        }
        Map<String, Object> route = guideMapper.findRouteById(id);
        if (route == null) {
            throw new HttpError(404, ErrorCode.NOT_FOUND, "路线不存在");
        }
        List<Map<String, Object>> steps = guideMapper.listRouteSteps(id);
        Map<String, Object> data = new HashMap<>(route);
        data.put("steps", steps);
        return ApiResponse.ok(data);
    }
}
