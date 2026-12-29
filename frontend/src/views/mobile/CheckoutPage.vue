<script setup lang="ts">
/**
 * @file 确认订单页（成员D · mock 支付链路）
 * @author 第八组（成员D）
 * @date 2026-12-01
 * @description 展示商品与数量，创建订单并跳转收银台。
 *              页面上的合计仅作展示，金额以服务端下单结果为准。
 *
 * ============================== 答辩速记（调用链） ==============================
 * 路由 /checkout/:productId（商品详情页点“立即购买”进入）
 * 进入页面 onMounted：fetchHomeProductDetail(id)（api/home.ts → GET /api/v1/home/products/:id）
 *   → 展示商品名/图/价格/库存；数量选择只控制 quantity。
 * 点击提交 onSubmit()
 *   → createOrder(productId, quantity)（api/order.ts）
 *      → apiFetch POST /api/v1/orders，body 只有 { productId, quantity }，不传金额！
 *        请求头自动带 Authorization + X-Trace-Id + X-Client-Id（游客归属）
 *      → 后端 routes/order.ts POST '/' → orderStore.createOrder()
 *        → 校验商品/库存 + 秒杀价/限购/名额（成员C/A）→ 服务端重算 amount → INSERT orders
 *   → startPayment(order.order_no) → POST /api/v1/orders/:orderNo/pay
 *      → 后端 mustGetOwnOrder 校验归属 → provider.createPayment 生成 payUrl（/pay/:orderNo）
 *   → router.push(payUrl) 进入模拟收银台 MockCashier.vue。
 * 【为什么金额不能前端传】如果信任前端金额，用户可以改 amount=0.01 下单；所以金额只在
 *   orderStore.createOrder 里按 product 现价/秒杀价重算。
 * 【易错点】页面上 computed 的合计只是展示；实际订单金额以 createOrder 返回的 order.amount 为准。
 */
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { closeToast, showLoadingToast, showToast } from 'vant';
import { fetchHomeProductDetail, type HomeProduct } from '../../api/home';
import { createOrder, startPayment } from '../../api/order';
import { trackClick } from '../../utils/track';

const route = useRoute();
const router = useRouter();

/** 有历史才后退，否则回商品列表 */
function goBack(): void {
  if (window.history.length > 1) router.back();
  else router.replace('/shop');
}
const product = ref<HomeProduct | null>(null);
const quantity = ref(1);
const submitting = ref(false);

/** 秒杀进行中：单价按秒杀价，数量受每人限购与剩余名额约束（最终以服务端下单结果为准） */
const seckill = computed(() => product.value?.seckill ?? null);
const seckillActive = computed(() => seckill.value?.state === 'ongoing');
const unitPrice = computed(() =>
  seckillActive.value && seckill.value ? seckill.value.seckillPrice : Number(product.value?.price ?? 0)
);
const maxQuantity = computed(() => {
  let max = Math.min(product.value?.stock ?? 0, 99);
  if (seckillActive.value && seckill.value) {
    max = Math.min(max, seckill.value.limitPerUser);
    if (seckill.value.remaining !== null) max = Math.min(max, seckill.value.remaining);
  }
  return Math.max(max, 1);
});
const totalPrice = computed(() => (unitPrice.value * quantity.value).toFixed(2));

async function load() {
  showLoadingToast({ message: '加载中...', forbidClick: true, duration: 0 });
  try {
    product.value = await fetchHomeProductDetail(Number(route.params.productId));
  } catch (err) {
    showToast((err as Error).message || '商品加载失败');
  } finally {
    closeToast();
  }
}

async function onSubmit() {
  if (!product.value || submitting.value) return;
  submitting.value = true;
  showLoadingToast({ message: '正在创建订单...', forbidClick: true, duration: 0 });
  try {
    const order = await createOrder(product.value.id, quantity.value);
    const payment = await startPayment(order.order_no);
    trackClick(String(product.value.id), 'product', {
      category: product.value.category,
      page: 'checkout',
      from: 'submit-order',
      quantity: quantity.value,
      amount: order.amount,
      orderNo: order.order_no,
    });
    closeToast();
    // mock 返回站内收银台路由；真实渠道返回外部支付链接，统一跳转
    if (payment.payUrl.startsWith('/')) router.replace(payment.payUrl);
    else window.location.href = payment.payUrl;
  } catch (err) {
    closeToast();
    showToast((err as Error).message || '下单失败');
    submitting.value = false;
  }
}

onMounted(load);
</script>

