<script setup lang="ts">
/**
 * @file 游玩攻略列表页（成员D）
 * @description 路线卡片列表，按 theme 筛选，点击进详情
 * @author 第八组（成员D）
 * @date 2026-11-03（2026-12-01 双端视觉改版）
 *
 * ============================== 答辩速记（调用链） ==============================
 * onMounted() → load()：fetchRoutes()（api/guide.ts L19）
 *   → apiFetch('/api/v1/routes', { apiPrefix: '' })（common/apiClient.ts，
 *     注意 apiPrefix 必须传空字符串覆盖默认的语音前缀）
 *   → GET /api/v1/routes → 后端 routes/guide.ts GET '/'
 *   → executeRead（从库）：route LEFT JOIN route_poi → COUNT(rp.id) AS poi_count
 *     GROUP BY r.id，默认只查 status=1，按 status/created_at 倒序
 *   → routes.value 复制 → 模板 v-for 渲染卡片（主题/预计时长/景点数）。
 * 点卡片 goDetail(id) → router.push('/routes/:id') 进入攻略详情页。
 * trackAutoBind()：绑定 document 点击事件委托，自动上报带 data-track 属性的点击埋点。
 * 考察点：为什么用 LEFT JOIN COUNT 一次查出景点数（避免 N+1 查询）。
 */
import { ref, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { showToast, showLoadingToast, closeToast } from 'vant';
import { fetchRoutes, type RouteSummary } from '../../api/guide';
import { trackAutoBind } from '../../utils/track';

const router = useRouter();

/** 有历史才后退，否则回首页 */
function goBack(): void {
  if (window.history.length > 1) router.back();
  else router.replace('/home');
}
const routes = ref<RouteSummary[]>([]);
const loading = ref(true);

const themeMap: Record<string, string> = {
  history: '历史文化',
  nature: '自然风光',
  family: '亲子出游',
  food: '美食寻味',
  general: '通用',
};

async function load() {
  showLoadingToast({ message: '加载中...', forbidClick: true, duration: 0 });
  try {
    routes.value = await fetchRoutes();
  } catch (err) {
    showToast((err as Error).message || '路线加载失败');
  } finally {
    closeToast();
    loading.value = false;
  }
}

function goDetail(id: number) {
  router.push(`/routes/${id}`);
}

onMounted(() => {
  load();
  trackAutoBind();
});
</script>

<template>
  <div class="guide-list">
    <div class="back-bar">
      <button class="back-btn" type="button" @click="goBack">
        <van-icon name="arrow-left" /> 返回
      </button>
    </div>
    <header class="page-head">
      <div>
        <p class="page-kicker">GUIDE ROUTES</p>
        <h1>游玩攻略</h1>
        <p class="page-sub">精选西湖游览路线，按主题随心挑</p>
      </div>
      <button class="ghost-btn" type="button" @click="router.push('/navigate')">
        AI 导航 ›
      </button>
    </header>

    <van-empty v-if="!loading && routes.length === 0" description="暂无路线" />

    <div v-else class="route-grid">
      <article
        v-for="(r, idx) in routes"
        :key="r.id"
        class="route-card"
        :data-track="`guide-card:${r.id}`"
        @click="goDetail(r.id)"
      >
        <div class="route-head">
          <span class="route-index">{{ String(idx + 1).padStart(2, '0') }}</span>
          <van-tag type="primary" plain size="medium">{{ themeMap[r.theme] ?? r.theme }}</van-tag>
        </div>
        <h2 class="route-name">{{ r.name }}</h2>
        <p class="route-desc" v-if="r.description">{{ r.description }}</p>
        <div class="route-meta">
          <span><van-icon name="clock-o" /> 约{{ r.estimated_minutes }}分钟</span>
          <span><van-icon name="location-o" /> {{ r.poi_count }}个景点</span>
          <span class="route-arrow">查看详情 ›</span>
        </div>
      </article>
    </div>
  </div>
</template>

<style scoped>
.guide-list {
  padding: 4px 12px 24px;
}

.page-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 20px;
}

.page-kicker {
  margin: 0 0 6px;
  font-size: 10px;
  letter-spacing: 2.2px;
  color: var(--color-text-3);
}

.page-head h1 {
  margin: 0 0 4px;
  font-family: var(--font-serif);
  font-size: 26px;
  font-weight: 600;
  color: var(--color-text);
}

.page-sub {
  margin: 0;
  font-size: 13px;
  color: var(--color-text-2);
}

.ghost-btn {
  flex-shrink: 0;
  height: 36px;
  padding: 0 16px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-full);
  background: var(--color-surface);
  color: var(--color-primary);
  font-size: 13px;
  cursor: pointer;
  transition: border-color 0.15s;
}
.ghost-btn:hover {
  border-color: var(--color-primary);
}

.route-grid {
  display: grid;
  grid-template-columns: 1fr;
  gap: 14px;
}

.route-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 18px;
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  cursor: pointer;
  transition: border-color 0.15s, transform 0.15s;
}
.route-card:hover {
  border-color: var(--color-primary);
  transform: translateY(-2px);
}

.route-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.route-index {
  font-family: var(--font-serif);
  font-size: 22px;
  color: var(--color-text-3);
  font-variant-numeric: tabular-nums;
}

.route-name {
  margin: 0;
  font-family: var(--font-serif);
  font-size: 18px;
  font-weight: 600;
  color: var(--color-text);
}

.route-desc {
  margin: 0;
  font-size: 13px;
  color: var(--color-text-2);
  line-height: 1.6;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  min-height: 42px;
}

.route-meta {
  display: flex;
  align-items: center;
  gap: 14px;
  margin-top: auto;
  padding-top: 10px;
  border-top: 1px solid var(--color-border);
  font-size: 12px;
  color: var(--color-text-2);
}
.route-meta .van-icon {
  margin-right: 2px;
}

.route-arrow {
  margin-left: auto;
  color: var(--color-primary);
  font-size: 13px;
  font-weight: 500;
}

@media (min-width: 960px) {
  .guide-list {
    padding: 0 0 24px;
  }
  .page-head h1 {
    font-size: 30px;
  }
  .route-grid {
    grid-template-columns: repeat(2, 1fr);
  }
}

@media (min-width: 1200px) {
  .route-grid {
    grid-template-columns: repeat(3, 1fr);
  }
}

@media (max-width: 959.98px) {
  .page-head h1 {
    font-size: 22px;
  }
}
.back-bar { padding-bottom: 8px; }
.back-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 6px 10px;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  background: var(--color-surface);
  color: var(--color-text);
  font-size: 13px;
  cursor: pointer;
}
</style>
