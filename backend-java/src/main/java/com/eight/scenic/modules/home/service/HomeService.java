package com.eight.scenic.modules.home.service;

import com.eight.scenic.modules.home.mapper.HomeMapper;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Home 聚合 Service——对齐 Express 版 routes/home.ts 的 GET / 主接口。
 *
 * <p>本 PR 是**简化只读版**：
 * <ul>
 *   <li>能独立查的（banners/quickEntries/hotPois/recommendedRoutes/stats）真查 MySQL；</li>
 *   <li>依赖其他成员模块的（hotProducts/seckills/totalProducts）先返回空占位，等那些模块迁完再拼装。</li>
 * </ul>
 *
 * <p>每个分区单独 try-catch 降级（对齐 Express 版 safeRead），单分区失败不影响整个首页。
 *
 * @author 第八组（成员D · Home 模块）
 */
@Service
public class HomeService {

    private static final Logger log = LoggerFactory.getLogger(HomeService.class);

    /** 与 Express 版 home.ts DEFAULT_BANNERS 逐字对齐 */
    private static final List<Map<String, Object>> DEFAULT_BANNERS = List.of(
            Map.of("id", 1, "title", "欢迎来到西湖景区 AI 导览", "image", "", "color", "linear-gradient(135deg, #526F61, #8AA094)"),
            Map.of("id", 2, "title", "智慧导览 · 沉浸式体验", "image", "", "color", "linear-gradient(135deg, #4E8A68, #9DC8AF)"),
            Map.of("id", 3, "title", "语音交互 · 数字人陪伴", "image", "", "color", "linear-gradient(135deg, #C28C43, #E8C58C)")
    );

    /** 与 Express 版 home.ts DEFAULT_QUICK_ENTRIES 逐字对齐 */
    private static final List<Map<String, Object>> DEFAULT_QUICK_ENTRIES = List.of(
            Map.of("icon", "service-o",  "label", "AI 导览",   "path", "/interaction", "color", "#526F61"),
            Map.of("icon", "location-o", "label", "景色推荐",  "path", "/pois",       "color", "#4E8A68"),
            Map.of("icon", "guide-o",    "label", "游玩攻略",  "path", "/routes",     "color", "#C28C43"),
            Map.of("icon", "location-o", "label", "AI 导航",   "path", "/navigate",   "color", "#3A6B91"),
            Map.of("icon", "records",    "label", "失物招领",  "path", "/lost-found", "color", "#7B5EA7"),
            Map.of("icon", "gift-o",    "label", "特色商品",  "path", "/products",   "color", "#C45F55")
    );

    private final HomeMapper homeMapper;
    private final ObjectMapper objectMapper = new ObjectMapper();

    public HomeService(HomeMapper homeMapper) {
        this.homeMapper = homeMapper;
    }

    /** 组装首页聚合 data */
    public Map<String, Object> aggregate() {
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("banners", readJsonConfig("home_banners", DEFAULT_BANNERS));

        List<Map<String, Object>> quickEntries = readJsonConfig("home_quick_entries", DEFAULT_QUICK_ENTRIES);
        if (quickEntries == null || quickEntries.size() < 6) {
            quickEntries = DEFAULT_QUICK_ENTRIES;
        }
        data.put("quickEntries", quickEntries);

        data.put("hotPois", safeReadList("hotPois", homeMapper::hotPois));
        data.put("recommendedRoutes", safeReadList("recommendedRoutes", homeMapper::recommendedRoutes));

        // 占位：等 product / seckill 模块迁完再填
        data.put("hotProducts", new ArrayList<>());
        data.put("seckills", new ArrayList<>());

        Map<String, Object> stats = new LinkedHashMap<>();
        stats.put("totalInteractions", safeReadLong("totalInteractions", homeMapper::countInteractions));
        stats.put("todayInteractions", safeReadLong("todayInteractions", homeMapper::countTodayInteractions));
        Double rate = null;
        try {
            rate = homeMapper.positiveRate();
        } catch (Exception e) {
            log.warn("首页情感占率降级: {}", e.getMessage());
        }
        stats.put("positiveRate", rate == null ? 0 : rate);
        stats.put("totalProducts", 0); // 占位：等 product 模块
        data.put("stats", stats);

        return data;
    }

    /** 读 digital_human_config 的 JSON 配置；找不到或解析失败返回 fallback */
    @SuppressWarnings("unchecked")
    private List<Map<String, Object>> readJsonConfig(String key, List<Map<String, Object>> fallback) {
        try {
            String value = homeMapper.readConfigValue(key);
            if (value == null || value.isBlank()) return fallback;
            return objectMapper.readValue(value, List.class);
        } catch (Exception e) {
            log.warn("首页配置 {} 降级为默认值: {}", key, e.getMessage());
            return fallback;
        }
    }

    private List<Map<String, Object>> safeReadList(String name, java.util.function.Supplier<List<Map<String, Object>>> supplier) {
        try {
            return supplier.get();
        } catch (Exception e) {
            log.warn("首页分区 {} 降级为空: {}", name, e.getMessage());
            return new ArrayList<>();
        }
    }

    private long safeReadLong(String name, java.util.function.LongSupplier supplier) {
        try {
            return supplier.getAsLong();
        } catch (Exception e) {
            log.warn("首页统计 {} 降级为 0: {}", name, e.getMessage());
            return 0L;
        }
    }
}
