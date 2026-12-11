<script setup lang="ts">
/**
 * @file 我的收藏页（成员D）
 * @author 第八组（成员D）
 * @date 2026-12-01
 * @description 展示当前用户/游客收藏的商品，可点进详情或就地取消收藏。
 */
import { onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { showToast } from 'vant';
import {
  fetchFavoriteProducts,
  toggleProductFavorite,
  type HomeProduct,
} from '../../api/home';
import { useUserStore } from '../../stores/user';

const router = useRouter();

/** 有历史才后退，否则回我的页面 */
function goBack(): void {
  if (window.history.length > 1) router.back();
  else router.replace('/profile');
}
const userStore = useUserStore();
const favorites = ref<HomeProduct[]>([]);
const loading = ref(true);
const pendingId = ref<number | null>(null);

function uid() {
  return userStore.userInfo?.id ?? 'anonymous';
}

async function load() {
  loading.value = true;
  try {
    favorites.value = await fetchFavoriteProducts(uid());
  } catch (err) {
    showToast((err as Error).message || '收藏加载失败');
  } finally {
    loading.value = false;
  }
}

/** 就地取消收藏（再点一次星标恢复关注前先移除列表项） */
async function removeFavorite(item: HomeProduct) {
  if (pendingId.value !== null) return;
  pendingId.value = item.id;
  try {
    const res = await toggleProductFavorite(item.id, uid());
    if (!res.favorited) {
      favorites.value = favorites.value.filter((f) => f.id !== item.id);
      showToast('已取消收藏');
    }
  } catch (err) {
    showToast((err as Error).message || '操作失败');
  } finally {
    pendingId.value = null;
  }
}

onMounted(load);
</script>

<template>
  <div class="fav-page">
    <button class="back-btn" type="button" @click="goBack">
      <van-icon name="arrow-left" /> 返回
    </button>

    <div v-if="favorites.length" class="fav-list">
      <article
        v-for="p in favorites"
        :key="p.id"
        class="fav-card"
        @click="router.push(`/shop/${p.id}`)"
      >
        <div class="fav-thumb">
          <img v-if="p.image_url" :src="p.image_url" :alt="p.name" loading="lazy" />
          <span v-else>🎁</span>
        </div>
        <div class="fav-info">
          <div class="fav-name">{{ p.name }}</div>
          <div class="fav-meta" v-if="p.category">{{ p.category }}</div>
          <div class="fav-price">¥{{ Number(p.price).toFixed(2) }}</div>
        </div>
        <button
          class="fav-star"
          type="button"
          :disabled="pendingId === p.id"
          title="取消收藏"
          @click.stop="removeFavorite(p)"
        >
          <van-icon name="star" />
        </button>
      </article>
    </div>

    <van-empty v-else-if="!loading" description="还没有收藏，去商城逛逛吧">
      <van-button round type="primary" class="empty-btn" @click="router.push('/shop')">去逛商城</van-button>
    </van-empty>

    <p v-else class="empty-hint">收藏加载中...</p>
  </div>
</template>

<style scoped>
.fav-page {
  min-height: 100vh;
  padding-bottom: 24px;
  background: var(--color-bg, #F7F6F2);
}

.back-btn {
  position: sticky;
  top: 0;
  z-index: 5;
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 12px 16px;
  width: fit-content;
  background: transparent;
  border: none;
  color: var(--color-primary, #526F61);
  font-size: 14px;
  cursor: pointer;
}

.fav-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 0 16px;
}

.fav-card {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 14px;
  background: var(--color-surface, #FFFFFF);
  border: 1px solid var(--color-border, #E8E8E2);
  border-radius: var(--radius-md, 12px);
  cursor: pointer;
  transition: border-color 0.15s;
}
.fav-card:hover {
  border-color: var(--color-primary, #526F61);
}

.fav-thumb {
  flex-shrink: 0;
  width: 64px;
  height: 64px;
  border-radius: 8px;
  overflow: hidden;
  background: #F0EFEA;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 28px;
}
.fav-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.fav-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.fav-name {
  font-size: 14px;
  font-weight: 600;
  color: var(--color-text, #303A35);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.fav-meta {
  font-size: 11px;
  color: var(--color-text-2, #7B827D);
}
.fav-price {
  font-size: 15px;
  font-weight: 700;
  color: var(--color-danger, #C45F55);
  font-variant-numeric: tabular-nums;
}

.fav-star {
  flex-shrink: 0;
  width: 40px;
  height: 40px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: transparent;
  border: none;
  color: #C28C43;
  font-size: 20px;
  cursor: pointer;
}
.fav-star:disabled {
  opacity: 0.5;
  cursor: default;
}

.empty-hint {
  padding: 60px 0;
  text-align: center;
  font-size: 13px;
  color: var(--color-text-3, #A6ADA8);
}
.empty-btn {
  width: 160px;
}

@media (min-width: 960px) {
  .fav-page {
    max-width: 720px;
    margin: 0 auto;
  }
}
</style>
