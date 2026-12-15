/**
 * @file wavEncoder 单元测试
 * @author 第八组
 * @date 2026-12-12
 * @description 只覆盖无需浏览器音频上下文的入参校验分支；
 *              真实的 webm→WAV 转码依赖 AudioContext，需在 E2E 或手工链路验证。
 *
 * 【测试对象】
 *   frontend/src/utils/wavEncoder.ts 中的 encodeToWav16kMono()：
 *   把浏览器录制的 webm 音频转成 16kHz 单声道 WAV，供后端 ASR 识别。
 *
 * 【为什么只测 1 条】
 *   完整转码链路依赖浏览器的 AudioContext.decodeAudioData，
 *   Node 测试环境没有这套 API，强行 mock 会变成“测 mock 而不是测代码”。
 *   因此这里只锁住“空录音必须提前抛错”这一纯逻辑分支，
 *   真实转码效果放在 E2E / 手工语音链路中验证。
 *
 * 【运行方式】
 *   cd frontend && npm test
 */

import { describe, it, expect } from 'vitest';
import { encodeToWav16kMono } from '../../src/utils/wavEncoder';

describe('encodeToWav16kMono - 入参校验', () => {
  it('空录音应直接抛错，不进入解码流程', async () => {
    // 空 Blob 没有音频数据，必须在调用 AudioContext 之前就拒绝，
    // 否则会触发难以理解的浏览器解码异常
    await expect(encodeToWav16kMono(new Blob([]))).rejects.toThrow('录音数据为空');
  });
});
