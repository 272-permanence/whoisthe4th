/**
 * @file audioUtils 单元测试
 * @description 覆盖 computeRms（均方根电平）与 smoothAmplitude（attack/release 平滑）
 */

import { describe, it, expect } from 'vitest';
import { computeRms, smoothAmplitude } from '../../src/common/audioUtils';

describe('computeRms - 均方根电平', () => {
  it('空数组返回 0', () => expect(computeRms(new Uint8Array())).toBe(0));
  it('全 128(静音)返回 0', () => {
    expect(computeRms(new Uint8Array([128, 128, 128]))).toBe(0);
  });
  it('满幅 255 接近 1', () => {
    expect(computeRms(new Uint8Array([255, 255]))).toBeCloseTo(127 / 128, 5);
  });
  it('全 0 也是满幅', () => {
    expect(computeRms(new Uint8Array([0, 0]))).toBeCloseTo(1, 5);
  });
  it('混合采样取平方均值', () => {
    expect(computeRms(new Uint8Array([128, 255]))).toBeCloseTo((127 / 128) / Math.SQRT2, 5);
  });
});

describe('smoothAmplitude - attack/release 平滑', () => {
  it('静止目标为 0 时保持 0', () => expect(smoothAmplitude(0, 0)).toBe(0));
  it('上升走 attack(0.5)', () => {
    expect(smoothAmplitude(0.12, 0)).toBeCloseTo(0.5, 5);
  });
  it('超过参考值截断到 1', () => {
    expect(smoothAmplitude(0.24, 0)).toBeCloseTo(0.5, 5);
  });
  it('下降走 release(0.18)', () => {
    expect(smoothAmplitude(0, 0.5)).toBeCloseTo(0.41, 5);
  });
  it('同样距离下上升比下降快', () => {
    const current = 0.3;
    const up = smoothAmplitude(0.36 * 0.12, current); // target 0.36，上升 0.06
    const down = smoothAmplitude(0.24 * 0.12, current); // target 0.24，下降 0.06
    expect(up - current).toBeCloseTo(0.03, 5);
    expect(current - down).toBeCloseTo(0.0108, 5);
    expect(up - current).toBeGreaterThan(current - down);
  });
});
