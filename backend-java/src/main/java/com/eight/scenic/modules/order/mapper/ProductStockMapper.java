package com.eight.scenic.modules.order.mapper;

import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

import java.util.Map;

/**
 * Product 库存扣减 Mapper（订单支付成功时调用）。
 *
 * <p>从 ProductMapper 拆出来：扣库存是订单事务的一部分，独立命名语义更清晰。
 *
 * @author 第八组（成员D · Order 模块）
 */
@Mapper
public interface ProductStockMapper {

    /** 下单时读商品快照（名称/图片/现价/库存） */
    @Select("SELECT id, name, image_url AS imageUrl, price, stock, status " +
            "FROM product WHERE id=#{productId} LIMIT 1")
    Map<String, Object> findProductSnapshot(@Param("productId") Long productId);

    /**
     * 条件扣减：stock &gt;= quantity 时才扣。
     * @return 影响行数（0 表示库存不足）
     */
    @Update("UPDATE product SET stock = stock - #{quantity}, sales = sales + #{quantity} " +
            "WHERE id = #{productId} AND stock >= #{quantity}")
    int deductStockIfEnough(@Param("productId") Long productId,
                            @Param("quantity") Integer quantity);
}
