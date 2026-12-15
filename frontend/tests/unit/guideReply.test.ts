/**
 * @file guideReply 工具函数单元测试
 * @author 第八组
 * @date 2026-12-12
 * @description 覆盖中文分句与同步兜底回复，这两个函数是流式 TTS 播报链路的基础。
 *
 * 【测试对象】
 *   frontend/src/utils/guideReply.ts 中的两个函数：
 *     - splitSentences      ：把 AI 回复按标点切成短句，逐句送 TTS 播报，
 *                             避免一次性等整段语音合成完成，提升“开口速度”
 *     - buildGuideReplySync ：当流式接口不可用时的同步兜底回复，
 *                             保证用户无论如何都能拿到一句可读的答复
 *
 * 【测试方式】
 *   纯函数直测：输入字符串，断言切分结果 / 兜底文案，不涉及网络与音频设备。
 *
 * 【运行方式】
 *   cd frontend && npm test
 */

import { describe, it, expect } from 'vitest';
import { splitSentences, buildGuideReplySync } from '../../src/utils/guideReply';

describe('splitSentences - 中文分句', () => {
  it('按句号、问号、感叹号、分号、换行拆分并保留标点', () => {
    // 五种分隔符都要识别，且标点要保留在句末（TTS 依靠标点控制停顿）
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
    // 没有标点就整句作为一段，不能丢内容
    expect(splitSentences('没有标点的一段话')).toEqual(['没有标点的一段话']);
  });

  it('空字符串返回空数组', () => {
    // 空输入返回空数组，调用方可直接 for 循环、无需额外判空
    expect(splitSentences('')).toEqual([]);
  });

  it('纯空白字符返回空数组', () => {
    // 空白不能产生“空句子”，否则 TTS 会播报空片段
    expect(splitSentences('   \n\n  ')).toEqual([]);
  });

  it('去除每句首尾空白但保留句子内部空格', () => {
    // 只裁剪每句首尾空白，句子内部的空格属于内容，不能动
    expect(splitSentences('  第一句。 第二句。 ')).toEqual(['第一句。', '第二句。']);
  });
});

describe('buildGuideReplySync - 同步兜底回复', () => {
  it('回复中应包含用户问题原文', () => {
    // 兜底回复必须回显用户问题，避免用户觉得“答非所问”
    expect(buildGuideReplySync('西湖怎么玩')).toContain('西湖怎么玩');
  });

  it('空问题也应返回非空字符串', () => {
    // 极端边界：即使问题为空，也必须返回非空文案，不能让界面显示空白
    expect(buildGuideReplySync('').length).toBeGreaterThan(0);
  });
});
