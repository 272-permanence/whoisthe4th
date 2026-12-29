<script setup lang="ts">
/**
 * @file 模拟收银台（成员D · mock 支付链路）
 * @author 第八组（成员D）
 * @date 2026-12-01
 * @description 仿微信/支付宝收银台样式的演示页，不会产生真实扣款。
 *              「确认支付」调用 mock 回调接口模拟渠道服务器异步通知，
 *              入账流程与真实支付一致（服务端幂等状态机）。
 *
 * ============================== 答辩速记（调用链） ==============================
 * 路由 /pay/:orderNo（CheckoutPage 发起支付拿到 payUrl 后跳入）
 * 进入页面 onMounted：fetchOrder(orderNo) → GET /api/v1/orders/:orderNo
 *   → 后端 mustGetOwnOrder 校验订单归属 → 展示订单号/商品/金额。
 * 点「确认支付」confirmPay()
 *   → mockNotifyPaid(orderNo)（api/order.ts）
 *      → POST /api/v1/payments/mock/notify，body { orderNo, result:'success' }
 *      → 后端 routes/payment.ts（仅 mock && 非生产环境挂载）
 *        → getPaymentProvider().verifyNotify() 校验通知
 *        → orderStore.markOrderPaid() 事务：查单 → 扣库存/加销量 → 改订单 paid（重复回调幂等）
 *        → 提交后异步 addSeckillSold 回写秒杀销量
 *   → 成功后 router.push('/pay-result/:orderNo') 支付结果页。
 * 点「取消支付」/关闭 → closeOrder(orderNo) → POST /api/v1/orders/:orderNo/close
 *   → 后端仅允许 pending 订单关闭（条件 UPDATE status='closed'）。
 * 【易错点】
 *   - 这个页面只是模拟渠道的“确认/取消”按钮，真实支付状态仍由后端回调决定；
 *   - demo 中前端调 /payments/mock/notify 模拟的是“渠道服务器通知”，生产环境不挂载该路由；
 *   - 重复点确认：后端 markOrderPaid 遇到已 paid 直接返回成功（changed:false），不会二次扣库存。
 */
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { closeToast, showLoadingToast, showToast } from 'vant';
import { closeOrder, fetchOrder, mockNotifyPaid, type Order } from '../../api/order';
import { trackClick } from '../../utils/track';

const route = useRoute();
const router = useRouter();

/** 有历史才后退，否则回订单列表 */
function goBack(): void {
  if (window.history.length > 1) router.back();
  else router.replace('/orders');
}
const order = ref<Order | null>(null);
const payMethod = ref<'wechat' | 'alipay'>('wechat');
const paying = ref(false);
const closing = ref(false);

const orderNo = String(route.params.orderNo);

async function load() {
  showLoadingToast({ message: '加载订单...', forbidClick: true, duration: 0 });
  try {
    order.value = await fetchOrder(orderNo);
    // 已支付/已关闭的订单直接跳结果页，避免重复操作
    if (order.value.status !== 'pending') {
      router.replace(`/pay-result/${orderNo}`);
    }
  } catch (err) {
    showToast((err as Error).message || '订单加载失败');
  } finally {
    closeToast();
  }
}

async function confirmPay() {
  if (!order.value || paying.value) return;
  paying.value = true;
  trackClick(String(order.value.product_id ?? ''), 'product', {
    page: 'cashier',
    from: 'confirm-pay',
    orderNo: order.value.order_no,
    amount: order.value.amount,
    payMethod: payMethod.value,
  });
  try {
    await mockNotifyPaid(order.value.order_no);
    router.replace(`/pay-result/${order.value.order_no}`);
  } catch (err) {
    showToast((err as Error).message || '支付失败');
    paying.value = false;
  }
}

async function cancelPay() {
  if (!order.value || closing.value) return;
  closing.value = true;
  trackClick(String(order.value.product_id ?? ''), 'product', {
    page: 'cashier',
    from: 'cancel-pay',
    orderNo: order.value.order_no,
    amount: order.value.amount,
  });
  try {
    await closeOrder(order.value.order_no);
    router.replace(`/pay-result/${order.value.order_no}`);
  } catch (err) {
    showToast((err as Error).message || '取消失败');
    closing.value = false;
  }
}

/** 二维码占位点阵：由订单号哈希生成 17×17 的稳定图案，纯视觉用途 */
const QR_SIZE = 17;
const qrCells = computed<boolean[]>(() => {
  const no = order.value?.order_no ?? '';
  let seed = 7;
  for (const ch of no) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
  const cells: boolean[] = [];
  for (let i = 0; i < QR_SIZE * QR_SIZE; i++) {
    seed = (seed * 1103515245 + 12345) >>> 0;
    cells.push(((seed >>> 16) & 1) === 1);
  }
  // 三个定位角（左上/右上/左下），让占位更像真实二维码
  const setFinder = (row: number, col: number) => {
    for (let r = 0; r < 5; r++) {
      for (let c = 0; c < 5; c++) {
        const border = r === 0 || r === 4 || c === 0 || c === 4;
        const core = r >= 1 && r <= 3 && c >= 1 && c <= 3;
        cells[(row + r) * QR_SIZE + (col + c)] = border || core;
      }
    }
  };
  setFinder(0, 0);
  setFinder(0, QR_SIZE - 5);
  setFinder(QR_SIZE - 5, 0);
  return cells;
});

onMounted(load);
</script>

