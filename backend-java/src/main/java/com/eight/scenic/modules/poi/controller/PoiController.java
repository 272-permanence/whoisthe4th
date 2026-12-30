package com.eight.scenic.modules.poi.controller;

import com.eight.scenic.common.api.ApiResponse;
import com.eight.scenic.common.api.ErrorCode;
import com.eight.scenic.common.api.HttpError;
import com.eight.scenic.modules.poi.mapper.PoiMapper;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

/**
 * POI 路由——逐路径对齐 Express 版 routes/poi.ts 的**只读接口**：
 * <pre>
 *   GET /api/v1/poi            列表（?all=1 含禁用项，默认只看 status=1，支持 ?category=）
 *   GET /api/v1/poi/list       前台景色推荐（?category=&keyword=&limit=）
 *   GET /api/v1/poi/:id        详情
 * </pre>
 *
 * <p>写接口（POST/PUT/DELETE）后续随后台管理模块一起补，本 PR 只迁只读。
 *
 * @author 第八组（成员D · POI 模块）
 */
@RestController
@RequestMapping("/api/v1/poi")
public class PoiController {

    private final PoiMapper poiMapper;

    public PoiController(PoiMapper poiMapper) {
        this.poiMapper = poiMapper;
    }

    /** GET /api/v1/poi?all=1&category=attraction */
    @GetMapping
    public ApiResponse<List<Map<String, Object>>> list(
            @RequestParam(value = "all", required = false) String all,
            @RequestParam(value = "category", required = false) String category) {
        boolean showAll = "1".equals(all);
        String cat = category == null || category.isBlank() ? null : category.trim();
        return ApiResponse.ok(poiMapper.listPois(showAll, cat));
    }

    /** GET /api/v1/poi/list?category=&keyword=&limit= */
    @GetMapping("/list")
    public ApiResponse<List<Map<String, Object>>> recommend(
            @RequestParam(value = "category", required = false) String category,
            @RequestParam(value = "keyword", required = false) String keyword,
            @RequestParam(value = "limit", required = false, defaultValue = "20") int limit) {
        String cat = category == null || category.isBlank() ? null : category.trim();
        String kw = keyword == null || keyword.isBlank() ? null : keyword.trim();
        int safeLimit = limit > 0 && limit <= 100 ? limit : 20;
        return ApiResponse.ok(poiMapper.listRecommend(cat, kw, safeLimit));
    }

    /** GET /api/v1/poi/:id */
    @GetMapping("/{id}")
    public ApiResponse<Map<String, Object>> detail(@PathVariable("id") Long id) {
        if (id == null || id <= 0) {
            throw new HttpError(400, ErrorCode.INVALID_PARAM, "POI ID 无效");
        }
        Map<String, Object> row = poiMapper.findByIdMap(id);
        if (row == null) {
            throw new HttpError(404, ErrorCode.NOT_FOUND, "POI 不存在");
        }
        return ApiResponse.ok(row);
    }
}
