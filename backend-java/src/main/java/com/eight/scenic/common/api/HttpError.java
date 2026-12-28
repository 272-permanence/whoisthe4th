package com.eight.scenic.common.api;

/**
 * 业务异常——迁移自 Express 版 backend/src/utils/httpError.ts。
 *
 * <p>携带「HTTP 状态码 + 业务错误码 + 面向用户的 message」三元组，
 * 由全局异常处理器 {@link GlobalExceptionHandler} 转换为
 * {@code { code, message }} 响应体（Express 版统一错误中间件的同款契约）。
 *
 * @author 第八组（成员D · 公共骨架）
 */
public class HttpError extends RuntimeException {

    /** HTTP 状态码 */
    private final int status;

    /** 业务错误码（见 {@link ErrorCode}） */
    private final int code;

    public HttpError(int status, int code, String message) {
        super(message);
        this.status = status;
        this.code = code;
    }

    public int getStatus() {
        return status;
    }

    public int getCode() {
        return code;
    }
}
