<script setup lang="ts">
/**
 * @file 商品详情页（成员C 用户端）
 * @description 与商城列表/首页同源（/api/v1/home/products/:id），展示名称/价格/库存/描述/图片
 * @date 2026-12-01
 */
import { ref, computed, onMounted, onBeforeUnmount } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { showToast, showLoadingToast, closeToast } from 'vant';
import {
  fetchHomeProductDetail,
  toggleProductLike,
  toggleProductFavorite,
  type HomeProduct,
  type HomeSeckill,
} from '../../api/home';
import { useSeckillCountdown } from '../../composables/useSeckillCountdown';
import { useUserStore } from '../../stores/user';
import { trackClick, trackLike, trackFavorite, trackShare, trackDwell } from '../../utils/track';

const route = useRoute();
const router = useRouter();
const userStore = useUserStore();
const product = ref<HomeProduct | null>(null);
const loading = ref(true);
const liked = ref(false);
const favorited = ref(false);
const likePending = ref(false);
const favPending = ref(false);
const pageStartAt = ref(Date.now());

/** 该商品生效中的秒杀（详情接口返回） */
const seckill = computed<HomeSeckill | null>(() => product.value?.seckill ?? null);
const { countdown: seckillCountdown, start: startSeckillCountdown } = useSeckillCountdown(seckill);
/** 只有进行中的活动才按秒杀价售卖 */
const seckillActive = computed(() => seckill.value?.state === 'ongoing');
/** 实际单价：秒杀进行中用秒杀价 */
const unitPrice = computed(() =>
  seckillActive.value && seckill.value ? seckill.value.seckillPrice : Number(product.value?.price ?? 0)
);

function uid() {
  return userStore.userInfo?.id ?? 'anonymous';
}

async function load() {
  showLoadingToast({ message: '加载中...', forbidClick: true, duration: 0 });
  try {
    const id = Number(route.params.id);
    product.value = await fetchHomeProductDetail(id, uid());
    liked.value = !!product.value.liked;
    favorited.value = !!product.value.favorited;
    if (seckill.value) startSeckillCountdown();
  } catch (err) {
    showToast((err as Error).message || '商品加载失败');
  } finally {
    closeToast();
    loading.value = false;
  }
}

async function onLike() {
  if (!product.value || likePending.value) return;
  likePending.value = true;
  try {
    const res = await toggleProductLike(product.value.id, uid());
    liked.value = res.liked;
    product.value.like_count = res.likeCount;
    trackLike(String(product.value.id), 'product', {
      category: product.value.category,
      page: 'detail',
      liked: res.liked,
    });
  } catch (err) {
    showToast((err as Error).message || '操作失败');
  } finally {
    likePending.value = false;
  }
}

async function onFavorite() {
  if (!product.value || favPending.value) return;
  favPending.value = true;
  try {
    const res = await toggleProductFavorite(product.value.id, uid());
    favorited.value = res.favorited;
    product.value.favorite_count = res.favoriteCount;
    trackFavorite(String(product.value.id), 'product', {
      category: product.value.category,
      page: 'detail',
      favorited: res.favorited,
    });
  } catch (err) {
    showToast((err as Error).message || '操作失败');
  } finally {
    favPending.value = false;
  }
}

function goCheckout() {
  if (!product.value) return;
  trackClick(String(product.value.id), 'product', {
    category: product.value.category,
    page: 'detail',
    from: 'buy-btn',
  });
  router.push(`/checkout/${product.value.id}`);
}

