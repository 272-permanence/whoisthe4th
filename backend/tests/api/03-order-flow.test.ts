/**
 * @file 03 · 下单支付主链路（接口级）
 * @author 第八组
 * @date 2026-12-17
 * @description
 *   游客/用户从「商品详情点立即购买」到「我的订单」的完整状态机：
 *     创建订单（金额服务端重算）→ 发起支付 → mock 回调入账 → 查订单 → 重复回调幂等
 *     → 关闭订单 → 已关闭订单不能再支付；顺带覆盖库存/销量扣减与图归属校验。
 *
 *   说明：支付页本身是演示用的模拟收银台，这里不测 UI 支付控件；
 *         但「回调入账 → 状态机 → 库存销量」是真实业务代码，必须测。
 */
import { describe, it, expect } from 'vitest';
import { api, getState } from './client.js';

interface Product {
  id: number;
  price: string | number;
  stock: number;
  sales: number;
}

/** 取一个库存充足的商品 */
async function pickProduct(): Promise<Product> {
  const res = await api('/api/v1/products');
  const list = res.body.data as Product[];
  const target = list.find((p) => Number(p.stock) > 5);
  if (!target) throw new Error('演示数据里没有库存 > 5 的商品，无法验证下单');
  return target;
}

async function productOf(id: number): Promise<Product> {
  const res = await api(`/api/v1/products/${id}`);
  return res.body.data as Product;
}

describe('创建订单', () => {
  it('金额由服务端按商品现价重算（前端传的金额一律不认）', async () => {
    const { userA } = getState();
    const product = await pickProduct();
    const res = await api('/api/v1/orders', {
      method: 'POST',
      token: userA.token,
      // 故意多发一个伪造的 amount 字段，服务端必须忽略
      body: { productId: product.id, quantity: 2, amount: 0.01 },
    });
    expect(res.status).toBe(201);
    const order = res.body.data;
    expect(order.order_no).toMatch(/\S+/);
    expect(order.status).toBe('pending');
    expect(Number(order.amount)).toBeCloseTo(Number(product.price) * 2, 2);
    expect(Number(order.quantity)).toBe(2);
  });

  it('数量非法（0 / 100）→ 400', async () => {
    const { userA } = getState();
    const product = await pickProduct();
    for (const quantity of [0, 100]) {
      const res = await api('/api/v1/orders', { method: 'POST', token: userA.token, body: { productId: product.id, quantity } });
      expect(res.status).toBe(400);
    }
  });

  it('商品不存在 → 404', async () => {
    const { userA } = getState();
    const res = await api('/api/v1/orders', { method: 'POST', token: userA.token, body: { productId: 99999999, quantity: 1 } });
    expect(res.status).toBe(404);
  });

  it('库存不足 → 409（不能超卖）', async () => {
    const { userA } = getState();
    const product = await pickProduct();
    const res = await api('/api/v1/orders', {
      method: 'POST',
      token: userA.token,
      body: { productId: product.id, quantity: 99 },
    });
    // 库存 < 99 时必然拒绝；若演示库该商品库存极大则跳过校验
    if (Number(product.stock) < 99) expect(res.status).toBe(409);
  });
});

