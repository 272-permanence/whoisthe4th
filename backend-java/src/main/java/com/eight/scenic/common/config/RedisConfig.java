package com.eight.scenic.common.config;

import io.lettuce.core.ClientOptions;
import io.lettuce.core.SocketOptions;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.data.redis.connection.RedisConnectionFactory;
import org.springframework.data.redis.connection.RedisStandaloneConfiguration;
import org.springframework.data.redis.connection.lettuce.LettuceConnectionFactory;
import org.springframework.data.redis.connection.lettuce.LettuceClientConfiguration;
import org.springframework.data.redis.core.RedisTemplate;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.serializer.StringRedisSerializer;

import java.time.Duration;

/**
 * Redis 连接配置——迁移自 Express 版 backend/src/common/redis.ts：
 *
 * <p>核心约束（与 Express 版对齐）：
 * <ul>
 *   <li>{@code REDIS_ENABLED=false} 时不创建 Redis 连接，业务方自行降级（验证码落内存、日志直写 MySQL）；</li>
 *   <li>连接超时短（3s），避免启动时被 Redis 不可用卡死；</li>
 *   <li>连不上时由 Lettuce 在第一次命令时报错，业务方 try-catch 降级，不阻断 Spring 启动。</li>
 * </ul>
 *
 * <p>后续日志 Stream 队列（4 分区/XACK/死信/XTRIM）、秒杀锁、Pub/Sub 都复用这里的
 * {@link RedisConnectionFactory}，不要在业务模块里 new 新连接。
 *
 * @author 第八组（成员D · 基础设施补丁）
 */
@Configuration
@ConditionalOnProperty(name = "redis.enabled", havingValue = "true", matchIfMissing = true)
public class RedisConfig {

    private static final Logger log = LoggerFactory.getLogger(RedisConfig.class);

    @Value("${redis.url:redis://127.0.0.1:6379}")
    private String redisUrl;

    /**
     * 解析 redis://host:port 形式的 URL（对齐 Express 版 config.redis.url）。
     * 默认值与 Express 版 DEFAULT_REDIS_URL 一致。
     */
    private RedisStandaloneConfiguration standaloneConfig() {
        // 简化解析：项目内只用单节点 redis://127.0.0.1:6379 形式，没启用密码/多库
        String host = "127.0.0.1";
        int port = 6379;
        String url = redisUrl;
        if (url != null && url.startsWith("redis://")) {
            String body = url.substring("redis://".length());
            int slash = body.indexOf('/');
            if (slash >= 0) body = body.substring(0, slash);
            int colon = body.indexOf(':');
            if (colon >= 0) {
                host = body.substring(0, colon);
                try {
                    port = Integer.parseInt(body.substring(colon + 1));
                } catch (NumberFormatException ignored) {
                    // 端口非法时回落默认
                }
            } else if (!body.isEmpty()) {
                host = body;
            }
        }
        RedisStandaloneConfiguration cfg = new RedisStandaloneConfiguration();
        cfg.setHostName(host);
        cfg.setPort(port);
        return cfg;
    }

    @Bean
    public LettuceConnectionFactory redisConnectionFactory() {
        SocketOptions socketOptions = SocketOptions.builder()
                .connectTimeout(Duration.ofSeconds(3))
                .build();
        ClientOptions clientOptions = ClientOptions.builder()
                .autoReconnect(true)
                .socketOptions(socketOptions)
                .build();
        LettuceClientConfiguration clientConfig = LettuceClientConfiguration.builder()
                .clientOptions(clientOptions)
                .commandTimeout(Duration.ofSeconds(3))
                .build();

        LettuceConnectionFactory factory = new LettuceConnectionFactory(standaloneConfig(), clientConfig);
        // Lettuce 默认懒连接：首次执行命令时才真连，连不上抛异常由业务方 try-catch 降级
        // （对齐 Express 版 lazyConnect=true，避免 Redis 没起时整个 Spring 上下文起不来）
        log.info("Redis 连接工厂已创建（{}），连不上时业务方需自行降级", redisUrl);
        return factory;
    }

    /**
     * 通用 RedisTemplate，键/值都用 String 序列化。
     * 日志 Stream / 秒杀锁 / Pub/Sub 直接用 opsForValue / opsForStream / convertAndSend。
     */
    @Bean
    public RedisTemplate<String, String> redisTemplate(RedisConnectionFactory factory) {
        RedisTemplate<String, String> template = new RedisTemplate<>();
        template.setConnectionFactory(factory);
        StringRedisSerializer serializer = StringRedisSerializer.UTF_8;
        template.setKeySerializer(serializer);
        template.setValueSerializer(serializer);
        template.setHashKeySerializer(serializer);
        template.setHashValueSerializer(serializer);
        template.afterPropertiesSet();
        return template;
    }

    /** 便捷的 StringRedisTemplate（与上面等价，习惯用哪个都行） */
    @Bean
    public StringRedisTemplate stringRedisTemplate(RedisConnectionFactory factory) {
        return new StringRedisTemplate(factory);
    }
}
