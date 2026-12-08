<!--
  @file 业务模块搜索组件（商品 / 景点 / 失物招领）
  @author 第八组（成员C）
  @date 2026-12-08
  @description 输入防抖联想 + 全文/语义/纠错三种模式 + 高亮结果卡片；
               只负责搜索区域，页面原有列表由调用方自行保留
-->
<template>
  <div ref="rootRef" class="module-search">
    <!-- 搜索输入 -->
    <div class="ms-bar">
      <div class="ms-input-wrap">
        <van-icon name="search" class="ms-icon" />
        <input
          v-model="keyword"
          class="ms-input"
          type="search"
          :placeholder="placeholder || '输入关键词搜索'"
          @input="onInput"
          @focus="openSuggest"
          @keyup.enter="doSearch"
        />
        <button v-if="keyword" type="button" class="ms-clear" aria-label="清空输入" @click="clearKeyword">×</button>
      </div>
      <button type="button" class="ms-submit" :disabled="loading" @click="doSearch">
        {{ loading ? '搜索中' : '搜索' }}
      </button>
      <button v-if="searched" type="button" class="ms-reset" @click="reset">清空</button>
    </div>

    <!-- 联想下拉 -->
    <ul v-if="showSuggest && suggestions.length" class="ms-suggest">
      <li v-for="item in suggestions" :key="item" @click="pickSuggestion(item)">
        <van-icon name="search" class="ms-suggest-icon" />{{ item }}
      </li>
    </ul>

    <!-- 模式切换 -->
    <div class="ms-modes">
      <button
        v-for="tab in modeTabs"
        :key="tab.value"
        type="button"
        class="ms-mode"
        :class="{ 'ms-mode--active': mode === tab.value }"
        @click="switchMode(tab.value)"
      >
        {{ tab.label }}
      </button>
    </div>

    <!-- 结果面板 -->
    <div v-if="searched" class="ms-panel">
      <p v-if="errorMsg" class="ms-error">{{ errorMsg }}</p>
      <template v-else>
        <p class="ms-meta">
          共 {{ result?.total ?? 0 }} 条<span class="ms-took">耗时 {{ result?.took ?? 0 }}ms</span>
        </p>
        <p v-if="result?.fixes?.length" class="ms-tip">
          已纠正：
          <span v-for="fix in result.fixes" :key="fix.from" class="ms-fix">
            <s>{{ fix.from }}</s> → <b>{{ fix.to }}</b>
          </span>
        </p>
        <p v-if="result?.intents?.length" class="ms-tip">
          识别意图：<b>{{ result.intents.join('、') }}</b>
        </p>
        <p v-if="result?.didYouMean" class="ms-tip ms-tip--warn">
          你是不是想搜：<b>{{ result.didYouMean }}</b>
        </p>

        <div v-if="loading" class="ms-state">搜索中…</div>
        <div v-else-if="(result?.hits.length ?? 0) === 0" class="ms-state">没有找到相关结果，换个关键词试试</div>
        <ul v-else class="ms-list">
          <li v-for="hit in result?.hits ?? []" :key="`${hit.kind}-${hit.id}`" class="ms-card">
            <h3 class="ms-card-title" v-html="safeHighlight(hit.highlight?.title || hit.title)" />
            <p
              v-if="hit.highlight?.summary || hit.summary"
              class="ms-card-desc"
              v-html="safeHighlight(hit.highlight?.summary || hit.summary)"
            />
            <div class="ms-card-foot">
              <span v-if="hit.category" class="ms-badge">{{ hit.category }}</span>
              <span v-if="hit.price !== null" class="ms-price">¥{{ hit.price }}</span>
              <span class="ms-pop">热度 {{ hit.popularity }}</span>
            </div>
          </li>
        </ul>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import {
  safeHighlight,
  searchApi,
  suggestApi,
  type SearchKind,
  type SearchMode,
  type SearchResult,
} from '../api/search';

const props = withDefaults(
  defineProps<{
    kind: SearchKind;
    placeholder?: string;
  }>(),
  { placeholder: '' }
);