<template>
  <div class="cashier-page">
    <button class="back-btn" type="button" @click="goBack">
      <van-icon name="arrow-left" /> 返回
    </button>

    <section v-if="order" class="pay-card">
      <div class="mock-badge">模拟收银台 · DEMO</div>
      <p class="pay-amount">¥{{ Number(order.amount).toFixed(2) }}</p>
      <p class="pay-subject">{{ order.product_name }} × {{ order.quantity }}</p>

      <div class="qr" :style="{ gridTemplateColumns: `repeat(${QR_SIZE}, 1fr)` }">
        <span v-for="(dark, i) in qrCells" :key="i" class="qr-cell" :class="{ 'qr-cell--dark': dark }" />
      </div>
      <p class="qr-hint">请使用微信 / 支付宝扫码支付</p>

      <div class="pay-methods">
        <button
          type="button"
          class="pay-method"
          :class="{ 'pay-method--active': payMethod === 'wechat' }"
          @click="payMethod = 'wechat'"
        >
          微信支付
        </button>
        <button
          type="button"
          class="pay-method"
          :class="{ 'pay-method--active': payMethod === 'alipay' }"
          @click="payMethod = 'alipay'"
        >
          支付宝
        </button>
      </div>

      <p class="mock-note">
        演示环境不会产生真实扣款。点击「确认支付」将模拟渠道服务器的异步回调，服务端入账后订单才会变为已支付。
      </p>
    </section>

    <section v-if="order" class="pay-meta">
      <div class="meta-row"><span>收款方</span><span>西湖景区文创商城（演示）</span></div>
      <div class="meta-row"><span>订单号</span><span>{{ order.order_no }}</span></div>
      <div class="meta-row"><span>支付渠道</span><span>{{ order.provider === 'mock' ? '模拟支付' : order.provider }}</span></div>
    </section>

    <p v-else class="empty-hint">订单加载中...</p>

    <footer class="cashier-footer">
      <van-button plain :loading="closing" @click="cancelPay">取消支付</van-button>
      <van-button type="primary" :loading="paying" :disabled="!order" @click="confirmPay">
        确认支付
      </van-button>
    </footer>
  </div>
</template>

<style scoped>
.cashier-page {
  min-height: 100vh;
  padding-bottom: 96px;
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

.pay-card {
  margin: 4px 16px 12px;
  padding: 20px 16px 16px;
  display: flex;
  flex-direction: column;
  align-items: center;
  background: var(--color-surface, #FFFFFF);
  border: 1px solid var(--color-border, #E8E8E2);
  border-radius: var(--radius-md, 12px);
}

.mock-badge {
  padding: 3px 10px;
  border-radius: var(--radius-full, 999px);
  background: var(--color-primary-soft, #EDF1EE);
  color: var(--color-primary, #526F61);
  font-size: 11px;
  letter-spacing: 1px;
}

.pay-amount {
  margin: 14px 0 4px;
  font-size: 34px;
  font-weight: 700;
  color: var(--color-text, #303A35);
  font-variant-numeric: tabular-nums;
}
.pay-subject {
  margin: 0 0 14px;
  font-size: 13px;
  color: var(--color-text-2, #7B827D);
}

.qr {
  display: grid;
  width: 180px;
  height: 180px;
  padding: 8px;
  border: 1px solid var(--color-border, #E8E8E2);
  border-radius: 8px;
  background: #FFFFFF;
  gap: 1px;
}
.qr-cell {
  background: #FFFFFF;
  border-radius: 1px;
}
.qr-cell--dark {
  background: #1F2A24;
}

.qr-hint {
  margin: 10px 0 14px;
  font-size: 12px;
  color: var(--color-text-2, #7B827D);
}

.pay-methods {
  display: flex;
  gap: 10px;
  width: 100%;
}
.pay-method {
  flex: 1;
  height: 40px;
  border: 1px solid var(--color-border, #E8E8E2);
  border-radius: var(--radius-sm, 8px);
  background: var(--color-surface, #FFFFFF);
  color: var(--color-text, #303A35);
  font-size: 14px;
  cursor: pointer;
  transition: border-color 0.15s, color 0.15s;
}
.pay-method--active {
  border-color: var(--color-primary, #526F61);
  color: var(--color-primary, #526F61);
  background: var(--color-primary-soft, #EDF1EE);
  font-weight: 600;
}

.mock-note {
  margin: 14px 0 0;
  font-size: 11px;
  line-height: 1.6;
  color: var(--color-text-3, #A6ADA8);
  text-align: center;
}

.pay-meta {
  margin: 0 16px;
  padding: 12px 14px;
  background: var(--color-surface, #FFFFFF);
  border: 1px solid var(--color-border, #E8E8E2);
  border-radius: var(--radius-md, 12px);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.meta-row {
  display: flex;
  justify-content: space-between;
  font-size: 12px;
  color: var(--color-text-2, #7B827D);
}
.meta-row span:last-child {
  color: var(--color-text, #303A35);
  font-variant-numeric: tabular-nums;
}

.empty-hint {
  padding: 60px 0;
  text-align: center;
  font-size: 13px;
  color: var(--color-text-3, #A6ADA8);
}

.cashier-footer {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 10;
  display: flex;
  gap: 12px;
  padding: 10px 16px calc(10px + env(safe-area-inset-bottom));
  background: #FFFFFF;
  border-top: 1px solid var(--color-border, #E8E8E2);
}
.cashier-footer :deep(.van-button) {
  flex: 1;
}

@media (min-width: 960px) {
  .cashier-page {
    max-width: 480px;
    margin: 0 auto;
    padding-bottom: 24px;
  }
  .cashier-footer {
    position: static;
    margin-top: 16px;
    border: 1px solid var(--color-border, #E8E8E2);
    border-radius: var(--radius-md, 12px);
  }
}
</style>
