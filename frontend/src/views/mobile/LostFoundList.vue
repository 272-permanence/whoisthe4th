<script setup lang="ts">
/**
 * @file 失物招领列表页（成员D）
 * @description 遗失/招领切换、多条件筛选、卡片列表、上拉加载更多、发布入口
 *              数据来源：后端 /api/v1/lost-found（已完成 CRUD）
 * @author 第八组（成员D）
 * @date 2026-10-27（2026-12-01 双端视觉改版）
 *
 * ============================== 答辩速记（调用链） ==============================
 * 【普通列表】
 *   onMounted() → loadList(true)
 *     → queryParams 计算当前 page/size/type/category/status/keyword/mine
 *     → getLostFoundList()（api/index.ts L67）→ httpGet() → axios（common/request.ts）
 *     → GET /api/v1/lost-found?... → 后端 routes/lostFound.ts 的 router.get('/')
 *     → 返回 { list, pagination:{page,size,total,totalPages} }
 *     → list.value 赋值 / push，total 用于判断 finished（上拉加载结束）
 * 【我的发布】
 *   /lost-found?mine=1 → mineMode=true → queryParams 带 mine='1'
 *     → 后端按 req.user.uid 过滤；未登录前端先拦截提示，后端返回 401 也会让用户重新登录
 * 【搜索态】
 *   watch(searchKeyword) 防抖 200ms → suggestApi(q, 8, 'lost') 取联想词（成员C 的 ES 接口）
 *   提交搜索 → doSearch()：Promise.all 同时请求
 *      ① searchApi({ q, kind:'lost', size:50 })（ES 命中顺序 + 高亮）
 *      ② getLostFoundList({ page:1, size:50 })（MySQL 基础卡片字段）
 *   显示时 displayRows 按 ES 的 hits 顺序从 searchBase 里取记录再本地过滤类型/状态。
 * 【标记解决 / 删除】
 *   markResolved(item) → updateLostFoundStatus(id,'resolved') → PATCH /:id/status
 *   doDelete(item) → deleteLostFound(id) → DELETE /:id
 *   两者后端都要求：requireAuth + assertOwnerOrAdmin（本人或 admin）
 *   成功后 syncLocalItem() 同时改 list 和 searchBase，搜索态也即时刷新。
 *
 * ============================== 答辩易错点 ====================================
 * - canManage() 只是前端按钮显隐，不是安全边界；真正的权限校验在后端 assertOwnerOrAdmin。
 * - 搜索态不是重新走 MySQL 分页，而是 ES 返回顺序 + 本地叠加筛选；所以搜索态不需要翻页。
 * - 发布页要求先登录；列表浏览本身公开（后端 GET '/' 不挂 requireAuth）。
 * - 操作成功后非搜索态还会 loadList(true) 重新拉第一页，保证分页数据与后端一致。
 */
