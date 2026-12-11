<script setup lang="ts">
/**
 * @file 移动端首页（成员D · 扩展：Banner 有图用图 + 商品接 MySQL + 快捷入口导航/商品）
 * @author 第八组（成员D）
 * @date 2026-11-25（2026-12-01 双端视觉改版）
 */
import { ref, computed, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { showToast } from 'vant';
import {
  takePrefetchedHome,
  takePrefetchedHomeProducts,
  type HomeResponse,
  type HomeProduct,
} from '../../api/home';
import { listPublishedContent, type ContentItem } from '../../api/content';

const router = useRouter();

const loading = ref(true);
/** 景区公告（内容管理后台维护，游客端首页直接可见） */
const announcements = ref<ContentItem[]>([]);
const banners = ref<HomeResponse['banners']>([]);
const quickEntries = ref<HomeResponse['quickEntries']>([]);
const hotPois = ref<HomeResponse['hotPois']>([]);
const recommendedRoutes = ref<HomeResponse['recommendedRoutes']>([]);
// 商品推荐：与 /shop 列表同一数据源（/api/v1/home/products），保证两处内容一致
const hotProducts = ref<HomeProduct[]>([]);
const stats = ref<HomeResponse['stats']>({
  totalInteractions: 0,
  todayInteractions: 0,
  positiveRate: 0,
});

/** 快捷入口保留核心去向（3 列网格 6 个正好两行） */
const QUICK_KEEP = ['/interaction', '/pois', '/routes', '/navigate', '/lost-found', '/products'];
const quickLinks = computed(() => quickEntries.value.filter((q) => QUICK_KEEP.includes(q.path)));

async function loadHome() {
  try {
    // 并行拉：home 聚合 + 商品列表（与商城同源）；优先复用 bootstrap 阶段的预取结果
    const [homeData, products] = await Promise.allSettled([
      takePrefetchedHome().then((d) => {
        banners.value = d.banners ?? [];
        quickEntries.value = d.quickEntries ?? [];
        hotPois.value = d.hotPois ?? [];
        recommendedRoutes.value = d.recommendedRoutes ?? [];
        stats.value = d.stats ?? stats.value;
      }),
      takePrefetchedHomeProducts().then((list) => {
        hotProducts.value = list.slice(0, 4);
      }),
      // 公告接口失败不影响首页其他区块
      listPublishedContent('announcement').then((list) => {
        announcements.value = list.slice(0, 3);
      }).catch(() => []),
    ]);
    // home 整体失败但商品 OK → 静默，用户只看到商品区块
    void homeData; void products;
  } catch (err) {
    showToast((err as Error).message || '首页加载失败');
  } finally {
    loading.value = false;
  }
}

function go(path: string) {
  // 只允许已注册的路由跳转
  const knownPaths = [
    '/home', '/interaction', '/lost-found', '/profile', '/admin/kb',
    '/qa', '/dashboard', '/routes', '/pois', '/navigate', '/products',
  ];
  if (knownPaths.includes(path)) {
    router.push(path);
  } else {
    showToast(`${path} 页面待实现`);
  }
}

function goProduct(id: number) {
  router.push(`/products/${id}`);
}

function categoryLabel(cat: string) {
  const map: Record<string, string> = {
    landmark: '地标',
    attraction: '景点',
    facility: '服务',
    food: '美食',
    other: '其他',
  };
  return map[cat] ?? cat;
}

function themeLabel(theme: string) {
  const map: Record<string, string> = {
    history: '人文历史',
    nature: '自然风光',
    family: '亲子休闲',
    food: '美食漫步',
    general: '综合线路',
  };
  return map[theme] ?? theme;
}

/** 首页商品图使用已压缩的 WebP，避免下载远超展示尺寸的原始图片 */
const PRODUCT_IMAGE_OVERRIDES: Record<string, string> = {
  'https://lf-cdn.trae.com.cn/obj/trae-ai-image/page_image/ce1d4c6cebeee5179de1edb6ddeb40c4.jpeg': '/images/products/scenic-ticket.webp',
};

function productImage(url: string) {
  const override = PRODUCT_IMAGE_OVERRIDES[url];
  if (override) return override;
  return url.startsWith('/images/products/') && url.endsWith('.png')
    ? `${url.slice(0, -4)}.webp`
    : url;
}

function bannerImage(url: string) {
  return url.startsWith('/uploads/home/') && url.endsWith('.jpg')
    ? `${url.slice(0, -4)}.webp`
    : url;
}

/** Banner 底色；图片使用真实 img 标签，便于浏览器提前发现并设置加载优先级 */
function slideStyle(b: HomeResponse['banners'][number]) {
  return { background: b.color || 'linear-gradient(135deg, #3F564B 0%, #6E8A7B 55%, #A9BDB0 100%)' };
}

onMounted(loadHome);
</script>

<template>
  <div class="home-page">
    <!-- Hero：Banner 作背景轮播 + 主文案 + 实时统计 -->
    <section class="home-hero">
      <van-swipe
        v-if="banners.length"
        class="home-hero__bg"
        :autoplay="4000"
        :duration="600"
        show-indicator
      >
        <van-swipe-item v-for="(b, index) in banners" :key="b.id">
          <div class="home-hero__slide" :style="slideStyle(b)">
            <img
              v-if="b.image"
              class="home-hero__image"
              :src="bannerImage(b.image)"
              :alt="b.title || '西湖景区导览'"
              width="960"
              height="548"
              :loading="index === 0 ? 'eager' : 'lazy'"
              :fetchpriority="index === 0 ? 'high' : 'low'"
              decoding="async"
            />
          </div>
        </van-swipe-item>
      </van-swipe>
      <div v-else class="home-hero__slide home-hero__slide--fallback" />
      <div class="home-hero__scrim" />

      <div class="home-hero__content">
        <p class="home-hero__kicker">WEST LAKE · AI DIGITAL GUIDE</p>
        <h1 class="home-hero__title">一步一景，<br />让数字人陪你逛西湖</h1>
        <p class="home-hero__sub">
          语音问答、路线推荐、失物招领、特色商品 —— 一个页面搞定游园所需。
        </p>
        <div class="home-hero__actions">
          <button class="hero-btn hero-btn--solid" type="button" @click="router.push('/interaction')">
            开始 AI 导览
          </button>
        </div>
        <div class="home-hero__stats">
          <div class="hero-stat">
            <strong>{{ stats.totalInteractions }}</strong>
            <span>累计交互</span>
          </div>
          <div class="hero-stat">
            <strong>{{ stats.todayInteractions }}</strong>
            <span>今日人次</span>
          </div>
          <div class="hero-stat">
            <strong>{{ (stats.positiveRate * 100).toFixed(0) }}%</strong>
            <span>好评率</span>
          </div>
        </div>
      </div>
    </section>

    <!-- 景区公告：内容管理后台维护，点击进公告列表 -->
    <section v-if="announcements.length" class="home-notice">
      <van-icon name="volume-o" class="home-notice__icon" />
      <div class="home-notice__body">
        <span class="home-notice__label">景区公告</span>
        <button
          v-for="item in announcements"
          :key="item.id"
          type="button"
          class="home-notice__item"
          @click="router.push('/announcements')"
        >
          {{ item.title }}<span v-if="item.subtitle"> · {{ item.subtitle }}</span>
        </button>
      </div>
      <button class="home-notice__more" type="button" @click="router.push('/announcements')">
        更多 ›
      </button>
    </section>

    <!-- 快捷入口（加载中用同尺寸骨架占位，避免异步数据到达后撑开布局导致 CLS） -->
    <section v-if="loading || quickLinks.length" class="quick-grid">
      <template v-if="loading">
        <span v-for="n in 3" :key="`qsk-${n}`" class="quick-item quick-item--skeleton">
          <span class="quick-item__icon skeleton" />
          <span class="quick-item__label skeleton skeleton-line" />
        </span>
      </template>
      <template v-else>
        <button
          v-for="q in quickLinks"
          :key="q.path"
          type="button"
          class="quick-item"
          @click="go(q.path)"
        >
          <span class="quick-item__icon" :style="{ color: q.color || 'var(--color-primary)' }">
            <van-icon :name="q.icon" />
          </span>
          <span class="quick-item__label">{{ q.label }}</span>
        </button>
      </template>
    </section>

    <!-- 商品推荐 -->
    <section class="home-section">
      <header class="home-section__head">
        <div>
          <h2>特色商品</h2>
          <p>把西湖风物带回家</p>
        </div>
        <button class="section-more" type="button" @click="router.push('/products')">
          全部商品 ›
        </button>
      </header>
      <!-- 加载中渲染与终态同尺寸骨架，避免区块高度跳变 -->
      <div v-if="loading" class="product-grid">
        <div v-for="n in 4" :key="`psk-${n}`" class="product-card">
          <div class="product-img skeleton" />
          <div class="product-body">
            <span class="skeleton skeleton-line" />
            <span class="skeleton skeleton-line" />
          </div>
        </div>
      </div>
      <div v-else-if="hotProducts.length" class="product-grid">
        <div
          v-for="p in hotProducts.slice(0, 4)"
          :key="p.id"
          class="product-card"
          @click="goProduct(p.id)"
        >
          <div class="product-img">
            <img
              v-if="p.image_url"
              :src="productImage(p.image_url)"
              :alt="p.name"
              width="512"
              height="512"
              loading="lazy"
              decoding="async"
              fetchpriority="low"
            />
            <span v-else>🎁</span>
          </div>
          <div class="product-body">
            <div class="product-name">{{ p.name }}</div>
            <div class="product-bottom">
              <div class="product-price">¥{{ Number(p.price).toFixed(2) }}</div>
              <span v-if="p.like_count" class="product-like">❤️ {{ p.like_count }}</span>
            </div>
          </div>
        </div>
      </div>
      <p v-else class="section-empty">暂无商品，稍后再来看看</p>
    </section>

    <!-- 双栏：推荐路线 / 热门景点 -->
    <div class="home-columns">
      <section v-if="recommendedRoutes.length" class="home-section">
        <header class="home-section__head">
          <div>
            <h2>推荐路线</h2>
            <p>精选主题线路，跟着走就行</p>
          </div>
          <button class="section-more" type="button" @click="router.push('/routes')">
            全部攻略 ›
          </button>
        </header>
        <div class="route-list">
          <button
            v-for="(r, idx) in recommendedRoutes.slice(0, 4)"
            :key="r.id"
            type="button"
            class="route-item"
            @click="router.push(`/routes/${r.id}`)"
          >
            <span class="route-item__seq">{{ String(idx + 1).padStart(2, '0') }}</span>
            <span class="route-item__body">
              <span class="route-item__name">{{ r.name }}</span>
              <span class="route-item__meta">{{ themeLabel(r.theme) }} · 约 {{ r.estimated_minutes }} 分钟</span>
            </span>
            <van-icon name="arrow" class="route-item__arrow" />
          </button>
        </div>
      </section>

      <section v-if="hotPois.length" class="home-section">
        <header class="home-section__head">
          <div>
            <h2>热门景点</h2>
            <p>游客打卡最多的西湖地标</p>
          </div>
          <button class="section-more" type="button" @click="router.push('/pois')">
            景点导览 ›
          </button>
        </header>
        <div class="poi-list">
          <button
            v-for="poi in hotPois"
            :key="poi.id"
            type="button"
            class="poi-item"
            @click="router.push(`/pois/${poi.id}`)"
          >
            <span class="poi-item__dot" />
            <span class="poi-item__name">{{ poi.name }}</span>
            <span class="poi-item__cat">{{ categoryLabel(poi.category) }}</span>
            <van-icon name="arrow" class="poi-item__arrow" />
          </button>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.home-page {
  --home-text-muted: #657169;
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 12px 12px 12px;
}

/* ============ Hero ============ */
.home-hero {
  position: relative;
  overflow: hidden;
  border-radius: var(--radius-md);
  min-height: 300px;
  color: #fff;
}

.home-hero__bg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}
.home-hero__bg :deep(.van-swipe__indicators) {
  left: auto;
  right: 20px;
  bottom: 16px;
}
.home-hero__bg :deep(.van-swipe__indicator) {
  background: rgba(255, 255, 255, 0.55);
  opacity: 1;
}
.home-hero__bg :deep(.van-swipe__indicator--active) {
  background: #fff;
}

