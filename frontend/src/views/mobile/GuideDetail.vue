<script setup lang="ts">
/**
 * @file 游玩攻略详情页（成员D · 扩展：加"开始导航"按钮 + 景点可点击跳导航 + 样式修正）
 * @description 路线信息 + 途经 POI 步骤链 + 每个 POI 的停留时长与简介 + 导航按钮
 * @author 第八组（成员D）
 * @date 2026-11-25（2026-12-01 双端视觉改版）
 *
 * ============================== 答辩速记（调用链） ==============================
 * onMounted() → load()：取 route.params.id → fetchRouteDetail(id)（api/guide.ts L23）
 *   → GET /api/v1/routes/:id → 后端 routes/guide.ts GET '/:id'
 *   → 后端第一次 executeRead 查路线信息 + poi_count；第二次查 route_poi JOIN poi
 *     并按 rp.seq ASC 返回 steps（景点名/分类/位置/停留分钟）
 *   → 返回 { ...路线字段, steps } → detail.value 赋值 → 模板渲染步骤链。
 * totalTime 计算属性：steps.reduce 累加 stay_minutes，展示“实际停留 X 分钟”。
 * 导航联动（成员B 的 Navigate.vue 消费参数）：
 *   goNavigateToPoi(step) → router.push('/navigate?dest=<poi_id>')
 *   startFullNavigation() → 取 steps 最后一个景点作为 dest，并带 routeId
 *     → router.push('/navigate?dest=<last.poi_id>&routeId=<路线id>')
 *   导航接口 /api/v1/navigation/* 属于成员B，本页面只负责传参跳转。
 * 答辩易错点：
 * - 步骤链来自 route_poi 中间表，不是 route 表里存的数组。
 * - 若 steps 为空，“开始整条路线导航”按钮直接 return，不跳转。
 */
import { ref, onMounted, computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { showToast, showLoadingToast, closeToast } from 'vant';
import { fetchRouteDetail, type RouteDetail, type PoiStep } from '../../api/guide';
import { trackAutoBind, trackClick } from '../../utils/track';

const route = useRoute();
const router = useRouter();

/** 有历史才后退，否则回攻略列表 */
function goBack(): void {
  if (window.history.length > 1) router.back();
  else router.replace('/routes');
}
const detail = ref<RouteDetail | null>(null);
const loading = ref(true);

const themeMap: Record<string, string> = {
  history: '历史文化',
  nature: '自然风光',
  family: '亲子出游',
  food: '美食寻味',
  general: '通用',
};

const categoryMap: Record<string, string> = {
  attraction: '景点',
  facility: '服务设施',
  landmark: '地标',
  food: '餐饮',
  other: '其他',
};

const totalTime = computed(() => detail.value?.steps.reduce((sum, s) => sum + s.stay_minutes, 0) ?? 0);

async function load() {
  showLoadingToast({ message: '加载中...', forbidClick: true, duration: 0 });
  try {
    const id = Number(route.params.id);
    detail.value = await fetchRouteDetail(id);
  } catch (err) {
    showToast((err as Error).message || '路线详情加载失败');
  } finally {
    closeToast();
    loading.value = false;
  }
}

/** 点击景点 → 跳到导航（Navigate 页用 dest=景点ID 识别终点） */
function goNavigateToPoi(step: PoiStep) {
  trackClick('guide-detail-navigate-poi', 'guide-detail', { poiName: step.name });
  router.push({ path: '/navigate', query: { dest: String(step.poi_id) } });
}

/** 开始整条路线的导航：Navigate 页支持终点参数，取路线最后一个景点 */
function startFullNavigation() {
  if (!detail.value || detail.value.steps.length === 0) return;
  trackClick('guide-detail-start-navigate', 'guide-detail', { routeId: detail.value.id });
  const last = detail.value.steps[detail.value.steps.length - 1];
  router.push({ path: '/navigate', query: { dest: String(last.poi_id), routeId: String(detail.value.id) } });
}

onMounted(() => { load(); trackAutoBind(); });
</script>

<template>
  <div v-if="detail" class="guide-detail">
    <!-- 返回攻略 -->
    <div class="guide-detail__avatar-bar">
      <button class="back-link" type="button" @click="goBack">‹ 返回攻略</button>
    </div>

    <!-- 路线头部 -->
    <div class="route-header">
      <p class="route-kicker">GUIDE ROUTE</p>
      <h1>{{ detail.name }}</h1>
      <div class="route-tags">
        <van-tag type="primary" size="medium">{{ themeMap[detail.theme] ?? detail.theme }}</van-tag>
        <span class="route-time"><van-icon name="clock-o" /> 约{{ detail.estimated_minutes }}分钟</span>
        <span class="route-pois"><van-icon name="location-o" /> {{ detail.poi_count }}个景点</span>
      </div>
      <p class="route-desc" v-if="detail.description">{{ detail.description }}</p>
    </div>

    <!-- 路线步骤 -->
    <van-cell-group inset class="steps-group">
      <template #title>
        <div class="steps-title">
          游览步骤（实际停留 {{ totalTime }} 分钟）
        </div>
      </template>
      <div v-if="detail.steps.length === 0" class="no-steps">
        <van-empty description="暂无途经景点" />
      </div>
      <div
        v-for="step in detail.steps"
        :key="step.poi_id"
        class="step-item"
        :data-track="`poi-step:${step.poi_id}`"
        @click="goNavigateToPoi(step)"
      >
        <div class="step-seq">{{ step.seq }}</div>
        <div class="step-body">
          <div class="step-head">
            <span class="step-name">{{ step.name }}</span>
            <van-tag plain size="medium" type="success" v-if="step.stay_minutes">{{ step.stay_minutes }}分钟</van-tag>
          </div>
          <div class="step-cat">{{ categoryMap[step.category] ?? step.category }}</div>
          <div class="step-desc" v-if="step.description">{{ step.description }}</div>
          <div class="step-loc" v-if="step.location">
            <van-icon name="location-o" /> {{ step.location }}
          </div>
        </div>
        <van-icon name="arrow" class="step-arrow" />
      </div>
    </van-cell-group>

    <!-- "开始导航"按钮栏：移动端固定底部，桌面端变右侧信息卡 -->
    <div class="nav-bar">
      <van-button
        type="primary"
        block
        round
        icon="location-o"
        :disabled="detail.steps.length === 0"
        @click="startFullNavigation"
      >
        开始整条路线导航
      </van-button>
      <p class="nav-hint">也可点击上方任一景点，单独导航前往</p>
    </div>
  </div>
</template>

<style scoped>
.guide-detail {
  padding-bottom: 140px;
}

.back-link {
  margin-left: 0;
  flex-shrink: 0;
  padding: 6px 12px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-full);
  background: var(--color-surface);
  color: var(--color-primary);
  font-size: 12px;
  cursor: pointer;
}
.back-link:hover {
  border-color: var(--color-primary);
}

