package com.eight.scenic.modules.logs.mapper;

import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.util.List;
import java.util.Map;

/**
 * 日志查询 Mapper——对齐 Express 版 logs.ts 的三个分页查询 + trace 全链路查询。
 *
 * @author 第八组（成员D · logs 模块）
 */
@Mapper
public interface LogsQueryMapper {

    /** 操作日志分页查询（动态 WHERE 在 XML/注解里拼） */
    @Select("""
            <script>
            SELECT * FROM operation_log
            <where>
                <if test='traceId != null and traceId != ""'>AND trace_id = #{traceId}</if>
                <if test='userId != null'>AND user_id = #{userId}</if>
                <if test='apiPath != null and apiPath != ""'>AND api_path LIKE CONCAT('%', #{apiPath}, '%')</if>
                <if test='method != null and method != ""'>AND http_method = #{method}</if>
                <if test='start != null and start != ""'>AND created_at &gt;= #{start}</if>
                <if test='end != null and end != ""'>AND created_at &lt;= #{end}</if>
            </where>
            ORDER BY created_at DESC LIMIT #{limit} OFFSET #{offset}
            </script>
            """)
    List<Map<String, Object>> pageOperationLogs(@Param("traceId") String traceId,
                                                 @Param("userId") Long userId,
                                                 @Param("apiPath") String apiPath,
                                                 @Param("method") String method,
                                                 @Param("start") String start,
                                                 @Param("end") String end,
                                                 @Param("limit") int limit,
                                                 @Param("offset") int offset);

    @Select("""
            <script>
            SELECT COUNT(*) FROM operation_log
            <where>
                <if test='traceId != null and traceId != ""'>AND trace_id = #{traceId}</if>
                <if test='userId != null'>AND user_id = #{userId}</if>
                <if test='apiPath != null and apiPath != ""'>AND api_path LIKE CONCAT('%', #{apiPath}, '%')</if>
                <if test='method != null and method != ""'>AND http_method = #{method}</if>
                <if test='start != null and start != ""'>AND created_at &gt;= #{start}</if>
                <if test='end != null and end != ""'>AND created_at &lt;= #{end}</if>
            </where>
            </script>
            """)
    long countOperationLogs(@Param("traceId") String traceId,
                            @Param("userId") Long userId,
                            @Param("apiPath") String apiPath,
                            @Param("method") String method,
                            @Param("start") String start,
                            @Param("end") String end);

    /** 错误日志分页 */
    @Select("""
            <script>
            SELECT * FROM error_log
            <where>
                <if test='traceId != null and traceId != ""'>AND trace_id = #{traceId}</if>
                <if test='errorType != null and errorType != ""'>AND error_type = #{errorType}</if>
                <if test='start != null and start != ""'>AND created_at &gt;= #{start}</if>
                <if test='end != null and end != ""'>AND created_at &lt;= #{end}</if>
            </where>
            ORDER BY created_at DESC LIMIT #{limit} OFFSET #{offset}
            </script>
            """)
    List<Map<String, Object>> pageErrorLogs(@Param("traceId") String traceId,
                                             @Param("errorType") String errorType,
                                             @Param("start") String start,
                                             @Param("end") String end,
                                             @Param("limit") int limit,
                                             @Param("offset") int offset);

    @Select("""
            <script>
            SELECT COUNT(*) FROM error_log
            <where>
                <if test='traceId != null and traceId != ""'>AND trace_id = #{traceId}</if>
                <if test='errorType != null and errorType != ""'>AND error_type = #{errorType}</if>
                <if test='start != null and start != ""'>AND created_at &gt;= #{start}</if>
                <if test='end != null and end != ""'>AND created_at &lt;= #{end}</if>
            </where>
            </script>
            """)
    long countErrorLogs(@Param("traceId") String traceId,
                        @Param("errorType") String errorType,
                        @Param("start") String start,
                        @Param("end") String end);

    /** 登录日志分页 */
    @Select("""
            <script>
            SELECT * FROM login_log
            <where>
                <if test='username != null and username != ""'>AND username LIKE CONCAT('%', #{username}, '%')</if>
                <if test='loginResult != null and loginResult != ""'>AND login_result = #{loginResult}</if>
                <if test='start != null and start != ""'>AND created_at &gt;= #{start}</if>
                <if test='end != null and end != ""'>AND created_at &lt;= #{end}</if>
            </where>
            ORDER BY created_at DESC LIMIT #{limit} OFFSET #{offset}
            </script>
            """)
    List<Map<String, Object>> pageLoginLogs(@Param("username") String username,
                                             @Param("loginResult") String loginResult,
                                             @Param("start") String start,
                                             @Param("end") String end,
                                             @Param("limit") int limit,
                                             @Param("offset") int offset);

    @Select("""
            <script>
            SELECT COUNT(*) FROM login_log
            <where>
                <if test='username != null and username != ""'>AND username LIKE CONCAT('%', #{username}, '%')</if>
                <if test='loginResult != null and loginResult != ""'>AND login_result = #{loginResult}</if>
                <if test='start != null and start != ""'>AND created_at &gt;= #{start}</if>
                <if test='end != null and end != ""'>AND created_at &lt;= #{end}</if>
            </where>
            </script>
            """)
    long countLoginLogs(@Param("username") String username,
                        @Param("loginResult") String loginResult,
                        @Param("start") String start,
                        @Param("end") String end);

    /** 按 traceId 查三类日志（全链路串联） */
    @Select("SELECT * FROM operation_log WHERE trace_id = #{traceId} ORDER BY created_at ASC")
    List<Map<String, Object>> findOperationsByTraceId(@Param("traceId") String traceId);

    @Select("SELECT * FROM error_log WHERE trace_id = #{traceId} ORDER BY created_at ASC")
    List<Map<String, Object>> findErrorsByTraceId(@Param("traceId") String traceId);

    @Select("SELECT * FROM login_log WHERE trace_id = #{traceId} ORDER BY created_at ASC")
    List<Map<String, Object>> findLoginsByTraceId(@Param("traceId") String traceId);
}
