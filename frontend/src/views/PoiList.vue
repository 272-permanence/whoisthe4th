<script setup lang="ts">
/**
 * @file 景点导览列表页
 * @author 第八组（成员B）
 * @date 2026-11-03
 * @description 从 /api/v1/poi/list 动态读取景点数据，支持分类筛选、关键词搜索与详情弹窗。
 *              视觉遵循成员D 的《统一 UI 设计规范》：暖白底、墨绿主色、轻边框卡片。
 */
import { computed, onMounted, onBeforeUnmount, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { listPois, type Poi } from '../api/poi';
import { matchedFragment, safeHighlight, searchApi, suggestApi, type SearchHit, type SearchResult } from '../api/search';
import { trackClick, trackDwell } from '../utils/track';

const router = useRouter();

/** 分类筛选项，value 与 poi.category 对应 */
const CATEGORIES = [
  { value: '', label: '全部' },
  { value: 'landmark', label: '地标' },
  { value: 'attraction', label: '景点' },
  { value: 'facility', label: '服务设施' },
  { value: 'food', label: '美食' }
];

/** 分类中文名，用于卡片角标 */
const CATEGORY_LABELS: Record<string, string> = {
  landmark: '地标',
  attraction: '景点',
  facility: '服务设施',
  food: '美食',
  other: '其他'
};

const pois = ref<Poi[]>([]);
const keyword = ref('');
const activeCategory = ref('');
const loading = ref(false);
const errorMsg = ref('');
const selected = ref<Poi | null>(null);
const pageStartAt = ref(Date.now());

/** 智能检索结果（null 表示非搜索态，继续走 /poi/list 原始数据） */
const searchResult = ref<SearchResult | null>(null);
const searchLoading = ref(false);
const searchErrorMsg = ref('');

/**
 * 拉取景点列表（非搜索态的原始逻辑）
 * @returns Promise<void>
 */
async function loadPois(): Promise<void> {
  loading.value = true;
  errorMsg.value = '';
  try {
    pois.value = await listPois({
      category: activeCategory.value || undefined,
      keyword: keyword.value.trim() || undefined
    });
  } catch (error) {
    errorMsg.value = error instanceof Error ? error.message : '景点加载失败';
  } finally {
    loading.value = false;
  }
}

/** 卡片渲染项：搜索态附带高亮片段 */
interface PoiDisplayItem {
  poi: Poi;
  highlight: SearchHit['highlight'] | null;
}

/** 搜索态按 ES 返回顺序匹配已加载景点；非搜索态直接展示原列表 */
const displayItems = computed<PoiDisplayItem[]>(() => {
  const result = searchResult.value;
  if (!result) return pois.value.map((poi) => ({ poi, highlight: null }));
  const map = new Map(pois.value.map((poi) => [poi.id, poi]));
  const rows: PoiDisplayItem[] = [];
  result.hits.forEach((hit) => {
    const poi = map.get(hit.id);
    if (poi) rows.push({ poi, highlight: hit.highlight ?? null });
  });
  return rows;
});

/** 搜索态提示：总数 + 纠错 + 意图 + 猜你想搜 */
const searchTip = computed(() => {
  const result = searchResult.value;
  if (!result) return '';
  const parts = [`共 ${result.total} 条`];
  if (result.fixes?.length) {
    parts.push(`已纠正 ${result.fixes.map((fix) => `${fix.from} → ${fix.to}`).join('、')}`);
  }
  if (result.intents?.length) parts.push(`意图：${result.intents.join('、')}`);
  if (result.didYouMean) parts.push(`你是不是想搜：${result.didYouMean}`);
  return parts.join(' · ');
});

/** 提交搜索：智能检索 kind=poi，同时按当前分类重新取基础列表用于卡片渲染 */
async function submitSearch(): Promise<void> {
  const q = keyword.value.trim();
  if (!q) {
    resetSearch();
    return;
  }
  searchLoading.value = true;
  searchErrorMsg.value = '';
  try {
    const [result, base] = await Promise.all([
      searchApi({ q, kind: 'poi', size: 50, category: activeCategory.value || undefined }),
      listPois({ category: activeCategory.value || undefined })
    ]);
    pois.value = base;
    searchResult.value = result;
  } catch (error) {
    searchResult.value = null;
    searchErrorMsg.value = error instanceof Error ? error.message : '搜索失败';
  } finally {
    searchLoading.value = false;
  }
}

/** 退出搜索态，恢复原始列表 */
function resetSearch(): void {
  searchResult.value = null;
  searchErrorMsg.value = '';
  void loadPois();
}

/** 清空关键词（含输入框原生清除按钮）时自动恢复原始列表 */
watch(keyword, (value) => {
  if (!value.trim() && searchResult.value) resetSearch();
});

/** 联想候选：挂在原搜索框下方，不新增第二个输入框 */
const suggestions = ref<string[]>([]);
let suggestTimer: ReturnType<typeof setTimeout> | null = null;

/** 输入时防抖请求联想词（200ms，避免每敲一个字都打 ES） */
function onKeywordInput(): void {
  if (suggestTimer) clearTimeout(suggestTimer);
  const q = keyword.value.trim();
  if (!q) {
    suggestions.value = [];
    return;
  }
  suggestTimer = setTimeout(() => {
    suggestApi(q, 8, 'poi')
      .then((list) => {
        suggestions.value = list.filter((item) => item && item !== q).slice(0, 8);
      })
      .catch(() => {
        suggestions.value = [];
      });
  }, 200);
}

/** 点击联想词：回填关键词并直接检索 */
function pickSuggest(item: string): void {
  keyword.value = item;
  suggestions.value = [];
  onSearch();
}

/** 回车或点搜索按钮（带埋点） */
function onSearch(): void {
  suggestions.value = [];
  trackClick('search', 'poi-search', {
    page: 'poi',
    keyword: keyword.value.trim(),
    category: activeCategory.value || 'all',
  });
  void submitSearch();
}

/**
 * 切换分类：搜索态下按新分类重新检索，否则回原接口
 * @param value 分类值
 */
function selectCategory(value: string): void {
  if (activeCategory.value === value) return;
  activeCategory.value = value;
  trackClick(value || 'all', 'poi-category-filter', { page: 'poi' });
  if (searchResult.value) void submitSearch();
  else void loadPois();
}

/**
 * 打开景点详情弹窗
 */
function openPoiDetail(poi: Poi): void {
  selected.value = poi;
  trackClick(String(poi.id), 'poi', {
    page: 'poi',
    category: poi.category,
    from: 'poi-card',
  });
}

/**
 * 坐标展示
 * @param poi 景点
 * @returns 格式化后的坐标文本
 */
function formatCoordinate(poi: Poi): string {
  if (poi.longitude === null || poi.latitude === null) return '暂无坐标';
  return `${poi.longitude.toFixed(5)}, ${poi.latitude.toFixed(5)}`;
}

/**
 * 跳转到导航页并带上终点
 * @param poi 景点
 */
function goNavigate(poi: Poi): void {
  trackClick(String(poi.id), 'poi', {
    page: 'poi',
    category: poi.category,
    from: 'navigate-btn',
  });
  selected.value = null;
  void router.push({ path: '/navigate', query: { dest: String(poi.id) } });
}

function goHome(): void {
  trackClick('back-home', 'poi-page', { page: 'poi' });
  void router.push('/');
}

function closeModal(): void {
  if (selected.value) {
    trackClick(String(selected.value.id), 'poi', {
      page: 'poi',
      category: selected.value.category,
      from: 'close-modal',
    });
  }
  selected.value = null;
}

onMounted(() => {
  pageStartAt.value = Date.now();
  void loadPois();
});

onBeforeUnmount(() => {
  const durationSec = (Date.now() - pageStartAt.value) / 1000;
  trackDwell('poi-list', 'page', durationSec, {
    page: 'poi',
    category: activeCategory.value || 'all',
  });
});
</script>

<template>
  <div class="poi-page">
    <header class="page-header">
      <div>
        <h1>景点导览</h1>
        <p>西湖景区 POI 由后台统一维护，内容实时生效</p>
      </div>
      <button class="ghost-btn" @click="goHome">返回首页</button>
    </header>

    <div class="toolbar">
      <div class="search-row">
        <div class="search-box">
          <svg class="search-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <circle cx="11" cy="11" r="8" />
            <path d="m21 21-4.3-4.3" />
          </svg>
          <input
            v-model="keyword"
            type="search"
            placeholder="搜索景点名称或简介"
            @input="onKeywordInput"
            @keyup.enter="onSearch"
          />
        </div>
        <button class="primary-btn" @click="onSearch">搜索</button>
        <ul v-if="suggestions.length" class="suggest-list">
          <li v-for="item in suggestions" :key="item" @mousedown.prevent="pickSuggest(item)">
            <span class="suggest-icon">🔍</span>{{ item }}
          </li>
        </ul>
      </div>
      <div class="chips">
        <button
          v-for="item in CATEGORIES"
          :key="item.value"
          :class="['chip', { active: activeCategory === item.value }]"
          @click="selectCategory(item.value)"
        >
          {{ item.label }}
        </button>
      </div>
    </div>

    <p v-if="searchErrorMsg || errorMsg" class="state error">{{ searchErrorMsg || errorMsg }}</p>
    <p v-else-if="searchLoading || loading" class="state">{{ searchLoading ? '搜索中…' : '正在加载景点…' }}</p>
    <template v-else>
      <p v-if="searchResult" class="state search-meta">{{ searchTip }}</p>
      <p v-if="displayItems.length === 0" class="state">没有匹配的景点，换个关键词试试</p>
      <div v-else class="poi-grid">
        <article
          v-for="row in displayItems"
          :key="row.poi.id"
          class="poi-card"
          @click="openPoiDetail(row.poi)"
        >
          <div class="card-top">
            <span class="badge">{{ CATEGORY_LABELS[row.poi.category] ?? row.poi.category }}</span>
            <span class="coord">{{ formatCoordinate(row.poi) }}</span>
          </div>
          <h2 v-if="row.highlight?.title" v-html="safeHighlight(row.highlight?.title)" />
          <h2 v-else>{{ row.poi.name }}</h2>
          <p v-if="row.highlight?.summary" class="desc" v-html="safeHighlight(row.highlight?.summary)" />
          <p v-else class="desc">{{ row.poi.description || '暂无简介' }}</p>
          <p
            v-if="row.highlight && !row.highlight.title && !row.highlight.summary && matchedFragment(row.highlight)"
            class="desc"
            v-html="'匹配片段：' + safeHighlight(matchedFragment(row.highlight))"
          />
          <p class="location" v-if="row.poi.location">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0" />
              <circle cx="12" cy="10" r="3" />
            </svg>
            <span>{{ row.poi.location }}</span>
          </p>
          <span class="more">查看详情 →</span>
        </article>
      </div>
    </template>

    <!-- 详情弹窗 -->
    <div v-if="selected" class="modal-mask" @click.self="closeModal">
      <div class="modal">
        <button class="close-btn" aria-label="关闭" @click="closeModal">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M18 6 6 18" />
            <path d="m6 6 12 12" />
          </svg>
        </button>
        <span class="badge">{{ CATEGORY_LABELS[selected.category] ?? selected.category }}</span>
        <h2>{{ selected.name }}</h2>
        <p class="modal-desc">{{ selected.description || '暂无简介' }}</p>
        <dl class="meta">
          <div>
            <dt>位置</dt>
            <dd>{{ selected.location || '暂无' }}</dd>
          </div>
          <div>
            <dt>坐标</dt>
            <dd>{{ formatCoordinate(selected) }}</dd>
          </div>
        </dl>
        <div class="modal-actions">
          <button class="ghost-btn" @click="closeModal">关闭</button>
          <button
            class="primary-btn"
            :disabled="selected.longitude === null || selected.latitude === null"
            @click="goNavigate(selected)"
          >
            导航前往
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.poi-page {
  max-width: 1080px;
  margin: 0 auto;
  padding: 20px 14px 48px;
  color: var(--color-text);
  font-family: var(--font-sans);
}

.page-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 24px;
}

