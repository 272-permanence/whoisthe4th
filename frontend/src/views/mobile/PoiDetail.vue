<script setup lang="ts">
/**
 * @file 景点详情页（移动端）
 * @author 第八组（成员B）
 * @date 2026-12-11
 * @description 首页热门景点 / 列表卡片点击后进入的单景点详情页。
 *              数据来自 GET /api/v1/poi/:id（后端同时记录一次访问，用于热门景点统计）。
 */
import { onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { getPoiDetail, type Poi } from '../../api/poi';

/** 分类中文名 */
const CATEGORY_LABELS: Record<string, string> = {
  attraction: '景点',
  facility: '设施',
  landmark: '地标',
  food: '美食',
  other: '其他',
};

const route = useRoute();
const router = useRouter();

const poi = ref<Poi | null>(null);
const loading = ref(true);
const errorMsg = ref('');

/**
 * 格式化坐标展示（后端返回的经纬度可能是字符串，统一转数字）
 * @param item 景点
 * @returns 坐标文本
 */
function formatCoordinate(item: Poi): string {
  const lng = Number(item.longitude);
  const lat = Number(item.latitude);
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return '暂无坐标';
  return `${lng.toFixed(6)}, ${lat.toFixed(6)}`;
}

/** 是否具备可用坐标，决定导航按钮是否可点（注意 Number(null) === 0 会被误判为有效） */
function hasCoordinate(item: Poi): boolean {
  if (item.longitude === null || item.latitude === null || item.longitude === undefined || item.latitude === undefined) {
    return false;
  }
  const lng = Number(item.longitude);
  const lat = Number(item.latitude);
  return Number.isFinite(lng) && Number.isFinite(lat) && !(lng === 0 && lat === 0);
}

/** 加载景点详情 */
async function loadDetail(): Promise<void> {
  const id = Number(route.params.id);
  if (!Number.isFinite(id) || id <= 0) {
    errorMsg.value = '景点不存在';
    loading.value = false;
    return;
  }
  try {
    poi.value = await getPoiDetail(id);
  } catch (error) {
    errorMsg.value = error instanceof Error ? error.message : '景点详情加载失败';
  } finally {
    loading.value = false;
  }
}

/** 跳转 AI 导航，把当前景点设为终点 */
function goNavigate(): void {
  if (!poi.value) return;
  void router.push({ path: '/navigate', query: { dest: String(poi.value.id) } });
}

onMounted(loadDetail);
</script>

<template>
  <div class="poi-detail">
    <header class="poi-detail__bar">
      <button class="poi-detail__back" type="button" aria-label="返回" @click="router.back()">
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
          <path d="M15 18l-6-6 6-6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      </button>
      <span class="poi-detail__bar-title">景点详情</span>
    </header>

    <p v-if="loading" class="poi-detail__hint">加载中…</p>

    <div v-else-if="errorMsg" class="poi-detail__hint">
      <p>{{ errorMsg }}</p>
      <button class="poi-detail__ghost" type="button" @click="router.push('/pois')">返回景点列表</button>
    </div>

    <template v-else-if="poi">
      <section class="poi-card">
        <span class="poi-card__badge">{{ CATEGORY_LABELS[poi.category] ?? poi.category }}</span>
        <h1 class="poi-card__name">{{ poi.name }}</h1>
        <p class="poi-card__desc">{{ poi.description || '暂无简介' }}</p>

        <dl class="poi-card__meta">
          <div>
            <dt>地址</dt>
            <dd>{{ poi.location || '暂无' }}</dd>
          </div>
          <div>
            <dt>坐标</dt>
            <dd>{{ formatCoordinate(poi) }}</dd>
          </div>
        </dl>
      </section>

      <div class="poi-actions">
        <button
          class="poi-actions__primary"
          type="button"
          :disabled="!hasCoordinate(poi)"
          @click="goNavigate"
        >
          用 AI 导航带我去
        </button>
        <p v-if="!hasCoordinate(poi)" class="poi-actions__hint">该景点暂无坐标，暂不支持导航</p>
        <button class="poi-actions__ghost" type="button" @click="router.push('/pois')">
          查看全部景点
        </button>
      </div>
    </template>
  </div>
</template>

<style scoped>
.poi-detail {
  min-height: 100vh;
  padding: 12px 12px 32px;
  background: var(--color-bg, #f6f8f7);
  color: var(--color-text, #1a2420);
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.poi-detail__bar {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 36px;
}

.poi-detail__back {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border: 1px solid var(--color-border, #e3e8e6);
  border-radius: var(--radius-sm, 6px);
  background: var(--color-surface, #fff);
  color: var(--color-text, #1a2420);
  cursor: pointer;
}

.poi-detail__bar-title {
  font-size: 15px;
  font-weight: 600;
}

.poi-detail__hint {
  padding: 48px 16px;
  text-align: center;
  color: var(--color-text-2, #55605b);
  font-size: 14px;
}

.poi-card {
  background: var(--color-surface, #fff);
  border: 1px solid var(--color-border, #e3e8e6);
  border-radius: 8px;
  padding: 16px;
}

.poi-card__badge {
  display: inline-block;
  padding: 2px 8px;
  border-radius: 6px;
  background: var(--color-primary-soft, #eaf4f0);
  color: var(--color-primary, #0f766e);
  font-size: 12px;
}

.poi-card__name {
  margin: 10px 0 8px;
  font-size: 20px;
  font-weight: 600;
}

.poi-card__desc {
  margin: 0;
  font-size: 14px;
  line-height: 1.75;
  color: var(--color-text-2, #55605b);
}

.poi-card__meta {
  margin: 16px 0 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
  font-size: 13px;
}

.poi-card__meta dt {
  color: var(--color-text-3, #6b7470);
  margin-bottom: 2px;
}

.poi-card__meta dd {
  margin: 0;
  color: var(--color-text, #1a2420);
}

.poi-actions {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.poi-actions__primary,
.poi-detail__ghost,
.poi-actions__ghost {
  height: 36px;
  border-radius: var(--radius-sm, 6px);
  font-size: 14px;
  cursor: pointer;
}

.poi-actions__primary {
  border: 1px solid var(--color-primary, #0f766e);
  background: var(--color-primary, #0f766e);
  color: #fff;
}

.poi-actions__primary:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.poi-actions__hint {
  margin: -2px 0 0;
  font-size: 12px;
  color: var(--color-text-3, #6b7470);
}

.poi-detail__ghost,
.poi-actions__ghost {
  border: 1px solid var(--color-border, #e3e8e6);
  background: var(--color-surface, #fff);
  color: var(--color-text, #1a2420);
}
</style>
