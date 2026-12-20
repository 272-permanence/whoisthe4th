/**
 * @file 写链路性能测试（k6）
 * @author 第八组
 * @date 2026-12-17
 * @description
 *   已有 k6-api-smoke.js 只压 GET，测不到「下单 → 支付入账 → 关闭订单」这类事务链路。
 *   本脚本按业务权重混合三类写操作，重点看：
 *     1. 下单/支付回调在并发下会不会超卖、锁等待、响应变慢
 *     2. 点赞/收藏这类「先查后写」的唯一键冲突是否可控
 *     3. 失物招领增删改的状态机在并发下是否稳定
 *
 *   运行（建议对测试库跑，避免写脏演示数据）：
 *     k6 run tests/performance/k6-write-flow.js
 *     k6 run -e BASE_URL=http://127.0.0.1:8000 -e WRITE_VUS=20 tests/performance/k6-write-flow.js
 *
 *   环境变量：
 *     BASE_URL    后端地址，默认 http://127.0.0.1:8000
 *     WRITE_VUS   峰值并发，默认 5（写链路默认压低，避免一次跑掉太多库存）
 *     HOLD_SEC    峰值保持时长，默认 30s
 */

import http from 'k6/http';
import { check, sleep, group } from 'k6';
import { Rate, Trend, Counter } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL || 'http://127.0.0.1:8000';
const WRITE_VUS = Number(__ENV.WRITE_VUS || 5);
const HOLD_SEC = Number(__ENV.HOLD_SEC || 30);

/** 业务失败率（HTTP 非 2xx 或 code !== 0） */
const businessFail = new Rate('write_business_fail');
/** 下单耗时（含事务与库存校验） */
const createOrderDuration = new Trend('create_order_duration', true);
/** 支付回调入账耗时（含幂等判断 + 库存扣减） */
const notifyDuration = new Trend('pay_notify_duration', true);
/** 成功入账订单数 */
const paidOrders = new Counter('paid_orders_total');
/** 写后立即读从库读不到（读写分离延迟）的次数，>0 说明主从复制有延迟 */
const readAfterWriteMiss = new Counter('lostfound_read_after_write_miss');

export const options = {
  scenarios: {
    write_flow: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: '10s', target: Math.max(1, Math.round(WRITE_VUS / 2)) },
        { duration: `${HOLD_SEC}s`, target: WRITE_VUS },
        { duration: '10s', target: 0 },
      ],
      gracefulRampDown: '10s',
    },
  },
  thresholds: {
    // 写链路允许比读链路慢，但 95 分位不应超过 800ms
    'http_req_duration{scenario:write_flow}': ['p(95)<800'],
    write_business_fail: ['rate<0.01'],
    'http_req_failed{scenario:write_flow}': ['rate<0.01'],
  },
};

/** 预处理：挑一个库存充足的商品，所有 VU 共用 */
export function setup() {
  const res = http.get(`${BASE_URL}/api/v1/products`);
  const list = res.json('data') || [];
  const product = list.find((p) => Number(p.stock) > 100) || list[0];
  if (!product) throw new Error('演示数据里没有可用商品，无法压测下单链路');
  return { productId: product.id, price: product.price };
}

/** 统一判定：HTTP 2xx 且业务 code 为 0 */
function ok(res, label) {
  let code = null;
  try {
    code = res.json('code');
  } catch (_) {
    /* 非 JSON 响应交给 http_req_failed 统计 */
  }
  const passed = check(res, {
    [`${label} 状态 2xx`]: (r) => r.status >= 200 && r.status < 300,
    [`${label} 业务成功`]: () => code === 0,
  });
  businessFail.add(!passed);
  return passed;
}

