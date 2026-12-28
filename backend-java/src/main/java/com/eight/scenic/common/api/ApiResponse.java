package com.eight.scenic.common.api;

import lombok.Getter;

/**
 * 统一响应体——逐字段对齐 Express 版契约，禁止增删字段。
 *
 * <p>Express 版所有成功响应的形态（见 backend/src/routes/auth.ts 全量复核）：
 * <pre>{ code: 0, message: 'ok', data: ... }</pre>
 * 黑盒测试（backend/tests/api/01-auth-flow.test.ts）直接断言
 * {@code res.body.code === 0}、{@code res.body.data.token}、{@code res.body.data.user.id}，
 * 因此本类字段名、层级、成功码常量都必须与之一致。
 *
 * @author 第八组（成员D · 公共骨架）
 */
@Getter
public class ApiResponse<T> {

    /** 业务码：成功固定为 0（Express 版约定） */
    private final int code;

    /** 提示语：成功固定为 "ok" */
    private final String message;

    /** 业务负载：无返回内容时为 null（Express 版约定 data: null，不是 {}） */
    private final T data;

    public ApiResponse(int code, String message, T data) {
        this.code = code;
        this.message = message;
        this.data = data;
    }

    /** 成功（带数据）：{ code: 0, message: 'ok', data } */
    public static <T> ApiResponse<T> ok(T data) {
        return new ApiResponse<>(0, "ok", data);
    }

    /** 成功（无数据）：{ code: 0, message: 'ok', data: null }，对齐 Express 版 data: null */
    public static <T> ApiResponse<T> ok() {
        return new ApiResponse<>(0, "ok", null);
    }

    /** 失败：由全局异常处理器使用，Controller 不直接构造 */
    public static <T> ApiResponse<T> fail(int code, String message) {
        return new ApiResponse<>(code, message, null);
    }
}
