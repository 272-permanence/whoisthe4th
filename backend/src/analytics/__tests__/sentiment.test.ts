/**
 * @file 情感分析单元测试
 * @author 第八组
 * @date 2026-10-15
 * @description 测试 sentiment.ts 的分析逻辑，覆盖正面、负面、中性、否定反转等场景
 *
 * 【测试对象】
 *   backend/src/analytics/sentiment.ts 中的 analyzeSentiment()，
 *   它负责对用户对数字人说的话做情感倾向判断，返回 { label, score }：
 *     - label: 'positive' | 'negative' | 'neutral'，情感标签
 *     - score: -1 ~ 1 之间的分数，正数偏正面、负数偏负面、0 为中性
 *
 * 【测试方式】
 *   纯函数直测：直接 import 真实实现，喂入文本、断言输出，
 *   不需要 mock、不连数据库、不发网络请求，毫秒级执行。
 *
 * 【运行方式】
 *   cd backend && npm test
 */

import { describe, it, expect } from 'vitest';
import { analyzeSentiment } from '../sentiment.js';

describe('analyzeSentiment - 情感分析', () => {
  // 正面情感：命中正面词应给出 positive 且分数为正
  describe('正面情感', () => {
    it('包含正面词汇应返回 positive 且 score > 0', () => {
      // 输入含“美”“喜欢”两个正面词，期望判为正面且得分为正
      const result = analyzeSentiment('风景真美，太喜欢了');
      expect(result.label).toBe('positive');
      expect(result.score).toBeGreaterThan(0);
    });

    it('多个正面词汇得分仍为 1（100% 正面）', () => {
      // 全为正面词时，得分应封顶为 1，验证分数上限裁剪逻辑
      const result = analyzeSentiment('好棒完美喜欢');
      expect(result.label).toBe('positive');
      expect(result.score).toBe(1);
    });
  });

  // 负面情感：命中负面词应给出 negative 且分数为负
  describe('负面情感', () => {
    it('包含负面词汇应返回 negative 且 score < 0', () => {
      // 输入含“差”“失望”两个负面词，期望判为负面且得分为负
      const result = analyzeSentiment('这里太差了，很失望');
      expect(result.label).toBe('negative');
      expect(result.score).toBeLessThan(0);
    });
  });

  // 中性情感：没有情感词时应判为中性
  describe('中性情感', () => {
    it('无情感词汇应返回 neutral 且 score = 0', () => {
      // 纯问句不含情感词，期望中性、得分为 0
      const result = analyzeSentiment('请问几点开门');
      expect(result.label).toBe('neutral');
      expect(result.score).toBe(0);
    });

    it('空字符串应返回 neutral', () => {
      // 边界输入：空串不能抛错，应安全返回中性结果
      const result = analyzeSentiment('');
      expect(result.label).toBe('neutral');
      expect(result.score).toBe(0);
    });
  });

  // 否定词反转：这是情感分析最容易出错的逻辑，重点覆盖
  describe('否定词反转', () => {
    it('否定词 + 正面词应反转为负面', () => {
      // “不” + “好看” → 正面词被否定，应整体判为负面
      const result = analyzeSentiment('不好看');
      expect(result.label).toBe('negative');
      expect(result.score).toBeLessThan(0);
    });

    it('否定词 + 负面词应反转为正面', () => {
      // “不” + “差” → 负面词被否定，应整体判为正面
      const result = analyzeSentiment('不差');
      expect(result.label).toBe('positive');
      expect(result.score).toBeGreaterThan(0);
    });

    it('否定词应只影响紧邻的下一个词', () => {
      // 设计约束：否定词的作用范围只有一个词，不能跨词生效
      // "不是很好" → "不" + "是" 不算反转，"好" 仍为正面
      const result = analyzeSentiment('不是很好');
      // 否定词"不"紧邻"是"（不是情感词），不反转"好"，所以应该是正面
      expect(result.score).toBeGreaterThan(0);
    });
  });

  // 混合情感：正负词同时出现时，按净得分（正负相抵）判定
  describe('混合情感', () => {
    it('正面和负面词汇数量相等时应返回 neutral', () => {
      const result = analyzeSentiment('好差'); // 好 +1，差 -1
      expect(result.label).toBe('neutral');
      expect(result.score).toBe(0);
    });

    it('正面多于负面时应返回 positive', () => {
      const result = analyzeSentiment('好棒差'); // 好+1, 棒+1, 差-1 = +1
      expect(result.label).toBe('positive');
    });
  });

  // 边界情况：非自然语言输入不能导致异常或误判
  describe('边界情况', () => {
    it('纯数字和符号应返回 neutral', () => {
      // 纯数字不含情感信息，应判中性而不是报错
      const result = analyzeSentiment('12345');
      expect(result.label).toBe('neutral');
    });

    it('特殊字符不影响分析', () => {
      // 标点与特殊符号应被忽略，不影响情感词“好”的识别
      const result = analyzeSentiment('好！@#￥%');
      expect(result.label).toBe('positive');
    });
  });
});