const modeTabs: Array<{ value: SearchMode; label: string }> = [
  { value: 'fulltext', label: '全文' },
  { value: 'semantic', label: '语义' },
  { value: 'fuzzy', label: '纠错' },
];

const rootRef = ref<HTMLElement | null>(null);
const keyword = ref('');
const mode = ref<SearchMode>('fulltext');
const suggestions = ref<string[]>([]);
const showSuggest = ref(false);
const loading = ref(false);
const searched = ref(false);
const result = ref<SearchResult | null>(null);
const errorMsg = ref('');

let suggestTimer: ReturnType<typeof setTimeout> | null = null;
/** 联想请求序号，避免慢请求覆盖新结果 */
let suggestSeq = 0;

/** 输入联想（300ms 防抖） */
function onInput() {
  showSuggest.value = true;
  if (suggestTimer) clearTimeout(suggestTimer);
  const q = keyword.value.trim();
  if (!q) {
    suggestions.value = [];
    return;
  }
  suggestTimer = setTimeout(async () => {
    const seq = ++suggestSeq;
    try {
      const list = await suggestApi(q, 8, props.kind);
      if (seq === suggestSeq) suggestions.value = list;
    } catch {
      if (seq === suggestSeq) suggestions.value = [];
    }
  }, 300);
}

/** 聚焦时重新打开联想面板 */
function openSuggest() {
  if (suggestions.value.length) showSuggest.value = true;
}

/** 点击联想词直接检索 */
function pickSuggestion(text: string) {
  keyword.value = text;
  showSuggest.value = false;
  void doSearch();
}

/** 执行检索 */
async function doSearch() {
  const q = keyword.value.trim();
  showSuggest.value = false;
  if (!q) return;
  loading.value = true;
  errorMsg.value = '';
  try {
    result.value = await searchApi({ q, mode: mode.value, kind: props.kind, size: 10 });
    searched.value = true;
  } catch (error) {
    result.value = null;
    searched.value = true;
    errorMsg.value = error instanceof Error ? error.message : String(error);
  } finally {
    loading.value = false;
  }
}

/** 切换检索模式：用当前关键词重搜 */
function switchMode(next: SearchMode) {
  if (mode.value === next) return;
  mode.value = next;
  if (searched.value && keyword.value.trim()) void doSearch();
}

/** 清空输入框（保留结果面板） */
function clearKeyword() {
  keyword.value = '';
  suggestions.value = [];
  showSuggest.value = false;
}

/** 清空搜索：收起结果面板，页面原有列表恢复显示 */
function reset() {
  clearKeyword();
  result.value = null;
  errorMsg.value = '';
  searched.value = false;
}

/** 点击组件外部收起联想面板 */
function onDocClick(event: MouseEvent) {
  if (!rootRef.value?.contains(event.target as Node)) showSuggest.value = false;
}

onMounted(() => {
  document.addEventListener('click', onDocClick);
});

onBeforeUnmount(() => {
  document.removeEventListener('click', onDocClick);
  if (suggestTimer) clearTimeout(suggestTimer);
});
</script>

<style scoped>
.module-search {
  position: relative;
  margin-bottom: 14px;
}

/* 搜索框 */
.ms-bar {
  display: flex;
  align-items: center;
  gap: 8px;
}
.ms-input-wrap {
  position: relative;
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  height: 40px;
  padding: 0 12px;
  background: #f6f7f9;
  border: 1px solid #e6e8eb;
  border-radius: 12px;
  transition: border-color 0.15s, background 0.15s;
}
.ms-input-wrap:focus-within {
  background: #fff;
  border-color: #0d6efd;
}
.ms-icon {
  flex: none;
  font-size: 15px;
  color: #9aa0a6;
}
.ms-input {
  flex: 1;
  min-width: 0;
  height: 100%;
  border: none;
  background: transparent;
  outline: none;
  font-size: 14px;
  color: #1f2329;
}
.ms-input::placeholder {
  color: #9aa0a6;
}
/* 去掉 type=search 的原生清除按钮，统一用自绘 × */
.ms-input::-webkit-search-cancel-button {
  display: none;
}
.ms-clear {
  flex: none;
  width: 18px;
  height: 18px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: #dcdfe4;
  color: #fff;
  font-size: 12px;
  line-height: 18px;
  cursor: pointer;
}
.ms-submit {
  flex: none;
  height: 40px;
  padding: 0 16px;
  border: none;
  border-radius: 12px;
  background: #0d6efd;
  color: #fff;
  font-size: 14px;
  cursor: pointer;
}
.ms-submit:disabled {
  opacity: 0.6;
}
.ms-reset {
  flex: none;
  height: 40px;
  padding: 0 12px;
  border: 1px solid #e6e8eb;
  border-radius: 12px;
  background: #fff;
  color: #6b7280;
  font-size: 13px;
  cursor: pointer;
}

