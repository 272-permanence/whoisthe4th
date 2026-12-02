<!--
  @file 全站搜索页（ES 全文 / 联想 / 语义 / 纠错 + 深分页演示）
  @author 第八组（成员C）
  @date 2026-12-02
-->
<template>
  <div class="search-page">
    <!-- 顶部搜索栏 -->
    <div class="search-bar">
      <button class="back-btn" @click="goBack">‹</button>
      <div class="search-input-wrap">
        <input
          v-model="keyword"
          class="search-input"
          placeholder="搜景点、商品、攻略，支持错别字"
          @input="onInput"
          @keyup.enter="doSearch(1)"
          @focus="showSuggest = suggestions.length > 0"
        />
        <button v-if="keyword" class="clear-btn" @click="clearKeyword">×</button>
      </div>
      <button class="search-btn" @click="doSearch(1)">搜索</button>
    </div>

    <!-- 联想下拉 -->
    <ul v-if="showSuggest && suggestions.length" class="suggest-list">
      <li v-for="(item, index) in suggestions" :key="index" @click="pickSuggestion(item)">
        <span class="suggest-icon">🔍</span>{{ item }}
      </li>
    </ul>

    <!-- 模式切换 -->
    <div class="mode-tabs">
      <button
        v-for="tab in modeTabs"
        :key="tab.value"
        class="mode-tab"
        :class="{ active: mode === tab.value }"
        @click="switchMode(tab.value)"
      >
        {{ tab.label }}
      </button>
    </div>

    <!-- 分类筛选 -->
    <div class="category-row">
      <button
        v-for="item in categories"
        :key="item"
        class="category-chip"
        :class="{ active: category === item }"
        @click="switchCategory(item)"
      >
        {{ item || '全部' }}
      </button>
    </div>

    <!-- 语义扩展提示 -->
    <div v-if="result && result.mode === 'semantic' && result.intents?.length" class="tip-box">
      已识别意图：<b>{{ result.intents.join('、') }}</b>
      <span v-if="result.expanded?.length">，扩展词：{{ result.expanded.slice(0, 6).join('、') }}</span>
    </div>
    <!-- 错别字纠正提示 -->
    <div v-if="result && result.fixes?.length" class="tip-box">
      已纠正：
      <span v-for="fix in result.fixes" :key="fix.from" class="fix-item">
        <s>{{ fix.from }}</s> → <b>{{ fix.to }}</b>
      </span>
    </div>
    <div v-if="result && result.didYouMean" class="tip-box tip-box--warn">
      未找到「{{ keyword }}」，已为你搜索「<b>{{ result.didYouMean }}</b>」
    </div>

    <!-- 结果统计 -->
    <div v-if="searched" class="result-meta">
      共 {{ result?.total ?? 0 }} 条，耗时 {{ result?.took ?? 0 }}ms
      <span v-if="result?.mode"> · {{ modeLabel(result.mode) }}</span>
    </div>

    <!-- 结果列表 -->
    <div v-if="loading" class="state-box">搜索中…</div>
    <div v-else-if="searched && (result?.hits.length ?? 0) === 0" class="state-box">
      没有找到相关结果，换个关键词试试
    </div>
    <ul v-else class="result-list">
      <li v-for="hit in result?.hits ?? []" :key="hit.id" class="result-item" @click="openHit(hit)">
        <h3 class="result-title" v-html="safeHighlight(hit.highlight.title || hit.title)" />
        <p class="result-summary" v-html="safeHighlight(hit.highlight.summary || hit.summary)" />
        <div class="result-footer">
          <span v-if="hit.category" class="badge">{{ hit.category }}</span>
          <span v-if="hit.price !== null" class="price">¥{{ hit.price }}</span>
          <span class="popularity">热度 {{ hit.popularity }}</span>
        </div>
      </li>
    </ul>

    <!-- 分页 -->
    <div v-if="searched && (result?.total ?? 0) > pageSize" class="pager">
      <button class="pager-btn" :disabled="page <= 1" @click="doSearch(page - 1)">上一页</button>
      <span class="pager-info">第 {{ page }} 页</span>
      <button class="pager-btn" :disabled="page * pageSize >= (result?.total ?? 0)" @click="doSearch(page + 1)">
        下一页
      </button>
    </div>

    <!-- 深分页演示面板 -->
    <section class="deep-panel">
      <header class="deep-header" @click="deepOpen = !deepOpen">
        <span>千万级深分页演示</span>
        <span class="deep-arrow">{{ deepOpen ? '▲' : '▼' }}</span>
      </header>
      <div v-if="deepOpen" class="deep-body">
        <p class="deep-desc">
          压测索引共 {{ health?.indices.bigCount?.toLocaleString() ?? 0 }} 条，取第 {{ deepFrom.toLocaleString() }} 条之后的
          {{ deepSize }} 条。
        </p>
        <div class="deep-controls">
          <label>from
            <input v-model.number="deepFrom" class="deep-input" type="number" />
          </label>
          <label>size
            <input v-model.number="deepSize" class="deep-input" type="number" />
          </label>
          <button class="deep-run" :disabled="deepLoading" @click="runDeep('from')">
            {{ deepLoading ? '查询中…' : 'from+size' }}
          </button>
          <button class="deep-run deep-run--alt" :disabled="deepLoading" @click="runDeep('after')">
            search_after
          </button>
        </div>
        <p v-if="deepError" class="deep-error">{{ deepError }}</p>
        <div v-if="deepResult" class="deep-result">
          耗时 <b>{{ deepResult.took }}ms</b> · 总数 {{ deepResult.total.toLocaleString() }} · 模式 {{ deepResult.mode }}
          <ol class="deep-list">
            <li v-for="doc in deepResult.docs" :key="doc.id">
              #{{ doc.id }} {{ doc.title }} <span class="deep-cat">{{ doc.category }}</span>
            </li>
          </ol>
        </div>
        <p v-if="health" class="deep-status">
          ES {{ health.es.ok ? '在线' : '离线' }} · 业务索引 {{ health.indices.businessCount }} 条 · 待同步 {{ health.sync.pending }} 条
        </p>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import {
  deepPageApi,
  searchApi,
  searchHealthApi,
  suggestApi,
  type DeepPageResult,
  type SearchHealth,
  type SearchHit,
  type SearchMode,
  type SearchResult
} from '../../api/search';

