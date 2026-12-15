/**
 * @file 敏感信息脱敏工具单元测试
 * @description 覆盖 isSensitiveKey / maskSingle / maskEmail / maskMobile /
 *              maskParams / maskHeaders 六个纯函数，不连库、不起服务。
 *
 * 【测试对象】
 *   backend/src/utils/mask.ts，用于日志、操作记录、请求参数落库前的脱敏，
 *   防止手机号、邮箱、密码、token、apikey 等敏感信息明文泄露。
 *
 * 【测试方式】
 *   纯函数直测：直接 import 真实实现，构造各类输入并断言输出字符串，
 *   同时验证“不修改原对象”这一重要副作用约束。
 *
 * 【运行方式】
 *   cd backend && npm test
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

// 敏感字段识别：根据字段名判断是否需要脱敏
describe('isSensitiveKey - 敏感字段识别', () => {
  it('命中 password', () => expect(isSensitiveKey('password')).toBe(true));
  it('大小写不敏感', () => expect(isSensitiveKey('PASSWORD')).toBe(true));
  it('字段名部分包含也触发', () => expect(isSensitiveKey('userToken')).toBe(true));
  it('apikey 命中', () => expect(isSensitiveKey('apikey')).toBe(true));
  // 误判防护：普通字段不能被当成敏感字段，否则日志会丢失可读信息
  it('普通字段不误判', () => expect(isSensitiveKey('username')).toBe(false));
  it('空串不触发', () => expect(isSensitiveKey('')).toBe(false));
});

// 通用遮盖：默认保留首尾各 2 位，中间用 *** 替代
describe('maskSingle - 通用遮盖', () => {
  it('空值返回空串', () => {
    // 空字符串、null、undefined 都统一返回空串，避免出现 "undefined" 字样
    expect(maskSingle('')).toBe('');
    expect(maskSingle(null)).toBe('');
    expect(maskSingle(undefined)).toBe('');
  });
  // 长度不足以保留首尾时，直接整体遮盖，防止泄露全部内容
  it('太短直接全遮', () => expect(maskSingle('138')).toBe('***'));
  it('正常遮盖保留首尾各 2 位', () => expect(maskSingle('18912345678')).toBe('18***78'));
  // 保留位数可配置，便于不同字段使用不同策略
  it('可自定义保留位数', () => expect(maskSingle('abcdefgh', 3, 3)).toBe('abc***fgh'));
});

// 邮箱遮盖：保留首字母与完整域名，隐藏用户名主体
describe('maskEmail - 邮箱遮盖', () => {
  it('空值返回空串', () => expect(maskEmail('')).toBe(''));
  it('无 @ 或 @ 在首位返回全遮', () => {
    // 非法邮箱格式无法安全拆分，直接全遮比猜测更安全
    expect(maskEmail('bad')).toBe('***');
    expect(maskEmail('@example.com')).toBe('***');
  });
  it('保留首字母和域名', () => {
    // 保留域名便于排查问题，同时隐藏用户标识
    expect(maskEmail('zhangsan@example.com')).toBe('z****@example.com');
  });
});

// 手机号遮盖：保留前 3 后 4，符合国内手机号展示习惯
describe('maskMobile - 手机号遮盖', () => {
  it('空值返回空串', () => expect(maskMobile(null)).toBe(''));
  // 不足 7 位无法按“前3后4”拆分，直接全遮
  it('不足 7 位全遮', () => expect(maskMobile('12345')).toBe('***'));
  it('保留前 3 后 4', () => expect(maskMobile('18912345678')).toBe('189****5678'));
});

// 递归脱敏：对象、数组、嵌套结构逐层处理
describe('maskParams - 递归脱敏', () => {
  it('基本类型原样返回', () => {
    // 非对象的基本类型没有字段名，无法判断敏感性，原样返回
    expect(maskParams(42)).toBe(42);
    expect(maskParams('hello')).toBe('hello');
    expect(maskParams(null)).toBe(null);
  });
  it('敏感字段按类型选策略', () => {
    // mobile 走手机号策略、email 走邮箱策略、password 走通用遮盖策略
    expect(maskParams({ mobile: '18912345678' })).toEqual({ mobile: '189****5678' });
    expect(maskParams({ email: 'zhangsan@example.com' })).toEqual({
      email: 'z****@example.com'
    });
    expect(maskParams({ password: 'secret123' })).toEqual({ password: 'se***23' });
  });
  it('非字符串的敏感字段直接全遮', () => {
    // 敏感字段值是对象/数字时无法逐字符遮盖，整体替换为 *** 最安全
    expect(maskParams({ token: { a: 1 } })).toEqual({ token: '***' });
  });
  it('敏感字段为 null 时保留 null', () => {
    // null 本身不包含信息，保留 null 便于前端判断“没有值”
    expect(maskParams({ password: null })).toEqual({ password: null });
  });
  it('非敏感字段保留并递归', () => {
    // 普通字段（name）保留，嵌套对象里的 password 仍要被脱敏
    expect(maskParams({ name: '张三', nested: { password: '12345678' } })).toEqual({
      name: '张三',
      nested: { password: '12***78' }
    });
  });
  it('数组逐项递归', () => {
    // 数组每个元素都要独立脱敏，不能只处理第一个
    expect(maskParams([{ token: 'abc' }])).toEqual([{ token: '***' }]);
  });
  it('返回新对象，不修改原对象', () => {
    // 重要约束：脱敏必须是纯函数，不能把业务代码手里的原始数据改掉
    const original = { password: 'secret123' };
    const masked = maskParams(original);
    expect(masked).not.toBe(original);
    expect(original.password).toBe('secret123');
  });
});

// 请求头脱敏：复用 maskParams 逻辑处理 headers
describe('maskHeaders - 请求头脱敏', () => {
  it('等价于 maskParams，Bearer token 首尾各保留 2 位', () => {
    // authorization 命中敏感字段，按通用策略保留首尾各 2 位
    expect(maskHeaders({ authorization: 'Bearer abc.def' })).toEqual({
      authorization: 'Be***ef'
    });
  });
});
