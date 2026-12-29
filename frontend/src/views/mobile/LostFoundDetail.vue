<script setup lang="ts">
/**
 * @file 失物招领详情页（成员D）
 * @description 展示单条失物招领完整信息：类型/状态/标题/描述/地点/联系方式/发布人/时间
 *              数据来源：后端 GET /api/v1/lost-found/:id
 * @author 第八组（成员D）
 * @date 2026-12-11
 *
 * ============================== 答辩速记（调用链） ==============================
 * 路由 /lost-found/:id → onMounted(loadDetail)
 *   → 取 route.params.id 并校验正整数
 *   → getLostFoundById(id)（api/index.ts L72）→ axios httpGet
 *   → GET /api/v1/lost-found/:id → 后端 routes/lostFound.ts 的 router.get('/:id')
 *   → 后端校验 id，executeSql（从库）查询，不存在 404；成功返回 { code:0, data:row }
 *   → 页面 item.value = 返回对象 → 模板按 loading / !item / item 三态渲染。
 * copyContact()：调用浏览器 navigator.clipboard.writeText(item.contact) 复制联系方式。
 * 说明：详情页只读，不涉及修改/删除（修改/删除在列表页由 canManage 控制显示）。
 */
import { ref, onMounted, computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { showToast } from 'vant';
import { getLostFoundById, type LostFoundItem } from '../../api';

const route = useRoute();
const router = useRouter();

const item = ref<LostFoundItem | null>(null);
const loading = ref(true);

const categoryText = computed(() => {
  const map: Record<string, string> = {
    card: '证件',
    electronics: '电子设备',
    wallet: '钱包',
    bag: '行李',
    other: '其他',
  };
  return map[item.value?.category ?? ''] ?? '其他';
});

const statusText = computed(() => {
  const s = item.value?.status;
  return s === 'resolved' ? '已解决' : s === 'expired' ? '已过期' : '进行中';
});

/** 有历史才后退，否则回失物招领列表 */
function goBack() {
  if (window.history.length > 1) router.back();
  else router.replace('/lost-found');
}

async function loadDetail() {
  const id = Number(route.params.id);
  if (!id || id < 1) {
    loading.value = false;
    return;
  }
  try {
    item.value = await getLostFoundById(id);
  } catch {
    item.value = null;
  } finally {
    loading.value = false;
  }
}

async function copyContact() {
  if (!item.value?.contact) return;
  try {
    await navigator.clipboard.writeText(item.value.contact);
    showToast('联系方式已复制');
  } catch {
    showToast('复制失败，请手动记录');
  }
}

onMounted(loadDetail);
</script>

<template>
  <div class="lf-detail">
    <header class="page-head">
      <button class="back-btn" type="button" @click="goBack">
        <van-icon name="arrow-left" /> 返回
      </button>
    </header>

    <div v-if="loading" class="state-tip">加载中…</div>
    <div v-else-if="!item" class="state-tip">记录不存在或已删除</div>

    <template v-else>
      <section class="detail-card">
        <div class="detail-title-row">
          <van-tag :type="item.type === 'found' ? 'primary' : 'danger'" size="medium">
            {{ item.type === 'found' ? '招领' : '遗失' }}
          </van-tag>
          <h1 class="detail-title">{{ item.title }}</h1>
        </div>

        <div class="meta-row">
          <span class="meta-item">{{ categoryText }}</span>
          <span class="meta-item" :class="`status--${item.status}`">{{ statusText }}</span>
        </div>

        <img v-if="item.image_url" class="detail-img" :src="item.image_url" alt="" />

        <p v-if="item.description" class="detail-desc">{{ item.description }}</p>

        <dl class="detail-info">
          <div v-if="item.location" class="info-row">
            <dt>地点</dt>
            <dd>{{ item.location }}</dd>
          </div>
          <div v-if="item.publisher_name" class="info-row">
            <dt>发布人</dt>
            <dd>{{ item.publisher_name }}</dd>
          </div>
          <div v-if="item.created_at" class="info-row">
            <dt>发布时间</dt>
            <dd>{{ item.created_at }}</dd>
          </div>
        </dl>
      </section>

      <section v-if="item.contact" class="contact-card">
        <div class="contact-label">联系方式</div>
        <div class="contact-value">{{ item.contact }}</div>
        <button class="contact-btn" type="button" @click="copyContact">复制联系方式</button>
      </section>
    </template>
  </div>
</template>

<style scoped>
.lf-detail {
  min-height: 100vh;
  padding: 16px 14px 32px;
  background: var(--color-bg);
}
.page-head {
  display: flex;
  align-items: center;
  margin-bottom: 14px;
}
.back-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 6px 10px;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  background: var(--color-surface);
  color: var(--color-text);
  font-size: 14px;
  cursor: pointer;
}
.state-tip {
  padding: 48px 0;
  text-align: center;
  color: var(--color-text-2);
  font-size: 14px;
}
.detail-card,
.contact-card {
  padding: 18px 16px;
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: 12px;
}
.contact-card {
  margin-top: 12px;
}
.detail-title-row {
  display: flex;
  align-items: flex-start;
  gap: 8px;
}
.detail-title {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  color: var(--color-text);
  line-height: 1.45;
}
.meta-row {
  display: flex;
  gap: 10px;
  margin-top: 12px;
}
.meta-item {
  font-size: 12px;
  color: var(--color-text-2);
  padding: 2px 8px;
  border-radius: 100px;
  background: var(--color-bg);
}
.status--open {
  color: var(--color-primary);
}
.status--resolved {
  color: #4e8a68;
}
.status--expired {
  color: #9a9a94;
}
.detail-img {
  width: 100%;
  margin-top: 14px;
  border-radius: 10px;
  object-fit: cover;
}
.detail-desc {
  margin: 14px 0 0;
  font-size: 14px;
  line-height: 1.75;
  color: var(--color-text);
  white-space: pre-wrap;
}
.detail-info {
  margin: 16px 0 0;
  padding-top: 12px;
  border-top: 1px solid var(--color-border);
}
.info-row {
  display: flex;
  gap: 12px;
  padding: 5px 0;
  font-size: 13px;
}
.info-row dt {
  width: 64px;
  flex-shrink: 0;
  color: var(--color-text-2);
}
.info-row dd {
  margin: 0;
  color: var(--color-text);
}
.contact-label {
  font-size: 13px;
  color: var(--color-text-2);
}
.contact-value {
  margin-top: 6px;
  font-size: 15px;
  color: var(--color-text);
  font-weight: 500;
  word-break: break-all;
}
.contact-btn {
  width: 100%;
  margin-top: 14px;
  padding: 10px 0;
  border: 1px solid var(--color-primary);
  border-radius: 8px;
  background: transparent;
  color: var(--color-primary);
  font-size: 14px;
  cursor: pointer;
}
</style>
