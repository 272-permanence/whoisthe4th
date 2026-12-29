/**
 * @file 订单/支付 API（成员D · mock 支付链路）
 * @author 第八组（成员D）
 * @date 2026-12-01
 * @description 金额由服务端按商品现价重算；支付状态只以服务端为准。
 *              游客订单用 localStorage 里的 pay_client_id 区分归属（X-Client-Id 请求头），
 *              登录后服务端自动改用 JWT 的 uid，无需前端传用户 ID。
 *
 * ============================== 答辩速记（调用链） ==============================
 * 1) 确认订单页 CheckoutPage.vue onSubmit()
 *      → fetchHomeProductDetail(id)（api/home.ts）展示商品
 *      → createOrder(productId, quantity) → POST /api/v1/orders
 *        请求头 X-Client-Id: 游客归属标识；body 只有 productId + quantity（不传金额）
 *      → 后端 routes/order.ts POST '/' → orderStore.createOrder()
 *        → 校验商品/库存 + 秒杀价（成员C/A 服务）→ 服务端重算 amount → 主库 INSERT orders
 *      → startPayment(orderNo) → POST /api/v1/orders/:orderNo/pay
 *        → 后端 mustGetOwnOrder 校验归属 → mockProvider.createPayment 返回 { payUrl }
 *      → 跳转 /pay/:orderNo 模拟收银台。
 * 2) 模拟收银台 MockCashier.vue confirmPay()
 *      → mockNotifyPaid(orderNo) → POST /api/v1/payments/mock/notify { orderNo, result:'success' }
 *      → 后端 routes/payment.ts（仅 mock + 非生产挂载）→ provider.verifyNotify 验签
 *      → orderStore.markOrderPaid() 事务：条件 UPDATE 改订单 paid + 扣库存加销量（幂等）
 *      → 跳 /pay-result/:orderNo。
 * 3) 支付结果页 PayResult.vue / 我的订单页 OrderList.vue
 *      → fetchOrder(orderNo) → GET /api/v1/orders/:orderNo
 *      → fetchMyOrders() → GET /api/v1/orders
 *      → 后端 mustGetOwnOrder / accessibleOwnerKeys：登录按 uid，游客按 X-Client-Id
 *        （登录后兼容同浏览器登录前用 c:<clientId> 下的单）
 * 4) 关闭订单 closeOrder(orderNo) → POST /api/v1/orders/:orderNo/close
 *      仅 pending 可关；已支付/已关闭由条件 UPDATE 保证不能重复关。
 *
 * ============================== 安全与易错点 ====================================
 * - 金额永远由服务端按 product 表现价（含秒杀价）重算，前端不传 amount，防改价。
 * - 支付状态只由回调 markOrderPaid 修改，前端无接口直接改 paid。
 * - mockNotifyPaid 是演示用模拟渠道通知，真实接入后由支付宝/微信服务器回调，
 *   且后端只在 PAY_PROVIDER=mock && NODE_ENV!=='production' 时挂载 /api/v1/payments。
 * - 本文件所有 apiFetch 都显式 apiPrefix:''，否则会拼上默认语音前缀。
 */
import { apiFetch } from '../common/apiClient';

export type OrderStatus = 'pending' | 'paid' | 'closed';

export interface Order {
  id: number;
  order_no: string;
  product_id: number;
  product_name: string;
  product_image: string | null;
  unit_price: number;
  quantity: number;
  amount: number;
  status: OrderStatus;
  provider: string;
  provider_order_id: string | null;
  created_at: string;
  paid_at: string | null;
  closed_at: string | null;
}

export interface PayStartResult {
  /** 站内收银台路由（mock）或渠道支付链接（真实实现） */
  payUrl: string;
  provider: string;
  order: Order;
}

const CLIENT_ID_KEY = 'pay_client_id';

/** 游客订单归属标识：同一浏览器首次访问时生成并持久化 */
function clientId(): string {
  let id = localStorage.getItem(CLIENT_ID_KEY);
  if (!id) {
    id = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
    localStorage.setItem(CLIENT_ID_KEY, id);
  }
  return id;
}

function clientHeaders(): Record<string, string> {
  return { 'X-Client-Id': clientId() };
}

/** 创建订单（服务端校验商品与库存，快照价格） */
export function createOrder(productId: number, quantity = 1): Promise<Order> {
  return apiFetch<Order>('/api/v1/orders', {
    apiPrefix: '',
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...clientHeaders() },
    body: JSON.stringify({ productId, quantity }),
  });
}

/** 我的订单列表 */
export function fetchMyOrders(): Promise<Order[]> {
  return apiFetch<Order[]>('/api/v1/orders', { apiPrefix: '', headers: clientHeaders() });
}

/** 订单详情（收银台 / 支付结果页查询） */
export function fetchOrder(orderNo: string): Promise<Order> {
  return apiFetch<Order>(`/api/v1/orders/${encodeURIComponent(orderNo)}`, {
    apiPrefix: '',
    headers: clientHeaders(),
  });
}

/** 发起支付，返回收银台地址 */
export function startPayment(orderNo: string): Promise<PayStartResult> {
  return apiFetch<PayStartResult>(`/api/v1/orders/${encodeURIComponent(orderNo)}/pay`, {
    apiPrefix: '',
    method: 'POST',
    headers: clientHeaders(),
  });
}

/** 取消待支付订单 */
export function closeOrder(orderNo: string): Promise<Order> {
  return apiFetch<Order>(`/api/v1/orders/${encodeURIComponent(orderNo)}/close`, {
    apiPrefix: '',
    method: 'POST',
    headers: clientHeaders(),
  });
}

/**
 * 模拟渠道异步通知（仅 mock 演示环境可用）。
 * 真实接入后此调用不存在，由支付宝/微信服务器回调 /api/v1/payments 验签入账。
 */
export function mockNotifyPaid(orderNo: string): Promise<Order> {
  return apiFetch<Order>('/api/v1/payments/mock/notify', {
    apiPrefix: '',
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ orderNo, result: 'success' }),
  });
}
