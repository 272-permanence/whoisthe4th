/**
 * @file 订单/支付 API（成员D · mock 支付链路）
 * @author 第八组（成员D）
 * @date 2026-12-01
 * @description 金额由服务端按商品现价重算；支付状态只以服务端为准。
 *              游客订单用 localStorage 里的 pay_client_id 区分归属（X-Client-Id 请求头），
 *              登录后服务端自动改用 JWT 的 uid，无需前端传用户 ID。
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
