/**
 * @file 搜索服务：全文 / 联想 / 语义 / 纠错 / 深分页
 * @author 第八组（成员C）
 */

import type { Product } from '../services/authDb.js';
import type { PoiItem } from '../services/poiService.js';
import {
  countDocs,
  es,
  ES_BIG_INDEX,
  ES_INDEX,
  ES_LOST_INDEX,
  ES_POI_INDEX,
  type EsError
} from './esClient.js';
import { correctTypos, expandSemantic, stripStopPhrases } from './lexicon.js';

/** 搜索模式：smart 为默认智能检索（纠错+语义+模糊一体） */
export type SearchMode = 'smart' | 'fulltext' | 'semantic' | 'fuzzy';

/** 业务搜索范围：商品 / 景点 / 失物招领；不传则三库全搜 */
export type SearchKind = 'product' | 'poi' | 'lost';

/**
 * 根据业务范围解析要查询的索引
 * @param kind 业务类型，缺省时对三个业务索引联合检索
 */
function resolveIndices(kind?: string): string[] {
  if (kind === 'poi') return [ES_POI_INDEX];
  if (kind === 'lost') return [ES_LOST_INDEX];
  if (kind === 'product') return [ES_INDEX];
  return [ES_INDEX, ES_POI_INDEX, ES_LOST_INDEX];
}

/** 一条搜索结果 */
export interface SearchHit {
  id: number;
  kind: string;
  title: string;
  summary: string;
  description: string;
  category: string;
  price: number | null;
  rating: number | null;
  popularity: number;
  tags: string[];
  /** 高亮片段（含 <em> 标签） */
  highlight: {
    title?: string;
    summary?: string;
    description?: string;
    tags?: string[];
    city?: string;
    'category.text'?: string[];
  };
}

/** 搜索结果集 */
export interface SearchResult {
  total: number;
  took: number;
  page: number;
  size: number;
  mode: SearchMode;
  /** 语义扩展命中的意图 */
  intents?: string[];
  /** 语义扩展出的词 */
  expanded?: string[];
  /** 错别字纠正项 */
  fixes?: Array<{ from: string; to: string }>;
  /** 无结果时给出的纠正建议 */
  didYouMean?: string;
  hits: SearchHit[];
}

/** ES 命中结构（仅用到的字段） */
interface EsHit {
  _id: string;
  _score: number;
  _source: Record<string, unknown>;
  highlight?: Record<string, string[]>;
}

/** ES search 响应 */
interface EsSearchResponse {
  took: number;
  hits: {
    total: { value: number } | number;
    hits: EsHit[];
  };
  suggest?: Record<string, Array<{ options: Array<{ text: string; _source?: Record<string, unknown> }> }>>;
}

/** 把商品实体转换成 ES 文档 */
export function productToDoc(product: Product): Record<string, unknown> & { id: number } {
  // 联想词：商品名、分类、城市与通用文创词，保证输入“西/杭/文/纪”等单字也能出候选
  const keywords = [product.name, product.category ?? '', '西湖', '杭州', '文创', '纪念品', '特产'].filter(Boolean);
  return {
    id: product.id,
    kind: 'product',
    title: product.name,
    summary: product.description ?? '',
    description: product.description ?? '',
    category: product.category ?? '',
    tags: [product.category ?? ''].filter(Boolean),
    city: '西湖',
    price: product.price,
    rating: 4.6,
    popularity: product.sales ?? 0,
    suggest: keywords,
    updated_at: product.updated_at || new Date().toISOString()
  };
}

/** 把景点实体转换成 ES 文档 */
export function poiToDoc(poi: PoiItem): Record<string, unknown> & { id: number } {
  const categoryLabel = String(poi.category ?? '');
  const keywords = [poi.name, categoryLabel, '西湖', '杭州', '景点', '导览'].filter(Boolean);
  return {
    id: poi.id,
    kind: 'poi',
    title: poi.name,
    summary: poi.description ?? '',
    description: poi.description ?? '',
    category: categoryLabel,
    tags: [categoryLabel, poi.location ?? ''].filter(Boolean),
    city: '西湖',
    price: null,
    rating: 4.8,
    popularity: 100,
    suggest: keywords,
    updated_at: new Date().toISOString()
  };
}

/** 失物招领条目（MySQL lost_found 表） */
export interface LostFoundItem {
  id: number;
  type: 'lost' | 'found';
  category: string;
  title: string;
  description: string | null;
  location: string | null;
  publisher_name: string | null;
  status: string;
  created_at: string | Date;
}