.home-hero__slide {
  width: 100%;
  height: 100%;
  background-size: cover;
  background-position: center;
}
.home-hero__image {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.home-hero__slide--fallback {
  background:
    radial-gradient(circle at 82% 18%, rgba(255, 255, 255, 0.18) 0%, transparent 42%),
    radial-gradient(circle at 12% 92%, rgba(201, 214, 205, 0.25) 0%, transparent 46%),
    linear-gradient(135deg, #3F564B 0%, #5C7A6B 55%, #8FA898 100%);
}

.home-hero__scrim {
  position: absolute;
  inset: 0;
  background: linear-gradient(90deg, rgba(28, 40, 34, 0.82) 0%, rgba(28, 40, 34, 0.55) 55%, rgba(28, 40, 34, 0.18) 100%);
}

.home-hero__content {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 10px;
  max-width: 560px;
  padding: 36px 28px 28px;
}

.home-hero__kicker {
  margin: 0;
  font-size: 11px;
  letter-spacing: 2.4px;
  color: rgba(255, 255, 255, 0.9);
}

.home-hero__title {
  margin: 0;
  font-family: var(--font-serif);
  font-size: 32px;
  line-height: 1.35;
  font-weight: 600;
}

.home-hero__sub {
  margin: 0;
  font-size: 14px;
  line-height: 1.7;
  color: rgba(255, 255, 255, 0.92);
}

.home-hero__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin-top: 6px;
}

.hero-btn {
  height: 40px;
  padding: 0 22px;
  border-radius: var(--radius-full);
  border: 1px solid transparent;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  transition: background 0.15s, border-color 0.15s;
}
.hero-btn--solid {
  background: #fff;
  color: var(--color-primary);
}
.hero-btn--solid:hover {
  background: var(--color-primary-soft);
}

.home-hero__stats {
  display: flex;
  gap: 28px;
  margin-top: 14px;
  padding-top: 14px;
  border-top: 1px solid rgba(255, 255, 255, 0.22);
  width: 100%;
}
.hero-stat {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.hero-stat strong {
  font-size: 20px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.hero-stat span {
  font-size: 11px;
  color: rgba(255, 255, 255, 0.88);
}

/* ============ 景区公告 ============ */
.home-notice {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 12px 14px;
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-left: 3px solid var(--color-primary);
  border-radius: var(--radius-md);
}
.home-notice__icon {
  flex-shrink: 0;
  margin-top: 2px;
  color: var(--color-primary);
  font-size: 18px;
}
.home-notice__body {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  flex: 1;
}
.home-notice__label {
  font-size: 11px;
  font-weight: 600;
  color: var(--color-primary);
}
.home-notice__item {
  padding: 0;
  background: none;
  border: none;
  text-align: left;
  font-size: 13px;
  color: var(--color-text);
  cursor: pointer;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.home-notice__item:hover {
  color: var(--color-primary);
}
.home-notice__more {
  flex-shrink: 0;
  padding: 2px 0;
  background: none;
  border: none;
  font-size: 12px;
  color: var(--color-primary);
  cursor: pointer;
}

/* ============ 快捷入口 ============ */
.quick-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 10px;
  padding: 16px 12px;
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
}

.quick-item {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 6px 2px;
  background: transparent;
  border: none;
  cursor: pointer;
  border-radius: var(--radius-sm);
  transition: background 0.15s;
}
.quick-item:hover {
  background: var(--color-bg);
}

.quick-item__icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  border-radius: 50%;
  background: var(--color-primary-soft);
  font-size: 22px;
}

.quick-item__label {
  font-size: 12px;
  line-height: 16px;
  color: var(--color-text);
  white-space: nowrap;
}

/* ============ 区块通用 ============ */
.home-section {
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  padding: 18px;
}

.home-section__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 14px;
}
.home-section__head h2 {
  margin: 0 0 2px;
  font-family: var(--font-serif);
  font-size: 19px;
  font-weight: 600;
  color: var(--color-text);
}
.home-section__head p {
  margin: 0;
  font-size: 12px;
  color: var(--home-text-muted);
}

.section-more {
  flex-shrink: 0;
  padding: 4px 2px;
  background: none;
  border: none;
  font-size: 13px;
  color: var(--color-primary);
  cursor: pointer;
}
.section-more:hover {
  color: var(--color-primary-hover);
}

.section-empty {
  margin: 0;
  padding: 28px 0;
  text-align: center;
  font-size: 13px;
  color: var(--home-text-muted);
}

/* ============ 商品 ============ */
.product-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 12px;
}

