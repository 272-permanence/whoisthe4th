package com.eight.scenic;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;

/**
 * 景区导览 AI 数字人后端（Spring Boot 重写版）启动类。
 *
 * <p>迁移自 Express 版 backend/src/app.ts：原 Express 启动时会「建表失败不阻断、Redis 连不上自动降级」，
 * 本版沿用同一容错哲学——数据源 / Redis / ES 任一中间件不可用都只告警、不阻止主服务启动，
 * 保证无 MySQL 的机器上也能独立开发各自模块（详见各自动配置类的 optional 处理）。
 *
 * <p>包名规范（《开工手册》第四部分）：com.eight.scenic.modules.&lt;模块名&gt;，
 * 四人各自模块独立子包，减少合并冲突；共享代码放在 com.eight.scenic.common.*，仅骨架负责人（成员D）维护。
 *
 * @author 第八组（成员D · 公共骨架）
 */
@SpringBootApplication
public class ScenicApplication {

    public static void main(String[] args) {
        SpringApplication.run(ScenicApplication.class, args);
    }
}
