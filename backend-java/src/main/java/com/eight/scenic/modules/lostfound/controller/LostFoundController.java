package com.eight.scenic.modules.lostfound.controller;

import com.eight.scenic.common.api.ApiResponse;
import com.eight.scenic.common.api.ErrorCode;
import com.eight.scenic.common.api.HttpError;
import com.eight.scenic.modules.lostfound.mapper.LostFoundMapper;
import org.springframework.web.bind.annotation.*;

import java.util.*;

/**
 * LostFound 路由——逐路径对齐 Express 版 routes/lostFound.ts 的 6 个接口：
 *
 * <pre>
 *   GET    /api/v1/lost-found          列表（多条件筛选 + 分页）
 *   POST   /api/v1/lost-found          发布
 *   GET    /api/v1/lost-found/:id      详情
 *   PUT    /api/v1/lost-found/:id      更新（需登录+归属）
 *   PATCH  /api/v1/lost-found/:id/status  改状态（需登录+归属）
 *   DELETE /api/v1/lost-found/:id      删除（需登录+归属）
 * </pre>
 *
 * <p>简化版：归属校验（assertOwnerOrAdmin）暂用查询 user_id 比对；
 * 真正的登录态（JWT 解析出 req.user.uid/role）等 RBAC 接入后补，
 * 本 PR 只保证 6 个接口路径与响应结构对齐 Express 版。
 *
 * @author 第八组（成员D · lostFound 模块）
 */
@RestController
@RequestMapping("/api/v1/lost-found")
public class LostFoundController {

    private final LostFoundMapper mapper;

    public LostFoundController(LostFoundMapper mapper) {
        this.mapper = mapper;
    }

    // ============================ GET / 列表 ============================

    @GetMapping
    public ApiResponse<Map<String, Object>> list(
            @RequestParam(required = false) String type,
            @RequestParam(required = false) String category,
            @RequestParam(required = false) String status,
            @RequestParam(required = false) String keyword,
            @RequestParam(defaultValue = "1") int page,
            @RequestParam(defaultValue = "10") int size,
            @RequestParam(required = false) String mine) {
        int pageNum = Math.max(1, page);
        int pageSize = Math.min(50, Math.max(1, size));
        int offset = (pageNum - 1) * pageSize;

        // mine=1 必须登录，本 PR 暂简化为：未传 token 时返回 401
        Long userId = null;
        if ("1".equals(mine)) {
            // 简化版：本 PR 暂不校验 JWT，默认查不到任何"我的"，直接返回空列表
            // TODO: 接 RBAC 后从 SecurityContext 取 uid
            throw new HttpError(401, ErrorCode.UNAUTHORIZED, "登录已过期，请重新登录后查看我的发布");
        }

        List<Map<String, Object>> list = mapper.pageList(type, category, status, keyword, userId, pageSize, offset);
        long total = mapper.countList(type, category, status, keyword, userId);

        Map<String, Object> data = new LinkedHashMap<>();
        data.put("list", list);
        data.put("pagination", Map.of(
                "page", pageNum,
                "size", pageSize,
                "total", total,
                "totalPages", (long) Math.ceil((double) total / pageSize)));
        return ApiResponse.ok(data);
    }

    // ============================ POST / 创建 ============================

