package com.eight.scenic.common.api;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.validation.BindException;
import org.springframework.validation.FieldError;
import org.springframework.web.HttpRequestMethodNotSupportedException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.MissingServletRequestParameterException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.multipart.MaxUploadSizeExceededException;
import org.springframework.web.servlet.NoHandlerFoundException;

import java.util.stream.Collectors;

/**
 * 全局异常处理器——对齐 Express 版 backend/src/app.ts 末尾的统一错误中间件：
 * <pre>
 *   HttpError        → res.status(error.status).json({ code: error.code, message })
 *   MulterError      → 400 + PAYLOAD_TOO_LARGE / INVALID_AUDIO
 *   其他未捕获异常   → 500 + { code: 50000, message: '服务器内部错误' }
 * </pre>
 *
 * <p>迁移注意：Express 版的参数缺失/JSON 解析错误会被 try-catch 转成 400；
 * Spring 侧对应为 MethodArgumentNotValidException（@Valid 校验失败）与
 * HttpMessageNotReadableException（请求体不是合法 JSON），统一映射为
 * {@code code=40001 INVALID_PARAM}，避免黑盒测试出现 500 假故障。
 *
 * @author 第八组（成员D · 公共骨架）
 */
@RestControllerAdvice
public class GlobalExceptionHandler {

    private static final Logger log = LoggerFactory.getLogger(GlobalExceptionHandler.class);

    /** 业务异常：状态码与错误码按 HttpError 原样返回（契约核心，不许包一层） */
    @ExceptionHandler(HttpError.class)
    public org.springframework.http.ResponseEntity<ApiResponse<Void>> handleHttpError(HttpError ex) {
        return org.springframework.http.ResponseEntity
                .status(ex.getStatus())
                .body(ApiResponse.fail(ex.getCode(), ex.getMessage()));
    }

    /** @Valid 请求体校验失败：对齐 Express 版「缺少密码 → 400 / 验证码缺失 → 400」语义 */
    @ExceptionHandler(MethodArgumentNotValidException.class)
    public org.springframework.http.ResponseEntity<ApiResponse<Void>> handleValid(MethodArgumentNotValidException ex) {
        String msg = ex.getBindingResult().getFieldErrors().stream()
                .map(this::fieldErrorMessage)
                .collect(Collectors.joining("；"));
        return badRequest(ErrorCode.INVALID_PARAM, msg);
    }

    /** 表单/查询参数绑定失败（如 @RequestParam 类型不匹配） */
    @ExceptionHandler(BindException.class)
    public org.springframework.http.ResponseEntity<ApiResponse<Void>> handleBind(BindException ex) {
        String msg = ex.getBindingResult().getFieldErrors().stream()
                .map(this::fieldErrorMessage)
                .collect(Collectors.joining("；"));
        return badRequest(ErrorCode.INVALID_PARAM, msg);
    }

    /** 缺少必填查询参数 */
    @ExceptionHandler(MissingServletRequestParameterException.class)
    public org.springframework.http.ResponseEntity<ApiResponse<Void>> handleMissingParam(MissingServletRequestParameterException ex) {
        return badRequest(ErrorCode.INVALID_PARAM, "缺少必要参数: " + ex.getParameterName());
    }

    /** 请求体不是合法 JSON（Express 版 express.json() 解析失败同样落 400） */
    @ExceptionHandler(HttpMessageNotReadableException.class)
    public org.springframework.http.ResponseEntity<ApiResponse<Void>> handleNotReadable(HttpMessageNotReadableException ex) {
        return badRequest(ErrorCode.INVALID_PARAM, "请求体不是合法的 JSON");
    }

    /** 上传文件超限：对齐 Express 版 Multer LIMIT_FILE_SIZE → PAYLOAD_TOO_LARGE */
    @ExceptionHandler(MaxUploadSizeExceededException.class)
    public org.springframework.http.ResponseEntity<ApiResponse<Void>> handleMaxUpload(MaxUploadSizeExceededException ex) {
        return org.springframework.http.ResponseEntity
                .status(400)
                .body(ApiResponse.fail(ErrorCode.PAYLOAD_TOO_LARGE, "上传文件超出体积上限"));
    }

    /** 请求方法不支持（如对 GET 接口 POST） */
    @ExceptionHandler(HttpRequestMethodNotSupportedException.class)
    public org.springframework.http.ResponseEntity<ApiResponse<Void>> handleMethod(HttpRequestMethodNotSupportedException ex) {
        return badRequest(ErrorCode.NOT_FOUND, "不支持的请求方法: " + ex.getMethod());
    }

    /**
     * 未映射路径：spring.mvc.throw-exception-if-no-handler-found=true 时，
     * DispatcherServlet 抛 NoHandlerFoundException，统一转 404 + NOT_FOUND
     * （对齐 Express 版未匹配路由的默认 404 语义，避免黑盒测试出现 500 假故障）。
     */
    @ExceptionHandler(NoHandlerFoundException.class)
    public org.springframework.http.ResponseEntity<ApiResponse<Void>> handleNoRoute(NoHandlerFoundException ex) {
        return org.springframework.http.ResponseEntity
                .status(404)
                .body(ApiResponse.fail(ErrorCode.NOT_FOUND, "资源不存在: " + ex.getRequestURL()));
    }

    /** 兜底：与 Express 版一致，500 + INTERNAL_ERROR，message 固定「服务器内部错误」 */
    @ExceptionHandler(Exception.class)
    public org.springframework.http.ResponseEntity<ApiResponse<Void>> handleUnexpected(Exception ex) {
        log.error("未处理异常: {}", ex.getMessage(), ex);
        return org.springframework.http.ResponseEntity
                .status(500)
                .body(ApiResponse.fail(ErrorCode.INTERNAL_ERROR, "服务器内部错误"));
    }

    private org.springframework.http.ResponseEntity<ApiResponse<Void>> badRequest(int code, String message) {
        return org.springframework.http.ResponseEntity.status(400).body(ApiResponse.fail(code, message));
    }

    /** 取校验注解上的默认提示语（@NotBlank(message="...")），与 Express 端手写提示逐一对齐 */
    private String fieldErrorMessage(FieldError fe) {
        return fe.getDefaultMessage() != null ? fe.getDefaultMessage() : fe.getField() + " 参数不合法";
    }
}