/** 分享：优先系统分享面板，不支持时复制商品链接 */
async function onShare() {
  if (!product.value) return;
  trackShare(String(product.value.id), 'product', {
    category: product.value.category,
    page: 'detail',
  });
  const url = `${window.location.origin}/shop/${product.value.id}`;
  const shareData = {
    title: product.value.name,
    text: `${product.value.name} · ¥${Number(product.value.price).toFixed(2)} | 景区文创商城`,
    url,
  };
  if (navigator.share) {
    try {
      await navigator.share(shareData);
      return;
    } catch (err) {
      // 用户取消系统分享面板不算失败
      if ((err as DOMException)?.name === 'AbortError') return;
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    showToast('链接已复制，快分享给朋友吧');
  } catch {
    showToast(`复制失败，请手动复制：${url}`);
  }
}

function goBack() {
  if (product.value) {
    trackClick(String(product.value.id), 'product', {
      category: product.value.category,
      page: 'detail',
      from: 'back-btn',
    });
  }
  if (window.history.length > 1) router.back();
  else router.replace('/products');
}

onMounted(() => {
  pageStartAt.value = Date.now();
  load();
});

onBeforeUnmount(() => {
  const durationSec = (Date.now() - pageStartAt.value) / 1000;
  const pid = product.value?.id ?? route.params.id ?? 'unknown';
  const cat = product.value?.category;
  trackDwell(String(pid), 'product', durationSec, {
    page: 'detail',
    category: cat,
  });
});
</script>

<template>
  <div class="product-detail" v-if="product?.name">
    <!-- 返回按钮 -->
    <button class="back-btn" type="button" @click="goBack">
      <van-icon name="arrow-left" /> 返回
    </button>

    <!-- 商品图 -->
    <div class="product-image">
      <img
        v-if="product.image_url"
        :src="product.image_url"
        :alt="product.name"
        loading="lazy"
      />
      <div v-else class="product-image__placeholder">🎁</div>
    </div>

    <!-- 商品信息 -->
    <div class="product-info">
      <h1 class="product-name">{{ product.name }}</h1>
      <div class="product-meta">
        <van-tag v-if="product.category" type="primary" plain size="medium">{{ product.category }}</van-tag>
        <span class="product-stock" v-if="product.stock !== undefined">库存 {{ product.stock }}</span>
      </div>
      <p class="product-desc" v-if="product.description">{{ product.description }}</p>
    </div>

    <!-- 价格：秒杀进行中展示秒杀价 + 划线原价 + 倒计时 -->
    <div class="product-price-row">
      <div v-if="seckillActive && seckill" class="seckill-price">
        <div class="seckill-price__main">
          <span class="seckill-price__now">¥{{ unitPrice.toFixed(2) }}</span>
          <span class="seckill-price__origin">¥{{ Number(product.price).toFixed(2) }}</span>
          <span v-if="seckill.discountText" class="seckill-price__discount">{{ seckill.discountText }}</span>
        </div>
        <div class="seckill-price__meta">
          <span class="seckill-tag">限时秒杀</span>
          <span>距结束 {{ seckillCountdown }}</span>
          <span>每人限购 {{ seckill.limitPerUser }} 件</span>
          <span v-if="seckill.remaining !== null">仅剩 {{ seckill.remaining }} 件</span>
        </div>
      </div>
      <div v-else class="product-price">¥{{ Number(product.price).toFixed(2) }}</div>
    </div>

    <!-- 底部操作栏：点赞 / 收藏（持久化到后端，去重可取消） / 分享（预留） -->
    <footer class="product-footer">
      <button
        class="footer-btn"
        :class="{ 'footer-btn--active': liked }"
        type="button"
        :disabled="likePending"
        @click="onLike"
      >
        <van-icon :name="liked ? 'good-job' : 'good-job-o'" />
        <span>{{ product.like_count ?? 0 }}</span>
        <small>点赞</small>
      </button>

      <button
        class="footer-btn"
        :class="{ 'footer-btn--active': favorited }"
        type="button"
        :disabled="favPending"
        @click="onFavorite"
      >
        <van-icon :name="favorited ? 'star' : 'star-o'" />
        <span>{{ product.favorite_count ?? 0 }}</span>
        <small>收藏</small>
      </button>

      <button class="footer-btn" type="button" @click="onShare">
        <van-icon name="share-o" />
        <small>分享</small>
      </button>

      <div class="footer-buy">
        <van-button
          type="primary"
          block
          :disabled="!product.stock || product.stock <= 0"
          @click="goCheckout"
        >
          {{ product.stock && product.stock > 0 ? '立即购买' : '已售罄' }}
        </van-button>
      </div>
    </footer>
  </div>
</template>

<style scoped>
.product-detail {
  padding-bottom: 80px;
  min-height: 100vh;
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

.product-image {
  width: 100%;
  aspect-ratio: 1 / 1;
  background: #F0EFEA;
  overflow: hidden;
}
.product-image img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.product-image__placeholder {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 80px;
}

.product-info {
  padding: 16px;
}
.product-name {
  margin: 0 0 8px;
  font-size: 20px;
  font-weight: 700;
  color: var(--color-text, #303A35);
}
.product-meta {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 10px;
}
.product-stock {
  font-size: 13px;
  color: var(--color-text-2, #7B827D);
}
.product-desc {
  font-size: 14px;
  line-height: 1.6;
  color: var(--color-text-2, #7B827D);
  margin: 0;
  white-space: pre-wrap;
}

.product-price-row {
  padding: 0 16px 12px;
}
.product-price {
  font-size: 24px;
  font-weight: 700;
  color: var(--color-danger, #C45F55);
}

/* 秒杀价：秒杀价 + 划线原价 + 折扣 + 限购/倒计时 */
.seckill-price__main {
  display: flex;
  align-items: baseline;
  gap: 10px;
}

.seckill-price__now {
  font-size: 26px;
  font-weight: 700;
  color: var(--color-danger, #C45F55);
}

.seckill-price__origin {
  font-size: 14px;
  color: #999;
  text-decoration: line-through;
}

.seckill-price__discount {
  padding: 1px 8px;
  border-radius: 8px;
  background: #A8453D;
  color: #fff;
  font-size: 12px;
  font-weight: 600;
}

.seckill-price__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  margin-top: 8px;
  font-size: 12px;
  color: var(--color-text-2, #7B827D);
}

.seckill-tag {
  padding: 1px 8px;
  border-radius: 8px;
  background: rgba(168, 69, 61, 0.12);
  color: #A8453D;
  font-weight: 600;
}

/* 底部操作栏 */
.product-footer {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 10;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 16px calc(10px + env(safe-area-inset-bottom));
  background: #FFFFFF;
  border-top: 1px solid var(--color-border, #E8E8E2);
}
.footer-btn {
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  min-width: 56px;
  padding: 6px 8px;
  background: transparent;
  border: none;
  color: var(--color-text-2, #7B827D);
  font-size: 18px;
  cursor: pointer;
  transition: color 0.2s;
}
.footer-btn span {
  font-size: 12px;
  font-weight: 600;
}
.footer-btn small {
  font-size: 10px;
}
.footer-btn--active {
  color: var(--color-primary, #526F61);
}
.footer-btn:disabled {
  opacity: 0.55;
  cursor: default;
}
.footer-buy {
  flex: 1;
}

/* ============ 桌面：图片左、信息右 ============ */
@media (min-width: 960px) {
  .product-detail {
    display: grid;
    grid-template-columns: 460px minmax(0, 1fr);
    grid-template-areas:
      'back back'
      'image info'
      'image price'
      'image footer';
    grid-template-rows: auto auto auto 1fr;
    column-gap: 36px;
    align-items: start;
    max-width: 1000px;
    margin: 0 auto;
    padding: 0 0 24px;
    min-height: 0;
    background: transparent;
  }

  .back-btn {
    grid-area: back;
    position: static;
    padding: 4px 0 16px;
  }

  .product-image {
    grid-area: image;
    border-radius: var(--radius-md);
    border: 1px solid var(--color-border);
  }

  .product-info {
    grid-area: info;
    padding: 0;
  }
  .product-name {
    font-size: 26px;
  }

  .product-price-row {
    grid-area: price;
    padding: 16px 0 0;
  }

  .product-footer {
    grid-area: footer;
    position: static;
    margin-top: 24px;
    padding: 14px 16px;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-md);
  }
}
</style>
