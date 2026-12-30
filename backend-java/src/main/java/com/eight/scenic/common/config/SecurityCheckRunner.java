package com.eight.scenic.common.config;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.stereotype.Component;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

/**
 * 启动安全自检——迁移自 Express 版 backend/src/config.ts 末尾的 {@code checkSecurityConfig}：
 *
 * <pre>
 *   规则：
 *     1. JWT_SECRET 未配置            → 直接抛错拒绝启动
 *     2. JWT_SECRET 仍是仓库示例值    → 开发环境告警；生产环境抛错拒绝启动
 *     3. JWT_SECRET 长度 < 32 字节    → 开发环境告警；生产环境抛错拒绝启动
 * </pre>
 *
 * <p>故意放在 {@link ApplicationRunner} 阶段而不是构造期，
 * 这样 Spring 容器已经能正常起来、日志系统也已就位，告警能直接打到控制台。
 *
 * @author 第八组（成员D · 基础设施补丁）
 */
@Component
public class SecurityCheckRunner implements ApplicationRunner {

    private static final Logger log = LoggerFactory.getLogger(SecurityCheckRunner.class);

    /** 与 Express 版 DEFAULT_JWT_SECRET 逐字对齐，等于它就说明没配过 */
    private static final String DEFAULT_JWT_SECRET = "scenic-ai-dev-secret-change-in-production-2026";

    /** JWT 密钥最小字节数（对齐 Express 版 MIN_JWT_SECRET_BYTES=32） */
    private static final int MIN_JWT_SECRET_BYTES = 32;

    @Value("${jwt.secret:}")
    private String jwtSecret;

    /** 对齐 Express 版 NODE_ENV；非 production 时只告警不阻断 */
    @Value("${spring.profiles.active:}")
    private String activeProfile;

    @Override
    public void run(ApplicationArguments args) {
        List<String> warnings = new ArrayList<>();

        if (jwtSecret == null || jwtSecret.isBlank()) {
            throw new IllegalStateException(
                    "JWT_SECRET 未配置：请在环境变量中设置至少 32 字节的随机字符串");
        }
        if (DEFAULT_JWT_SECRET.equals(jwtSecret)) {
            warnings.add("JWT_SECRET 仍是仓库里的示例值，任何人都能伪造 token；生产环境必须替换");
        }
        int bytes = jwtSecret.getBytes(StandardCharsets.UTF_8).length;
        if (bytes < MIN_JWT_SECRET_BYTES) {
            warnings.add("JWT_SECRET 长度不足 " + MIN_JWT_SECRET_BYTES + " 字节（当前 " + bytes + "），签名强度不够");
        }

        boolean production = "production".equalsIgnoreCase(activeProfile);
        if (!warnings.isEmpty()) {
            for (String w : warnings) {
                log.warn("[安全自检] {}", w);
            }
            if (production) {
                throw new IllegalStateException("生产环境安全自检未通过：" + String.join("；", warnings));
            }
        } else {
            log.info("[安全自检] 通过：JWT_SECRET 已配置且长度合规");
        }
    }
}