/* 西湖墨绿主题统一（替换旧蓝色） */
.route-header {
  background: linear-gradient(135deg, #526F61 0%, #8AA094 100%);
  color: #fff;
  padding: 24px 20px 22px;
}
.route-kicker {
  margin: 0 0 8px;
  font-size: 10px;
  letter-spacing: 2.2px;
  opacity: 0.65;
}
.route-header h1 {
  margin: 0 0 10px;
  font-family: var(--font-serif);
  font-size: 24px;
  font-weight: 600;
}
.route-tags {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 13px;
  opacity: 0.9;
  margin-bottom: 10px;
  flex-wrap: wrap;
}
.route-tags .van-tag {
  background: rgba(255, 255, 255, 0.25);
  border: none;
  color: #fff;
}
.route-tags .van-icon {
  margin-right: 2px;
}
.route-desc {
  font-size: 13px;
  line-height: 1.6;
  opacity: 0.9;
  margin: 0;
}

.steps-group {
  margin-top: 12px;
}
.steps-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--color-text, #303A35);
}

.step-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px 12px;
  border-bottom: 1px solid var(--color-border, #E8E8E2);
  position: relative;
  cursor: pointer;
  transition: background 0.15s;
}
.step-item:last-child {
  border-bottom: none;
}
.step-item:hover {
  background: var(--color-bg);
}
.step-seq {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  background: var(--color-primary, #526F61);
  color: #fff;
  font-size: 13px;
  font-weight: 600;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.step-body { flex: 1; min-width: 0; }
.step-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.step-name {
  font-size: 15px;
  font-weight: 600;
  color: var(--color-text, #303A35);
}
.step-cat { font-size: 12px; color: var(--color-text-2, #7B827D); margin-top: 2px; }
.step-desc {
  font-size: 13px;
  color: var(--color-text-2, #7B827D);
  margin-top: 6px;
  line-height: 1.5;
}
.step-loc {
  font-size: 12px;
  color: var(--color-text-2, #7B827D);
  margin-top: 4px;
}
.step-loc .van-icon { margin-right: 2px; }
.step-arrow { color: var(--color-text-3, #A5AAA5); flex-shrink: 0; }

.no-steps { padding: 16px 0; }

/* 返回栏 */
.guide-detail__avatar-bar {
  display: flex;
  align-items: center;
  padding: 8px 16px;
  margin: 8px 12px 0;
}

/* 底部导航按钮栏 */
.nav-bar {
  position: fixed;
  left: 0; right: 0; bottom: 0;
  z-index: 10;
  padding: 10px 16px calc(10px + env(safe-area-inset-bottom));
  background: #FFFFFF;
  border-top: 1px solid var(--color-border, #E8E8E2);
}
.nav-bar .van-button {
  background: var(--color-primary, #526F61);
  border-color: var(--color-primary, #526F61);
}
.nav-hint {
  font-size: 11px;
  color: var(--color-text-3, #A5AAA5);
  text-align: center;
  margin: 6px 0 0;
}

/* ============ 桌面：双栏布局，按钮栏变右侧卡片 ============ */
@media (min-width: 960px) {
  .guide-detail {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 320px;
    grid-template-rows: auto auto 1fr;
    grid-template-areas:
      'avatar avatar'
      'header side'
      'steps side';
    column-gap: 24px;
    align-items: start;
    padding-bottom: 24px;
  }

  .guide-detail__avatar-bar {
    grid-area: avatar;
    margin: 0 0 12px;
    padding: 0;
  }

  .route-header {
    grid-area: header;
    border-radius: var(--radius-md);
    padding: 28px 28px 26px;
  }

  .route-header h1 {
    font-size: 30px;
  }

  .steps-group {
    grid-area: steps;
    margin: 16px 0 0;
  }

  .nav-bar {
    grid-area: side;
    position: sticky;
    top: 88px;
    align-self: start;
    padding: 22px;
    background: var(--color-surface);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-md);
  }
  .nav-bar .van-button {
    height: 44px;
  }
  .nav-hint {
    margin-top: 10px;
    line-height: 1.5;
  }
}
</style>
