package com.eight.scenic.modules.product.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.eight.scenic.modules.product.entity.Product;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.util.List;
import java.util.Map;

/**
 * Product Mapper——迁移自 Express 版 routes/product.ts 的**只读**查询。
 *
 * <p>写接口（POST/PUT/DELETE）依赖 requireRole('admin') + ES 双写 Outbox，
 * 等 RBAC 与 search 模块迁完后再补，本 PR 只迁只读。
 *
 * @author 第八组（成员D · Product 模块）
 */
@Mapper
public interface ProductMapper extends BaseMapper<Product> {

    /**
     * GET /api/v1/products 列表
     * 对齐 Express 版 product.ts 第 29-37 行 listProducts：status=1，支持 category 过滤
     */
    @Select("""
            <script>
            SELECT id, name, description, price, stock, category, image_url AS imageUrl,
                   like_count AS likeCount, favorite_count AS favoriteCount, sales, status
            FROM product
            WHERE status = 1
              <if test='category != null and category != ""'>
                AND category = #{category}
              </if>
            ORDER BY sales DESC, created_at DESC
            LIMIT 200
            </script>
            """)
    List<Map<String, Object>> listProducts(@Param("category") String category);

    /** GET /api/v1/products/:id 详情 */
    @Select("""
            SELECT id, name, description, price, stock, category, image_url AS imageUrl,
                   like_count AS likeCount, favorite_count AS favoriteCount, sales, status
            FROM product
            WHERE id = #{id}
            LIMIT 1
            """)
    Map<String, Object> findByIdMap(@Param("id") Long id);
}