export default function (data) {
  const clientId = `k6-${__VU}-${__ITER}`;
  const jsonHeaders = { 'Content-Type': 'application/json', 'X-Client-Id': clientId };

  // ---------- 1. 完整订单链路：下单 → 支付 → 回调入账 → 查询 ----------
  group('下单支付链路', () => {
    const created = http.post(
      `${BASE_URL}/api/v1/orders`,
      JSON.stringify({ productId: data.productId, quantity: 1 }),
      { headers: jsonHeaders, tags: { name: 'POST /orders' } },
    );
    createOrderDuration.add(created.timings.duration);
    if (!ok(created, '创建订单')) return;

    const orderNo = created.json('data.order_no');

    const paid = http.post(`${BASE_URL}/api/v1/orders/${orderNo}/pay`, null, {
      headers: jsonHeaders,
      tags: { name: 'POST /orders/:no/pay' },
    });
    ok(paid, '发起支付');

    const notify = http.post(
      `${BASE_URL}/api/v1/payments/mock/notify`,
      JSON.stringify({ orderNo, result: 'success' }),
      { headers: { 'Content-Type': 'application/json' }, tags: { name: 'POST /payments/notify' } },
    );
    notifyDuration.add(notify.timings.duration);
    if (ok(notify, '支付回调')) paidOrders.add(1);

    // 入账后查询，确认状态机已流转（读自己的订单）
    const detail = http.get(`${BASE_URL}/api/v1/orders/${orderNo}`, {
      headers: { 'X-Client-Id': clientId },
      tags: { name: 'GET /orders/:no' },
    });
    check(detail, { '订单状态为已支付': (r) => r.json('data.status') === 'paid' });
  });

  // ---------- 2. 待支付订单关闭（释放库存的路径） ----------
  group('关闭待支付订单', () => {
    const created = http.post(
      `${BASE_URL}/api/v1/orders`,
      JSON.stringify({ productId: data.productId, quantity: 1 }),
      { headers: jsonHeaders, tags: { name: 'POST /orders(关闭用)' } },
    );
    if (!ok(created, '创建待关闭订单')) return;
    const orderNo = created.json('data.order_no');

    const closed = http.post(`${BASE_URL}/api/v1/orders/${orderNo}/close`, null, {
      headers: jsonHeaders,
      tags: { name: 'POST /orders/:no/close' },
    });
    ok(closed, '关闭订单');
  });

  // ---------- 3. 点赞开关（先查后写，最容易踩唯一键） ----------
  group('点赞开关', () => {
    const like = http.post(
      `${BASE_URL}/api/v1/home/products/${data.productId}/like`,
      JSON.stringify({ userId: clientId }),
      { headers: { 'Content-Type': 'application/json' }, tags: { name: 'POST /products/:id/like' } },
    );
    ok(like, '点赞');
  });

  // ---------- 4. 失物招领：发布 → 标记解决 → 删除（自清理，不留垃圾） ----------
  group('失物招领生命周期', () => {
    const title = `压测招领-${clientId}-${Date.now()}`;
    const published = http.post(
      `${BASE_URL}/api/v1/lost-found`,
      JSON.stringify({
        type: 'found',
        category: 'other',
        title,
        description: 'k6 写链路压测自动生成，跑完即删',
        location: '压测点',
        contact: '13800000000',
      }),
      { headers: { 'Content-Type': 'application/json' }, tags: { name: 'POST /lost-found' } },
    );
    if (!ok(published, '发布失物招领')) return;

    // 发布接口是「写主库 → 读从库」回读，主从有延迟时 data 可能是空；
    // 这种情况不算脚本失败，但单独计数，用来观察读写分离延迟
    let id = published.json('data.id');
    if (!id) {
      readAfterWriteMiss.add(1);
      const found = http.get(
        `${BASE_URL}/api/v1/lost-found?keyword=${encodeURIComponent(title)}&size=1`,
        { tags: { name: 'GET /lost-found(回查)' } },
      );
      id = found.json('data.list.0.id');
      if (!id) return;
    }

    const resolved = http.patch(
      `${BASE_URL}/api/v1/lost-found/${id}/status`,
      JSON.stringify({ status: 'resolved' }),
      { headers: { 'Content-Type': 'application/json' }, tags: { name: 'PATCH /lost-found/:id/status' } },
    );
    ok(resolved, '标记解决');

    const removed = http.del(`${BASE_URL}/api/v1/lost-found/${id}`, null, {
      tags: { name: 'DELETE /lost-found/:id' },
    });
    ok(removed, '删除失物招领');
  });

  sleep(Math.random() * 2 + 0.5);
}
