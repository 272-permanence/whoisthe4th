/**
 * @file 图形验证码服务单元测试
 * @author 第八组
 * @date 2026-12-14
 * @description 覆盖验证码生成、一次性校验、重放防护与过期清理。
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { generateCaptcha, verifyCaptcha, cleanupExpiredCaptchas } from '../captchaService.js';

/** 从 SVG 中按出现顺序提取 4 位验证码数字 */
function extractCode(svg: string): string {
  return Array.from(svg.matchAll(/>(\d)<\/text>/g)).map((m) => m[1]).join('');
}

describe('generateCaptcha - 生成验证码', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('返回 UUID 格式的 captchaId', () => {
    const { captchaId } = generateCaptcha();
    expect(captchaId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  });

  it('返回结构完整的 SVG，且内含 4 位数字', () => {
    const { svg } = generateCaptcha();
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg.endsWith('</svg>')).toBe(true);
    expect(extractCode(svg)).toMatch(/^\d{4}$/);
  });

  it('每次生成的 captchaId 不重复', () => {
    expect(generateCaptcha().captchaId).not.toBe(generateCaptcha().captchaId);
  });
});

describe('verifyCaptcha - 一次性校验', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('验证码正确时返回 true', () => {
    const { captchaId, svg } = generateCaptcha();
    expect(verifyCaptcha(captchaId, extractCode(svg))).toBe(true);
  });

  it('同一验证码只能使用一次（防重放）', () => {
    const { captchaId, svg } = generateCaptcha();
    const code = extractCode(svg);
    expect(verifyCaptcha(captchaId, code)).toBe(true);
    expect(verifyCaptcha(captchaId, code)).toBe(false);
  });

  it('验证码错误时返回 false，且同样被消费', () => {
    const { captchaId, svg } = generateCaptcha();
    const wrong = String((Number(extractCode(svg)) + 1) % 10000).padStart(4, '0');
    expect(verifyCaptcha(captchaId, wrong)).toBe(false);
    expect(verifyCaptcha(captchaId, extractCode(svg))).toBe(false);
  });

  it('不存在的 captchaId 返回 false', () => {
    expect(verifyCaptcha('not-exist-id', '1234')).toBe(false);
  });

  it('超过 5 分钟有效期返回 false', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const { captchaId, svg } = generateCaptcha();
    vi.setSystemTime(new Date('2026-01-01T00:05:01Z'));
    expect(verifyCaptcha(captchaId, extractCode(svg))).toBe(false);
  });

  it('清理过期验证码后无法再通过校验', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const { captchaId, svg } = generateCaptcha();
    vi.setSystemTime(new Date('2026-01-01T00:06:00Z'));
    cleanupExpiredCaptchas();
    expect(verifyCaptcha(captchaId, extractCode(svg))).toBe(false);
  });
});
