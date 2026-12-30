package com.eight.scenic.modules.auth.service;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Service;

import java.security.SecureRandom;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.TimeUnit;

/**
 * 图形验证码服务——逐行迁移 Express 版 backend/src/services/captchaService.ts。
 *
 * <p>关键设计（答辩要点）：
 * <ul>
 *   <li><b>为什么必须放 Redis</b>：前端经网关轮询到多个后端实例，验证码若只在进程内存，
 *       用户「取图」和「提交」落在不同节点必然失败 → 分布式公共资源集中存储；</li>
 *   <li><b>一次性消费</b>：Redis 用「读+删」原子完成（GETDEL），并发提交同一 captchaId 不会被重放；
 *       Java 版用 Redis 6.2+ 的 GETDEL 命令等价替代 Lua 脚本；</li>
 *   <li><b>降级</b>：Redis 不可用 → 进程内 Map 兜底，单机开发仍可登录（对齐 Express 版 fallbackStore）。</li>
 * </ul>
 *
 * @author 第八组（成员D · P1 auth 模块）
 */
@Service
public class CaptchaService {

    private static final Logger log = LoggerFactory.getLogger(CaptchaService.class);

    private static final String KEY_PREFIX = "scenic:captcha:";
    private static final long TTL_SECONDS = 5 * 60;

    private final StringRedisTemplate redis;
    private final Map<String, long[]> fallbackExpiry = new HashMap<>();
    private final Map<String, String> fallbackCode = new HashMap<>();
    private final SecureRandom random = new SecureRandom();

    @Value("${captcha.skip:false}")
    private boolean captchaSkip;

    public CaptchaService(StringRedisTemplate redis) {
        this.redis = redis;
    }

    /** 验证码是否被全局跳过（对应 CAPTCHA_SKIP=true，本地开发用） */
    public boolean isSkip() {
        return captchaSkip;
    }

    /** 生成 4 位数字验证码 */
    private String rand4() {
        return String.format("%04d", random.nextInt(10000));
    }

    /** 绘制 4 位数字 + 干扰线的 SVG（对齐 drawSvg，颜色/尺寸一致） */
    private String drawSvg(String code) {
        int w = 120, h = 40;
        StringBuilder svg = new StringBuilder();
        svg.append("<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"").append(w)
                .append("\" height=\"").append(h).append("\" viewBox=\"0 0 ").append(w).append(' ').append(h).append("\">");
        svg.append("<rect width=\"").append(w).append("\" height=\"").append(h).append("\" fill=\"#f0fdfa\"/>");
        for (int i = 0; i < 4; i++) {
            int x1 = random.nextInt(w), y1 = random.nextInt(h);
            int x2 = random.nextInt(w), y2 = random.nextInt(h);
            svg.append("<line x1=\"").append(x1).append("\" y1=\"").append(y1)
                    .append("\" x2=\"").append(x2).append("\" y2=\"").append(y2)
                    .append("\" stroke=\"#5eead4\" stroke-width=\"1\"/>");
        }
        for (int i = 0; i < 4; i++) {
            int x = 18 + i * 25;
            int y = 28 + random.nextInt(7) - 3;
            int deg = random.nextInt(41) - 20;
            svg.append("<text x=\"").append(x).append("\" y=\"").append(y)
                    .append("\" font-size=\"22\" font-family=\"monospace\" font-weight=\"bold\" fill=\"#0f766e\" transform=\"rotate(")
                    .append(deg).append(' ').append(x).append(' ').append(y).append(")>").append(code.charAt(i)).append("</text>");
        }
        svg.append("</svg>");
        return svg.toString();
    }

    /**
     * 生成一个验证码 + SVG 图，返回 captchaId 与可渲染 svg。
     * 写入 Redis（失败落内存）。
     */
    public Map<String, String> generate() {
        String id = UUID.randomUUID().toString();
        String code = rand4();
        boolean redisOk = false;
        try {
            redis.opsForValue().set(KEY_PREFIX + id, code, TTL_SECONDS, TimeUnit.SECONDS);
            redisOk = true;
        } catch (Exception e) {
            log.warn("验证码写 Redis 失败，已降级内存存储: {}", e.getMessage());
        }
        if (!redisOk) {
            fallbackCode.put(id, code);
            fallbackExpiry.put(id, new long[]{System.currentTimeMillis() + TTL_SECONDS * 1000});
        }
        Map<String, String> result = new HashMap<>();
        result.put("captchaId", id);
        result.put("svg", drawSvg(code));
        return result;
    }

    /**
     * 校验验证码（一次性消费，无论对错都删除）。
     * @return true = 正确，false = 错误或过期
     */
    public boolean verify(String captchaId, String captchaCode) {
        String input = captchaCode == null ? "" : captchaCode.trim();
        // Redis 侧：getAndDelete 底层走 GETDEL 命令（Redis 6.2+），原子「读+删」，等价 Express 版 Lua 脚本
        try {
            String stored = redis.opsForValue().getAndDelete(KEY_PREFIX + captchaId);
            if (stored != null) {
                return stored.equals(input);
            }
        } catch (Exception e) {
            log.warn("验证码读取 Redis 失败，回退内存校验: {}", e.getMessage());
        }
        // 内存降级侧
        long[] expiry = fallbackExpiry.remove(captchaId);
        String code = fallbackCode.remove(captchaId);
        if (expiry == null || code == null) {
            return false;
        }
        if (expiry[0] < System.currentTimeMillis()) {
            return false;
        }
        return code.equals(input);
    }
}
