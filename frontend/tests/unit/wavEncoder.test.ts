/**
 * @file wavEncoder 单元测试
 * @author 第八组
 * @date 2026-12-12
 * @description 只覆盖无需浏览器音频上下文的入参校验分支；
 *              真实的 webm→WAV 转码依赖 AudioContext，需在 E2E 或手工链路验证。
 */

import { describe, it, expect } from 'vitest';
import { encodeToWav16kMono } from '../../src/utils/wavEncoder';

describe('encodeToWav16kMono - 入参校验', () => {
  it('空录音应直接抛错，不进入解码流程', async () => {
    await expect(encodeToWav16kMono(new Blob([]))).rejects.toThrow('录音数据为空');
  });
});