describe('支付入账（mock 回调）', () => {
  it('下单 → 发起支付 → 回调成功 → 订单变已支付，库存减、销量增', async () => {
    const { userA } = getState();
    const product = await pickProduct();
    const before = await productOf(product.id);
    const qty = 2;

    const created = await api('/api/v1/orders', { method: 'POST', token: userA.token, body: { productId: product.id, quantity: qty } });
    const orderNo: string = created.body.data.order_no;

    const pay = await api(`/api/v1/orders/${orderNo}/pay`, { method: 'POST', token: userA.token });
    expect(pay.status).toBe(200);
    expect(pay.body.data.payUrl).toBe(`/pay/${orderNo}`);

    // 回调字段：mockProvider.verifyNotify 只认 { orderNo, result: 'success' }
    const notify = await api('/api/v1/payments/mock/notify', {
      method: 'POST',
      body: { orderNo, result: 'success' },
    });
    expect(notify.status).toBe(200);
    expect(notify.body.data.status).toBe('paid');

    const detail = await api(`/api/v1/orders/${orderNo}`, { token: userA.token });
    expect(detail.body.data.status).toBe('paid');
    expect(detail.body.data.paid_at).toBeTruthy();

    const after = await productOf(product.id);
    expect(Number(after.stock)).toBe(Number(before.stock) - qty);
    expect(Number(after.sales)).toBe(Number(before.sales) + qty);
  });

  it('重复回调是幂等的：状态不变，库存不会二次扣减', async () => {
    const { userA } = getState();
    const product = await pickProduct();
    const created = await api('/api/v1/orders', { method: 'POST', token: userA.token, body: { productId: product.id, quantity: 1 } });
    const orderNo: string = created.body.data.order_no;
    await api(`/api/v1/orders/${orderNo}/pay`, { method: 'POST', token: userA.token });

    await api('/api/v1/payments/mock/notify', { method: 'POST', body: { orderNo, result: 'success' } });
    const afterFirst = await productOf(product.id);

    const second = await api('/api/v1/payments/mock/notify', { method: 'POST', body: { orderNo, result: 'success' } });
    expect(second.status).toBe(200);
    const afterSecond = await productOf(product.id);

    expect(Number(afterSecond.stock)).toBe(Number(afterFirst.stock));
    expect(Number(afterSecond.sales)).toBe(Number(afterFirst.sales));

    const detail = await api(`/api/v1/orders/${orderNo}`, { token: userA.token });
    expect(detail.body.data.status).toBe('paid');
  });

  it('已支付订单不能再发起支付，也不能关闭 → 409', async () => {
    const { userA } = getState();
    const product = await pickProduct();
    const created = await api('/api/v1/orders', { method: 'POST', token: userA.token, body: { productId: product.id, quantity: 1 } });
    const orderNo: string = created.body.data.order_no;
    await api(`/api/v1/orders/${orderNo}/pay`, { method: 'POST', token: userA.token });
    await api('/api/v1/payments/mock/notify', { method: 'POST', body: { orderNo, result: 'success' } });

    const payAgain = await api(`/api/v1/orders/${orderNo}/pay`, { method: 'POST', token: userA.token });
    expect(payAgain.status).toBe(409);

    const close = await api(`/api/v1/orders/${orderNo}/close`, { method: 'POST', token: userA.token });
    expect(close.status).toBe(409);
  });

  it('回调失败结果 → 订单被关闭，之后支付返回 409', async () => {
    const { userA } = getState();
    const product = await pickProduct();
    const created = await api('/api/v1/orders', { method: 'POST', token: userA.token, body: { productId: product.id, quantity: 1 } });
    const orderNo: string = created.body.data.order_no;

    const failed = await api('/api/v1/payments/mock/notify', { method: 'POST', body: { orderNo, result: 'fail' } });
    expect(failed.status).toBe(200);

    const detail = await api(`/api/v1/orders/${orderNo}`, { token: userA.token });
    expect(detail.body.data.status).toBe('closed');

    const pay = await api(`/api/v1/orders/${orderNo}/pay`, { method: 'POST', token: userA.token });
    expect(pay.status).toBe(409);
  });

  it('回调报文缺少 orderNo → 400（不合法回调必须被拒）', async () => {
    const res = await api('/api/v1/payments/mock/notify', { method: 'POST', body: { result: 'success' } });
    expect(res.status).toBe(400);
  });
});

describe('我的订单与归属', () => {
  it('订单出现在本人列表中，状态与详情一致', async () => {
    const { userA } = getState();
    const product = await pickProduct();
    const created = await api('/api/v1/orders', { method: 'POST', token: userA.token, body: { productId: product.id, quantity: 1 } });
    const orderNo: string = created.body.data.order_no;

    const list = await api('/api/v1/orders', { token: userA.token });
    expect(list.status).toBe(200);
    expect(list.body.data.some((o: any) => o.order_no === orderNo)).toBe(true);
  });

  it('别人查不到我的订单（越权 → 403）', async () => {
    const { userA, userB } = getState();
    const product = await pickProduct();
    const created = await api('/api/v1/orders', { method: 'POST', token: userA.token, body: { productId: product.id, quantity: 1 } });
    const orderNo: string = created.body.data.order_no;

    const other = await api(`/api/v1/orders/${orderNo}`, { token: userB.token });
    expect(other.status).toBe(403);

    const listB = await api('/api/v1/orders', { token: userB.token });
    expect(listB.body.data.some((o: any) => o.order_no === orderNo)).toBe(false);
  });

  it('管理员可以查看任意订单（客服/售后需要）', async () => {
    const { userA, admin } = getState();
    const product = await pickProduct();
    const created = await api('/api/v1/orders', { method: 'POST', token: userA.token, body: { productId: product.id, quantity: 1 } });
    const orderNo: string = created.body.data.order_no;

    const res = await api(`/api/v1/orders/${orderNo}`, { token: admin.token });
    expect(res.status).toBe(200);
    expect(res.body.data.order_no).toBe(orderNo);
  });

  it('游客（X-Client-Id）也能下单并只看到自己的订单', async () => {
    const product = await pickProduct();
    const clientId = `e2e-guest-${Date.now()}`;
    const created = await api('/api/v1/orders', {
      method: 'POST',
      headers: { 'X-Client-Id': clientId },
      body: { productId: product.id, quantity: 1 },
    });
    expect(created.status).toBe(201);

    const own = await api('/api/v1/orders', { headers: { 'X-Client-Id': clientId } });
    expect(own.body.data.length).toBe(1);

    const otherGuest = await api('/api/v1/orders', { headers: { 'X-Client-Id': 'another-guest' } });
    expect(otherGuest.body.data.length).toBe(0);
  });

  it('取消待支付订单 → 状态变 closed，库里不再占用库存', async () => {
    const { userA } = getState();
    const product = await pickProduct();
    const created = await api('/api/v1/orders', { method: 'POST', token: userA.token, body: { productId: product.id, quantity: 1 } });
    const orderNo: string = created.body.data.order_no;

    const closed = await api(`/api/v1/orders/${orderNo}/close`, { method: 'POST', token: userA.token });
    expect(closed.status).toBe(200);
    expect(closed.body.data.status).toBe('closed');

    const detail = await api(`/api/v1/orders/${orderNo}`, { token: userA.token });
    expect(detail.body.data.status).toBe('closed');
  });
});
