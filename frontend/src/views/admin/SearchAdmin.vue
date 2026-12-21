<!--
  @file 搜索与深分页（管理员）
  @author 第八组（成员C）
  @date 2026-12-08
  @description ES 索引/同步状态、重建与增量同步、千万级深分页（from+size vs search_after）演示、
               智能检索调试（关键词 + 业务类型过滤 + 高亮 / 纠错 / 意图结果）
-->
<template>
  <div class="search-admin">
    <header class="admin-header">
      <h1>搜索与深分页</h1>
      <p class="sub">Elasticsearch 索引状态、同步任务与检索效果调试</p>
    </header>

    <!-- ES 状态 -->
    <section class="panel">
      <div class="panel-head">
        <h2>Elasticsearch 状态</h2>
        <div class="panel-actions">
          <button class="secondary-btn" :disabled="healthLoading" @click="loadHealth">
            {{ healthLoading ? '刷新中…' : '刷新状态' }}
          </button>
          <button class="primary-btn" :disabled="!!actionLoading || !health?.enabled" @click="runReindex">
            {{ actionLoading === 'reindex' ? '重建中…' : '重建索引' }}
          </button>
          <button class="primary-btn primary-btn--alt" :disabled="!!actionLoading || !health?.enabled" @click="runSync">
            {{ actionLoading === 'sync' ? '同步中…' : '立即同步' }}
          </button>
          <button
            class="primary-btn primary-btn--alt"
            :disabled="!!actionLoading || !health?.enabled || health?.seed.running"
            @click="runSeed"
          >
            {{ health?.seed.running ? '灌数中…' : '灌入千万级测试数据' }}
          </button>
        </div>
      </div>

      <p v-if="healthError" class="error-bar">{{ healthError }}</p>
      <p v-else-if="healthLoading && !health" class="muted">加载中…</p>

      <template v-else-if="health">
        <div class="kv-grid">
          <div class="kv">
            <span class="k">搜索开关</span>
            <b :class="health.enabled ? 'ok' : 'bad'">{{ health.enabled ? '已启用' : '未启用' }}</b>
          </div>
          <div class="kv">
            <span class="k">ES 连接</span>
            <b :class="health.es.ok ? 'ok' : 'bad'">{{ health.es.ok ? '正常' : '异常' }}</b>
          </div>
          <div class="kv">
            <span class="k">版本</span>
            <b>{{ health.es.version || '-' }}</b>
          </div>
          <div class="kv">
            <span class="k">集群</span>
            <b>{{ health.es.cluster || '-' }}</b>
          </div>
        </div>
        <p v-if="health.es.error" class="error-bar">{{ health.es.error }}</p>

        <table class="data-table">
          <thead>
            <tr>
              <th>索引</th>
              <th>名称</th>
              <th>文档数</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in indexRows" :key="row.label">
              <td>{{ row.label }}</td>
              <td class="mono">{{ row.name }}</td>
              <td>{{ row.count.toLocaleString() }}</td>
            </tr>
          </tbody>
        </table>

        <div class="kv-grid kv-grid--sync">
          <div class="kv">
            <span class="k">同步 worker</span>
            <b>{{ health.sync.enabled ? (health.sync.running ? '运行中' : '空闲') : '未启用' }}</b>
          </div>
          <div class="kv">
            <span class="k">待同步</span>
            <b :class="{ bad: health.sync.pending > 0 }">{{ health.sync.pending }}</b>
          </div>
          <div class="kv">
            <span class="k">累计已同步 / 失败</span>
            <b>{{ health.sync.lastSynced }} / {{ health.sync.lastFailed }}</b>
          </div>
          <div class="kv">
            <span class="k">最近同步时间</span>
            <b>{{ health.sync.lastRunAt || '-' }}</b>
          </div>
        </div>
        <p v-if="health.sync.lastError" class="error-bar">{{ health.sync.lastError }}</p>
        <p class="hint">
          压测索引 {{ health.indices.big }} 共 {{ health.indices.bigCount.toLocaleString() }} 条；
          <template v-if="health.seed.total > 0">
            灌数进度 {{ health.seed.done.toLocaleString() }} / {{ health.seed.total.toLocaleString() }}（{{ health.seed.running ? '进行中' : '已结束' }}）。
          </template>
          <template v-else>灌数尚未开始，点上方「灌入千万级测试数据」可启动。</template>
        </p>
      </template>
    </section>

    <!-- 深分页 -->
    <section class="panel">
      <div class="panel-head">
        <h2>深分页演示</h2>
      </div>
      <p class="hint">
        <b>from + size</b>：实现简单，但 ES 需在每个分片上取出 from+size 条再全局排序，页码越深内存与时延越高（默认
        max_result_window 10000，本索引已放开）。<br />
        <b>search_after</b>：用上一页最后一条的排序值做游标，只需取 size 条，深分页时延稳定，但不支持随机跳页。
      </p>
      <div class="form-row">
        <label>
          from
          <input v-model.number="deepFrom" class="num-input" type="number" min="0" />
        </label>
        <label>
          size
          <input v-model.number="deepSize" class="num-input" type="number" min="1" max="100" />
        </label>
        <button class="primary-btn" :disabled="deepLoading" @click="runDeep('from')">from+size</button>
        <button class="primary-btn primary-btn--alt" :disabled="deepLoading" @click="runDeep('after')">search_after</button>
      </div>
      <p v-if="deepLoading" class="muted">查询中…</p>
      <p v-if="deepError" class="error-bar">{{ deepError }}</p>

      <template v-if="deepResult">
        <p class="hint">
          方式 <b>{{ deepResult.mode }}</b> · 总数 {{ deepResult.total.toLocaleString() }} · 耗时
          <b>{{ deepResult.took }}ms</b>
        </p>
        <table class="data-table">
          <thead>
            <tr>
              <th>ID</th>
              <th>标题</th>
              <th>分类</th>
              <th>城市</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="doc in deepResult.docs" :key="doc.id">
              <td class="mono">{{ doc.id }}</td>
              <td>{{ doc.title }}</td>
              <td>{{ doc.category }}</td>
              <td>{{ doc.city }}</td>
            </tr>
          </tbody>
        </table>
        <p v-if="deepResult.docs.length === 0" class="muted">该位置没有更多数据</p>
      </template>
    </section>

    <!-- 检索调试 -->
    <section class="panel">
      <div class="panel-head">
        <h2>智能检索调试</h2>
      </div>
      <div class="form-row">
        <label class="grow">
          关键词
          <input
            v-model="q"
            class="text-input"
            type="text"
            placeholder="如：西湖 / 冰箱贴 / 校园卡"
            @keyup.enter="runSearch"
          />
        </label>
        <label>
          类型
          <select v-model="debugKind" class="select-input">
            <option value="">全部</option>
            <option value="product">商品</option>
            <option value="poi">景点</option>
            <option value="lost">失物招领</option>
          </select>
        </label>
        <button class="primary-btn" :disabled="debugLoading" @click="runSearch">检索</button>
      </div>

      <p v-if="debugError" class="error-bar">{{ debugError }}</p>
      <p v-else-if="debugLoading" class="muted">检索中…</p>

      <template v-if="debugResult && !debugLoading">
        <p class="hint">
          共 {{ debugResult.total }} 条 · 耗时 <b>{{ debugResult.took }}ms</b> · 模式 {{ debugResult.mode }}
          <span v-if="debugResult.fixes?.length">
            · 已纠正 {{ debugResult.fixes.map((f) => `${f.from}→${f.to}`).join('、') }}
          </span>
          <span v-if="debugResult.intents?.length"> · 意图 {{ debugResult.intents.join('、') }}</span>
        </p>
        <ul v-if="debugResult.hits.length" class="hit-list">
          <li v-for="hit in debugResult.hits.slice(0, 5)" :key="`${hit.kind}-${hit.id}`" class="hit">
            <div class="hit-title" v-html="safeHighlight(hit.highlight?.title || hit.title)" />
            <div class="hit-desc" v-html="safeHighlight(hit.highlight?.summary || hit.summary)" />
            <div class="hit-meta">
              <span class="tag">{{ hit.kind }}</span>
              <span v-if="hit.category" class="tag tag--plain">{{ hit.category }}</span>
              <span>热度 {{ hit.popularity }}</span>
            </div>
          </li>
        </ul>
        <p v-else class="muted">没有匹配的文档</p>
      </template>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { showToast } from 'vant';