.product-card {
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  overflow: hidden;
  cursor: pointer;
  transition: border-color 0.15s;
}
.product-card:hover {
  border-color: var(--color-primary);
}

.product-img {
  width: 100%;
  aspect-ratio: 4 / 3;
  background: #F0EFEA;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 34px;
  overflow: hidden;
}
.product-img img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.product-body {
  padding: 10px 12px 12px;
}
.product-name {
  font-size: 13px;
  font-weight: 600;
  color: var(--color-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.product-bottom {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-top: 6px;
}
.product-price {
  font-size: 15px;
  font-weight: 700;
  color: #A8453D;
}
.product-like {
  font-size: 11px;
  color: var(--home-text-muted);
}

/* ============ 加载骨架（与终态同尺寸，防止 CLS） ============ */
.skeleton {
  position: relative;
  overflow: hidden;
  background: #efeeea;
}
.skeleton::after {
  content: '';
  position: absolute;
  inset: 0;
  background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.72), transparent);
  transform: translateX(-100%);
  animation: skeleton-shimmer 1.4s ease infinite;
  will-change: transform;
  pointer-events: none;
}
@keyframes skeleton-shimmer {
  0% { transform: translateX(-100%); }
  100% { transform: translateX(100%); }
}
@media (prefers-reduced-motion: reduce) {
  .skeleton::after {
    animation: none;
  }
}

