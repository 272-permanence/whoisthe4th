package com.eight.scenic.modules.home.mapper;

import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.util.List;
import java.util.Map;

/**
 * Home（首页聚合）Mapper——只迁当前 Java 版能独立提供的只读查询：
 * <ul>
 *   <li>digital_human_config 读 JSON 配置（banners / quickEntries）</li>
 *   <li>poi 热门（status=1 限 6）</li>
 *   <li>route 推荐（status=1 限 3）</li>
 *   <li>interaction_log / sentiment_data 运营统计</li>
 * </ul>
 *
 * <p>商品（product）/ 秒杀（seckill）/ 画像（profile）属于成员 A/C 模块，
 * 等那些模块迁完后再在 HomeService 里拼装，本 PR 先返回空数组占位。
 *
 * @author 第八组（成员D · Home 模块）
 */
@Mapper
public interface HomeMapper {

    /** 读 digital_human_config 的 config_value（找不到返回空，由 service 兜底） */
    @Select("SELECT config_value FROM digital_human_config WHERE config_key = #{key} LIMIT 1")
    String readConfigValue(@Param("key") String key);

    /** 热门景点：poi status=1 按 created_at DESC 限 6 */
    @Select("""
            SELECT id, name, category, description
            FROM poi
            WHERE status = 1
            ORDER BY created_at DESC
            LIMIT 6
            """)
    List<Map<String, Object>> hotPois();

    /** 推荐路线：route status=1 按 created_at DESC 限 3 */
    @Select("""
            SELECT id, name, theme, description, estimated_minutes
            FROM route
            WHERE status = 1
            ORDER BY created_at DESC
            LIMIT 3
            """)
    List<Map<String, Object>> recommendedRoutes();

    /** interaction_log 总数 */
    @Select("SELECT COUNT(*) FROM interaction_log")
    long countInteractions();

    /** 今日 interaction_log 数 */
    @Select("SELECT COUNT(*) FROM interaction_log WHERE DATE(created_at) = CURDATE()")
    long countTodayInteractions();

    /** 正面情感占率（0~1，无数据时返回 null） */
    @Select("""
            SELECT ROUND(
              SUM(CASE WHEN label = 'positive' THEN 1 ELSE 0 END) / NULLIF(COUNT(*), 0),
              2
            )
            FROM sentiment_data
            """)
    Double positiveRate();
}