import {
  deepPageApi,
  reindexApi,
  safeHighlight,
  searchApi,
  searchHealthApi,
  seedApi,
  syncApi,
  type DeepPageResult,
  type SearchHealth,
  type SearchKind,
  type SearchResult,
} from '../../api/search';

/** 索引状态 */
const health = ref<SearchHealth | null>(null);
const healthLoading = ref(false);
const healthError = ref('');
const actionLoading = ref<'' | 'reindex' | 'sync' | 'seed'>('');

/** 三个业务索引 + 压测索引的条数行 */
const indexRows = computed(() => {
  const h = health.value;
  if (!h) return [];
  return [
    { label: '商品（business）', name: h.indices.business, count: h.indices.businessCount },
    { label: '景点', name: h.indices.poi, count: h.indices.poiCount },
    { label: '失物招领', name: h.indices.lost, count: h.indices.lostCount },
    { label: '压测（千万级）', name: h.indices.big, count: h.indices.bigCount },
  ];
});

/** 深分页演示 */
const deepFrom = ref(4100000);
const deepSize = ref(10);
const deepResult = ref<DeepPageResult | null>(null);
const deepLoading = ref(false);
const deepError = ref('');

/** 检索调试 */
const q = ref('');
const debugKind = ref<SearchKind | ''>('');
const debugResult = ref<SearchResult | null>(null);
const debugLoading = ref(false);
const debugError = ref('');

