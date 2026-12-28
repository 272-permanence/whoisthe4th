package com.eight.scenic.common.api;

/**
 * 业务错误码——逐值照抄 Express 版 backend/src/constants/errorCodes.ts，
 * 一个数字都不许改（前端/黑盒测试会按 code 分支判断）。
 *
 * @author 第八组（成员D · 公共骨架）
 */
public final class ErrorCode {

    private ErrorCode() {
    }

    /** 参数校验失败（Express 版 40001） */
    public static final int INVALID_PARAM = 40001;
    /** 上传文件缺失或类型不合法（40002） */
    public static final int INVALID_AUDIO = 40002;
    /** 上传文件超出体积上限（40003） */
    public static final int PAYLOAD_TOO_LARGE = 40003;
    /** 资源不存在（40401） */
    public static final int NOT_FOUND = 40401;

    // ---- 认证授权（成员C） ----
    /** 未登录 / Token 缺失或过期（40101） */
    public static final int UNAUTHORIZED = 40101;
    /** 无权限访问，角色不足（40301） */
    public static final int FORBIDDEN = 40301;
    /** 用户名已存在（40901） */
    public static final int USERNAME_EXISTS = 40901;
    /** 用户名或密码错误（40102） */
    public static final int BAD_CREDENTIALS = 40102;
    /** 验证码错误（40103） */
    public static final int CAPTCHA_INVALID = 40103;
    /** 请求过于频繁（42901） */
    public static final int RATE_LIMITED = 42901;
    /** 外部服务调用失败（SMTP/SMS/SSO 等）（50201） */
    public static final int EXTERNAL_ERROR = 50201;

    /** 语音识别服务不可用（50001） */
    public static final int ASR_FAILED = 50001;
    /** 语音合成服务不可用（50002） */
    public static final int TTS_FAILED = 50002;
    /** 未预期的服务端异常（50000） */
    public static final int INTERNAL_ERROR = 50000;
}