<template>
  <div class="checkout-page">
    <button class="back-btn" type="button" @click="goBack">
      <van-icon name="arrow-left" /> 返回
    </button>

    <template v-if="product?.name">
      <!-- 商品摘要 -->
      <section class="card product-card">
        <div class="product-thumb">
          <img v-if="product.image_url" :src="product.image_url" :alt="product.name" />
          <span v-else class="thumb-placeholder">🎁</span>
        </div>
        <div class="product-info">
          <div class="product-name">{{ product.name }}</div>
          <div class="product-desc">{{ product.description || '景区特色商品' }}</div>
          <div class="product-price">
            <span v-if="seckillActive" class="price-seckill">¥{{ unitPrice.toFixed(2) }}</span>
            <span v-else>¥{{ Number(product.price).toFixed(2) }}</span>
            <span v-if="seckillActive" class="price-origin">¥{{ Number(product.price).toFixed(2) }}</span>
            <span v-if="seckillActive && seckill?.discountText" class="price-tag">限时秒杀 {{ seckill.discountText }}</span>
          </div>
        </div>
      </section>

      <!-- 购买数量（秒杀中受每人限购与剩余名额约束） -->
      <section class="card row-card">
        <span class="row-label">购买数量</span>
        <van-stepper v-model="quantity" :min="1" :max="maxQuantity" integer />
      </section>

      <!-- 金额汇总 -->
      <section class="card summary-card">
        <div class="summary-row">
          <span>商品金额</span>
          <span>¥{{ totalPrice }}</span>
        </div>
        <div v-if="seckillActive" class="summary-row">
          <span>秒杀优惠</span>
          <span>-¥{{ ((Number(product.price) - unitPrice) * quantity).toFixed(2) }}</span>
        </div>
        <div class="summary-row summary-row--total">
          <span>应付合计</span>
          <strong>¥{{ totalPrice }}</strong>
        </div>
        <p class="summary-note">金额以服务端订单为准，提交后进入收银台完成支付。</p>
      </section>
    </template>

    <p v-else class="empty-hint">商品加载中...</p>

    <footer class="checkout-footer">
      <div class="footer-total">
        合计：<strong>¥{{ totalPrice }}</strong>
      </div>
      <van-button
        type="primary"
        :loading="submitting"
        :disabled="!product || !product.stock || product.stock <= 0"
        @click="onSubmit"
      >
        提交订单并支付
      </van-button>
    </footer>
  </div>
</template>

<style scoped>
.checkout-page {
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

.card {
  margin: 0 16px 12px;
  padding: 14px;
  background: var(--color-surface, #FFFFFF);
  border: 1px solid var(--color-border, #E8E8E2);
  border-radius: var(--radius-md, 12px);
}

.product-card {
  display: flex;
  gap: 12px;
}
.product-thumb {
  flex-shrink: 0;
  width: 88px;
  height: 88px;
  border-radius: 8px;
  overflow: hidden;
  background: #F0EFEA;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 32px;
}
.product-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.product-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.product-name {
  font-size: 15px;
  font-weight: 600;
  color: var(--color-text, #303A35);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.product-desc {
  font-size: 12px;
  color: var(--color-text-2, #7B827D);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.product-price {
  margin-top: auto;
  font-size: 17px;
  font-weight: 700;
  color: var(--color-danger, #C45F55);
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 8px;
}

.price-origin {
  font-size: 12px;
  font-weight: 400;
  color: #999;
  text-decoration: line-through;
}

.price-tag {
  padding: 1px 6px;
  border-radius: 8px;
  background: #A8453D;
  color: #fff;
  font-size: 11px;
  font-weight: 600;
}

.row-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.row-label {
  font-size: 14px;
  color: var(--color-text, #303A35);
}

.summary-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.summary-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 13px;
  color: var(--color-text-2, #7B827D);
}
.summary-row--total {
  padding-top: 8px;
  border-top: 1px dashed var(--color-border, #E8E8E2);
  font-size: 14px;
  color: var(--color-text, #303A35);
}
.summary-row--total strong {
  font-size: 18px;
  color: var(--color-danger, #C45F55);
}
.summary-note {
  margin: 0;
  font-size: 11px;
  color: var(--color-text-3, #A6ADA8);
}

.empty-hint {
  padding: 60px 0;
  text-align: center;
  font-size: 13px;
  color: var(--color-text-3, #A6ADA8);
}

.checkout-footer {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 10;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 16px calc(10px + env(safe-area-inset-bottom));
  background: #FFFFFF;
  border-top: 1px solid var(--color-border, #E8E8E2);
}
.footer-total {
  flex: 1;
  font-size: 13px;
  color: var(--color-text-2, #7B827D);
}
.footer-total strong {
  font-size: 18px;
  color: var(--color-danger, #C45F55);
}

@media (min-width: 960px) {
  .checkout-page {
    max-width: 640px;
    margin: 0 auto;
    padding-bottom: 24px;
  }
  .checkout-footer {
    position: static;
    margin-top: 16px;
    border: 1px solid var(--color-border, #E8E8E2);
    border-radius: var(--radius-md, 12px);
  }
}
</style>
