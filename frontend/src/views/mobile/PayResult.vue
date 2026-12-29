<script setup lang="ts">
/**
 * @file 支付结果页（成员D · mock 支付链路）
 * @author 第八组（成员D）
 * @date 2026-12-01
 * @description 以服务端订单状态为准展示结果；待支付状态自动轮询等待回调入账。
 *
 * ============================== 答辩速记（调用链） ==============================
 * 路由 /pay-result/:orderNo（MockCashier 支付后跳入）
 * onMounted → fetchOrder(orderNo) → GET /api/v1/orders/:orderNo
 *   → 后端 mustGetOwnOrder 校验归属 → 返回订单（status: pending/paid/closed）
 *   → 页面按服务端状态展示成功/失败/处理中；若仍 pending，则定时轮询 fetchOrder 等回调入账。
 * 支付成功（status==='paid'）时调 trackPurchase(...)（utils/track.ts）上报购买转化埋点
 *   → POST /api/v1/logs/operation（action='purchase'）→ 后端日志队列 → operation_log，
 *   供数据看板/行为分析统计购买漏斗。
 * 【易错点】页面不自己改支付状态，只展示服务端返回的 status；离开页面时清理定时器/监听。
 */
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { fetchOrder, type Order } from '../../api/order';
import { trackClick, trackPurchase } from '../../utils/track';

const route = useRoute();
const router = useRouter();
const order = ref<Order | null>(null);
const loading = ref(true);

const orderNo = String(route.params.orderNo);
let timer: number | undefined;
let attempts = 0;
const MAX_POLLS = 10;

const amountText = computed(() => (order.value ? Number(order.value.amount).toFixed(2) : '0.00'));

/** 门控：防止轮询重复上报购买埋点 */
let hasReportedPurchase = false;

watch(
  () => order.value?.status,
  (newStatus) => {
    if (!order.value || hasReportedPurchase) return;
    if (newStatus === 'paid') {
      hasReportedPurchase = true;
      trackPurchase(String(order.value.product_id ?? ''), 'product', {
        page: 'pay-result',
        orderNo: order.value.order_no,
        quantity: order.value.quantity,
        amount: order.value.amount,
        productName: order.value.product_name,
      });
    } else if (newStatus === 'closed') {
      hasReportedPurchase = true;
      trackClick(String(order.value.product_id ?? ''), 'product', {
        page: 'pay-result',
        from: 'order-closed',
        orderNo: order.value.order_no,
        quantity: order.value.quantity,
        amount: order.value.amount,
      });
    }
  },
);

async function refresh() {
  try {
    order.value = await fetchOrder(orderNo);
  } catch {
    // 查询失败保留上一次状态
  } finally {
    loading.value = false;
  }
  if (order.value?.status === 'pending' && attempts < MAX_POLLS) {
    attempts += 1;
    timer = window.setTimeout(refresh, 2000);
  }
}

onMounted(refresh);
onUnmounted(() => {
  if (timer) clearTimeout(timer);
});
</script>

<template>
  <div class="result-page">
    <button class="back-btn" type="button" @click="router.push('/orders')">
      <van-icon name="orders-o" /> 我的订单
    </button>

    <template v-if="order">
      <!-- 已支付 -->
      <section v-if="order.status === 'paid'" class="result-card">
        <div class="result-icon result-icon--success">
          <van-icon name="checked" />
        </div>
        <h1 class="result-title">支付成功</h1>
        <p class="result-amount">¥{{ amountText }}</p>
        <p class="result-sub">{{ order.product_name }} × {{ order.quantity }}</p>
        <div class="result-meta">
          <span>订单号</span>
          <span>{{ order.order_no }}</span>
        </div>
        <div class="result-actions">
          <van-button plain round @click="router.push('/orders')">查看订单</van-button>
          <van-button type="primary" round @click="router.push('/shop')">继续逛逛</van-button>
        </div>
      </section>

      <!-- 已关闭 -->
      <section v-else-if="order.status === 'closed'" class="result-card">
        <div class="result-icon result-icon--closed">
          <van-icon name="close" />
        </div>
        <h1 class="result-title">订单已关闭</h1>
        <p class="result-sub">支付已取消，或订单在支付时因库存不足自动关闭</p>
        <div class="result-meta">
          <span>订单号</span>
          <span>{{ order.order_no }}</span>
        </div>
        <div class="result-actions">
          <van-button plain round @click="router.push('/orders')">查看订单</van-button>
          <van-button type="primary" round @click="router.push('/shop')">重新选购</van-button>
        </div>
      </section>

      <!-- 待支付（等待回调入账） -->
      <section v-else class="result-card">
        <div class="result-icon result-icon--pending">
          <van-icon name="clock-o" />
        </div>
        <h1 class="result-title">支付确认中</h1>
        <p class="result-sub">正在等待支付结果，请稍候...</p>
        <div class="result-meta">
          <span>订单号</span>
          <span>{{ order.order_no }}</span>
        </div>
        <div class="result-actions">
          <van-button plain round @click="refresh">刷新状态</van-button>
          <van-button type="primary" round @click="router.push(`/pay/${order.order_no}`)">去支付</van-button>
        </div>
      </section>
    </template>

    <p v-else-if="loading" class="empty-hint">正在查询支付结果...</p>
    <p v-else class="empty-hint">订单查询失败，请稍后在「我的订单」中查看</p>
  </div>
</template>

<style scoped>
.result-page {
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

.result-card {
  margin: 24px 16px;
  padding: 32px 20px;
  display: flex;
  flex-direction: column;
  align-items: center;
  background: var(--color-surface, #FFFFFF);
  border: 1px solid var(--color-border, #E8E8E2);
  border-radius: var(--radius-md, 12px);
}

.result-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 64px;
  height: 64px;
  border-radius: 50%;
  font-size: 34px;
  color: #fff;
}
.result-icon--success {
  background: var(--color-primary, #526F61);
}
.result-icon--closed {
  background: #B9BDB7;
}
.result-icon--pending {
  background: var(--color-warning, #C28C43);
}

.result-title {
  margin: 16px 0 4px;
  font-family: var(--font-serif, serif);
  font-size: 21px;
  font-weight: 600;
  color: var(--color-text, #303A35);
}
.result-amount {
  margin: 4px 0;
  font-size: 30px;
  font-weight: 700;
  color: var(--color-text, #303A35);
  font-variant-numeric: tabular-nums;
}
.result-sub {
  margin: 4px 0 0;
  font-size: 13px;
  color: var(--color-text-2, #7B827D);
  text-align: center;
}

.result-meta {
  display: flex;
  justify-content: space-between;
  gap: 24px;
  width: 100%;
  margin-top: 20px;
  padding-top: 14px;
  border-top: 1px dashed var(--color-border, #E8E8E2);
  font-size: 12px;
  color: var(--color-text-2, #7B827D);
  font-variant-numeric: tabular-nums;
}

.result-actions {
  display: flex;
  gap: 12px;
  margin-top: 24px;
}
.result-actions :deep(.van-button) {
  min-width: 120px;
}

.empty-hint {
  padding: 80px 0;
  text-align: center;
  font-size: 13px;
  color: var(--color-text-3, #A6ADA8);
}

@media (min-width: 960px) {
  .result-page {
    max-width: 480px;
    margin: 0 auto;
  }
}
</style>
