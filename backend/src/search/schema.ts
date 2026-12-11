/**
 * @file ES 索引结构与初始化
 * @author 第八组（成员C）
 * @description 业务索引（商品/POI/攻略）与千万级压测索引的 mapping 定义。
 *              中文分词使用 ES 内置 cjk 分析器（无需 IK 插件），另建 edge_ngram 字段做联想、
 *              completion 字段做自动补全、standard 字段配合 fuzziness 做错别字容错。
 */

import { es, ES_BIG_INDEX, ES_INDEX, ES_LOST_INDEX, ES_POI_INDEX } from './esClient.js';

/** 中文全文 + 前缀 + 纠错 + 补全 多字形映射 */
const BUSINESS_MAPPING = {
  settings: {
    number_of_shards: 1,
    number_of_replicas: 0,
    // 深分页上限：默认 10000，这里放开到 2000 万
    max_result_window: 20000000,
    analysis: {
      filter: {
        // cjk_bigram 默认只输出 bigram，打开 unigram 后单字也能被检索（如“断桥残雪”搜“雪”）
        cjk_unigram: { type: 'cjk_bigram', output_unigrams: true }
      },
      tokenizer: {
        edge_tokenizer: {
          type: 'edge_ngram',
          min_gram: 1,
          max_gram: 20
        }
      },
      analyzer: {
        // 中文二元切分：无需 IK 插件即可获得可用的中文检索效果
        // output_unigrams=true 让单字也进索引，否则「雪」「睡」这类词尾单字无法命中
        cjk_text: {
          type: 'custom',
          tokenizer: 'standard',
          filter: ['cjk_width', 'lowercase', 'cjk_unigram']
        },
        // 前缀索引：用于“搜索联想”
        prefix_text: {
          type: 'custom',
          tokenizer: 'edge_tokenizer',
          filter: ['lowercase']
        }
      }
    }
  },
  mappings: {
    properties: {
      id: { type: 'long' },
      kind: { type: 'keyword' },
      title: {
        type: 'text',
        analyzer: 'cjk_text',
        fields: {
          raw: { type: 'keyword', ignore_above: 256 },
          prefix: { type: 'text', analyzer: 'prefix_text', search_analyzer: 'standard' },
          fuzzy: { type: 'text', analyzer: 'standard' }
        }
      },
      summary: { type: 'text', analyzer: 'cjk_text' },
      description: { type: 'text', analyzer: 'cjk_text' },
      category: { type: 'keyword', fields: { text: { type: 'text', analyzer: 'cjk_text' } } },
      tags: { type: 'keyword' },
      city: { type: 'keyword' },
      price: { type: 'double' },
      rating: { type: 'double' },
      popularity: { type: 'integer' },
      suggest: { type: 'completion', analyzer: 'standard' },
      // 兼容 SQLite / MySQL 常见的 `YYYY-MM-DD HH:mm:ss` 写法
      updated_at: { type: 'date', format: 'strict_date_optional_time||epoch_millis||yyyy-MM-dd HH:mm:ss' }
    }
  }
} as const;

/** 千万级压测索引：字段精简，便于海量写入与深分页 */
const BIG_MAPPING = {
  settings: {
    number_of_shards: 1,
    number_of_replicas: 0,
    max_result_window: 20000000,
    analysis: {
      analyzer: {
        cjk_text: {
          type: 'custom',
          tokenizer: 'standard',
          filter: ['cjk_width', 'lowercase', 'cjk_bigram']
        }
      }
    }
  },
  mappings: {
    properties: {
      id: { type: 'long' },
      title: { type: 'text', analyzer: 'cjk_text', fields: { raw: { type: 'keyword', ignore_above: 256 } } },
      summary: { type: 'text', analyzer: 'cjk_text' },
      category: { type: 'keyword' },
      city: { type: 'keyword' },
      rating: { type: 'double' },
      popularity: { type: 'integer' },
      updated_at: { type: 'date', format: 'strict_date_optional_time||epoch_millis||yyyy-MM-dd HH:mm:ss' }
    }
  }
} as const;

/**
 * 确保索引存在（已存在则跳过，不覆盖数据）
 * @param recreate 为 true 时先删除再重建（全量重建场景）
 */
export async function ensureIndices(recreate = false): Promise<void> {
  for (const [index, mapping] of [
    [ES_INDEX, BUSINESS_MAPPING],
    [ES_POI_INDEX, BUSINESS_MAPPING],
    [ES_LOST_INDEX, BUSINESS_MAPPING],
    [ES_BIG_INDEX, BIG_MAPPING]
  ] as const) {
    if (recreate) {
      await es('DELETE', `/${index}`).catch(() => undefined);
    }
    const exists = await es('HEAD', `/${index}`)
      .then(() => true)
      .catch(() => false);
    if (!exists) {
      await es('PUT', `/${index}`, mapping);
    }
  }
}

/** 修改已有索引的深分页上限（老索引也生效） */
export async function ensureResultWindow(index: string, window = 20000000): Promise<void> {
  await es('PUT', `/${index}/_settings`, { index: { max_result_window: window } }).catch(() => undefined);
}
