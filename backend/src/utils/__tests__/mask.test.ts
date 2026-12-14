/**
 * @file 敏感信息脱敏工具单元测试
 * @description 覆盖 isSensitiveKey / maskSingle / maskEmail / maskMobile /
 *              maskParams / maskHeaders 六个纯函数，不连库、不起服务。
 */

import { describe, it, expect } from 'vitest';
import {
  isSensitiveKey,
  maskSingle,
  maskEmail,
  maskMobile,
  maskParams,
  maskHeaders
} from '../mask.js';

describe('isSensitiveKey - 敏感字段识别', () => {
  it('命中 password', () => expect(isSensitiveKey('password')).toBe(true));
  it('大小写不敏感', () => expect(isSensitiveKey('PASSWORD')).toBe(true));
  it('字段名部分包含也触发', () => expect(isSensitiveKey('userToken')).toBe(true));
  it('apikey 命中', () => expect(isSensitiveKey('apikey')).toBe(true));
  it('普通字段不误判', () => expect(isSensitiveKey('username')).toBe(false));
  it('空串不触发', () => expect(isSensitiveKey('')).toBe(false));
});

describe('maskSingle - 通用遮盖', () => {
  it('空值返回空串', () => {
    expect(maskSingle('')).toBe('');
    expect(maskSingle(null)).toBe('');
    expect(maskSingle(undefined)).toBe('');
  });
  it('太短直接全遮', () => expect(maskSingle('138')).toBe('***'));
  it('正常遮盖保留首尾各 2 位', () => expect(maskSingle('18912345678')).toBe('18***78'));
  it('可自定义保留位数', () => expect(maskSingle('abcdefgh', 3, 3)).toBe('abc***fgh'));
});

describe('maskEmail - 邮箱遮盖', () => {
  it('空值返回空串', () => expect(maskEmail('')).toBe(''));
  it('无 @ 或 @ 在首位返回全遮', () => {
    expect(maskEmail('bad')).toBe('***');
    expect(maskEmail('@example.com')).toBe('***');
  });
  it('保留首字母和域名', () => {
    expect(maskEmail('zhangsan@example.com')).toBe('z****@example.com');
  });
});

describe('maskMobile - 手机号遮盖', () => {
  it('空值返回空串', () => expect(maskMobile(null)).toBe(''));
  it('不足 7 位全遮', () => expect(maskMobile('12345')).toBe('***'));
  it('保留前 3 后 4', () => expect(maskMobile('18912345678')).toBe('189****5678'));
});

describe('maskParams - 递归脱敏', () => {
  it('基本类型原样返回', () => {
    expect(maskParams(42)).toBe(42);
    expect(maskParams('hello')).toBe('hello');
    expect(maskParams(null)).toBe(null);
  });
  it('敏感字段按类型选策略', () => {
    expect(maskParams({ mobile: '18912345678' })).toEqual({ mobile: '189****5678' });
    expect(maskParams({ email: 'zhangsan@example.com' })).toEqual({
      email: 'z****@example.com'
    });
    expect(maskParams({ password: 'secret123' })).toEqual({ password: 'se***23' });
  });
  it('非字符串的敏感字段直接全遮', () => {
    expect(maskParams({ token: { a: 1 } })).toEqual({ token: '***' });
  });
  it('敏感字段为 null 时保留 null', () => {
    expect(maskParams({ password: null })).toEqual({ password: null });
  });
  it('非敏感字段保留并递归', () => {
    expect(maskParams({ name: '张三', nested: { password: '12345678' } })).toEqual({
      name: '张三',
      nested: { password: '12***78' }
    });
  });
  it('数组逐项递归', () => {
    expect(maskParams([{ token: 'abc' }])).toEqual([{ token: '***' }]);
  });
  it('返回新对象，不修改原对象', () => {
    const original = { password: 'secret123' };
    const masked = maskParams(original);
    expect(masked).not.toBe(original);
    expect(original.password).toBe('secret123');
  });
});

describe('maskHeaders - 请求头脱敏', () => {
  it('等价于 maskParams，Bearer token 首尾各保留 2 位', () => {
    expect(maskHeaders({ authorization: 'Bearer abc.def' })).toEqual({
      authorization: 'Be***ef'
    });
  });
});
