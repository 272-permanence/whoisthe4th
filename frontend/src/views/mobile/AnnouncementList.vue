<script setup lang="ts">
/**
 * @file 景区公告列表页
 * @description 读取 CMS 中已发布的 announcement 内容，展示通知标题、副标题、正文与配图
 * @author 第八组
 * @date 2026-12-08
 */
import { ref, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { showToast, showLoadingToast, closeToast } from 'vant';
import { listPublishedContent, resolveImageUrl, type ContentItem } from '../../api/content';

const router = useRouter();
const announcements = ref<ContentItem[]>([]);

/** 有历史才后退，否则回首页 */
function goBack(): void {
  if (window.history.length > 1) router.back();
  else router.replace('/home');
}
const loading = ref(true);

/** 加载已发布公告 */
async function load(): Promise<void> {
  showLoadingToast({ message: '加载中...', forbidClick: true, duration: 0 });
  try {
    announcements.value = await listPublishedContent('announcement');
  } catch (err: unknown) {
    showToast((err as Error).message || '公告加载失败');
  } finally {
    closeToast();
    loading.value = false;
  }
}

onMounted(load);
</script>

<template>
  <div class="content-list">
    <div class="back-bar">
      <button class="back-btn" type="button" @click="goBack">
        <van-icon name="arrow-left" /> 返回
      </button>
    </div>
    <header class="page-head">
      <div>
        <p class="page-kicker">NOTICES</p>
        <h1>景区公告</h1>
        <p class="page-sub">最新通知与活动信息</p>
      </div>
    </header>

    <van-empty v-if="!loading && announcements.length === 0" description="暂无公告" />

    <div v-else class="article-list">
      <article v-for="item in announcements" :key="item.id" class="article-card">
        <img
          v-if="item.image_url"
          class="article-image"
          :src="resolveImageUrl(item.image_url)"
          :alt="item.title"
        />
        <div class="article-body">
          <div class="article-meta">
            <span class="article-index">{{ String(item.sort_order).padStart(2, '0') }}</span>
            <span class="article-time">{{ item.updated_at }}</span>
          </div>
          <h2 class="article-title">{{ item.title }}</h2>
          <p v-if="item.subtitle" class="article-subtitle">{{ item.subtitle }}</p>
          <p v-if="item.content" class="article-content">{{ item.content }}</p>
        </div>
      </article>
    </div>
  </div>
</template>

<style scoped>
.content-list {
  padding: 4px 12px 24px;
}

.page-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 20px;
}

.page-kicker {
  margin: 0 0 4px;
  font-size: 11px;
  letter-spacing: 1.5px;
  color: var(--color-text-3);
}

.page-head h1 {
  margin: 0;
  font-family: var(--font-serif);
  font-size: 24px;
  color: var(--color-text);
}

.page-sub {
  margin: 6px 0 0;
  font-size: 13px;
  color: var(--color-text-2);
}

.article-list {
  display: grid;
  grid-template-columns: 1fr;
  gap: 12px;
}

.article-card {
  overflow: hidden;
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
}

.article-image {
  display: block;
  width: 100%;
  height: 160px;
  object-fit: cover;
}

.article-body {
  padding: 14px;
}

.article-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 8px;
}

.article-index {
  font-size: 12px;
  font-weight: 600;
  color: var(--color-primary);
}

.article-time {
  font-size: 11px;
  color: var(--color-text-3);
}

.article-title {
  margin: 0;
  font-size: 16px;
  color: var(--color-text);
}

.article-subtitle {
  margin: 6px 0 0;
  font-size: 13px;
  color: var(--color-text-2);
}

.article-content {
  margin: 10px 0 0;
  font-size: 13px;
  line-height: 1.7;
  color: var(--color-text-2);
  white-space: pre-wrap;
}

@media (min-width: 960px) {
  .article-list {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
.back-bar { padding-bottom: 8px; }
.back-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 6px 10px;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  background: var(--color-surface);
  color: var(--color-text);
  font-size: 13px;
  cursor: pointer;
}
</style>
