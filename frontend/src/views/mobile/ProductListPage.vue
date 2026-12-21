<script setup lang="ts">
/**
 * @file 商品列表页（成员C 用户端）
 * @description 与首页「特色商品」同源（/api/v1/home/products），保证两处内容一致；
 *              分类筛选由商品数据动态生成
 * @date 2026-12-01
 */
import { ref, computed, onMounted, onBeforeUnmount, watch } from 'vue';
import { useRouter } from 'vue-router';
import { showLoadingToast, closeToast, showToast } from 'vant';
import {
  fetchHomeProducts,
  toggleProductLike,
  toggleProductFavorite,
  type HomeProduct,
} from '../../api/home';
import { fetchActiveSeckills, type Seckill } from '../../api/seckill';
import { useSeckillTicker, formatSeckillCountdown } from '../../composables/useSeckillCountdown';
import { useUserStore } from '../../stores/user';
import { matchedFragment, safeHighlight, searchApi, suggestApi, type SearchHit, type SearchResult } from '../../api/search';
import { trackClick, trackLike, trackFavorite, trackShare, trackDwell } from '../../utils/track';

const router = useRouter();
const userStore = useUserStore();

/** 有历史才后退，否则回首页（与景点文案列表页保持一致） */
function goBack(): void {
  if (window.history.length > 1) router.back();
  else router.replace('/home');
}
const list = ref<HomeProduct[]>([]);
const loading = ref(true);
const categories = ref<string[]>(['全部']);
const activeCat = ref('全部');
const likedIds = ref<Set<number>>(new Set());
const favIds = ref<Set<number>>(new Set());
const pending = ref<Set<string>>(new Set());
const pageStartAt = ref(Date.now());

/** 搜索关键词（van-search 唯一入口） */
const keyword = ref('');
/** 智能检索结果（null 表示非搜索态，列表仍走 /home/products 原接口） */
const searchResult = ref<SearchResult | null>(null);
/** 全部生效中的秒杀（可多场），用于置顶、角标与换价 */
const seckills = ref<Seckill[]>([]);
/** 搜索态按 id 匹配卡片用的基础数据 */
const searchBase = ref<HomeProduct[]>([]);
const searchLoading = ref(false);

/** 卡片渲染行：搜索态附带高亮片段 */
interface ProductRow {
  product: HomeProduct;
  highlight: SearchHit['highlight'] | null;
}

