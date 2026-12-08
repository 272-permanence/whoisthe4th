<script setup lang="ts">
/**
 * @file 商品列表页（成员C 用户端）
 * @description 与首页「特色商品」同源（/api/v1/home/products），保证两处内容一致；
 *              分类筛选由商品数据动态生成
 * @date 2026-12-01
 */
import { ref, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { showLoadingToast, closeToast, showToast } from 'vant';
import {
  fetchHomeProducts,
  toggleProductLike,
  toggleProductFavorite,
  type HomeProduct,
} from '../../api/home';
import { useUserStore } from '../../stores/user';
import ModuleSearch from '../../components/ModuleSearch.vue';

const router = useRouter();
const userStore = useUserStore();
const list = ref<HomeProduct[]>([]);
const loading = ref(true);
const categories = ref<string[]>(['全部']);
const activeCat = ref('全部');
const likedIds = ref<Set<number>>(new Set());
const favIds = ref<Set<number>>(new Set());
const pending = ref<Set<string>>(new Set());

function uid() {
  return userStore.userInfo?.id ?? 'anonymous';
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
  router.push(`/shop/${id}`);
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
  } catch (err) {
    showToast((err as Error).message || '操作失败');
  } finally {
    pending.value.delete(key);
  }
}

onMounted(load);
</script>

<template>
  <div class="product-list-page">
    <header class="page-head">
      <div>
        <p class="page-kicker">WEST LAKE SHOP</p>
        <h1>特色商品</h1>
        <p class="page-sub">西湖文创、纪念好物与在地风味</p>
      </div>
    </header>

    <!-- 模块搜索（ES：全文 / 语义 / 纠错） -->
    <ModuleSearch kind="product" placeholder="搜索商品，如 冰箱贴 / 通票" />

    <!-- 顶部分类筛选 -->
    <div class="cat-bar">
      <button
        v-for="c in categories"
        :key="c"
        :class="['cat-chip', { 'cat-chip--active': c === activeCat }]"
        type="button"
        @click="activeCat = c; load()"
      >{{ c }}</button>
    </div>

    <!-- 商品网格 -->
    <div v-if="list.length" class="product-grid">
      <div
        v-for="p in list"
        :key="p.id"
        class="product-card"
        @click="goDetail(p.id)"
      >
        <div class="product-card__img">
          <img v-if="p.image_url" :src="p.image_url" :alt="p.name" loading="lazy" />
          <div v-else>🎁</div>
        </div>
        <div class="product-card__body">
          <div class="product-card__name">{{ p.name }}</div>
          <div class="product-card__meta">
            <span class="product-card__cat" v-if="p.category">{{ p.category }}</span>
            <span class="product-card__stock">库存 {{ p.stock }}</span>
          </div>
          <div class="product-card__bottom">
            <span class="product-card__price">¥{{ Number(p.price).toFixed(2) }}</span>
          </div>
          <!-- 互动按钮区：点赞/收藏已接持久化接口，分享预留 -->
          <div class="product-card__actions" @click.stop>
            <button
              class="act-btn"
              :class="{ 'act-btn--active': likedIds.has(p.id) }"
              type="button"
              @click="onLike(p)"
            >
              <van-icon :name="likedIds.has(p.id) ? 'good-job' : 'good-job-o'" />
              <span>{{ p.like_count ?? 0 }}</span>
            </button>
            <button
              class="act-btn"
              :class="{ 'act-btn--active': favIds.has(p.id) }"
              type="button"
              @click="onFavorite(p)"
            >
              <van-icon :name="favIds.has(p.id) ? 'star' : 'star-o'" />
              <span>{{ p.favorite_count ?? 0 }}</span>
            </button>
            <button class="act-btn" type="button"><van-icon name="share-o" /><span>分享</span></button>
          </div>
        </div>
      </div>
    </div>
    <van-empty v-else-if="!loading" description="暂无商品" />
  </div>
</template>

<style scoped>
.product-list-page {
  padding: 12px 12px 32px;
  background: var(--color-bg, #F7F6F2);
}

.page-head {
  margin-bottom: 14px;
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
