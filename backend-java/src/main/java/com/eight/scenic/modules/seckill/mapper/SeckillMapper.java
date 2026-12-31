package com.eight.scenic.modules.seckill.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.eight.scenic.modules.seckill.entity.ProductSeckill;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Select;

import java.util.List;
import java.util.Map;

/**
 * Seckill Mapper——迁移自 Express 版 seckillStore 的**只读**查询。
 *
 * <p>活跃秒杀（listActiveSeckills）JOIN product 带出商品信息，
 * 对齐 Express 版 GET /api/v1/seckill（首页特色商品大卡）。
 *
 * @author 第八组（成员D · Seckill 模块）
 */
@Mapper
public interface SeckillMapper extends BaseMapper<ProductSeckill> {

    /**
     * GET /api/v1/seckill 列表（当前生效中的秒杀）
     * 对齐 Express 版 listActiveSeckills：
     *   WHERE s.status=1 AND s.start_time<=NOW() AND s.end_time>=NOW()
     *   JOIN product 带出 name/imageUrl
     */
    @Select("""
            SELECT s.id, s.product_id AS productId, s.seckill_price AS seckillPrice,
                   s.start_time AS startTime, s.end_time AS endTime,
                   s.limit_per_user AS limitPerUser, s.quota, s.sold,
                   p.name, p.image_url AS imageUrl, p.price AS originalPrice
            FROM product_seckill s
            JOIN product p ON p.id = s.product_id
            WHERE s.status = 1
              AND s.start_time <= NOW()
              AND s.end_time >= NOW()
            ORDER BY s.start_time ASC
            LIMIT 50
            """)
    List<Map<String, Object>> listActiveSeckills();
}
