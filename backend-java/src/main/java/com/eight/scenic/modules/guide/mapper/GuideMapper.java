package com.eight.scenic.modules.guide.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.eight.scenic.modules.guide.entity.Route;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.util.List;
import java.util.Map;

/**
 * Guide（路线）Mapper——迁移自 Express 版 routes/guide.ts 的只读 SQL。
 *
 * @author 第八组（成员D · Guide 模块）
 */
@Mapper
public interface GuideMapper extends BaseMapper<Route> {

    /**
     * GET /api/v1/routes 列表
     * 对齐 Express 版 guide.ts 第 103-114 行：
     *   SELECT r.*, COUNT(rp.id) AS poi_count
     *   FROM route r LEFT JOIN route_poi rp ON rp.route_id = r.id
     *   WHERE (showAll ? 1=1 : r.status=1) [AND r.theme=?]
     *   GROUP BY r.id ORDER BY r.status DESC, r.created_at DESC LIMIT 200
     */
    @Select("""
            <script>
            SELECT r.id, r.name, r.theme, r.description, r.estimated_minutes, r.status,
                   COUNT(rp.id) AS poi_count
            FROM route r
            LEFT JOIN route_poi rp ON rp.route_id = r.id
            WHERE
              <choose>
                <when test='showAll'>1=1</when>
                <otherwise>r.status = 1</otherwise>
              </choose>
              <if test='theme != null and theme != ""'>
                AND r.theme = #{theme}
              </if>
            GROUP BY r.id
            ORDER BY r.status DESC, r.created_at DESC
            LIMIT 200
            </script>
            """)
    List<Map<String, Object>> listRoutes(@Param("showAll") boolean showAll,
                                         @Param("theme") String theme);

    /** GET /api/v1/routes/:id 路线主信息 + poi_count */
    @Select("""
            SELECT r.id, r.name, r.theme, r.description, r.estimated_minutes, r.status,
                   COUNT(rp.id) AS poi_count
            FROM route r
            LEFT JOIN route_poi rp ON rp.route_id = r.id
            WHERE r.id = #{id}
            GROUP BY r.id
            """)
    Map<String, Object> findRouteById(@Param("id") Long id);

    /** GET /api/v1/routes/:id 的 steps：route_poi JOIN poi 按 seq 升序 */
    @Select("""
            SELECT rp.poi_id AS poiId, rp.seq, rp.stay_minutes AS stayMinutes,
                   p.name, p.category, p.description, p.location
            FROM route_poi rp
            JOIN poi p ON p.id = rp.poi_id
            WHERE rp.route_id = #{routeId}
            ORDER BY rp.seq ASC
            """)
    List<Map<String, Object>> listRouteSteps(@Param("routeId") Long routeId);
}