/** 把失物招领条目转换成 ES 文档 */
export function lostFoundToDoc(item: LostFoundItem): Record<string, unknown> & { id: number } {
  const typeLabel = item.type === 'lost' ? '寻物启事' : '失物招领';
  const keywords = [item.title, typeLabel, item.category, '失物', '招领'].filter(Boolean);
  return {
    id: item.id,
    kind: 'lost',
    title: item.title,
    summary: item.description ?? item.location ?? '',
    description: item.description ?? '',
    category: item.category || typeLabel,
    tags: [typeLabel, item.category, item.location ?? ''].filter(Boolean),
    city: '西湖',
    price: null,
    rating: 4.5,
    popularity: 0,
    suggest: keywords,
    updated_at: new Date(item.created_at || Date.now()).toISOString()
  };
}

/**
 * 高亮片段净化：只保留后端自己生成的 <em> 标签，其余 HTML 全部转义
 * @description 前端用 v-html 渲染高亮，若文档里混入 <script> 或 <img onerror>，
 *              会形成存储型 XSS。这里先整体转义，再把 <em> 还原回来。
 */
function sanitizeHighlight(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/&lt;em&gt;/g, '<em>')
    .replace(/&lt;\/em&gt;/g, '</em>');
}

/** 把 ES 响应映射为业务结果 */
function mapHits(hits: EsHit[]): SearchHit[] {
  return hits.map((hit) => ({
    id: Number(hit._source.id ?? hit._id),
    kind: String(hit._source.kind ?? ''),
    title: String(hit._source.title ?? ''),
    summary: String(hit._source.summary ?? ''),
    description: String(hit._source.description ?? ''),
    category: String(hit._source.category ?? ''),
    price: hit._source.price == null ? null : Number(hit._source.price),
    rating: hit._source.rating == null ? null : Number(hit._source.rating),
    popularity: Number(hit._source.popularity ?? 0),
    tags: Array.isArray(hit._source.tags) ? (hit._source.tags as unknown[]).map(String) : [],
    highlight: {
      title: hit.highlight?.title?.[0] ? sanitizeHighlight(hit.highlight.title[0]) : undefined,
      summary: hit.highlight?.summary?.[0] ? sanitizeHighlight(hit.highlight.summary[0]) : undefined,
      description: hit.highlight?.description?.[0] ? sanitizeHighlight(hit.highlight.description[0]) : undefined,
      tags: Array.isArray(hit.highlight?.tags) ? hit.highlight.tags.map((tag) => sanitizeHighlight(String(tag))) : undefined,
      city: hit.highlight?.city?.[0] ? sanitizeHighlight(hit.highlight.city[0]) : undefined,
      'category.text': hit.highlight?.['category.text']
        ? hit.highlight['category.text'].map((item) => sanitizeHighlight(String(item)))
        : undefined
    }
  }));
}

/** 高亮配置：匹配词用 <em> 包裹 */
const HIGHLIGHT = {
  pre_tags: ['<em>'],
  post_tags: ['</em>'],
  fields: {
    title: { number_of_fragments: 0 },
    summary: { fragment_size: 90, number_of_fragments: 1 },
    description: { fragment_size: 90, number_of_fragments: 1 },
    'category.text': { number_of_fragments: 0 },
    tags: { number_of_fragments: 0 },
    city: { number_of_fragments: 0 }
  }
};

/**
 * 全文检索（含分类过滤与高亮）
 */
export async function fullTextSearch(params: {
  q: string;
  category?: string;
  page?: number;
  size?: number;
  index?: string;
  kind?: string;
}): Promise<SearchResult> {
  const page = Math.max(1, params.page ?? 1);
  const size = Math.min(50, Math.max(1, params.size ?? 10));
  const index = params.index || resolveIndices(params.kind).join(',');
  const query = params.q.trim();

  const filter = params.category ? [{ term: { category: params.category } }] : [];
  const response = await es<EsSearchResponse>('GET', `/${index}/_search`, {
    from: (page - 1) * size,
    size,
    track_total_hits: true,
    query: {
      bool: {
        should: [
          {
            multi_match: {
              query,
              fields: ['title^4', 'title.prefix^2', 'summary^1.5', 'description', 'category.text^1.2'],
              type: 'best_fields',
              operator: 'or'
            }
          },
          { term: { 'title.raw': { value: query, boost: 6 } } }
        ],
        minimum_should_match: 1,
        filter
      }
    },
    highlight: HIGHLIGHT
  });

  const total = typeof response.hits.total === 'number' ? response.hits.total : response.hits.total.value;
  return {
    total,
    took: response.took,
    page,
    size,
    mode: 'fulltext',
    hits: mapHits(response.hits.hits)
  };
}