.page-header h1 {
  margin: 0 0 6px;
  font-family: var(--font-serif);
  font-size: 24px;
  font-weight: 600;
  color: var(--color-text);
}

.page-header p {
  margin: 0;
  color: var(--color-text-2);
  font-size: 13px;
}

.toolbar {
  display: flex;
  flex-direction: column;
  gap: 14px;
  margin-bottom: 24px;
}

.search-row {
  display: flex;
  gap: 8px;
  position: relative;
}

/* 联想下拉：从原搜索框下方展开，不改动搜索框本身 */
.suggest-list {
  position: absolute;
  top: 42px;
  left: 0;
  right: 80px;
  z-index: 30;
  margin: 0;
  padding: 4px 0;
  list-style: none;
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.12);
}

.suggest-list li {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 12px;
  color: var(--color-text);
  font-size: 14px;
  cursor: pointer;
}

.suggest-list li:hover {
  background: rgba(82, 111, 97, 0.08);
}

.suggest-icon {
  font-size: 12px;
  opacity: 0.6;
}

.search-box {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 1;
  height: 36px;
  padding: 0 12px;
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  transition: border-color 0.15s;
}

.search-box:focus-within {
  border-color: var(--color-primary);
}

.search-icon {
  flex: none;
  color: var(--color-text-3);
}