import { ref, computed, onMounted, onBeforeUnmount, nextTick, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { showToast, showConfirmDialog } from 'vant';
import { getLostFoundList, updateLostFoundStatus, deleteLostFound, type LostFoundItem } from '../../api';
import { matchedFragment, safeHighlight, searchApi, suggestApi, type SearchHit, type SearchResult } from '../../api/search';
import { useUserStore } from '../../stores/user';

const router = useRouter();
const route = useRoute();
const userStore = useUserStore();

/** 「我的发布」模式：/lost-found?mine=1 只看当前登录用户发布的记录 */
const mineMode = computed(() => route.query.mine === '1');

/** 当前登录用户标识（发布时写入 user_id，与后端鉴权口径一致） */
function currentUserId(): string {
  return userStore.userInfo?.id ?? '';
}

/** 管理员可操作全部记录；普通用户仅能操作自己发布的记录（与后端 requireAuth + 归属校验一致） */
function canManage(item: LostFoundItem): boolean {
  if (!userStore.isLoggedIn) return false;
  if (userStore.userInfo?.role === 'admin') return true;
  const uid = currentUserId();
  return !!uid && item.user_id !== null && item.user_id !== undefined && String(item.user_id) === uid;
}

// 当前选中的类型
const activeType = ref<'lost' | 'found' | ''>('');
// 筛选条件
const filters = ref({
  category: '',
  status: '',
  keyword: '',
});

/** 当前展开的下拉筛选（'' = 全部收起） */
const openMenu = ref<'' | 'category' | 'status'>('');

const typeTabs = [
  { label: '全部', value: '' as const },
  { label: '遗失启事', value: 'lost' as const },
  { label: '招领启事', value: 'found' as const },
];

const categoryOptions = [
  { text: '全部', value: '' },
  { text: '证件', value: 'card' },
  { text: '电子设备', value: 'electronics' },
  { text: '钱包', value: 'wallet' },
  { text: '行李', value: 'bag' },
  { text: '其他', value: 'other' },
];

const statusOptions = [
  { text: '全部', value: '' },
  { text: '进行中', value: 'open' },
  { text: '已解决', value: 'resolved' },
];

const categoryLabel = computed(() => categoryOptions.find((o) => o.value === filters.value.category)?.text ?? '');
const statusLabel = computed(() => statusOptions.find((o) => o.value === filters.value.status)?.text ?? '');

function toggleMenu(kind: 'category' | 'status') {
  openMenu.value = openMenu.value === kind ? '' : kind;
}

function selectFilter(kind: 'category' | 'status', value: string) {
  filters.value[kind] = value;
  openMenu.value = '';
  if (esResult.value) {
    // 搜索态：分类可叠加到检索请求，状态按已返回结果本地过滤
    if (kind === 'category') void doSearch();
    return;
  }
  loadList(true);
}

function closeMenusOnOutside(e: MouseEvent) {
  const target = e.target as HTMLElement;
  if (!target.closest('.filter-select')) openMenu.value = '';
  if (!target.closest('.filter-search')) showSearch.value = false;
}

// 列表数据
const list = ref<LostFoundItem[]>([]);
const page = ref(1);
const pageSize = 10;
const total = ref(0);
const loading = ref(false);
const finished = ref(false);
const showSearch = ref(false);
const searchKeyword = ref('');
const searchInputRef = ref<HTMLInputElement | null>(null);

/** 智能检索结果（null 表示非搜索态，列表仍走 /lost-found 原接口） */
const esResult = ref<SearchResult | null>(null);
/** 搜索态按 id 匹配卡片用的基础数据（一次取较多条） */
const searchBase = ref<LostFoundItem[]>([]);
const searchLoading = ref(false);

/** 联想候选：挂在原搜索浮层的输入框下方，不新增第二个输入框 */
const suggestions = ref<string[]>([]);
let suggestTimer: ReturnType<typeof setTimeout> | null = null;

/** 输入变化：清空时退出搜索态，有内容时防抖取联想词 */
watch(searchKeyword, (value) => {
  if (suggestTimer) clearTimeout(suggestTimer);
  const q = value.trim();
  if (!q) {
    suggestions.value = [];
    if (esResult.value) resetSearch();
    return;
  }
  suggestTimer = setTimeout(() => {
    suggestApi(q, 8, 'lost')
      .then((list) => {
        suggestions.value = list.filter((item) => item && item !== q).slice(0, 8);
      })
      .catch(() => {
        suggestions.value = [];
      });
  }, 200);
});

/** 点击联想词：回填并直接检索 */
function pickSuggest(item: string): void {
  searchKeyword.value = item;
  suggestions.value = [];
  void doSearch();
}

/** 打开搜索面板时自动聚焦输入框 */
watch(showSearch, (open) => {
  if (open) nextTick(() => searchInputRef.value?.focus());
});
// 上拉刷新状态（van-pull-refresh 双向绑定）
const refreshing = ref(false);

// 构建筛选参数
const queryParams = computed(() => {
  const p: Record<string, unknown> = {
    page: page.value,
    size: pageSize,
  };
  if (mineMode.value) p.mine = '1';
  if (activeType.value) p.type = activeType.value;
  if (filters.value.category) p.category = filters.value.category;
  if (filters.value.status) p.status = filters.value.status;
  if (filters.value.keyword.trim()) p.keyword = filters.value.keyword.trim();
  return p;
});

// 拉取列表
async function loadList(reset = false) {
  if (loading.value) return;
  loading.value = true;

  if (reset) {
    page.value = 1;
    list.value = [];
    finished.value = false;
  }

  if (mineMode.value && !userStore.isLoggedIn) {
    total.value = 0;
    finished.value = true;
    loading.value = false;
    if (reset) showToast('请先登录后查看我的发布');
    return;
  }

  try {
    const res = await getLostFoundList(queryParams.value);
    const newItems = res.list;
    total.value = res.pagination.total;

    if (reset) {
      list.value = newItems;
    } else {
      list.value.push(...newItems);
    }

    if (list.value.length >= total.value) {
      finished.value = true;
    } else {
      page.value += 1;
    }
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : '加载失败';
    showToast(msg);
  } finally {
    loading.value = false;
  }
}

// 类型切换：搜索态按已返回结果本地过滤，否则走原接口
function onTypeChange(type: string | number) {
  const t = (type as string) || '';
  activeType.value = (t === 'lost' || t === 'found' ? t : '') as '' | 'lost' | 'found';
  if (!esResult.value) loadList(true);
}

// 搜索：走 ES 智能检索（kind=lost），结果仍用原有卡片渲染
async function doSearch() {
  suggestions.value = [];
  const q = searchKeyword.value.trim();
  showSearch.value = false;
  if (!q) {
    resetSearch();
    return;
  }
  searchLoading.value = true;
  try {
    const [result, base] = await Promise.all([
      searchApi({ q, kind: 'lost', size: 50, category: filters.value.category || undefined }),
      getLostFoundList({ page: 1, size: 50, category: filters.value.category || undefined }),
    ]);
    esResult.value = result;
    searchBase.value = base.list;
  } catch (err: unknown) {
    esResult.value = null;
    showToast(err instanceof Error ? err.message : '搜索失败');
  } finally {
    searchLoading.value = false;
  }
}

/** 退出搜索态，恢复原接口列表 */
function resetSearch() {
  if (!esResult.value) return;
  esResult.value = null;
  searchBase.value = [];
  filters.value.keyword = '';
  loadList(true);
}

/** 上拉加载：搜索态下不再翻页 */
function onLoadMore() {
  if (esResult.value) return;
  loadList();
}

/** 下拉刷新：搜索态下不重新请求原列表 */
function onRefresh() {
  if (esResult.value) {
    refreshing.value = false;
    return;
  }
  loadList(true);
}

/** 卡片渲染行：搜索态附带高亮片段 */
interface LostFoundRow {
  item: LostFoundItem;
  highlight: SearchHit['highlight'] | null;
}

/** 搜索态按 ES 顺序匹配基础数据，并叠加类型 / 状态筛选；非搜索态用原列表 */
const displayRows = computed<LostFoundRow[]>(() => {
  const result = esResult.value;
  if (!result) return list.value.map((item) => ({ item, highlight: null }));
  const map = new Map(searchBase.value.map((item) => [item.id, item]));
  const rows: LostFoundRow[] = [];
  result.hits.forEach((hit) => {
    const item = map.get(hit.id);
    if (!item) return;
    if (activeType.value && item.type !== activeType.value) return;
    if (filters.value.status && item.status !== filters.value.status) return;
    rows.push({ item, highlight: hit.highlight ?? null });
  });
  return rows;
});

/** 搜索态提示：总数 + 纠错 + 意图 + 猜你想搜 */
const searchTip = computed(() => {
  const result = esResult.value;
  if (!result) return '';
  const parts = [`共 ${result.total} 条`];
  if (result.fixes?.length) {
    parts.push(`已纠正 ${result.fixes.map((fix) => `${fix.from} → ${fix.to}`).join('、')}`);
  }
  if (result.intents?.length) parts.push(`意图：${result.intents.join('、')}`);
  if (result.didYouMean) parts.push(`你是不是想搜：${result.didYouMean}`);
  return parts.join(' · ');
});

// 发布 → 跳转
function goPublish() {
  router.push('/lost-found/publish');
}

/**
 * 操作成功后同步本地已加载数据。
 * 搜索态卡片来自 ES 结果快照（esResult + searchBase），不会随 loadList 刷新，
 * 必须同步更新 searchBase，否则要手动刷新页面才能看到状态变化/删除结果。
 * patch 为 null 表示删除该记录。
 */
function syncLocalItem(id: number, patch: Partial<LostFoundItem> | null) {
  if (patch === null) {
    list.value = list.value.filter((it) => it.id !== id);
    searchBase.value = searchBase.value.filter((it) => it.id !== id);
    return;
  }
  const apply = (it: LostFoundItem) => (it.id === id ? { ...it, ...patch } : it);
  list.value = list.value.map(apply);
  searchBase.value = searchBase.value.map(apply);
}

// 详情 / 状态操作
async function markResolved(item: LostFoundItem) {
  try {
    await showConfirmDialog({
      title: '确认',
      message: `确认将 "${item.title}" 标记为已解决？`,
    });
  } catch {
    return; // 用户取消
  }
  try {
    await updateLostFoundStatus(item.id, 'resolved');
    syncLocalItem(item.id, { status: 'resolved' });
    showToast('已标记为解决');
    if (!esResult.value) loadList(true);
  } catch (err: unknown) {
    showToast(err instanceof Error ? err.message : '标记失败，请稍后重试');
  }
}

async function doDelete(item: LostFoundItem) {
  try {
    await showConfirmDialog({
      title: '确认',
      message: `确认删除 "${item.title}"？此操作不可恢复。`,
    });
  } catch {
    return; // 用户取消
  }
  try {
    await deleteLostFound(item.id);
    syncLocalItem(item.id, null);
    showToast('已删除');
    if (!esResult.value) loadList(true);
  } catch (err: unknown) {
    showToast(err instanceof Error ? err.message : '删除失败，请稍后重试');
  }
}

function formatTime(t?: string) {
  if (!t) return '';
  const d = new Date(t);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${day} ${hh}:${mm}`;
}

onMounted(() => {
  loadList(true);
  document.addEventListener('click', closeMenusOnOutside);
});

onBeforeUnmount(() => {
  document.removeEventListener('click', closeMenusOnOutside);
});
</script>

<template>
  <div class="lost-found-list">
    <!-- 页头 -->
    <header class="page-head">
      <div>
        <p class="page-kicker">LOST &amp; FOUND</p>
        <h1>失物招领</h1>
        <p class="page-sub">遗失启事与招领信息，互帮互助让物品回家</p>
      </div>
      <button class="head-publish" type="button" @click="goPublish">＋ 发布信息</button>
    </header>

    <!-- 类型切换 -->
    <div class="type-chips">
      <button
        v-for="t in typeTabs"
        :key="t.value"
        type="button"
        class="type-chip"
        :class="{ 'type-chip--active': activeType === t.value }"
        @click="onTypeChange(t.value)"
      >
        {{ t.label }}
      </button>
    </div>

    <!-- 筛选栏 -->
    <div class="filter-bar">
      <div class="filter-select">
        <button
          type="button"
          class="filter-select__btn"
          :class="{
            'filter-select__btn--open': openMenu === 'category',
            'filter-select__btn--active': filters.category !== '',
          }"
          :aria-expanded="openMenu === 'category'"
          @click="toggleMenu('category')"
        >
          <span class="filter-select__label">{{ filters.category ? categoryLabel : '分类' }}</span>
          <van-icon
            name="arrow-down"
            class="filter-select__arrow"
            :class="{ 'filter-select__arrow--up': openMenu === 'category' }"
          />
        </button>
        <div v-if="openMenu === 'category'" class="filter-select__panel">
          <button
            v-for="o in categoryOptions"
            :key="o.value"
            type="button"
            class="filter-select__option"
            :class="{ 'filter-select__option--active': filters.category === o.value }"
            @click="selectFilter('category', o.value)"
          >
            {{ o.text }}
            <van-icon v-if="filters.category === o.value" name="success" />
          </button>
        </div>
      </div>

      <div class="filter-select">
        <button
          type="button"
          class="filter-select__btn"
          :class="{
            'filter-select__btn--open': openMenu === 'status',
            'filter-select__btn--active': filters.status !== '',
          }"
          :aria-expanded="openMenu === 'status'"
          @click="toggleMenu('status')"
        >
          <span class="filter-select__label">{{ filters.status ? statusLabel : '状态' }}</span>
          <van-icon
            name="arrow-down"
            class="filter-select__arrow"
            :class="{ 'filter-select__arrow--up': openMenu === 'status' }"
          />
        </button>
        <div v-if="openMenu === 'status'" class="filter-select__panel">
          <button
            v-for="o in statusOptions"
            :key="o.value"
            type="button"
            class="filter-select__option"
            :class="{ 'filter-select__option--active': filters.status === o.value }"
            @click="selectFilter('status', o.value)"
          >
            {{ o.text }}
            <van-icon v-if="filters.status === o.value" name="success" />
          </button>
        </div>
      </div>

      <div class="filter-search">
        <button
          class="search-btn"
          :class="{ 'search-btn--open': showSearch }"
          type="button"
          @click="showSearch = !showSearch"
        >
          <van-icon name="search" /> 搜索
        </button>
        <div v-if="showSearch" class="search-pop">
          <input
            ref="searchInputRef"
            v-model="searchKeyword"
            class="search-pop__input"
            type="text"
            placeholder="搜索标题/描述/地点"
            @keyup.enter="doSearch"
          />
          <button class="search-pop__btn" type="button" @click="doSearch">搜索</button>
          <ul v-if="suggestions.length" class="suggest-list">
            <li v-for="item in suggestions" :key="item" @click="pickSuggest(item)">
              <van-icon name="search" />{{ item }}
            </li>
          </ul>
        </div>
      </div>
    </div>

    <!-- 搜索态提示 -->
    <p v-if="searchLoading" class="search-meta">搜索中…</p>
    <p v-else-if="esResult" class="search-meta">{{ searchTip }}</p>

    <!-- 列表 -->
    <van-pull-refresh v-model="refreshing" @refresh="onRefresh">
      <van-list
        v-model:loading="loading"
        :finished="esResult ? true : finished"
        :finished-text="esResult ? '' : '没有更多了'"
        @load="onLoadMore"
      >
        <div class="list-grid">
          <van-swipe-cell v-for="row in displayRows" :key="row.item.id" class="lf-swipe">
            <!-- 卡片 -->
            <div class="lf-card" @click="router.push(`/lost-found/${row.item.id}`)">
              <div v-if="row.item.image_url" class="lf-card__img">
                <img :src="row.item.image_url" alt="" />
              </div>
              <div class="lf-card__body">
                <div class="lf-card__title">
                  <van-tag v-if="row.item.type === 'found'" type="primary" size="medium">招领</van-tag>
                  <van-tag v-else type="danger" size="medium">遗失</van-tag>
                  <span
                    v-if="row.highlight?.title"
                    class="lf-card__title-text"
                    v-html="safeHighlight(row.highlight?.title)"
                  ></span>
                  <span v-else class="lf-card__title-text">{{ row.item.title }}</span>
                </div>
                <div
                  v-if="row.highlight?.summary"
                  class="lf-card__desc"
                  v-html="safeHighlight(row.highlight?.summary)"
                ></div>
                <div v-else-if="row.item.description" class="lf-card__desc">{{ row.item.description }}</div>
                <div
                  v-if="row.highlight && !row.highlight.title && !row.highlight.summary && matchedFragment(row.highlight)"
                  class="lf-card__desc"
                  v-html="'匹配片段：' + safeHighlight(matchedFragment(row.highlight))"
                ></div>
                <div class="lf-card__meta">
                  <span v-if="row.item.location"><van-icon name="location-o" />{{ row.item.location }}</span>
                  <span><van-icon name="clock-o" />{{ formatTime(row.item.created_at) }}</span>
                </div>
                <div class="lf-card__bottom">
                  <span v-if="row.item.status !== 'open'">
                    <van-tag :type="row.item.status === 'resolved' ? 'success' : 'default'" size="medium">
                      {{ row.item.status === 'resolved' ? '已解决' : '已过期' }}
                    </van-tag>
                  </span>
                  <!-- 桌面端操作（仅发布者本人或管理员可见；移动端用左滑操作） -->
                  <div v-if="canManage(row.item)" class="lf-card__actions">
                    <button
                      v-if="row.item.status === 'open'"
                      type="button"
                      class="action-btn"
                      @click.stop="markResolved(row.item)"
                    >
                      标记解决
                    </button>
                    <button
                      type="button"
                      class="action-btn action-btn--danger"
                      @click.stop="doDelete(row.item)"
                    >
                      删除
                    </button>
                  </div>
                </div>
              </div>
            </div>

            <!-- 右侧滑动操作（仅发布者本人或管理员可见） -->
            <template v-if="canManage(row.item)" #right>
              <van-button
                v-if="row.item.status === 'open'"
                square
                type="success"
                text="标记解决"
                @click.stop="markResolved(row.item)"
              />
              <van-button
                square
                type="danger"
                text="删除"
                @click.stop="doDelete(row.item)"
              />
            </template>
          </van-swipe-cell>
        </div>

        <!-- 空状态 -->
        <div v-if="!loading && displayRows.length === 0" class="empty-state">
          <van-empty :description="esResult ? '没有找到相关失物招领' : '暂无相关失物招领'" />
        </div>
      </van-list>
    </van-pull-refresh>

    <!-- 悬浮发布按钮（移动端） -->
    <van-button class="publish-fab" round type="primary" icon="plus" @click="goPublish">发布</van-button>
  </div>
</template>

<style scoped>
.lost-found-list {
  padding: 4px 12px 70px;
}

/* 页头 */
.page-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 16px;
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
  font-size: 22px;
  font-weight: 600;
  color: var(--color-text);
}
.page-sub {
  margin: 0;
  font-size: 13px;
  color: var(--color-text-2);
}
.head-publish {
  flex-shrink: 0;
  display: none;
  height: 38px;
  padding: 0 20px;
  border: none;
  border-radius: var(--radius-full);
  background: var(--color-primary);
  color: #fff;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
}
.head-publish:hover {
  background: var(--color-primary-hover);
}

/* 类型 chips */
.type-chips {
  display: flex;
  gap: 8px;
  margin-bottom: 12px;
  overflow-x: auto;
  scrollbar-width: none;
}
.type-chips::-webkit-scrollbar {
  display: none;
}
.type-chip {
  flex-shrink: 0;
  height: 34px;
  padding: 0 16px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-full);
  background: var(--color-surface);
  color: var(--color-text-2);
  font-size: 13px;
  cursor: pointer;
  transition: all 0.15s;
}
.type-chip:hover {
  border-color: var(--color-primary);
  color: var(--color-primary);
}
.type-chip--active {
  background: var(--color-primary);
  border-color: var(--color-primary);
  color: #fff;
  font-weight: 600;
}

/* 筛选栏 */
.filter-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 14px;
}

/* 自定义下拉（替代 van-dropdown-menu：其展开面板是视口级定位，桌面端会铺满全宽） */
.filter-select {
  position: relative;
  flex: 1;
  min-width: 0;
}
.filter-select__btn {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  width: 100%;
  height: 40px;
  padding: 0 12px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  color: var(--color-text-2);
  font-size: 13px;
  cursor: pointer;
  transition: all 0.15s;
}
.filter-select__btn:hover {
  border-color: var(--color-primary);
  color: var(--color-primary);
}
.filter-select__btn--open,
.filter-select__btn--active {
  border-color: var(--color-primary);
  color: var(--color-primary);
}
.filter-select__label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.filter-select__arrow {
  flex-shrink: 0;
  font-size: 12px;
  transition: transform 0.2s;
}
.filter-select__arrow--up {
  transform: rotate(180deg);
}

.filter-select__panel {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  right: 0;
  z-index: 40;
  padding: 6px;
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  box-shadow: 0 8px 24px rgba(48, 58, 53, 0.12);
}
.filter-select__option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  padding: 9px 10px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--color-text-2);
  font-size: 13px;
  text-align: left;
  cursor: pointer;
  transition: background 0.12s, color 0.12s;
}
.filter-select__option:hover {
  background: var(--color-bg);
  color: var(--color-text);
}
.filter-select__option--active {
  color: var(--color-primary);
  font-weight: 600;
}

.filter-search {
  position: relative;
  flex-shrink: 0;
}
.search-btn {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 4px;
  height: 40px;
  padding: 0 16px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  color: var(--color-text-2);
  font-size: 13px;
  cursor: pointer;
}
.search-btn:hover,
.search-btn--open {
  border-color: var(--color-primary);
  color: var(--color-primary);
}

/* 搜索面板：锚定在按钮下方的小卡片，替代整屏 popup（避免点击后页面"跳一下"） */
.search-pop {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  z-index: 40;
  display: flex;
  align-items: center;
  gap: 8px;
  width: min(320px, calc(100vw - 24px));
  padding: 10px;
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  box-shadow: 0 8px 24px rgba(48, 58, 53, 0.12);
}

/* 联想下拉：从搜索浮层输入框下方展开 */
.suggest-list {
  position: absolute;
  top: calc(100% + 4px);
  left: 0;
  right: 0;
  z-index: 41;
  margin: 0;
  padding: 4px 0;
  list-style: none;
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  box-shadow: 0 8px 24px rgba(48, 58, 53, 0.12);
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

.suggest-list li:active {
  background: rgba(82, 111, 97, 0.08);
}

.suggest-list .van-icon {
  color: var(--color-text-3);
  font-size: 13px;
}
.search-pop__input {
  flex: 1;
  min-width: 0;
  height: 34px;
  padding: 0 12px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-full);
  background: var(--color-bg);
  color: var(--color-text);
  font-size: 13px;
  outline: none;
  transition: border-color 0.15s;
}
.search-pop__input:focus {
  border-color: var(--color-primary);
}
.search-pop__btn {
  flex-shrink: 0;
  height: 34px;
  padding: 0 16px;
  border: none;
  border-radius: var(--radius-full);
  background: var(--color-primary);
  color: #fff;
  font-size: 13px;
  cursor: pointer;
}
.search-pop__btn:hover {
  background: var(--color-primary-hover);
}

/* 列表 */
.list-grid {
  display: grid;
  grid-template-columns: 1fr;
  gap: 12px;
}

.lf-swipe {
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  overflow: hidden;
  background: var(--color-surface);
}

.lf-card {
  display: flex;
  gap: 12px;
  padding: 14px 16px;
  background: var(--color-surface);
  cursor: pointer;
}
.lf-card__img {
  width: 90px;
  height: 90px;
  border-radius: var(--radius-sm);
  overflow: hidden;
  flex-shrink: 0;
  background: #F0EFEA;
}
.lf-card__img img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.lf-card__body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.lf-card__title {
  font-weight: 600;
  font-size: 15px;
  margin-bottom: 4px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--color-text);
}
.lf-card__title-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.lf-card__desc {
  font-size: 13px;
  color: var(--color-text-2);
  margin-bottom: 6px;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.lf-card__meta {
  display: flex;
  flex-wrap: wrap;
  gap: 14px;
  font-size: 12px;
  color: var(--color-text-3);
}
.lf-card__meta span {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}
.lf-card__bottom {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 6px;
  min-height: 20px;
}
.lf-card__actions {
  display: none;
  margin-left: auto;
  gap: 4px;
}
.action-btn {
  padding: 3px 10px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-full);
  background: var(--color-surface);
  color: var(--color-text-2);
  font-size: 12px;
  cursor: pointer;
}
.action-btn:hover {
  border-color: var(--color-primary);
  color: var(--color-primary);
}
.action-btn--danger:hover {
  border-color: var(--color-danger);
  color: var(--color-danger);
}

/* 移动端悬浮发布按钮 */
.publish-fab {
  position: fixed;
  right: 16px;
  bottom: 70px; /* 底部 tabbar(50px) 上方 */
  z-index: 99;
  box-shadow: 0 4px 12px rgba(82, 111, 97, 0.35);
}

/* 搜索态提示行 */
.search-meta {
  margin: 0 0 12px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--color-text-2, #7B827D);
}

/* 后端高亮片段 */
.lf-card__title-text :deep(em),
.lf-card__desc :deep(em) {
  font-style: normal;
  color: #c2410c;
  background: #fff4e6;
  border-radius: 2px;
  padding: 0 2px;
}

.empty-state {
  padding: 60px 0;
}

/* ============ 桌面 ============ */
@media (min-width: 960px) {
  .lost-found-list {
    padding: 0 0 0;
  }

  .page-head h1 {
    font-size: 28px;
  }

  .head-publish {
    display: inline-flex;
    align-items: center;
  }

  .type-chips {
    margin-bottom: 16px;
  }

  .filter-bar {
    margin-bottom: 18px;
  }
  /* 桌面端两个下拉合计约 280px，与原先筛选条宽度保持一致 */
  .filter-select {
    flex: 0 0 135px;
  }

  .list-grid {
    grid-template-columns: repeat(2, 1fr);
    gap: 16px;
  }

  .lf-card {
    padding: 18px;
  }

  .lf-card__actions {
    display: flex;
  }

  .publish-fab {
    display: none;
  }
}
</style>