.skeleton-line {
  border-radius: 4px;
}

/* 快捷入口骨架：与真实项同结构（44px 圆 + 16px 文字行），行高已在上方固定 */
.quick-item--skeleton {
  pointer-events: none;
}
.quick-item--skeleton .skeleton-line {
  width: 44px;
  height: 16px;
}

/* 商品骨架：名称行 ~18px + 价格行 ~21px，与 product-body 实际排版一致 */
.product-card .product-body .skeleton-line {
  display: block;
  width: 72%;
  height: 18px;
}
.product-card .product-body .skeleton-line + .skeleton-line {
  width: 42%;
  height: 21px;
  margin-top: 6px;
}

/* ============ 双栏区域 ============ */
.home-columns {
  display: grid;
  grid-template-columns: 1fr;
  gap: 16px;
}

.route-list,
.poi-list {
  display: flex;
  flex-direction: column;
}

.route-item,
.poi-item {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  padding: 12px 4px;
  background: none;
  border: none;
  border-top: 1px solid var(--color-border);
  text-align: left;
  cursor: pointer;
  transition: background 0.15s;
}
.route-item:first-child,
.poi-item:first-child {
  border-top: none;
}
.route-item:hover,
.poi-item:hover {
  background: var(--color-bg);
}

.route-item__seq {
  flex-shrink: 0;
  font-family: var(--font-serif);
  font-size: 18px;
  color: var(--home-text-muted);
  font-variant-numeric: tabular-nums;
}

