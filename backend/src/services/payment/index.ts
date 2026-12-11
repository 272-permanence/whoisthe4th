/**
 * @file 支付提供方注册表（成员D · mock 支付链路）
 * @description 按 PAY_PROVIDER 环境变量选择实现。新增真实渠道时：
 *              import 实现 → 加入 registry → 改环境变量即可，无需改业务路由。
 */
import { config } from '../../config.js';
import type { PaymentProvider } from './provider.js';
import { mockProvider } from './mockProvider.js';

const registry: Record<string, PaymentProvider> = {
  mock: mockProvider,
};

export function getPaymentProvider(): PaymentProvider {
  const provider = registry[config.pay.provider];
  if (!provider) {
    throw new Error(
      `未注册的支付提供方: ${config.pay.provider}（已注册: ${Object.keys(registry).join(', ')}）`
    );
  }
  return provider;
}

export type { PaymentProvider } from './provider.js';