/**
 * 搜索联想：completion suggester（带模糊）+ 前缀匹配兜底
 * @param q 已输入前缀
 * @param limit 返回条数
 */
export async function suggest(q: string, limit = 8, kind?: string): Promise<string[]> {
  const prefix = q.trim();
  if (!prefix) return [];
  const index = resolveIndices(kind).join(',');
  const response = await es<EsSearchResponse>('GET', `/${index}/_search`, {
    _source: false,
    size: 0,
    suggest: {
      title_suggest: {
        prefix,
        completion: {
          field: 'suggest',
          size: limit,
          skip_duplicates: true,
          fuzzy: { fuzziness: 1 }
        }
      }
    }
  });

  const fromSuggest = (response.suggest?.title_suggest?.[0]?.options || []).map((item) => item.text);

  // 前缀兜底：completion 未命中时用 keyword 通配匹配中文任意位置
  if (fromSuggest.length === 0) {
    const fallback = await es<EsSearchResponse>('GET', `/${index}/_search`, {
      _source: ['title'],
      size: limit,
      query: {
        bool: {
          should: [
            { match_phrase_prefix: { 'title.prefix': prefix } },
            { wildcard: { 'title.raw': { value: `*${prefix}*` } } }
          ],
          minimum_should_match: 1
        }
      }
    });
    return Array.from(new Set(fallback.hits.hits.map((hit) => String(hit._source.title ?? '')).filter(Boolean))).slice(0, limit);
  }
  return Array.from(new Set(fromSuggest)).slice(0, limit);
}

/**
 * 智能检索（默认模式）：一次请求内自动完成
 *   1) 错别字纠正（显式词典 + ES fuzziness）
 *   2) 语义扩展（口语意图 → 扩展词加权）
 *   3) 前缀/短语补全兜底，无结果时给出“你是不是想搜”
 * 前端只需一个输入框，不需要让用户选模式。
 */
export async function smartSearch(params: {
  q: string;
  category?: string;
  page?: number;
  size?: number;
  kind?: string;
}): Promise<SearchResult> {
  const page = Math.max(1, params.page ?? 1);
  const size = Math.min(50, Math.max(1, params.size ?? 10));
  const original = params.q.trim();
  const { corrected, fixes } = correctTypos(original);
  const { labels, terms, residual } = expandSemantic(corrected);
  const filter = params.category ? [{ term: { category: params.category } }] : [];
  const index = resolveIndices(params.kind).join(',');

  // 原词（自动模糊）与纠错词双通道，保证错别字也能命中
  const should: Array<Record<string, unknown>> = [
    {
      multi_match: {
        query: corrected,
        fields: ['title^4', 'summary^1.5', 'description', 'category.text^1.2'],
        operator: 'or',
        fuzziness: 'AUTO',
        prefix_length: 1,
        minimum_should_match: '60%',
        boost: 3
      }
    }
  ];
  const stripped = stripStopPhrases(original);
  if (stripped && stripped !== corrected) {
    should.push({
      multi_match: { query: stripped, fields: ['title^3', 'summary^1.5', 'description'], operator: 'or', boost: 2 }
    });
  }
  if (residual) {
    should.push({
      multi_match: { query: residual, fields: ['title^4', 'summary^2', 'city^2'], operator: 'or', boost: 2 }
    });
  }
  for (const item of terms) {
    should.push({
      multi_match: { query: item.term, fields: ['title^2', 'summary', 'category.text^2', 'tags'], boost: item.boost }
    });
  }
  should.push({ match_phrase_prefix: { 'title.prefix': corrected } });

  let response = await es<EsSearchResponse>('GET', `/${index}/_search`, {
    from: (page - 1) * size,
    size,
    track_total_hits: true,
    query: { bool: { should, minimum_should_match: 1, filter } },
    highlight: HIGHLIGHT
  });
  let total = typeof response.hits.total === 'number' ? response.hits.total : response.hits.total.value;

  // 仍然无结果：用联想词兜底重搜一次
  let didYouMean: string | undefined;
  if (total === 0) {
    const guesses = await suggest(corrected, 1, params.kind).catch(() => []);
    if (guesses.length > 0 && guesses[0] !== corrected) {
      didYouMean = guesses[0];
      response = await es<EsSearchResponse>('GET', `/${index}/_search`, {
        from: 0,
        size,
        track_total_hits: true,
        query: { bool: { should, minimum_should_match: 1, filter } },
        highlight: HIGHLIGHT
      }).catch(() => response);
      total = typeof response.hits.total === 'number' ? response.hits.total : response.hits.total.value;
    }
  }

  // ES 高亮只标注“查询显式命中的字段”，语义扩展/模糊命中时可能为空；
  // 这里用命中的关键词做一次兜底标注，保证结果里能看到为什么命中
  // 单字查询（如「索」）ES 不会自动标注，这里保留用户原始输入参与兜底
  const needles = [corrected, stripped, residual, ...terms.map((item) => item.term)].filter(
    (item): item is string => typeof item === 'string' && item.length > 0 && (item.length >= 2 || item === corrected)
  );
  const hits = mapHits(response.hits.hits);
  for (const hit of hits) {
    if (hit.highlight.title || hit.highlight.summary) continue;
    const title = markKeyword(hit.title, needles);
    if (title) {
      hit.highlight.title = title;
      continue;
    }
    const summary = markKeyword(hit.summary, needles) ?? markKeyword(hit.description, needles);
    if (summary) {
      hit.highlight.summary = summary;
      continue;
    }
    // 最后兜底：命中可能只出现在标签/分类上（如“文创”），把标签作为匹配证据展示
    const tags = markKeyword(hit.tags.join(' / '), needles);
    if (tags) hit.highlight.tags = [tags];
  }

  return {
    total,
    took: response.took,
    page,
    size,
    mode: 'smart',
    intents: labels,
    expanded: terms.map((item) => item.term),
    fixes,
    didYouMean,
    hits
  };
}

