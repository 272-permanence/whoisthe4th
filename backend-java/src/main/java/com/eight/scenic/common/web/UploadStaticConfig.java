package com.eight.scenic.common.web;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.servlet.config.annotation.ResourceHandlerRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;

/**
 * 静态资源托管——迁移自 Express 版 backend/src/app.ts:189：
 * <pre>
 *   app.use('/uploads', express.static(UPLOAD_DIR, { maxAge: '7d' }));
 * </pre>
 *
 * <p>对齐语义：
 * <ul>
 *   <li>URL 前缀 {@code /uploads/**} 映射到本地磁盘 {@code backend-java/uploads/}；</li>
 *   <li>目录不存在时自动创建（对齐 Express 版 upload.ts 第 25-27 行）；</li>
 *   <li>浏览器缓存 7 天（图片类资源不频繁变）。</li>
 * </ul>
 *
 * <p>注意：{@code application.yml} 里 {@code spring.web.resources.add-mappings=false}
 * 关了 Spring 默认静态兜底，这里要显式再开 {@code /uploads/**} 这一条，否则前端访问不到。
 *
 * @author 第八组（成员D · 基础设施补丁）
 */
@Configuration
public class UploadStaticConfig implements WebMvcConfigurer {

    private static final Logger log = LoggerFactory.getLogger(UploadStaticConfig.class);

    /** 上传根目录，可通过环境变量 UPLOAD_DIR 覆盖（对齐 Express 版） */
    @Value("${UPLOAD_DIR:uploads}")
    private String uploadDir;

    @Override
    public void addResourceHandlers(ResourceHandlerRegistry registry) {
        Path dir = Paths.get(uploadDir).toAbsolutePath().normalize();
        try {
            Files.createDirectories(dir);
        } catch (Exception e) {
            log.warn("上传目录创建失败，/uploads 静态托管可能不可用: {} ({})", dir, e.getMessage());
            return;
        }
        // file: 协议结尾必须带 /，否则 Spring 不会当目录解析
        String location = dir.toUri().toString();
        registry.addResourceHandler("/uploads/**")
                .addResourceLocations(location)
                .setCachePeriod(7 * 24 * 3600); // 7 天，对齐 Express 版 maxAge='7d'
        log.info("/uploads/** -> {} （7 天缓存）", location);
    }
}