.search-box input {
  flex: 1;
  min-width: 0;
  background: transparent;
  border: none;
  outline: none;
  color: var(--color-text);
  font-size: 14px;
}

.search-box input::placeholder {
  color: var(--color-text-3);
}

.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.chip {
  height: 32px;
  padding: 0 14px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--color-border);
  background: var(--color-surface);
  color: var(--color-text-2);
  font-size: 13px;
  cursor: pointer;
  transition: background 0.15s, border-color 0.15s, color 0.15s;
}

.chip.active {
  background: var(--color-primary-soft);
  border-color: var(--color-primary);
  color: var(--color-primary);
  font-weight: 500;
}

.primary-btn {
  height: 36px;
  padding: 0 18px;
  border: none;
  border-radius: var(--radius-sm);
  background: var(--color-primary);
  color: #fff;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: background 0.15s;
}

.primary-btn:hover:not(:disabled) {
  background: var(--color-primary-hover);
}

.primary-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.ghost-btn {
  height: 36px;
  padding: 0 14px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  color: var(--color-text-2);
  font-size: 13px;
  cursor: pointer;
  transition: background 0.15s, border-color 0.15s;
}

.ghost-btn:hover {
  background: var(--color-bg);
  border-color: var(--color-primary);
  color: var(--color-primary);
}

