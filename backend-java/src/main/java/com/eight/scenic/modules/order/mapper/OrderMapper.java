package com.eight.scenic.modules.order.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.eight.scenic.modules.order.entity.Order;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

import java.util.List;

/**
 * Order Mapper——迁移自 Express 版 orderStore.ts 的所有 SQL。
 *
 * @author 第八组（成员D · Order 模块）
 */
@Mapper
public interface OrderMapper extends BaseMapper<Order> {

    /** 按订单号查 */
    @Select("SELECT * FROM orders WHERE order_no = #{orderNo} LIMIT 1")
    Order findByOrderNo(@Param("orderNo") String orderNo);

    /** 按归属键列表查订单（登录 uid + 同浏览器游客） */
    @Select({
            "<script>",
            "SELECT * FROM orders WHERE owner_key IN",
            "<foreach item='key' collection='keys' open='(' separator=',' close=')'>#{key}</foreach>",
            "ORDER BY created_at DESC LIMIT 200",
            "</script>"
    })
    List<Order> listByOwnerKeys(@Param("keys") List<String> keys);

    /**
     * 条件 UPDATE：仅 pending 状态可关闭。
     * @return 影响行数（0 表示已非 pending）
     */
    @Update("UPDATE orders SET status='closed', closed_at=NOW() " +
            "WHERE order_no=#{orderNo} AND status='pending'")
    int closeIfPending(@Param("orderNo") String orderNo);

    /**
     * 条件 UPDATE：仅 pending 状态可标记 paid（幂等保护）。
     * @return 影响行数（0 表示已非 pending，例如重复回调）
     */
    @Update("UPDATE orders SET status='paid', paid_at=NOW() " +
            "WHERE order_no=#{orderNo} AND status='pending'")
    int markPaidIfPending(@Param("orderNo") String orderNo);

    /** 记录渠道支付单号（发起支付时调用） */
    @Update("UPDATE orders SET provider_order_id=#{providerOrderId} WHERE order_no=#{orderNo}")
    int attachProviderOrderId(@Param("orderNo") String orderNo,
                              @Param("providerOrderId") String providerOrderId);
}
