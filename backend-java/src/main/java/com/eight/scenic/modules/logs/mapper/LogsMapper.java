package com.eight.scenic.modules.logs.mapper;

import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

/**
 * 日志落库 Mapper——对齐 Express 版 logQueue.ts 的 persistLog() 三个 INSERT。
 *
 * <p>高频写入场景：每条日志一次 INSERT（批量等后续优化）。
 *
 * @author 第八组（成员D · logs 模块）
 */
@Mapper
public interface LogsMapper {

    /** 写 error_log */
    @Insert("INSERT INTO error_log (trace_id, error_type, error_code, stack, route, service, user_id) " +
            "VALUES (#{traceId}, #{errorType}, #{errorCode}, #{stack}, #{route}, #{service}, #{userId})")
    int insertErrorLog(@Param("traceId") String traceId,
                       @Param("errorType") String errorType,
                       @Param("errorCode") String errorCode,
                       @Param("stack") String stack,
                       @Param("route") String route,
                       @Param("service") String service,
                       @Param("userId") Long userId);

    /** 写 operation_log（request_params 序列化为 JSON 字符串存 TEXT 列） */
    @Insert("INSERT INTO operation_log (trace_id, user_id, api_path, http_method, request_params, " +
            "response_code, duration_ms, ip, user_agent) " +
            "VALUES (#{traceId}, #{userId}, #{apiPath}, #{httpMethod}, #{requestParamsJson}, " +
            "#{responseCode}, #{durationMs}, #{ip}, #{userAgent})")
    int insertOperationLog(@Param("traceId") String traceId,
                           @Param("userId") Long userId,
                           @Param("apiPath") String apiPath,
                           @Param("httpMethod") String httpMethod,
                           @Param("requestParamsJson") String requestParamsJson,
                           @Param("responseCode") Integer responseCode,
                           @Param("durationMs") Integer durationMs,
                           @Param("ip") String ip,
                           @Param("userAgent") String userAgent);

    /** 写 login_log */
    @Insert("INSERT INTO login_log (trace_id, username, ip, login_result, fail_reason) " +
            "VALUES (#{traceId}, #{username}, #{ip}, #{loginResult}, #{failReason})")
    int insertLoginLog(@Param("traceId") String traceId,
                       @Param("username") String username,
                       @Param("ip") String ip,
                       @Param("loginResult") String loginResult,
                       @Param("failReason") String failReason);
}