/** 在文本中标注首个命中的关键词（用于高亮兜底） */
function markKeyword(text: string | undefined | null, needles: string[]): string | undefined {
  if (!text) return undefined;
  // 先转义原文，避免文档里的 HTML 被当成标签输出
  const safeText = sanitizeHighlight(text);
  for (const needle of needles) {
    const safeNeedle = sanitizeHighlight(needle);
    if (safeText.includes(safeNeedle)) return safeText.replace(safeNeedle, `<em>${safeNeedle}</em>`);
  }
  return undefined;
}

/**
 * 语义检索：停用词剔除 + 意图扩展 + 加权检索
 */
export async function semanticSearch(params: {
  q: string;
  category?: string;
  page?: number;
  size?: number;
  kind?: string;
}): Promise<SearchResult> {
  const page = Math.max(1, params.page ?? 1);
  const size = Math.min(50, Math.max(1, params.size ?? 10));
  const original = params.q.trim();
  const { labels, terms, residual } = expandSemantic(original);

  // 构造 should 子句：原查询 + 扩展词
  const should: Array<Record<string, unknown>> = [
    {
      multi_match: {
        query: stripStopPhrases(original) || original,
        fields: ['title^3', 'summary^1.5', 'description', 'category.text'],
        operator: 'or',
        boost: 1.5
      }
    }
  ];
  if (residual) {
    should.push({
      multi_match: {
        query: residual,
        fields: ['title^4', 'summary^2', 'description', 'city^2'],
        operator: 'or',
        boost: 2
      }
    });
  }
  for (const item of terms) {
    should.push({
      multi_match: {
        query: item.term,
        fields: ['title^2', 'summary', 'category.text^2', 'tags'],
        boost: item.boost
      }
    });
  }

  const filter = params.category ? [{ term: { category: params.category } }] : [];
  const response = await es<EsSearchResponse>('GET', `/${resolveIndices(params.kind).join(',')}/_search`, {
    from: (page - 1) * size,
    size,
    track_total_hits: true,
    query: { bool: { should, minimum_should_match: 1, filter } },
    highlight: HIGHLIGHT
  });

  const total = typeof response.hits.total === 'number' ? response.hits.total : response.hits.total.value;
  return {
    total,
    took: response.took,
    page,
    size,
    mode: 'semantic',
    intents: labels,
    expanded: terms.map((item) => item.term),
    hits: mapHits(response.hits.hits)
  };
}

/**
 * 错别字容错检索：显式词典纠错 + ES fuzzy 匹配
 */
