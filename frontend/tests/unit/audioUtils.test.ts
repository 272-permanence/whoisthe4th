/**
 * @file audioUtils 单元测试
 * @description 覆盖 computeRms（均方根电平）与 smoothAmplitude（attack/release 平滑）
 *
 * 【测试对象】
 *   frontend/src/common/audioUtils.ts，数字人语音交互链路里的音频可视化工具：
 *     - computeRms      ：把麦克风采集的 PCM 采样换算成 0~1 的音量电平
 *     - smoothAmplitude ：对电平做平滑，上升快（attack）、下降慢（release），
 *                         避免动画/波形随音量抖动得太突兀
 *
 * 【测试方式】
 *   纯函数直测：输入固定采样数组 / 数值，断言输出电平。
 *   不依赖 AudioContext、不依赖浏览器，Node 环境即可运行。
 *
 * 【运行方式】
 *   cd frontend && npm test
 */

import { describe, it, expect } from 'vitest';
import { computeRms, smoothAmplitude } from '../../src/common/audioUtils';

describe('computeRms - 均方根电平', () => {
  // 空采样没有能量，电平应为 0
  it('空数组返回 0', () => expect(computeRms(new Uint8Array())).toBe(0));
  it('全 128(静音)返回 0', () => {
    // 8 位无符号 PCM 的中点是 128，代表静音，减去 128 后能量为 0
    expect(computeRms(new Uint8Array([128, 128, 128]))).toBe(0);
  });
  it('满幅 255 接近 1', () => {
    // 255 - 128 = 127，归一化后约为 127/128
    expect(computeRms(new Uint8Array([255, 255]))).toBeCloseTo(127 / 128, 5);
  });
  it('全 0 也是满幅', () => {
    // 0 - 128 = -128，取平方后与 +127 一样是满幅能量
    expect(computeRms(new Uint8Array([0, 0]))).toBeCloseTo(1, 5);
  });
  it('混合采样取平方均值', () => {
    // 一半静音(0 能量) + 一半满幅(127/128)，均方根为 (127/128)/√2
    expect(computeRms(new Uint8Array([128, 255]))).toBeCloseTo((127 / 128) / Math.SQRT2, 5);
  });
});

describe('smoothAmplitude - attack/release 平滑', () => {
  // 目标与当前都为 0，保持静止
  it('静止目标为 0 时保持 0', () => expect(smoothAmplitude(0, 0)).toBe(0));
  it('上升走 attack(0.5)', () => {
    // 从 0 向 0.12 靠近时使用 0.5 的上升系数，一步走一半
    expect(smoothAmplitude(0.12, 0)).toBeCloseTo(0.5, 5);
  });
  it('超过参考值截断到 1', () => {
    // 原始电平 0.24 已超过参考值，target 被 Math.min(1, ...) 截断为 1，
    // 再从 0 按 attack(0.5) 上升一步 → 0 + (1 - 0) * 0.5 = 0.5
    expect(smoothAmplitude(0.24, 0)).toBeCloseTo(0.5, 5);
  });
  it('下降走 release(0.18)', () => {
    // 从 0.5 向下靠近 0 时使用 0.18 的下降系数，一步走 18%
    expect(smoothAmplitude(0, 0.5)).toBeCloseTo(0.41, 5);
  });
  it('同样距离下上升比下降快', () => {
    // 核心设计意图：attack 系数(0.5) > release 系数(0.18)，
    // 保证视觉上“音量涨得快、落得慢”，更接近真实音量表手感
    const current = 0.3;
    const up = smoothAmplitude(0.36 * 0.12, current); // target 0.36，上升 0.06
    const down = smoothAmplitude(0.24 * 0.12, current); // target 0.24，下降 0.06
    expect(up - current).toBeCloseTo(0.03, 5);
    expect(current - down).toBeCloseTo(0.0108, 5);
    expect(up - current).toBeGreaterThan(current - down);
  });
});