const router = useRouter();

const keyword = ref('');
const mode = ref<SearchMode>('fulltext');
const category = ref('');
const page = ref(1);
const pageSize = 10;
const loading = ref(false);
const searched = ref(false);
const result = ref<SearchResult | null>(null);
const suggestions = ref<string[]>([]);
const showSuggest = ref(false);

const modeTabs: Array<{ value: SearchMode; label: string }> = [
  { value: 'fulltext', label: '全文搜索' },
  { value: 'semantic', label: '语义搜索' },
  { value: 'fuzzy', label: '错别字容错' }
];
const categories = ['', '文创', '纪念', '食品', '票券'];

const health = ref<SearchHealth | null>(null);
const deepOpen = ref(false);
const deepFrom = ref(4100000);
const deepSize = ref(10);
const deepLoading = ref(false);
const deepResult = ref<DeepPageResult | null>(null);
const deepError = ref('');

let suggestTimer: ReturnType<typeof setTimeout> | null = null;

/** 输入联想（350ms 防抖） */
function onInput() {
  showSuggest.value = true;
  if (suggestTimer) clearTimeout(suggestTimer);
  const q = keyword.value.trim();
  if (!q) {
    suggestions.value = [];
    return;
  }
  suggestTimer = setTimeout(async () => {
    try {
      suggestions.value = await suggestApi(q);
    } catch {
      suggestions.value = [];
    }
  }, 350);
}

/** 点击联想词直接搜索 */
function pickSuggestion(text: string) {
  keyword.value = text;
  showSuggest.value = false;
  void doSearch(1);
}