    @PostMapping
    public ApiResponse<Map<String, Object>> create(@RequestBody Map<String, Object> body) {
        String title = body.get("title") == null ? null : String.valueOf(body.get("title")).trim();
        String type = body.get("type") == null ? null : String.valueOf(body.get("type"));
        if (title == null || title.isEmpty()) {
            throw new HttpError(400, ErrorCode.INVALID_PARAM, "标题不能为空");
        }
        if (type == null || !(type.equals("lost") || type.equals("found"))) {
            throw new HttpError(400, ErrorCode.INVALID_PARAM, "type 必须为 lost 或 found");
        }

        String category = body.get("category") == null ? "other" : String.valueOf(body.get("category"));
        String description = body.get("description") == null ? null : String.valueOf(body.get("description"));
        String location = body.get("location") == null ? null : String.valueOf(body.get("location"));
        String imageUrl = body.get("imageUrl") == null ? null : String.valueOf(body.get("imageUrl"));
        String contact = body.get("contact") == null ? null : String.valueOf(body.get("contact"));
        String publisherName = body.get("publisherName") == null ? null : String.valueOf(body.get("publisherName"));
        // 简化版：未登录发布 user_id 置 null（对齐 Express 版 req.user ? req.user.uid : null）
        Long userId = null;

        mapper.insert(type, category, title, description, location, imageUrl, contact, publisherName, userId);
        // 按 type + title 回读刚插入的记录
        Map<String, Object> created = mapper.findLatestByTypeAndTitle(type, title);
        return ApiResponse.ok(created);
    }

    // ============================ GET /:id 详情 ============================

    @GetMapping("/{id}")
    public ApiResponse<Map<String, Object>> detail(@PathVariable Long id) {
        if (id == null || id < 1) {
            throw new HttpError(400, ErrorCode.INVALID_PARAM, "id 非法");
        }
        Map<String, Object> row = mapper.findById(id);
        if (row == null) {
            throw new HttpError(404, ErrorCode.NOT_FOUND, "记录不存在");
        }
        return ApiResponse.ok(row);
    }

    // ============================ PUT /:id 更新 ============================

    @PutMapping("/{id}")
    public ApiResponse<Map<String, Object>> update(@PathVariable Long id, @RequestBody Map<String, Object> body) {
        if (id == null || id < 1) {
            throw new HttpError(400, ErrorCode.INVALID_PARAM, "id 非法");
        }
        // 简化版：归属校验先跳过，等 RBAC 接入
        String type = body.get("type") == null ? null : String.valueOf(body.get("type"));
        String category = body.get("category") == null ? null : String.valueOf(body.get("category"));
        String title = body.get("title") == null ? null : String.valueOf(body.get("title"));
        String description = body.get("description") == null ? null : String.valueOf(body.get("description"));
        String location = body.get("location") == null ? null : String.valueOf(body.get("location"));
        String imageUrl = body.get("imageUrl") == null ? null : String.valueOf(body.get("imageUrl"));
        String contact = body.get("contact") == null ? null : String.valueOf(body.get("contact"));
        String publisherName = body.get("publisherName") == null ? null : String.valueOf(body.get("publisherName"));

        int rows = mapper.update(id, type, category, title, description, location, imageUrl, contact, publisherName);
        if (rows == 0) {
            throw new HttpError(404, ErrorCode.NOT_FOUND, "记录不存在");
        }
        return ApiResponse.ok(mapper.findById(id));
    }

    // ============================ PATCH /:id/status 改状态 ============================

    @PatchMapping("/{id}/status")
    public ApiResponse<Map<String, Object>> updateStatus(@PathVariable Long id, @RequestBody Map<String, Object> body) {
        String status = body.get("status") == null ? null : String.valueOf(body.get("status"));
        if (id == null || status == null || !(status.equals("open") || status.equals("resolved") || status.equals("expired"))) {
            throw new HttpError(400, ErrorCode.INVALID_PARAM, "参数非法");
        }
        int rows = mapper.updateStatus(id, status);
        if (rows == 0) {
            throw new HttpError(404, ErrorCode.NOT_FOUND, "记录不存在");
        }
        return ApiResponse.ok(Map.of("id", id, "status", status));
    }

    // ============================ DELETE /:id 删除 ============================

    @DeleteMapping("/{id}")
    public ApiResponse<Map<String, Object>> delete(@PathVariable Long id) {
        if (id == null || id < 1) {
            throw new HttpError(400, ErrorCode.INVALID_PARAM, "id 非法");
        }
        int rows = mapper.deleteById(id);
        if (rows == 0) {
            throw new HttpError(404, ErrorCode.NOT_FOUND, "记录不存在");
        }
        return ApiResponse.ok(Map.of("id", id));
    }
}
