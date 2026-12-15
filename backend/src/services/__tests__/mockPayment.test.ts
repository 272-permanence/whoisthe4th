/**
 * @file 模拟支付提供方单元测试
 * @author 第八组
 * @date 2026-12-14
 * @description 覆盖支付单创建、状态查询、异步回调校验与退款。
 */

import { describe, it, expect } from 'vitest';
import { mockProvider } from '../payment/mockProvider.js';
import type { Order } from '../orderStore.js';

const order = {
  order_no: 'ORDER123',
  status: 'pending'
} as unknown as Order;

describe('mockProvider - 模拟支付', () => {
  it('暴露渠道标识与展示名', () => {
    expect(mockProvider.name).toBe('mock');
    expect(mockProvider.displayName).toContain('模拟支付');
  });

  it('创建支付返回站内收银台地址与渠道单号', async () => {
    const result = await mockProvider.createPayment(order);
    expect(result.payUrl).toBe('/pay/ORDER123');
    expect(result.providerOrderId).toBe('MOCK-ORDER123');
  });

  it('查询支付状态直接返回本地订单状态', async () => {
    await expect(mockProvider.queryPayment(order)).resolves.toBe('pending');
  });

  it('回调报文缺少 orderNo 时校验失败', () => {
    expect(mockProvider.verifyNotify(null)).toEqual({ ok: false, reason: '缺少 orderNo' });
    expect(mockProvider.verifyNotify({})).toEqual({ ok: false, reason: '缺少 orderNo' });
    expect(mockProvider.verifyNotify({ orderNo: '' })).toEqual({ ok: false, reason: '缺少 orderNo' });
  });

  it('result=success 时判定为已支付', () => {
    expect(mockProvider.verifyNotify({ orderNo: 'ORDER123', result: 'success' })).toEqual({
      ok: true,
      orderNo: 'ORDER123',
      paid: true
    });
  });

  it('result 非 success 时判定为未支付', () => {
    expect(mockProvider.verifyNotify({ orderNo: 'ORDER123', result: 'fail' })).toEqual({
      ok: true,
      orderNo: 'ORDER123',
      paid: false
    });
  });

  it('退款不抛错（mock 无资金流）', async () => {
    await expect(mockProvider.refund(order)).resolves.toBeUndefined();
  });
});
