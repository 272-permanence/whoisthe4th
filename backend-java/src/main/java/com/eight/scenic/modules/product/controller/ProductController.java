package com.eight.scenic.modules.product.controller;

import com.eight.scenic.common.api.ApiResponse;
import com.eight.scenic.common.api.ErrorCode;
import com.eight.scenic.common.api.HttpError;
import com.eight.scenic.modules.product.mapper.ProductMapper;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

/**
 * Product 路由——逐路径对齐 Express 版 routes/product.ts 的**只读接口**：
 * <pre>
 *   GET /api/v1/products        列表（?category= 过滤，只看 status=1 上架商品）
 *   GET /api/v1/products/:id    详情
 * </pre>
 *
 * <p>写接口（POST/PUT/DELETE 需 admin 权限）等 RBAC 接入后再补。
 *
 * @author 第八组（成员D · Product 模块）
 */
@RestController
@RequestMapping("/api/v1/products")
public class ProductController {

    private final ProductMapper productMapper;

    public ProductController(ProductMapper productMapper) {
        this.productMapper = productMapper;
    }

    /** GET /api/v1/products?category=特产 */
    @GetMapping
    public ApiResponse<List<Map<String, Object>>> list(
            @RequestParam(value = "category", required = false) String category) {
        String cat = category == null || category.isBlank() ? null : category.trim();
        return ApiResponse.ok(productMapper.listProducts(cat));
    }

    /** GET /api/v1/products/:id */
    @GetMapping("/{id}")
    public ApiResponse<Map<String, Object>> detail(@PathVariable("id") Long id) {
        if (id == null || id <= 0) {
            throw new HttpError(400, ErrorCode.INVALID_PARAM, "商品 ID 无效");
        }
        Map<String, Object> row = productMapper.findByIdMap(id);
        if (row == null) {
            throw new HttpError(404, ErrorCode.NOT_FOUND, "商品不存在");
        }
        return ApiResponse.ok(row);
    }
}
