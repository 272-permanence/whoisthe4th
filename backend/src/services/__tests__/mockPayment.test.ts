/**
 * @file 模拟支付提供方单元测试
 * @author 第八组
 * @date 2026-12-14
 * @description 覆盖支付单创建、状态查询、异步回调校验与退款。
 *
 * 【测试对象】
 *   backend/src/services/payment/mockProvider.ts 中的 mockProvider，
 *   是支付模块在演示环境使用的“模拟支付渠道”（.env 里 PAYMENT_PROVIDER=mock）。
 *   它实现了与真实渠道一致的四个能力：创建支付、查询状态、回调验签、退款，
 *   因此前端和订单模块无需感知“真假支付”的差异。
 *
 * 【测试方式】
 *   纯函数/对象直测：不连真实支付网关、不产生任何资金流，
 *   只验证返回结构和回调字段的判断逻辑。
 *
 * 【运行方式】
 *   cd backend && npm test
 */

import { describe, it, expect } from 'vitest';
import { mockProvider } from '../payment/mockProvider.js';
import type { Order } from '../orderStore.js';

// 测试用订单桩：只需要 provider 用到的两个字段
const order = {
  order_no: 'ORDER123',
  status: 'pending'
} as unknown as Order;

describe('mockProvider - 模拟支付', () => {
  it('暴露渠道标识与展示名', () => {
    // 渠道标识用于订单表记录支付方式，展示名用于前端选择支付方式的文案
    expect(mockProvider.name).toBe('mock');
    expect(mockProvider.displayName).toContain('模拟支付');
  });

  it('创建支付返回站内收银台地址与渠道单号', async () => {
    // 模拟渠道不跳转外部网站，而是返回站内收银台路径 /pay/{orderNo}
    // providerOrderId 加 MOCK- 前缀，便于和真实渠道单号区分
    const result = await mockProvider.createPayment(order);
    expect(result.payUrl).toBe('/pay/ORDER123');
    expect(result.providerOrderId).toBe('MOCK-ORDER123');
  });

  it('查询支付状态直接返回本地订单状态', async () => {
    // 模拟渠道没有自己的账本，状态完全以本地订单为准
    await expect(mockProvider.queryPayment(order)).resolves.toBe('pending');
  });

  it('回调报文缺少 orderNo 时校验失败', () => {
    // 边界输入：null、空对象、orderNo 为空串都必须被拒绝
    // 否则无法定位是哪笔订单，会造成状态更新错乱
    expect(mockProvider.verifyNotify(null)).toEqual({ ok: false, reason: '缺少 orderNo' });
    expect(mockProvider.verifyNotify({})).toEqual({ ok: false, reason: '缺少 orderNo' });
    expect(mockProvider.verifyNotify({ orderNo: '' })).toEqual({ ok: false, reason: '缺少 orderNo' });
  });

  it('result=success 时判定为已支付', () => {
    // 回调 result 为 success 时，paid 必须为 true，订单才会被置为已支付
    expect(mockProvider.verifyNotify({ orderNo: 'ORDER123', result: 'success' })).toEqual({
      ok: true,
      orderNo: 'ORDER123',
      paid: true
    });
  });

  it('result 非 success 时判定为未支付', () => {
    // 验签仍然通过（ok=true），但 paid=false，表示“回调合法但支付未成功”
    expect(mockProvider.verifyNotify({ orderNo: 'ORDER123', result: 'fail' })).toEqual({
      ok: true,
      orderNo: 'ORDER123',
      paid: false
    });
  });

  it('退款不抛错（mock 无资金流）', async () => {
    // 模拟渠道没有真实资金流，退款是空操作，只需保证不抛异常、
    // 让上层退款流程能正常走完即可
    await expect(mockProvider.refund(order)).resolves.toBeUndefined();
  });
});