/* 联想面板 */
.ms-suggest {
  position: absolute;
  top: 46px;
  left: 0;
  right: 76px;
  z-index: 30;
  list-style: none;
  margin: 0;
  padding: 6px 0;
  background: #fff;
  border: 1px solid #e6e8eb;
  border-radius: 12px;
  box-shadow: 0 8px 24px rgba(15, 23, 42, 0.1);
  max-height: 280px;
  overflow-y: auto;
}
.ms-suggest li {
  padding: 9px 14px;
  font-size: 14px;
  color: #1f2329;
  cursor: pointer;
}
.ms-suggest li:hover {
  background: #f3f7ff;
}
.ms-suggest-icon {
  margin-right: 6px;
  font-size: 12px;
  color: #9aa0a6;
}

/* 模式切换 */
.ms-modes {
  display: flex;
  gap: 8px;
  margin-top: 10px;
}
.ms-mode {
  height: 28px;
  padding: 0 14px;
  border: 1px solid #e6e8eb;
  border-radius: 14px;
  background: #fff;
  color: #6b7280;
  font-size: 12px;
  cursor: pointer;
  transition: all 0.15s;
}
.ms-mode--active {
  border-color: #0d6efd;
  background: #eef4ff;
  color: #0d6efd;
  font-weight: 600;
}

/* 结果面板 */
.ms-panel {
  margin-top: 10px;
}
.ms-error {
  margin: 0;
  padding: 9px 12px;
  border-radius: 8px;
  background: #fdecea;
  color: #e74c3c;
  font-size: 12px;
}
.ms-meta {
  margin: 0 2px 6px;
  font-size: 12px;
  color: #6b7280;
}
.ms-took {
  margin-left: 8px;
  color: #9aa0a6;
}
.ms-tip {
  margin: 0 0 8px;
  padding: 8px 12px;
  border-radius: 8px;
  background: #eef4ff;
  color: #0d6efd;
  font-size: 12px;
  line-height: 1.6;
}
.ms-tip--warn {
  background: #fff7ed;
  color: #c2410c;
}
.ms-fix + .ms-fix {
  margin-left: 10px;
}
.ms-state {
  padding: 32px 0;
  text-align: center;
  font-size: 13px;
  color: #9aa0a6;
}
.ms-list {
  list-style: none;
  margin: 0;
  padding: 0;
}
.ms-card {
  padding: 12px 14px;
  margin-bottom: 10px;
  background: var(--color-surface, #fff);
  border: 1px solid var(--color-border, #e6e8eb);
  border-radius: 12px;
}
.ms-card-title {
  margin: 0 0 6px;
  font-size: 15px;
  font-weight: 600;
  color: var(--color-text, #1f2329);
}
.ms-card-desc {
  margin: 0;
  font-size: 13px;
  line-height: 1.6;
  color: #6b7280;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.ms-card-title :deep(em),
.ms-card-desc :deep(em) {
  font-style: normal;
  color: #d9480f;
  background: #fff4e6;
  border-radius: 2px;
  padding: 0 2px;
}
.ms-card-foot {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 8px;
  font-size: 12px;
  color: #6b7280;
}
.ms-badge {
  padding: 2px 8px;
  border-radius: 4px;
  background: #eef4ff;
  color: #0d6efd;
}
.ms-price {
  color: #dc2626;
  font-weight: 600;
}
</style>
