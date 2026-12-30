package com.eight.scenic.modules.poi.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.eight.scenic.modules.poi.entity.Poi;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.util.List;
import java.util.Map;

/**
 * POI Mapper——迁移自 Express 版 routes/poi.ts 的 SQL。
 *
 * <p>只读接口先迁移；写接口（POST/PUT/DELETE）后续随后台管理模块一起补。
 *
 * @author 第八组（成员D · POI 模块）
 */
@Mapper
public interface PoiMapper extends BaseMapper<Poi> {

    /**
     * GET /api/v1/poi（后台列表）
     * 对齐 Express 版 poi.ts 第 70-81 行 SQL：
     *   WHERE (showAll ? 1=1 : status=1) [AND category=?]
     *   ORDER BY status DESC, created_at DESC LIMIT 200
     */
    @Select("""
            <script>
            SELECT id, name, category, description, location, longitude, latitude, status
            FROM poi
            WHERE
              <choose>
                <when test='showAll'>1=1</when>
                <otherwise>status = 1</otherwise>
              </choose>
              <if test='category != null and category != ""'>
                AND category = #{category}
              </if>
            ORDER BY status DESC, created_at DESC
            LIMIT 200
            </script>
            """)
    List<Map<String, Object>> listPois(@Param("showAll") boolean showAll,
                                       @Param("category") String category);

    /**
     * GET /api/v1/poi/list（前台景色推荐）
     * 对齐 Express 版 services/poiService.ts listPois：支持 category/keyword/limit。
     */
    @Select("""
            <script>
            SELECT id, name, category, description, location, longitude, latitude, status
            FROM poi
            WHERE status = 1
              <if test='category != null and category != ""'>
                AND category = #{category}
              </if>
              <if test='keyword != null and keyword != ""'>
                AND name LIKE CONCAT('%', #{keyword}, '%')
              </if>
            ORDER BY created_at DESC
            LIMIT ${limit}
            </script>
            """)
    List<Map<String, Object>> listRecommend(@Param("category") String category,
                                           @Param("keyword") String keyword,
                                           @Param("limit") int limit);

    /** GET /api/v1/poi/:id 详情（不分 status，对齐 Express 版第 118 行 SELECT *） */
    @Select("SELECT * FROM poi WHERE id = #{id} LIMIT 1")
    Map<String, Object> findByIdMap(@Param("id") Long id);
}
