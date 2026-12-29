<script setup lang="ts">
/**
 * @file 我的订单页（成员D · mock 支付链路）
 * @author 第八组（成员D）
 * @date 2026-12-01
 * @description 展示当前用户/游客的订单，待支付订单可直接进入收银台。
 *
 * ============================== 答辩速记（调用链） ==============================
 * 路由 /orders（「我的」页面入口 ProfilePage → /orders）
 * onMounted → fetchMyOrders()（api/order.ts）→ GET /api/v1/orders
 *   请求头带 Authorization（有登录态）+ X-Client-Id（localStorage 的 pay_client_id 游客标识）
 *   → 后端 routes/order.ts GET '/' → mustGetOwnerKeys/accessibleOwnerKeys 组装归属：
 *       登录用户用 uid；同时兼容同浏览器登录前用 c:<clientId> 下的游客单
 *   → orderStore.listOrdersByOwner(keys) → executeReadMaster（主库）查最近 50 条
 *   → 返回 Order[] → 页面按状态（pending/paid/closed）展示订单卡片。
 * 待支付订单 → 点“去支付”进入 /pay/:orderNo 模拟收银台（MockCashier.vue）。
 * 【易错点】订单归属不是前端传 userId 决定的，而是服务端从 JWT uid + X-Client-Id 推导；
 *   随便改请求参数查不到别人的订单（越权返回 403）。
 */
import { onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { showToast } from 'vant';
import { fetchMyOrders, type Order, type OrderStatus } from '../../api/order';

const router = useRouter();

/** 有历史才后退，否则回我的页面 */
function goBack(): void {
  if (window.history.length > 1) router.back();
  else router.replace('/profile');
}
const orders = ref<Order[]>([]);
const loading = ref(true);

const STATUS_META: Record<OrderStatus, { label: string; type: 'warning' | 'success' | 'default' }> = {
  pending: { label: '待支付', type: 'warning' },
  paid: { label: '已支付', type: 'success' },
  closed: { label: '已关闭', type: 'default' },
};

/** SQLite CURRENT_TIMESTAMP 为 UTC，补 Z 后按本地时区展示 */
function formatTime(raw: string | null): string {
  if (!raw) return '—';
  const iso = raw.includes('T') ? raw : `${raw.replace(' ', 'T')}Z`;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? raw : d.toLocaleString('zh-CN', { hour12: false });
}

async function load() {
  loading.value = true;
  try {
    orders.value = await fetchMyOrders();
  } catch (err) {
    showToast((err as Error).message || '订单加载失败');
  } finally {
    loading.value = false;
  }
}

onMounted(load);
</script>

<template>
  <div class="order-page">
    <button class="back-btn" type="button" @click="goBack">
      <van-icon name="arrow-left" /> 返回
    </button>

    <div v-if="orders.length" class="order-list">
      <article
        v-for="o in orders"
        :key="o.order_no"
        class="order-card"
        @click="router.push(o.status === 'pending' ? `/pay/${o.order_no}` : `/pay-result/${o.order_no}`)"
      >
        <div class="order-head">
          <span class="order-no">{{ o.order_no }}</span>
          <van-tag :type="STATUS_META[o.status].type" round>{{ STATUS_META[o.status].label }}</van-tag>
        </div>

        <div class="order-body">
          <div class="order-thumb">
            <img v-if="o.product_image" :src="o.product_image" :alt="o.product_name" loading="lazy" />
            <span v-else>🎁</span>
          </div>
          <div class="order-info">
            <div class="order-name">{{ o.product_name }}</div>
            <div class="order-meta">¥{{ Number(o.unit_price).toFixed(2) }} × {{ o.quantity }}</div>
            <div class="order-meta">{{ formatTime(o.created_at) }}</div>
          </div>
          <div class="order-amount">¥{{ Number(o.amount).toFixed(2) }}</div>
        </div>

        <div v-if="o.status === 'pending'" class="order-foot">
          <van-button size="small" type="primary" round @click.stop="router.push(`/pay/${o.order_no}`)">
            去支付
          </van-button>
        </div>
      </article>
    </div>

    <van-empty v-else-if="!loading" description="还没有订单，去逛逛吧">
      <van-button round type="primary" class="empty-btn" @click="router.push('/shop')">去逛商城</van-button>
    </van-empty>

    <p v-else class="empty-hint">订单加载中...</p>
  </div>
</template>

<style scoped>
.order-page {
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

.order-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 0 16px;
}

.order-card {
  padding: 12px 14px;
  background: var(--color-surface, #FFFFFF);
  border: 1px solid var(--color-border, #E8E8E2);
  border-radius: var(--radius-md, 12px);
  cursor: pointer;
  transition: border-color 0.15s;
}
.order-card:hover {
  border-color: var(--color-primary, #526F61);
}

.order-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-bottom: 10px;
  border-bottom: 1px dashed var(--color-border, #E8E8E2);
}
.order-no {
  font-size: 11px;
  color: var(--color-text-3, #A6ADA8);
  font-variant-numeric: tabular-nums;
}

.order-body {
  display: flex;
  align-items: center;
  gap: 12px;
  padding-top: 10px;
}
.order-thumb {
  flex-shrink: 0;
  width: 56px;
  height: 56px;
  border-radius: 8px;
  overflow: hidden;
  background: #F0EFEA;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 24px;
}
.order-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.order-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.order-name {
  font-size: 14px;
  font-weight: 600;
  color: var(--color-text, #303A35);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.order-meta {
  font-size: 11px;
  color: var(--color-text-2, #7B827D);
  font-variant-numeric: tabular-nums;
}
.order-amount {
  flex-shrink: 0;
  font-size: 15px;
  font-weight: 700;
  color: var(--color-text, #303A35);
  font-variant-numeric: tabular-nums;
}

.order-foot {
  display: flex;
  justify-content: flex-end;
  padding-top: 10px;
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
  .order-page {
    max-width: 720px;
    margin: 0 auto;
  }
}
</style>
