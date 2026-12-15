/**
 * @file 语义检索词典单元测试
 * @author 第八组
 * @date 2026-12-14
 * @description 覆盖停用词剔除、错别字纠正、意图扩展三条检索前置逻辑。
 */

import { describe, it, expect } from 'vitest';
import { stripStopPhrases, correctTypos, expandSemantic } from '../lexicon.js';

describe('stripStopPhrases - 口语停用词剔除', () => {
  it('移除“请问 / 我想 / 吗”等口语成分', () => {
    expect(stripStopPhrases('请问我想买点纪念品吗')).toBe('买点纪念品');
  });

  it('保留实体词，并把多余空白压缩为单空格', () => {
    const result = stripStopPhrases('  推荐   西湖  的  路线  ');
    expect(result).toBe('西湖 路线');
  });

  it('全是停用词时返回空串', () => {
    expect(stripStopPhrases('我想 请问 推荐 一下')).toBe('');
  });
});

describe('correctTypos - 错别字纠正', () => {
  it('纠正单个错别字并记录修复项', () => {
    const { corrected, fixes } = correctTypos('西胡');
    expect(corrected).toBe('西湖');
    expect(fixes).toEqual([{ from: '西胡', to: '西湖' }]);
  });

  it('一次纠正多个错别字', () => {
    const { corrected, fixes } = correctTypos('西胡灵瘾寺');
    expect(corrected).toBe('西湖灵隐寺');
    expect(fixes).toHaveLength(2);
  });

  it('无错别字时原样返回且 fixes 为空', () => {
    const { corrected, fixes } = correctTypos('西湖雷峰塔');
    expect(corrected).toBe('西湖雷峰塔');
    expect(fixes).toEqual([]);
  });
});

describe('expandSemantic - 意图扩展', () => {
  it('命中“纪念品”意图并扩展文创词表', () => {
    const { labels, terms } = expandSemantic('我想买点纪念品');
    expect(labels).toContain('文创纪念品');
    expect(terms.map((t) => t.term)).toContain('冰箱贴');
    expect(terms.every((t) => t.boost > 0)).toBe(true);
  });

  it('一句话命中多个意图', () => {
    const { labels } = expandSemantic('带孩子去拍照');
    expect(labels).toContain('亲子出游');
    expect(labels).toContain('拍照打卡');
  });

  it('无触发词时不扩展', () => {
    const { labels, terms } = expandSemantic('今天天气不错');
    expect(labels).toEqual([]);
    expect(terms).toEqual([]);
  });

  it('保留停用词之外的实体作为 residual', () => {
    const { residual } = expandSemantic('推荐 西湖 纪念品');
    expect(residual).toContain('西湖');
  });

  it('residual 过滤掉单字片段', () => {
    const { residual } = expandSemantic('推荐 西湖 路线');
    expect(residual.split(' ').every((token) => token.length >= 2)).toBe(true);
  });
});
