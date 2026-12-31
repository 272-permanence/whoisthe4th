package com.eight.scenic.modules.lostfound.mapper;

import org.apache.ibatis.annotations.*;

import java.util.List;
import java.util.Map;

/**
 * LostFound Mapper——对齐 Express 版 routes/lostFound.ts 的 6 个接口。
 *
 * @author 第八组（成员D · lostFound 模块）
 */
@Mapper
public interface LostFoundMapper {

    /** 动态 WHERE 分页查询 */
    @Select("""
            <script>
            SELECT * FROM lost_found
            <where>
                <if test='type != null and type != ""'>AND type = #{type}</if>
                <if test='category != null and category != ""'>AND category = #{category}</if>
                <if test='status != null and status != ""'>AND status = #{status}</if>
                <if test='keyword != null and keyword != ""'>
                    AND (title LIKE CONCAT('%', #{keyword}, '%')
                      OR description LIKE CONCAT('%', #{keyword}, '%')
                      OR location LIKE CONCAT('%', #{keyword}, '%'))
                </if>
                <if test='userId != null'>AND user_id = #{userId}</if>
            </where>
            ORDER BY created_at DESC LIMIT #{limit} OFFSET #{offset}
            </script>
            """)
    List<Map<String, Object>> pageList(@Param("type") String type,
                                       @Param("category") String category,
                                       @Param("status") String status,
                                       @Param("keyword") String keyword,
                                       @Param("userId") Long userId,
                                       @Param("limit") int limit,
                                       @Param("offset") int offset);

    @Select("""
            <script>
            SELECT COUNT(*) FROM lost_found
            <where>
                <if test='type != null and type != ""'>AND type = #{type}</if>
                <if test='category != null and category != ""'>AND category = #{category}</if>
                <if test='status != null and status != ""'>AND status = #{status}</if>
                <if test='keyword != null and keyword != ""'>
                    AND (title LIKE CONCAT('%', #{keyword}, '%')
                      OR description LIKE CONCAT('%', #{keyword}, '%')
                      OR location LIKE CONCAT('%', #{keyword}, '%'))
                </if>
                <if test='userId != null'>AND user_id = #{userId}</if>
            </where>
            </script>
            """)
    long countList(@Param("type") String type,
                  @Param("category") String category,
                  @Param("status") String status,
                  @Param("keyword") String keyword,
                  @Param("userId") Long userId);

    /** 详情 */
    @Select("SELECT * FROM lost_found WHERE id = #{id} LIMIT 1")
    Map<String, Object> findById(@Param("id") Long id);

    /** 新建（显式关闭 useGeneratedKeys，避免 MyBatis-Plus 全局默认开启导致多参数方法 keyProperty 报错） */
    @Insert("INSERT INTO lost_found (type, category, title, description, location, image_url, contact, publisher_name, user_id) " +
            "VALUES (#{type}, #{category}, #{title}, #{description}, #{location}, #{imageUrl}, #{contact}, #{publisherName}, #{userId})")
    @Options(useGeneratedKeys = false)
    int insert(@Param("type") String type,
               @Param("category") String category,
               @Param("title") String title,
               @Param("description") String description,
               @Param("location") String location,
               @Param("imageUrl") String imageUrl,
               @Param("contact") String contact,
               @Param("publisherName") String publisherName,
               @Param("userId") Long userId);

    /** 取最后一条刚插入的记录（按 title + type 倒序取第一条） */
    @Select("SELECT * FROM lost_found WHERE type = #{type} AND title = #{title} ORDER BY id DESC LIMIT 1")
    Map<String, Object> findLatestByTypeAndTitle(@Param("type") String type, @Param("title") String title);

    /** 动态更新（允许部分字段） */
    @Update("""
            <script>
            UPDATE lost_found
            <set>
                <if test='type != null'>type = #{type},</if>
                <if test='category != null'>category = #{category},</if>
                <if test='title != null'>title = #{title},</if>
                <if test='description != null'>description = #{description},</if>
                <if test='location != null'>location = #{location},</if>
                <if test='imageUrl != null'>image_url = #{imageUrl},</if>
                <if test='contact != null'>contact = #{contact},</if>
                <if test='publisherName != null'>publisher_name = #{publisherName},</if>
            </set>
            WHERE id = #{id}
            </script>
            """)
    int update(@Param("id") Long id,
               @Param("type") String type,
               @Param("category") String category,
               @Param("title") String title,
               @Param("description") String description,
               @Param("location") String location,
               @Param("imageUrl") String imageUrl,
               @Param("contact") String contact,
               @Param("publisherName") String publisherName);

    /** 改状态 */
    @Update("UPDATE lost_found SET status = #{status} WHERE id = #{id}")
    int updateStatus(@Param("id") Long id, @Param("status") String status);

    /** 物理删除 */
    @Delete("DELETE FROM lost_found WHERE id = #{id}")
    int deleteById(@Param("id") Long id);

    /** 查 user_id（用于归属校验） */
    @Select("SELECT user_id FROM lost_found WHERE id = #{id} LIMIT 1")
    Long findUserIdById(@Param("id") Long id);
}
