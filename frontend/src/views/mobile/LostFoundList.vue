<script setup lang="ts">
/**
 * @file 失物招领列表页（成员D）
 * @description 遗失/招领切换、多条件筛选、卡片列表、上拉加载更多、发布入口
 *              数据来源：后端 /api/v1/lost-found（已完成 CRUD）
 * @author 第八组（成员D）
 * @date 2026-10-27（2026-12-01 双端视觉改版）
 */
import { ref, computed, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { showToast, showConfirmDialog } from 'vant';
import { getLostFoundList, updateLostFoundStatus, deleteLostFound, type LostFoundItem } from '../../api';

const router = useRouter();

// 当前选中的类型
const activeType = ref<'lost' | 'found' | ''>('');
// 筛选条件
const filters = ref({
  category: '',
  status: '',
  keyword: '',
});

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

// 列表数据
const list = ref<LostFoundItem[]>([]);
const page = ref(1);
const pageSize = 10;
const total = ref(0);
const loading = ref(false);
const finished = ref(false);
const showSearch = ref(false);
const searchKeyword = ref('');
// 上拉刷新状态（van-pull-refresh 双向绑定）
const refreshing = ref(false);

// 构建筛选参数
const queryParams = computed(() => {
  const p: Record<string, unknown> = {
    page: page.value,
    size: pageSize,
  };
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

// 类型切换
function onTypeChange(type: string | number) {
  const t = (type as string) || '';
  activeType.value = (t === 'lost' || t === 'found' ? t : '') as '' | 'lost' | 'found';
  loadList(true);
}

// 搜索
function doSearch() {
  filters.value.keyword = searchKeyword.value;
  showSearch.value = false;
  loadList(true);
}

// 发布 → 跳转
function goPublish() {
  router.push('/lost-found/publish');
}

// 详情 / 状态操作
async function markResolved(item: LostFoundItem) {
  try {
    await showConfirmDialog({
      title: '确认',
      message: `确认将 "${item.title}" 标记为已解决？`,
    });
    await updateLostFoundStatus(item.id, 'resolved');
    showToast('已标记为解决');
    loadList(true);
  } catch (_) {
    // 用户取消
  }
}

async function doDelete(item: LostFoundItem) {
  try {
    await showConfirmDialog({
      title: '确认',
      message: `确认删除 "${item.title}"？此操作不可恢复。`,
    });
    await deleteLostFound(item.id);
    showToast('已删除');
    loadList(true);
  } catch (_) {
    // 用户取消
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
      <van-dropdown-menu class="filter-menu">
        <van-dropdown-item v-model="filters.category" :options="categoryOptions" title="分类" @change="loadList(true)" />
        <van-dropdown-item v-model="filters.status" :options="statusOptions" title="状态" @change="loadList(true)" />
      </van-dropdown-menu>
      <button class="search-btn" type="button" @click="showSearch = true">
        <van-icon name="search" /> 搜索
      </button>
    </div>

    <!-- 搜索面板 -->
    <van-popup v-model:show="showSearch" position="top" :style="{ height: '100%' }">
      <div class="search-panel">
        <van-search
          v-model="searchKeyword"
          shape="round"
          placeholder="搜索标题/描述/地点"
          autofocus
          @search="doSearch"
        />
        <button class="search-confirm" type="button" @click="doSearch">搜索</button>
      </div>
    </van-popup>

    <!-- 列表 -->
    <van-pull-refresh v-model="refreshing" @refresh="loadList(true)">
      <van-list v-model:loading="loading" :finished="finished" finished-text="没有更多了" @load="loadList">
        <div class="list-grid">
          <van-swipe-cell v-for="item in list" :key="item.id" class="lf-swipe">
            <!-- 卡片 -->
            <div class="lf-card" @click="$emit('detail', item)">
              <div v-if="item.image_url" class="lf-card__img">
                <img :src="item.image_url" alt="" />
              </div>
              <div class="lf-card__body">
                <div class="lf-card__title">
                  <van-tag v-if="item.type === 'found'" type="primary" size="medium">招领</van-tag>
                  <van-tag v-else type="danger" size="medium">遗失</van-tag>
                  <span class="lf-card__title-text">{{ item.title }}</span>
                </div>
                <div v-if="item.description" class="lf-card__desc">{{ item.description }}</div>
                <div class="lf-card__meta">
                  <span v-if="item.location"><van-icon name="location-o" />{{ item.location }}</span>
                  <span><van-icon name="clock-o" />{{ formatTime(item.created_at) }}</span>
                </div>
                <div class="lf-card__bottom">
                  <span v-if="item.status !== 'open'">
                    <van-tag :type="item.status === 'resolved' ? 'success' : 'default'" size="medium">
                      {{ item.status === 'resolved' ? '已解决' : '已过期' }}
                    </van-tag>
                  </span>
                  <!-- 桌面端操作（移动端用左滑操作） -->
                  <div class="lf-card__actions">
                    <button
                      v-if="item.status === 'open'"
                      type="button"
                      class="action-btn"
                      @click.stop="markResolved(item)"
                    >
                      标记解决
                    </button>
                    <button
                      type="button"
                      class="action-btn action-btn--danger"
                      @click.stop="doDelete(item)"
                    >
                      删除
                    </button>
                  </div>
                </div>
              </div>
            </div>

            <!-- 右侧滑动操作 -->
            <template #right>
              <van-button
                v-if="item.status === 'open'"
                square
                type="success"
                text="标记解决"
                @click.stop="markResolved(item)"
              />
              <van-button
                square
                type="danger"
                text="删除"
                @click.stop="doDelete(item)"
              />
            </template>
          </van-swipe-cell>
        </div>

        <!-- 空状态 -->
        <div v-if="!loading && list.length === 0" class="empty-state">
          <van-empty description="暂无相关失物招领" />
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
.filter-menu {
  flex: 1;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  overflow: hidden;
  background: var(--color-surface);
}
.filter-menu :deep(.van-dropdown-menu__bar) {
  box-shadow: none;
  background: var(--color-surface);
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
.search-btn:hover {
  border-color: var(--color-primary);
  color: var(--color-primary);
}

.search-panel {
  padding: 12px 16px;
  background: var(--color-bg);
  display: flex;
  gap: 10px;
  align-items: center;
}
.search-panel :deep(.van-search) {
  flex: 1;
  padding: 0;
}
.search-confirm {
  flex-shrink: 0;
  height: 34px;
  padding: 0 18px;
  border: none;
  border-radius: var(--radius-full);
  background: var(--color-primary);
  color: #fff;
  font-size: 13px;
  cursor: pointer;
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
  .filter-menu {
    flex: 0 0 280px;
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