export async function fuzzySearch(params: {
  q: string;
  category?: string;
  page?: number;
  size?: number;
  kind?: string;
}): Promise<SearchResult> {
  const page = Math.max(1, params.page ?? 1);
  const size = Math.min(50, Math.max(1, params.size ?? 10));
  const { corrected, fixes } = correctTypos(params.q.trim());
  const filter = params.category ? [{ term: { category: params.category } }] : [];
  const index = resolveIndices(params.kind).join(',');

  const buildQuery = (text: string) => ({
    bool: {
      should: [
        {
          multi_match: {
            query: text,
            fields: ['title^4', 'title.fuzzy^2', 'summary', 'description'],
            fuzziness: 'AUTO',
            operator: 'or',
            minimum_should_match: '60%'
          }
        },
        { match_phrase: { 'title.prefix': text } }
      ],
      minimum_should_match: 1,
      filter
    }
  });

  let response = await es<EsSearchResponse>('GET', `/${index}/_search`, {
    from: (page - 1) * size,
    size,
    track_total_hits: true,
    query: buildQuery(corrected),
    highlight: HIGHLIGHT
  });

  let total = typeof response.hits.total === 'number' ? response.hits.total : response.hits.total.value;

  // 仍然无结果：用联想词做一次“你是不是想搜”
  let didYouMean: string | undefined;
  if (total === 0) {
    const guesses = await suggest(corrected, 1, params.kind).catch(() => []);
    if (guesses.length > 0) {
      didYouMean = guesses[0];
      response = await es<EsSearchResponse>('GET', `/${index}/_search`, {
        from: 0,
        size,
        track_total_hits: true,
        query: buildQuery(guesses[0]),
        highlight: HIGHLIGHT
      });
      total = typeof response.hits.total === 'number' ? response.hits.total : response.hits.total.value;
    }
  }

  return {
    total,
    took: response.took,
    page,
    size,
    mode: 'fuzzy',
    fixes,
    didYouMean,
    hits: mapHits(response.hits.hits)
  };
}

/**
 * 千万级深分页演示
 * @param from 起始偏移（如 4100000）
 * @param size 条数
 * @param mode from：from+size 深翻页；after：search_after 游标翻页
 */
export async function deepPage(params: {
  from: number;
  size: number;
  mode: 'from' | 'after';
}): Promise<{
  mode: string;
  from: number;
  size: number;
  total: number;
  took: number;
  docs: Array<{ id: number; title: string; category: string; city: string }>;
}> {
  const from = Math.max(0, params.from);
  const size = Math.min(100, Math.max(1, params.size));
  const sort = [{ id: 'asc' as const }];

  const mapDocs = (hits: EsHit[]) =>
    hits.map((hit) => ({
      id: Number(hit._source.id),
      title: String(hit._source.title ?? ''),
      category: String(hit._source.category ?? ''),
      city: String(hit._source.city ?? '')
    }));

  if (params.mode === 'after') {
    // 先定位锚点（第 from 条），再用 search_after 取其后 size 条
    const anchor = await es<EsSearchResponse>('GET', `/${ES_BIG_INDEX}/_search`, {
      from,
      size: 1,
      sort,
      track_total_hits: false,
      _source: ['id']
    });
    const pivot = anchor.hits.hits[0];
    if (!pivot) {
      return { mode: 'after', from, size, total: 0, took: anchor.took, docs: [] };
    }
    const response = await es<EsSearchResponse>('GET', `/${ES_BIG_INDEX}/_search`, {
      size,
      sort,
      search_after: [Number(pivot._source.id)],
      track_total_hits: true,
      _source: ['id', 'title', 'category', 'city']
    });
    const total = typeof response.hits.total === 'number' ? response.hits.total : response.hits.total.value;
    return { mode: 'after', from, size, total, took: response.took, docs: mapDocs(response.hits.hits) };
  }

  const response = await es<EsSearchResponse>(
    'GET',
    `/${ES_BIG_INDEX}/_search`,
    {
      from,
      size,
      sort,
      track_total_hits: true,
      _source: ['id', 'title', 'category', 'city']
    },
    60000
  );
  const total = typeof response.hits.total === 'number' ? response.hits.total : response.hits.total.value;
  return { mode: 'from', from, size, total, took: response.took, docs: mapDocs(response.hits.hits) };
}

/** 索引统计：商品 / 景点 / 失物招领 / 压测索引文档数 */
export async function indexStats(): Promise<{ business: number; poi: number; lost: number; big: number }> {
  const [business, poi, lost, big] = await Promise.all([
    countDocs(ES_INDEX),
    countDocs(ES_POI_INDEX),
    countDocs(ES_LOST_INDEX),
    countDocs(ES_BIG_INDEX)
  ]);
  return { business, poi, lost, big };
}

export type { EsError };