/** 执行搜索 */
async function doSearch(targetPage = 1) {
  const q = keyword.value.trim();
  if (!q) return;
  showSuggest.value = false;
  page.value = targetPage;
  loading.value = true;
  try {
    result.value = await searchApi({
      q,
      mode: mode.value,
      category: category.value || undefined,
      page: targetPage,
      size: pageSize
    });
    searched.value = true;
  } catch (error) {
    result.value = null;
    searched.value = true;
    deepError.value = error instanceof Error ? error.message : String(error);
  } finally {
    loading.value = false;
  }
}

/** 切换检索模式 */
function switchMode(next: SearchMode) {
  if (mode.value === next) return;
  mode.value = next;
  if (searched.value && keyword.value.trim()) void doSearch(1);
}

/** 切换分类 */
function switchCategory(next: string) {
  category.value = next;
  if (searched.value && keyword.value.trim()) void doSearch(1);
}

/** 清空关键词 */
function clearKeyword() {
  keyword.value = '';
  suggestions.value = [];
  result.value = null;
  searched.value = false;
}

/** 模式中文名 */
function modeLabel(value: SearchMode): string {
  return modeTabs.find((tab) => tab.value === value)?.label ?? value;
}

/** 高亮 HTML 安全化：先转义，再恢复 <em> 标签 */
function safeHighlight(text?: string): string {
  if (!text) return '';
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/&lt;em&gt;/g, '<em>')
    .replace(/&lt;\/em&gt;/g, '</em>');
}

/** 命中项跳转：商品进详情页 */
function openHit(hit: SearchHit) {
  if (hit.kind === 'product') {
    void router.push(`/shop/${hit.id}`);
  }
}

/** 执行深分页演示 */
async function runDeep(modeValue: 'from' | 'after') {
  deepLoading.value = true;
  deepError.value = '';
  try {
    deepResult.value = await deepPageApi({ from: deepFrom.value, size: deepSize.value, mode: modeValue });
  } catch (error) {
    deepResult.value = null;
    deepError.value = error instanceof Error ? error.message : String(error);
  } finally {
    deepLoading.value = false;
  }
}

function goBack() {
  router.back();
}

onMounted(async () => {
  try {
    health.value = await searchHealthApi();
    if (health.value.indices.bigCount > 0) deepOpen.value = true;
  } catch {
    health.value = null;
  }
});
</script>