/** 读取 ES 状态 */
async function loadHealth() {
  healthLoading.value = true;
  healthError.value = '';
  try {
    health.value = await searchHealthApi();
  } catch (error) {
    healthError.value = error instanceof Error ? error.message : String(error);
  } finally {
    healthLoading.value = false;
  }
}

/** 全量重建业务索引 */
async function runReindex() {
  if (actionLoading.value) return;
  if (!confirm('将重建商品 / 景点 / 失物三个业务索引，确定继续？')) return;
  actionLoading.value = 'reindex';
  try {
    const res = await reindexApi();
    showToast(`重建完成：成功 ${res.indexed} 条 / 失败 ${res.failed} 条，耗时 ${res.tookMs}ms`);
    await loadHealth();
  } catch (error) {
    showToast(error instanceof Error ? error.message : '重建失败');
  } finally {
    actionLoading.value = '';
  }
}

/** 立即执行一次增量同步 */
async function runSync() {
  if (actionLoading.value) return;
  actionLoading.value = 'sync';
  try {
    const res = await syncApi();
    showToast(`同步完成：成功 ${res.synced} 条 / 失败 ${res.failed} 条`);
    await loadHealth();
  } catch (error) {
    showToast(error instanceof Error ? error.message : '同步失败');
  } finally {
    actionLoading.value = '';
  }
}

/** 灌数进度轮询定时器（灌数在后台跑，页面只负责刷新进度） */
let seedPollTimer: ReturnType<typeof setInterval> | null = null;

/** 停止进度轮询 */
function stopSeedPolling(): void {
  if (seedPollTimer) {
    clearInterval(seedPollTimer);
    seedPollTimer = null;
  }
}

/** 灌数期间每 5 秒刷新一次状态，任务结束后自动停止 */
function startSeedPolling(): void {
  if (seedPollTimer) return;
  seedPollTimer = setInterval(() => {
    void loadHealth().then(() => {
      if (!health.value?.seed.running) stopSeedPolling();
    });
  }, 5000);
}

/** 启动千万级压测数据灌入（后端断点续传，可重复点击） */
async function runSeed() {
  if (actionLoading.value) return;
  const ok = confirm('将向压测索引灌入 1000 万条演示数据（约 1.1GB 磁盘、耗时较长，可断点续传）。确定继续？');
  if (!ok) return;
  actionLoading.value = 'seed';
  try {
    await seedApi(10_000_000);
    showToast('已开始灌数，进度每 5 秒自动刷新');
    await loadHealth();
    startSeedPolling();
  } catch (error) {
    showToast(error instanceof Error ? error.message : '启动灌数失败');
  } finally {
    actionLoading.value = '';
  }
}

onUnmounted(stopSeedPolling);

/** 深分页：from+size / search_after */
async function runDeep(mode: 'from' | 'after') {
  deepLoading.value = true;
  deepError.value = '';
  try {
    deepResult.value = await deepPageApi({ from: deepFrom.value, size: deepSize.value, mode });
  } catch (error) {
    deepResult.value = null;
    deepError.value = error instanceof Error ? error.message : String(error);
  } finally {
    deepLoading.value = false;
  }
}

/** 检索调试 */
async function runSearch() {
  const keyword = q.value.trim();
  if (!keyword) {
    showToast('请输入关键词');
    return;
  }
  debugLoading.value = true;
  debugError.value = '';
  try {
    debugResult.value = await searchApi({
      q: keyword,
      kind: debugKind.value || undefined,
      size: 5,
    });
  } catch (error) {
    debugResult.value = null;
    debugError.value = error instanceof Error ? error.message : String(error);
  } finally {
    debugLoading.value = false;
  }
}

