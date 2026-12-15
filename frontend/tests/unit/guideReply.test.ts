/**
 * @file guideReply 工具函数单元测试
 * @author 第八组
 * @date 2026-12-12
 * @description 覆盖中文分句与同步兜底回复，这两个函数是流式 TTS 播报链路的基础。
 */

import { describe, it, expect } from 'vitest';
import { splitSentences, buildGuideReplySync } from '../../src/utils/guideReply';

describe('splitSentences - 中文分句', () => {
  it('按句号、问号、感叹号、分号、换行拆分并保留标点', () => {
    expect(splitSentences('今天天气好。明天呢？太好了！就这样；结束\n下一行')).toEqual([
      '今天天气好。',
      '明天呢？',
      '太好了！',
      '就这样；',
      '结束',
      '下一行',
    ]);
  });

  it('无标点时返回整句', () => {
    expect(splitSentences('没有标点的一段话')).toEqual(['没有标点的一段话']);
  });

  it('空字符串返回空数组', () => {
    expect(splitSentences('')).toEqual([]);
  });

  it('纯空白字符返回空数组', () => {
    expect(splitSentences('   \n\n  ')).toEqual([]);
  });

  it('去除每句首尾空白但保留句子内部空格', () => {
    expect(splitSentences('  第一句。 第二句。 ')).toEqual(['第一句。', '第二句。']);
  });
});

describe('buildGuideReplySync - 同步兜底回复', () => {
  it('回复中应包含用户问题原文', () => {
    expect(buildGuideReplySync('西湖怎么玩')).toContain('西湖怎么玩');
  });

  it('空问题也应返回非空字符串', () => {
    expect(buildGuideReplySync('').length).toBeGreaterThan(0);
  });
});