<style scoped>
.search-page {
  min-height: 100vh;
  padding: 12px 14px 32px;
  background: var(--color-bg, #f6f7f9);
}
.search-bar {
  display: flex;
  align-items: center;
  gap: 8px;
}
.back-btn {
  border: none;
  background: transparent;
  font-size: 26px;
  line-height: 1;
  color: var(--color-text, #1f2329);
  padding: 0 2px;
}
.search-input-wrap {
  position: relative;
  flex: 1;
}
.search-input {
  width: 100%;
  height: 38px;
  border-radius: 19px;
  border: 1px solid #e3e5e8;
  background: #fff;
  padding: 0 34px 0 14px;
  font-size: 14px;
  outline: none;
}
.search-input:focus {
  border-color: #3b82f6;
}
.clear-btn {
  position: absolute;
  right: 8px;
  top: 50%;
  transform: translateY(-50%);
  border: none;
  background: #e5e7eb;
  color: #6b7280;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  font-size: 13px;
  line-height: 1;
  cursor: pointer;
}
.search-btn {
  border: none;
  background: #3b82f6;
  color: #fff;
  height: 38px;
  padding: 0 16px;
  border-radius: 19px;
  font-size: 14px;
}
.suggest-list {
  list-style: none;
  margin: 8px 0 0;
  padding: 6px 0;
  background: #fff;
  border-radius: 10px;
  box-shadow: 0 6px 20px rgba(15, 23, 42, 0.08);
}
.suggest-list li {
  padding: 9px 14px;
  font-size: 14px;
  color: var(--color-text, #1f2329);
  cursor: pointer;
}
.suggest-list li:hover {
  background: #f3f6fb;
}
.suggest-icon {
  margin-right: 6px;
  font-size: 12px;
  opacity: 0.6;
}
.mode-tabs {
  display: flex;
  gap: 8px;
  margin: 12px 0 0;
}
.mode-tab {
  flex: 1;
  height: 32px;
  border-radius: 16px;
  border: 1px solid #e3e5e8;
  background: #fff;
  font-size: 13px;
  color: #4b5563;
}
.mode-tab.active {
  background: #eef4ff;
  border-color: #3b82f6;
  color: #1d4ed8;
  font-weight: 600;
}
.category-row {
  display: flex;
  gap: 8px;
  margin: 10px 0 4px;
  overflow-x: auto;
  padding-bottom: 2px;
}
.category-chip {
  flex: none;
  height: 28px;
  padding: 0 12px;
  border-radius: 14px;
  border: 1px solid #e3e5e8;
  background: #fff;
  font-size: 12px;
  color: #4b5563;
}
.category-chip.active {
  background: #3b82f6;
  border-color: #3b82f6;
  color: #fff;
}
.tip-box {
  margin-top: 10px;
  padding: 9px 12px;
  border-radius: 8px;
  background: #f0f7ff;
  color: #1d4ed8;
  font-size: 12px;
  line-height: 1.6;
}
.tip-box--warn {
  background: #fff7ed;
  color: #c2410c;
}
.fix-item + .fix-item {
  margin-left: 10px;
}
.result-meta {
  margin: 12px 2px 6px;
  font-size: 12px;
  color: #6b7280;
}
.state-box {
  padding: 48px 0;
  text-align: center;
  color: #9ca3af;
  font-size: 14px;
}
.result-list {
  list-style: none;
  margin: 0;
  padding: 0;
}
.result-item {
  background: #fff;
  border-radius: 12px;
  padding: 12px 14px;
  margin-bottom: 10px;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.05);
}
.result-title {
  margin: 0 0 6px;
  font-size: 15px;
  font-weight: 600;
  color: var(--color-text, #1f2329);
}
.result-title :deep(em),
.result-summary :deep(em) {
  font-style: normal;
  color: #dc2626;
  background: #fef2f2;
  border-radius: 2px;
  padding: 0 2px;
}
.result-summary {
  margin: 0;
  font-size: 13px;
  color: #6b7280;
  line-height: 1.6;
}
.result-footer {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 8px;
  font-size: 12px;
  color: #6b7280;
}
.badge {
  background: #eef4ff;
  color: #1d4ed8;
  border-radius: 4px;
  padding: 2px 8px;
}
.price {
  color: #dc2626;
  font-weight: 600;
}
.pager {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 14px;
  margin: 16px 0 8px;
  font-size: 13px;
}
.pager-btn {
  border: 1px solid #e3e5e8;
  background: #fff;
  border-radius: 16px;
  padding: 6px 14px;
  font-size: 13px;
  color: #374151;
}
.pager-btn:disabled {
  opacity: 0.4;
}
.deep-panel {
  margin-top: 20px;
  background: #fff;
  border-radius: 12px;
  overflow: hidden;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.05);
}
.deep-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 12px 14px;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
}
.deep-arrow {
  font-size: 11px;
  color: #9ca3af;
}
.deep-body {
  padding: 0 14px 14px;
}
.deep-desc {
  margin: 0 0 10px;
  font-size: 12px;
  color: #6b7280;
  line-height: 1.6;
}
.deep-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: #4b5563;
}
.deep-input {
  width: 96px;
  height: 30px;
  margin-left: 4px;
  border: 1px solid #e3e5e8;
  border-radius: 6px;
  padding: 0 8px;
  font-size: 12px;
}
.deep-run {
  height: 30px;
  padding: 0 12px;
  border: none;
  border-radius: 15px;
  background: #3b82f6;
  color: #fff;
  font-size: 12px;
}
.deep-run--alt {
  background: #10b981;
}
.deep-error {
  margin-top: 8px;
  font-size: 12px;
  color: #dc2626;
}
.deep-result {
  margin-top: 10px;
  font-size: 12px;
  color: #374151;
}
.deep-list {
  margin: 8px 0 0;
  padding-left: 18px;
  line-height: 1.8;
}
.deep-cat {
  color: #9ca3af;
  margin-left: 6px;
}
.deep-status {
  margin: 10px 0 0;
  font-size: 11px;
  color: #9ca3af;
}
</style>
