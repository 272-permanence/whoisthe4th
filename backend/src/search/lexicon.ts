/**
 * @file 语义扩展与常见错别字词典
 * @author 第八组（成员C）
 * @description 无外部向量服务时，用「意图词表 + 同义扩展」实现可解释的轻量语义检索；
 *              配置 EMBEDDING_API_URL 后可无缝切换到 bge-m3 向量检索。
 */

/** 一条语义规则：命中 triggers 中任意词，就把 expand 里的词加权加进查询 */
export interface SemanticRule {
  /** 规则名，便于前端展示“已按 xx 意图扩展” */
  label: string;
  /** 触发词 */
  triggers: string[];
  /** 扩展词与权重 */
  expand: Array<{ term: string; boost: number }>;
}

/** 景区场景的语义规则表 */
export const SEMANTIC_RULES: SemanticRule[] = [
  {
    label: '文创纪念品',
    triggers: ['纪念品', '伴手礼', '特产', '礼物', '纪念', '带点什么', '买点啥'],
    expand: [
      { term: '文创', boost: 2.5 },
      { term: '冰箱贴', boost: 2 },
      { term: '折扇', boost: 1.8 },
      { term: '明信片', boost: 1.8 },
      { term: '集章册', boost: 1.6 }
    ]
  },
  {
    label: '餐饮美食',
    triggers: ['吃饭', '美食', '小吃', '饿', '餐厅', '好吃', '吃点什么'],
    expand: [
      { term: '餐饮', boost: 2.5 },
      { term: '小吃', boost: 2.2 },
      { term: '食品', boost: 2 },
      { term: '特产', boost: 1.6 },
      { term: '茶点', boost: 1.4 }
    ]
  },
  {
    label: '拍照打卡',
    triggers: ['拍照', '打卡', '出片', '摄影', '风景好', '看风景'],
    expand: [
      { term: '观景台', boost: 2.4 },
      { term: '打卡', boost: 2.2 },
      { term: '日出', boost: 1.8 },
      { term: '云海', boost: 1.8 },
      { term: '夜景', boost: 1.6 }
    ]
  },
  {
    label: '亲子出游',
    triggers: ['带孩子', '亲子', '小朋友', '儿童', '遛娃'],
    expand: [
      { term: '亲子', boost: 2.4 },
      { term: '乐园', boost: 2 },
      { term: '互动体验', boost: 1.8 },
      { term: '手作', boost: 1.6 }
    ]
  },
  {
    label: '住宿休息',
    triggers: ['住哪', '住宿', '酒店', '民宿', '过夜', '休息'],
    expand: [
      { term: '民宿', boost: 2.4 },
      { term: '酒店', boost: 2.4 },
      { term: '客栈', boost: 1.8 },
      { term: '山景房', boost: 1.5 }
    ]
  },
  {
    label: '路线导览',
    triggers: ['怎么走', '路线', '导览', '攻略', '一日游', '半日游'],
    expand: [
      { term: '路线', boost: 2.5 },
      { term: '导览', boost: 2.2 },
      { term: '一日游', boost: 1.8 },
      { term: '步行', boost: 1.4 }
    ]
  },
  {
    label: '老人友好',
    triggers: ['老人', '长辈', '腿脚不便', '轻松', '不爬山'],
    expand: [
      { term: '平缓', boost: 2.2 },
      { term: '电瓶车', boost: 2 },
      { term: '索道', boost: 1.8 },
      { term: '休息区', boost: 1.5 }
    ]
  }
];

/** 语义检索时从自然语言里剔除的口语化成分 */
export const STOP_PHRASES = [
  '我想', '我要', '想买', '想问', '请问', '有没有', '有什么', '推荐', '一下', '帮我', '能不能',
  '哪里', '什么', '怎么', '可以', '附近', '这边', '那边', '的', '吗', '呢', '啊', '吧'
];

/** 常见错别字 → 正确词（在 fuzzy 检索前先做一次显式纠正） */
export const TYPO_DICT: Record<string, string> = {
  西胡: '西湖',
  故功: '故宫',
  灵瘾寺: '灵隐寺',
  雷峰踏: '雷峰塔',
  千岛胡: '千岛湖',
  纪念平: '纪念品',
  明信偏: '明信片',
  名信片: '明信片',
  冰箱帖: '冰箱贴',
  冰香贴: '冰箱贴',
  观井台: '观景台',
  索到: '索道',
  通漂: '通票',
  折散: '折扇',
  挂花糕: '桂花糕',
  葛根份: '葛根粉',
  银实: '银饰',
  纪年币: '纪念币',
  观观车: '观光车',
  特产平: '特产'
};

/**
 * 从查询串中剔除口语停用词
 * @param query 原始查询
 */
export function stripStopPhrases(query: string): string {
  let result = query.trim();
  for (const phrase of STOP_PHRASES) {
    result = result.split(phrase).join(' ');
  }
  return result.replace(/\s+/g, ' ').trim();
}

/**
 * 显式纠错：把词典中的错别字替换为正确词
 * @param query 查询串
 * @returns 纠正后的查询与命中的纠正项
 */
export function correctTypos(query: string): { corrected: string; fixes: Array<{ from: string; to: string }> } {
  let corrected = query;
  const fixes: Array<{ from: string; to: string }> = [];
  for (const [wrong, right] of Object.entries(TYPO_DICT)) {
    if (corrected.includes(wrong)) {
      corrected = corrected.split(wrong).join(right);
      fixes.push({ from: wrong, to: right });
    }
  }
  return { corrected, fixes };
}

/**
 * 根据语义规则扩展查询词
 * @param query 查询串
 * @returns 命中的规则标签与扩展词
 */
export function expandSemantic(query: string): { labels: string[]; terms: Array<{ term: string; boost: number }>; residual: string } {
  const labels: string[] = [];
  const terms: Array<{ term: string; boost: number }> = [];
  const stripped = stripStopPhrases(query);
  for (const rule of SEMANTIC_RULES) {
    if (rule.triggers.some((trigger) => query.includes(trigger))) {
      labels.push(rule.label);
      terms.push(...rule.expand);
    }
  }
  // 去掉停用词后剩余的实体词（如“西湖 纪念品”中的“西湖”），作为高权重查询词
  const residual = stripped
    .split(' ')
    .filter((token) => token.length >= 2 && !terms.some((item) => item.term === token))
    .join(' ');
  return { labels, terms, residual };
}