onMounted(loadHealth);
</script>

<style scoped>
.search-admin {
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
}

.admin-header {
  margin-bottom: 20px;
}
.admin-header h1 {
  margin: 0 0 4px;
  font-size: 20px;
  color: #333;
}
.admin-header .sub {
  margin: 0;
  font-size: 13px;
  color: #888;
}

.panel {
  margin-bottom: 20px;
  padding: 20px;
  background: #fff;
  border-radius: 8px;
  box-shadow: 0 2px 12px rgba(0, 0, 0, 0.06);
}

.panel-head {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 14px;
}
.panel-head h2 {
  margin: 0;
  font-size: 15px;
  color: #333;
}
.panel-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.primary-btn {
  height: 34px;
  padding: 0 16px;
  border: none;
  border-radius: 6px;
  background: linear-gradient(135deg, #526f61, #425c50);
  color: #fff;
  font-size: 13px;
  cursor: pointer;
}
.primary-btn--alt {
  background: linear-gradient(135deg, #5b8def, #3f6fd1);
}
.primary-btn:hover:not(:disabled) {
  opacity: 0.9;
}
.primary-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.secondary-btn {
  height: 34px;
  padding: 0 16px;
  border: 1px solid #ddd;
  border-radius: 6px;
  background: #fff;
  color: #555;
  font-size: 13px;
  cursor: pointer;
}
.secondary-btn:hover:not(:disabled) {
  background: #fafafa;
}

.kv-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 10px;
  margin-bottom: 14px;
}
.kv-grid--sync {
  margin-top: 14px;
}
.kv {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid #f0f0f0;
  border-radius: 6px;
  background: #fafafa;
  font-size: 13px;
}
.kv .k {
  color: #888;
}
.kv b {
  color: #333;
  font-weight: 600;
}
.kv b.ok {
  color: #2f855a;
}
.kv b.bad {
  color: #e74c3c;
}

.data-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
}
.data-table th,
.data-table td {
  padding: 10px 12px;
  text-align: left;
  border-bottom: 1px solid #f0f0f0;
}
.data-table th {
  background: #fafafa;
  color: #555;
  font-weight: 600;
  font-size: 12px;
}
.data-table tr:hover td {
  background: #fafbff;
}
.mono {
  font-family: Consolas, 'Courier New', monospace;
  color: #666;
}

.form-row {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: flex-end;
  margin-bottom: 12px;
  font-size: 13px;
  color: #555;
}
.form-row label {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.form-row label.grow {
  flex: 1;
  min-width: 200px;
}
.text-input,
.num-input,
.select-input {
  height: 34px;
  padding: 0 10px;
  border: 1px solid #ddd;
  border-radius: 6px;
  background: #fff;
  color: #333;
  font-size: 13px;
  outline: none;
}
.text-input:focus,
.num-input:focus,
.select-input:focus {
  border-color: #526f61;
}
.num-input {
  width: 120px;
}

.hint {
  margin: 0 0 12px;
  font-size: 12px;
  line-height: 1.7;
  color: #888;
}
.muted {
  margin: 8px 0;
  font-size: 13px;
  color: #999;
}
.error-bar {
  margin: 0 0 12px;
  padding: 9px 12px;
  border-radius: 6px;
  background: #fdecea;
  color: #e74c3c;
  font-size: 13px;
}

.hit-list {
  list-style: none;
  margin: 0;
  padding: 0;
}
.hit {
  padding: 12px 14px;
  margin-bottom: 10px;
  border: 1px solid #f0f0f0;
  border-radius: 6px;
}
.hit-title {
  font-size: 14px;
  font-weight: 600;
  color: #333;
  margin-bottom: 4px;
}
.hit-desc {
  font-size: 12px;
  line-height: 1.6;
  color: #888;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.hit-title :deep(em),
.hit-desc :deep(em) {
  font-style: normal;
  color: #d9480f;
  background: #fff4e6;
  border-radius: 2px;
  padding: 0 2px;
}
.hit-meta {
  display: flex;
  gap: 10px;
  align-items: center;
  margin-top: 8px;
  font-size: 12px;
  color: #999;
}
.tag {
  padding: 1px 8px;
  border-radius: 4px;
  background: #e9efea;
  color: #526f61;
  font-size: 12px;
}
.tag--plain {
  background: #f5f5f5;
  color: #888;
}
</style>
