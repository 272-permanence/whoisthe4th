/**
 * @file 请求体轻量 schema 校验
 * @author 第八组（成员C）
 * @date 2026-12-19
 * @description 不引入额外依赖的字段校验工具：类型、必填、长度、正则，
 *              并剔除未声明字段，避免批量赋值（mass assignment）把不该改的字段带进业务层。
 *              用法：
 *                const body = validateBody(req.body, {
 *                  email: { required: true, type: 'string', maxLength: 254, pattern: EMAIL_REGEX, label: '邮箱' }
 *                });
 */
import { HttpError } from './httpError.js';
import { ErrorCodeEnum } from '../constants/errorCodes.js';

/** 单个字段的校验规则 */
export interface FieldRule {
  /** 是否必填（undefined / null / 空串视为未填） */
  required?: boolean;
  /** 期望的 JS 类型 */
  type?: 'string' | 'number' | 'boolean';
  /** 字符串最小长度 */
  minLength?: number;
  /** 字符串最大长度 */
  maxLength?: number;
  /** 正则约束（仅对字符串生效） */
  pattern?: RegExp;
  /** 错误提示里的字段中文名 */
  label?: string;
}

/**
 * 校验请求体并返回清洗后的对象
 * @param body 原始 req.body
 * @param rules 字段规则集
 * @returns 只包含已声明字段的新对象
 */
export function validateBody(body: unknown, rules: Record<string, FieldRule>): Record<string, unknown> {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, ErrorCodeEnum.INVALID_PARAM, '请求体格式错误，应为 JSON 对象');
  }
  const source = body as Record<string, unknown>;
  const cleaned: Record<string, unknown> = {};

  for (const [key, rule] of Object.entries(rules)) {
    const value = source[key];
    const label = rule.label ?? key;

    if (value === undefined || value === null || value === '') {
      if (rule.required) {
        throw new HttpError(400, ErrorCodeEnum.INVALID_PARAM, `${label}不能为空`);
      }
      continue;
    }
    if (rule.type && typeof value !== rule.type) {
      throw new HttpError(400, ErrorCodeEnum.INVALID_PARAM, `${label}类型不正确`);
    }
    if (rule.type === 'string') {
      const text = value as string;
      if (rule.minLength !== undefined && text.length < rule.minLength) {
        throw new HttpError(400, ErrorCodeEnum.INVALID_PARAM, `${label}长度不能少于 ${rule.minLength} 位`);
      }
      if (rule.maxLength !== undefined && text.length > rule.maxLength) {
        throw new HttpError(400, ErrorCodeEnum.INVALID_PARAM, `${label}长度不能超过 ${rule.maxLength} 位`);
      }
      if (rule.pattern && !rule.pattern.test(text)) {
        throw new HttpError(400, ErrorCodeEnum.INVALID_PARAM, `${label}格式不正确`);
      }
    }
    cleaned[key] = value;
  }

  return cleaned;
}
