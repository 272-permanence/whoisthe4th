/**
 * @file 语义检索词典单元测试
 * @author 第八组
 * @date 2026-12-14
 * @description 覆盖停用词剔除、错别字纠正、意图扩展三条检索前置逻辑。
 *
 * 【测试对象】
 *   backend/src/search/lexicon.ts，是搜索/问答链路在进入向量检索或 ES 之前的
 *   “文本预处理”层，负责把用户的口语化提问清洗成更利于检索的关键词：
 *     1. stripStopPhrases —— 去掉“请问/我想/吗”等无意义口语成分
 *     2. correctTypos     —— 纠正景区专有名词的常见错别字
 *     3. expandSemantic   —— 根据意图把“纪念品”扩展成“冰箱贴/明信片”等同义词
 *
 * 【测试方式】
 *   纯函数直测：不依赖 ES、不依赖词库文件外的任何服务，毫秒级执行。
 *
 * 【运行方式】
 *   cd backend && npm test
 */

import { describe, it, expect } from 'vitest';
import { stripStopPhrases, correctTypos, expandSemantic } from '../lexicon.js';

// 第一层：口语停用词剔除
describe('stripStopPhrases - 口语停用词剔除', () => {
  it('移除“请问 / 我想 / 吗”等口语成分', () => {
    // 清洗后只保留真正有检索价值的实体词“买点纪念品”
    expect(stripStopPhrases('请问我想买点纪念品吗')).toBe('买点纪念品');
  });

  it('保留实体词，并把多余空白压缩为单空格', () => {
    // 顺带做空白归一化，避免多个空格影响后续分词
    const result = stripStopPhrases('  推荐   西湖  的  路线  ');
    expect(result).toBe('西湖 路线');
  });

  it('全是停用词时返回空串', () => {
    // 整句没有实体词时返回空串，让上层知道“这句话没有有效检索信息”
    expect(stripStopPhrases('我想 请问 推荐 一下')).toBe('');
  });
});

// 第二层：错别字纠正（景区专有名词容易打错）
describe('correctTypos - 错别字纠正', () => {
  it('纠正单个错别字并记录修复项', () => {
    // corrected 是纠正后的文本，fixes 记录“从什么改成了什么”，可用于埋点或调试
    const { corrected, fixes } = correctTypos('西胡');
    expect(corrected).toBe('西湖');
    expect(fixes).toEqual([{ from: '西胡', to: '西湖' }]);
  });

  it('一次纠正多个错别字', () => {
    // “西胡灵瘾寺” → “西湖灵隐寺”，应记录 2 条修复项
    const { corrected, fixes } = correctTypos('西胡灵瘾寺');
    expect(corrected).toBe('西湖灵隐寺');
    expect(fixes).toHaveLength(2);
  });

  it('无错别字时原样返回且 fixes 为空', () => {
    // 正确输入不能被误改，fixes 必须为空数组而不是 undefined
    const { corrected, fixes } = correctTypos('西湖雷峰塔');
    expect(corrected).toBe('西湖雷峰塔');
    expect(fixes).toEqual([]);
  });
});

// 第三层：意图扩展（把宽泛说法扩展成具体检索词）
describe('expandSemantic - 意图扩展', () => {
  it('命中“纪念品”意图并扩展文创词表', () => {
    // “纪念品”不是具体商品，扩展出“冰箱贴”等具体词，提升召回率
    const { labels, terms } = expandSemantic('我想买点纪念品');
    expect(labels).toContain('文创纪念品');
    expect(terms.map((t) => t.term)).toContain('冰箱贴');
    // 每个扩展词的 boost（权重）必须为正，保证检索时被加权而不是被打压
    expect(terms.every((t) => t.boost > 0)).toBe(true);
  });

  it('一句话命中多个意图', () => {
    // 一句话可以同时命中多个意图，验证多意图并行识别能力
    const { labels } = expandSemantic('带孩子去拍照');
    expect(labels).toContain('亲子出游');
    expect(labels).toContain('拍照打卡');
  });

  it('无触发词时不扩展', () => {
    // 没有命中任何意图时，labels 和 terms 都应为空数组
    const { labels, terms } = expandSemantic('今天天气不错');
    expect(labels).toEqual([]);
    expect(terms).toEqual([]);
  });

  it('保留停用词之外的实体作为 residual', () => {
    // residual 是“去掉停用词后剩下的实体”，用于兜底检索，不能丢
    const { residual } = expandSemantic('推荐 西湖 纪念品');
    expect(residual).toContain('西湖');
  });

  it('residual 过滤掉单字片段', () => {
    // 单个汉字检索价值低且噪声大，residual 中所有片段长度应 >= 2
    const { residual } = expandSemantic('推荐 西湖 路线');
    expect(residual.split(' ').every((token) => token.length >= 2)).toBe(true);
  });
});