.route-item__body {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  flex: 1;
}
.route-item__name {
  font-size: 14px;
  font-weight: 600;
  color: var(--color-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.route-item__meta {
  font-size: 12px;
  color: var(--home-text-muted);
}
.route-item__arrow,
.poi-item__arrow {
  color: var(--home-text-muted);
  flex-shrink: 0;
}

.poi-item__dot {
  flex-shrink: 0;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--color-primary);
}
.poi-item__name {
  flex: 1;
  font-size: 14px;
  color: var(--color-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.poi-item__cat {
  flex-shrink: 0;
  padding: 2px 10px;
  border-radius: var(--radius-full);
  background: var(--color-primary-soft);
  color: var(--color-primary);
  font-size: 11px;
}

/* ============ 桌面 ============ */
@media (min-width: 960px) {
  .home-page {
    gap: 20px;
    padding: 0;
  }

  .home-hero {
    min-height: 400px;
  }

  .home-hero__content {
    padding: 64px 56px 40px;
    gap: 12px;
  }

  .home-hero__title {
    font-size: 44px;
  }

  .home-hero__sub {
    font-size: 15px;
  }

  .quick-grid {
    grid-template-columns: repeat(3, 1fr);
    padding: 18px 24px;
  }
  .quick-item {
    flex-direction: row;
    justify-content: center;
    gap: 10px;
    padding: 8px;
  }
  .quick-item__label {
    font-size: 13.5px;
  }

  .home-section {
    padding: 24px;
  }

  .product-grid {
    grid-template-columns: repeat(4, 1fr);
  }
  .product-img {
    aspect-ratio: 1 / 1;
  }

  .home-columns {
    grid-template-columns: 1fr 1fr;
  }
}

@media (max-width: 959.98px) {
  .home-hero__title {
    font-size: 26px;
  }
  .home-hero__content {
    padding: 30px 20px 22px;
  }
  .home-hero__stats {
    gap: 20px;
  }
}
</style>