/** 搜索态按 ES 顺序匹配已加载商品；非搜索态把所有秒杀商品按活动顺序置顶 */
const displayRows = computed<ProductRow[]>(() => {
  const result = searchResult.value;
  if (!result) {
    const all: ProductRow[] = list.value.map((product) => ({ product, highlight: null }));
    const active = seckills.value;
    if (active.length === 0) return all;
    const byId = new Map(all.map((row) => [row.product.id, row]));
    const pinned = active
      .map((s) => byId.get(s.productId))
      .filter((row): row is ProductRow => !!row);
    const pinnedIds = new Set(pinned.map((row) => row.product.id));
    return [...pinned, ...all.filter((row) => !pinnedIds.has(row.product.id))];
  }
  const map = new Map(searchBase.value.map((product) => [product.id, product]));
  const rows: ProductRow[] = [];
  result.hits.forEach((hit) => {
    const product = map.get(hit.id);
    if (product) rows.push({ product, highlight: hit.highlight ?? null });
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

/** 提交搜索：智能检索 kind=product，同时按当前分类取基础列表用于卡片渲染 */
async function doSearch() {
  suggestions.value = [];
  const q = keyword.value.trim();
  if (!q) {
    resetSearch();
    return;
  }
  searchLoading.value = true;
  try {
    const cat = activeCat.value === '全部' ? undefined : activeCat.value;
    const [result, base] = await Promise.all([
      searchApi({ q, kind: 'product', size: 50, category: cat }),
      fetchHomeProducts(cat),
    ]);
    searchResult.value = result;
    searchBase.value = base;
  } catch (err) {
    searchResult.value = null;
    showToast((err as Error).message || '搜索失败');
  } finally {
    searchLoading.value = false;
  }
}

/** 退出搜索态，恢复原接口列表 */
function resetSearch() {
  if (!searchResult.value) return;
  searchResult.value = null;
  searchBase.value = [];
  void load();
}

/** 联想候选：挂在 van-search 下方，不新增第二个搜索框 */
const suggestions = ref<string[]>([]);
let suggestTimer: ReturnType<typeof setTimeout> | null = null;
/** 联想请求序号：只接受最后一次请求的响应，避免旧结果覆盖新结果 */
let suggestSeq = 0;

/** 输入变化：清空时恢复原列表，有内容时防抖取联想词 */
watch(keyword, (value) => {
  if (suggestTimer) clearTimeout(suggestTimer);
  const q = value.trim();
  if (!q) {
    suggestions.value = [];
    suggestSeq += 1;
    if (searchResult.value) resetSearch();
    return;
  }
  suggestTimer = setTimeout(() => {
    const seq = ++suggestSeq;
    suggestApi(q, 8, 'product')
      .then((list) => {
        if (seq !== suggestSeq) return;
        suggestions.value = list.filter((item) => item && item !== q).slice(0, 8);
      })
      .catch(() => {
        if (seq !== suggestSeq) return;
        suggestions.value = [];
      });
  }, 200);
});

/** 点击联想词：回填并直接检索 */
function pickSuggest(item: string) {
  keyword.value = item;
  suggestions.value = [];
  void doSearch();
}

/** 切换分类：搜索态下按新分类重新检索，否则回原接口 */
function selectCategory(name: string) {
  if (activeCat.value === name) return;
  activeCat.value = name;
  trackClick(name, 'category-filter', { page: 'list' });
  if (searchResult.value) void doSearch();
  else void load();
}

function uid() {
  return userStore.userInfo?.id ?? 'anonymous';
}

/* ============ 限时秒杀（与首页「特色商品」同步展示） ============ */

const { now: seckillNow, start: startSeckillTicker } = useSeckillTicker();
const seckillMap = computed(() => new Map(seckills.value.map((s) => [s.productId, s])));

/** 该商品是否正在秒杀（卡片上换价 + 角标） */
function seckillOf(productId: number): Seckill | undefined {
  return seckillMap.value.get(productId);
}

function seckillPriceOf(productId: number): number {
  return seckillMap.value.get(productId)?.seckillPrice ?? 0;
}

function countdownOf(s: Seckill): string {
  return formatSeckillCountdown(s, seckillNow.value);
}

async function loadSeckills() {
  try {
    seckills.value = await fetchActiveSeckills();
    if (seckills.value.length > 0) startSeckillTicker();
  } catch {
    // 秒杀接口异常不影响商品列表
    seckills.value = [];
  }
}

async function load() {
  loading.value = true;
  showLoadingToast({ message: '加载中...', forbidClick: true, duration: 0 });
  try {
    const cat = activeCat.value === '全部' ? undefined : activeCat.value;
    list.value = await fetchHomeProducts(cat);
    // 首次全量加载时，用数据里出现的分类补充筛选条
    if (!cat) {
      const cats = [...new Set(list.value.map((p) => p.category).filter((c): c is string => !!c))];
      categories.value = ['全部', ...cats];
    }
  } catch (err) {
    showToast((err as Error).message || '商品加载失败');
  } finally {
    closeToast();
    loading.value = false;
  }
}

function goDetail(id: number) {
  const p = list.value.find((x) => x.id === id);
  trackClick(String(id), 'product', {
    category: p?.category,
    page: 'list',
    from: 'product-card',
  });
  router.push(`/shop/${id}`);
}

function onShare(p: HomeProduct) {
  const url = `${window.location.origin}/shop/${p.id}`;
  if (navigator.share) {
    navigator.share({ title: p.name, url }).catch(() => {});
  } else {
    navigator.clipboard.writeText(url).catch(() => {});
  }
  trackShare(String(p.id), 'product', {
    category: p.category,
    page: 'list',
  });
}

async function onLike(p: HomeProduct) {
  const key = `like-${p.id}`;
  if (pending.value.has(key)) return;
  pending.value.add(key);
  try {
    const res = await toggleProductLike(p.id, uid());
    p.like_count = res.likeCount;
    if (res.liked) likedIds.value.add(p.id);
    else likedIds.value.delete(p.id);
    trackLike(String(p.id), 'product', {
      category: p.category,
      page: 'list',
      liked: res.liked,
    });
  } catch (err) {
    showToast((err as Error).message || '操作失败');
  } finally {
    pending.value.delete(key);
  }
}

async function onFavorite(p: HomeProduct) {
  const key = `favorite-${p.id}`;
  if (pending.value.has(key)) return;
  pending.value.add(key);
  try {
    const res = await toggleProductFavorite(p.id, uid());
    p.favorite_count = res.favoriteCount;
    if (res.favorited) favIds.value.add(p.id);
    else favIds.value.delete(p.id);
    trackFavorite(String(p.id), 'product', {
      category: p.category,
      page: 'list',
      favorited: res.favorited,
    });
  } catch (err) {
    showToast((err as Error).message || '操作失败');
  } finally {
    pending.value.delete(key);
  }
}

onMounted(() => {
  pageStartAt.value = Date.now();
  load();
  void loadSeckills();
});

onBeforeUnmount(() => {
  if (suggestTimer) clearTimeout(suggestTimer);
  const durationSec = (Date.now() - pageStartAt.value) / 1000;
  trackDwell('shop-list', 'page', durationSec, {
    page: 'list',
    category: activeCat.value,
  });
});
</script>

<template>
  <div class="product-list-page">
    <header class="page-head">
      <button class="back-btn" type="button" aria-label="返回" @click="goBack">
        <van-icon name="arrow-left" />
      </button>
      <div>
        <p class="page-kicker">WEST LAKE SHOP</p>
        <h1>特色商品</h1>
        <p class="page-sub">西湖文创、纪念好物与在地风味</p>
      </div>
    </header>

    <!-- 搜索入口（Vant 默认样式） -->
    <div class="search-wrap">
      <van-search
        v-model="keyword"
        placeholder="搜索商品，如 明信片 / 茶糕"
        @search="doSearch"
        @clear="resetSearch"
      />
      <ul v-if="suggestions.length" class="suggest-list">
        <li v-for="item in suggestions" :key="item" type="button" @click="pickSuggest(item)">
          <van-icon name="search" />{{ item }}
        </li>
      </ul>
    </div>

    <!-- 顶部分类筛选 -->
    <div class="cat-bar">
      <button
        v-for="c in categories"
        :key="c"
        :class="['cat-chip', { 'cat-chip--active': c === activeCat }]"
        type="button"
        @click="selectCategory(c)"
      >{{ c }}</button>
    </div>

    <!-- 限时秒杀：与首页「特色商品」同步，搜索态下隐藏避免干扰检索结果 -->
    <!-- 多场秒杀在一条内轮播，商品网格里秒杀商品统一置顶 -->
    <van-swipe
      v-if="!searchResult && seckills.length"
      class="seckill-swipe"
      :autoplay="seckills.length > 1 ? 4000 : 0"
      :show-indicators="seckills.length > 1"
      indicator-color="#fff"
    >
      <van-swipe-item v-for="s in seckills" :key="`sk-${s.id}`">
        <div class="seckill-banner" @click="goDetail(s.productId)">
          <div class="seckill-banner__head">
            <span class="seckill-banner__tag">限时秒杀</span>
            <span class="seckill-banner__countdown">
              {{ s.state === 'upcoming' ? `${countdownOf(s)} 后开抢` : `距结束 ${countdownOf(s)}` }}
            </span>
          </div>
          <div class="seckill-banner__body">
            <div class="seckill-banner__img">
              <img
                v-if="s.imageUrl"
                :src="s.imageUrl"
                :alt="s.productName"
                loading="lazy"
                decoding="async"
              />
              <span v-else>🎁</span>
            </div>
            <div class="seckill-banner__info">
              <div class="seckill-banner__name">{{ s.productName }}</div>
              <div class="seckill-banner__price">
                <span class="seckill-banner__now">¥{{ s.seckillPrice.toFixed(2) }}</span>
                <span class="seckill-banner__origin">¥{{ s.originalPrice.toFixed(2) }}</span>
                <span v-if="s.discountText" class="seckill-banner__discount">{{ s.discountText }}</span>
              </div>
              <div class="seckill-banner__meta">
                <span>每人限购 {{ s.limitPerUser }} 件</span>
                <span v-if="s.remaining !== null">仅剩 {{ s.remaining }} 件</span>
                <span v-else>名额不限</span>
              </div>
            </div>
          </div>
        </div>
      </van-swipe-item>
    </van-swipe>

    <!-- 搜索态提示 -->
    <p v-if="searchLoading" class="search-meta">搜索中…</p>
    <p v-else-if="searchResult" class="search-meta">{{ searchTip }}</p>

    <!-- 商品网格 -->
    <div v-if="!searchLoading && displayRows.length" class="product-grid">
      <div
        v-for="row in displayRows"
        :key="row.product.id"
        class="product-card"
        @click="goDetail(row.product.id)"
      >
        <div class="product-card__img">
          <span v-if="seckillOf(row.product.id)" class="seckill-badge">秒杀</span>
          <img v-if="row.product.image_url" :src="row.product.image_url" :alt="row.product.name" loading="lazy" />
          <div v-else>🎁</div>
        </div>
        <div class="product-card__body">
          <div
            v-if="row.highlight?.title"
            class="product-card__name"
            v-html="safeHighlight(row.highlight?.title)"
          ></div>
          <div v-else class="product-card__name">{{ row.product.name }}</div>
          <div class="product-card__meta">
            <span class="product-card__cat" v-if="row.product.category">{{ row.product.category }}</span>
            <span class="product-card__stock">库存 {{ row.product.stock }}</span>
          </div>
          <div
            v-if="row.highlight && !row.highlight.title && matchedFragment(row.highlight)"
            class="product-card__meta"
            v-html="'匹配片段：' + safeHighlight(matchedFragment(row.highlight))"
          ></div>
          <div class="product-card__bottom">
            <span v-if="seckillOf(row.product.id)" class="product-card__price">
              ¥{{ seckillPriceOf(row.product.id).toFixed(2) }}
              <span class="product-card__price-origin">¥{{ Number(row.product.price).toFixed(2) }}</span>
            </span>
            <span v-else class="product-card__price">¥{{ Number(row.product.price).toFixed(2) }}</span>
          </div>
          <!-- 互动按钮区：点赞/收藏已接持久化接口，分享预留 -->
          <div class="product-card__actions" @click.stop>
            <button
              class="act-btn"
              :class="{ 'act-btn--active': likedIds.has(row.product.id) }"
              type="button"
              @click="onLike(row.product)"
            >
              <van-icon :name="likedIds.has(row.product.id) ? 'good-job' : 'good-job-o'" />
              <span>{{ row.product.like_count ?? 0 }}</span>
            </button>
            <button
              class="act-btn"
              :class="{ 'act-btn--active': favIds.has(row.product.id) }"
              type="button"
              @click="onFavorite(row.product)"
            >
              <van-icon :name="favIds.has(row.product.id) ? 'star' : 'star-o'" />
              <span>{{ row.product.favorite_count ?? 0 }}</span>
            </button>
            <button class="act-btn" type="button" @click="onShare(row.product)"><van-icon name="share-o" /><span>分享</span></button>
          </div>
        </div>
      </div>
    </div>
    <van-empty
      v-else-if="!loading && !searchLoading"
      :description="searchResult ? '没有找到相关商品' : '暂无商品'"
    />
  </div>
</template>

<style scoped>
.product-list-page {
  padding: 12px 12px 32px;
  background: var(--color-bg, #F7F6F2);
}

/* 联想下拉：从 van-search 下方展开，搜索框本身保持 Vant 默认样式 */
.search-wrap {
  position: relative;
}

.suggest-list {
  position: absolute;
  top: 46px;
  left: 8px;
  right: 8px;
  z-index: 30;
  margin: 0;
  padding: 4px 0;
  list-style: none;
  background: #fff;
  border-radius: 8px;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.12);
}

.suggest-list li {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 9px 14px;
  color: #323233;
  font-size: 14px;
  cursor: pointer;
}

.suggest-list li:active {
  background: rgba(82, 111, 97, 0.08);
}

.suggest-list .van-icon {
  color: #969799;
  font-size: 14px;
}

.page-head {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  margin-bottom: 14px;
}
.back-btn {
  flex: none;
  width: 32px;
  height: 32px;
  margin-top: 2px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--color-border, #e8e6e1);
  border-radius: 50%;
  background: #fff;
  color: var(--color-text);
  font-size: 16px;
  cursor: pointer;
}
.back-btn:active {
  background: #f3f1ec;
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

/* 搜索态提示行 */
.search-meta {
  margin: 0 0 12px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--color-text-2, #7B827D);
}

.cat-bar {
  display: flex;
  gap: 8px;
  overflow-x: auto;
  padding-bottom: 4px;
  margin-bottom: 12px;
}
.cat-chip {
  flex-shrink: 0;
  padding: 6px 14px;
  border-radius: 999px;
  border: 1px solid var(--color-border, #E8E8E2);
  background: #FFFFFF;
  color: var(--color-text-2, #7B827D);
  font-size: 13px;
  cursor: pointer;
  transition: all 0.15s;
}
.cat-chip--active {
  border-color: var(--color-primary, #526F61);
  background: var(--color-primary, #526F61);
  color: #FFFFFF;
}

.product-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 10px;
}
.product-card {
  background: #FFFFFF;
  border: 1px solid var(--color-border, #E8E8E2);
  border-radius: 8px;
  overflow: hidden;
  cursor: pointer;
}
.product-card__img {
  width: 100%;
  aspect-ratio: 1 / 1;
  background: #F0EFEA;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 40px;
  overflow: hidden;
}
.product-card__img img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.product-card__body {
  padding: 10px;
}
.product-card__name {
  font-size: 14px;
  font-weight: 600;
  color: var(--color-text, #303A35);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  margin-bottom: 6px;
}
/* 后端高亮片段 */
.product-card__name :deep(em),
.product-card__meta :deep(em) {
  font-style: normal;
  color: #c2410c;
  background: #fff4e6;
  border-radius: 2px;
  padding: 0 2px;
}
.product-card__bottom {
  display: flex;
  justify-content: space-between;
  align-items: center;
}
.product-card__price {
  font-size: 16px;
  font-weight: 700;
  color: var(--color-danger, #C45F55);
}

/* ============ 限时秒杀（与首页同步） ============ */
.seckill-banner {
  margin-bottom: 0;
  border-radius: var(--radius-md, 10px);
  overflow: hidden;
  background: linear-gradient(135deg, #A8453D 0%, #C96A5E 100%);
  color: #fff;
  cursor: pointer;
}

/* 多场秒杀轮播容器：整体一行，切换活动而不堆叠 */
.seckill-swipe {
  margin-bottom: 12px;
  border-radius: var(--radius-md, 10px);
  overflow: hidden;
}

.seckill-banner__head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 10px 14px 0;
}

.seckill-banner__tag {
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 1px;
  background: rgba(255, 255, 255, 0.2);
  padding: 2px 8px;
  border-radius: 10px;
}

.seckill-banner__countdown {
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.seckill-banner__body {
  display: flex;
  gap: 12px;
  padding: 10px 14px 14px;
  align-items: center;
}

.seckill-banner__img {
  width: 84px;
  height: 84px;
  flex-shrink: 0;
  border-radius: 8px;
  overflow: hidden;
  background: rgba(255, 255, 255, 0.16);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 32px;
}

.seckill-banner__img img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.seckill-banner__info {
  flex: 1;
  min-width: 0;
}

.seckill-banner__name {
  font-size: 14px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.seckill-banner__price {
  display: flex;
  align-items: baseline;
  gap: 8px;
  margin-top: 6px;
}

.seckill-banner__now {
  font-size: 19px;
  font-weight: 700;
}

.seckill-banner__origin {
  font-size: 12px;
  text-decoration: line-through;
  opacity: 0.75;
}

.seckill-banner__discount {
  font-size: 11px;
  font-weight: 600;
  color: #A8453D;
  background: #fff;
  border-radius: 8px;
  padding: 1px 6px;
}

.seckill-banner__meta {
  display: flex;
  gap: 10px;
  margin-top: 6px;
  font-size: 11px;
  opacity: 0.9;
}

.product-card__img {
  position: relative;
}

.seckill-badge {
  position: absolute;
  top: 6px;
  left: 6px;
  z-index: 1;
  padding: 1px 6px;
  border-radius: 8px;
  background: #A8453D;
  color: #fff;
  font-size: 10px;
  line-height: 16px;
}

.product-card__price-origin {
  margin-left: 4px;
  font-size: 12px;
  font-weight: 400;
  color: #999;
  text-decoration: line-through;
}
.product-card__meta {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 6px;
}
.product-card__cat {
  font-size: 11px;
  padding: 1px 6px;
  border-radius: 4px;
  background: rgba(82, 111, 97, 0.1);
  color: var(--color-primary, #526F61);
}
.product-card__stock {
  font-size: 11px;
  color: var(--color-text-2, #7B827D);
}
/* 互动按钮区（预留，埋点由成员B接入） */
.product-card__actions {
  display: flex;
  justify-content: space-between;
  gap: 4px;
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px dashed var(--color-border, #E8E8E2);
}
.act-btn {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 2px;
  padding: 4px 0;
  background: transparent;
  border: none;
  color: var(--color-text-2, #7B827D);
  font-size: 12px;
  cursor: pointer;
}
.act-btn--active {
  color: var(--color-danger, #C45F55);
}
.act-btn--active span {
  font-weight: 600;
}

@media (min-width: 960px) {
  .product-list-page {
    padding: 0 0 32px;
  }
  .page-head h1 {
    font-size: 28px;
  }
  .product-grid {
    grid-template-columns: repeat(4, 1fr);
    gap: 16px;
  }
  .product-card {
    border-radius: var(--radius-md);
  }
  .product-card__body {
    padding: 14px;
  }
}

@media (min-width: 640px) and (max-width: 959.98px) {
  .product-grid {
    grid-template-columns: repeat(3, 1fr);
  }
}
</style>