.state {
  padding: 40px 0;
  text-align: center;
  color: var(--color-text-2);
  font-size: 14px;
}

.state.error {
  color: var(--color-danger);
}

/* 搜索态提示行：复用 .state 的提示语气，仅改为紧随工具栏的一行说明 */
.state.search-meta {
  padding: 0 0 16px;
  text-align: left;
  font-size: 13px;
}

.poi-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
  gap: 16px;
}

.poi-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 18px;
  border-radius: 8px;
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  cursor: pointer;
  transition: border-color 0.15s;
}

.poi-card:hover {
  border-color: var(--color-primary);
}

.card-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.badge {
  display: inline-block;
  padding: 2px 8px;
  border-radius: 4px;
  font-size: 12px;
  color: var(--color-primary);
  background: var(--color-primary-soft);
}

.coord {
  font-size: 11px;
  color: var(--color-text-3);
}

.poi-card h2 {
  margin: 0;
  font-size: 16px;
  color: var(--color-text);
}

.desc {
  margin: 0;
  color: var(--color-text-2);
  font-size: 13px;
  line-height: 1.6;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

/* 后端高亮片段 */
.poi-card :deep(em) {
  font-style: normal;
  color: #c2410c;
  background: #fff4e6;
  border-radius: 2px;
  padding: 0 2px;
}

.location {
  display: flex;
  align-items: center;
  gap: 4px;
  margin: 0;
  font-size: 12px;
  color: var(--color-text-3);
}

.location svg {
  flex: none;
}

.more {
  margin-top: 4px;
  font-size: 12px;
  color: var(--color-primary);
}

.modal-mask {
  position: fixed;
  inset: 0;
  background: rgba(16, 24, 20, 0.45);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  z-index: var(--z-modal-mask, 40);
}

.modal {
  position: relative;
  width: 100%;
  max-width: 520px;
  padding: 24px;
  border-radius: 8px;
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  box-shadow: var(--shadow-lg);
}

.modal h2 {
  margin: 10px 0 12px;
  font-size: 20px;
  color: var(--color-text);
}

.modal-desc {
  margin: 0 0 16px;
  color: var(--color-text-2);
  font-size: 14px;
  line-height: 1.7;
}

.meta {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 12px;
  margin: 0 0 20px;
}

.meta dt {
  font-size: 12px;
  color: var(--color-text-3);
}

.meta dd {
  margin: 4px 0 0;
  font-size: 13px;
  color: var(--color-text);
}

.modal-actions {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
}

.close-btn {
  position: absolute;
  top: 14px;
  right: 14px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 4px;
  border: none;
  background: transparent;
  color: var(--color-text-3);
  cursor: pointer;
}

.close-btn:hover {
  color: var(--color-text);
}

@media (max-width: 640px) {
  .poi-page {
    padding: 16px 12px 48px;
  }
  .page-header h1 {
    font-size: 22px;
  }
  .poi-grid {
    grid-template-columns: 1fr;
  }
}

@media (min-width: 960px) {
  .poi-page {
    max-width: none;
    padding: 0 0 32px;
  }
  .page-header .ghost-btn {
    display: none;
  }
}
</style>
