<script setup lang="ts">
/**
 * @file 站点布局容器（成员D）
 * @description 双端响应式外壳：
 *              - 桌面（≥960px）：顶部品牌导航 + 居中内容区 + 页脚，隐藏底部 TabBar
 *              - 移动（<960px）：保留底部 TabBar（仅 4 个主 Tab 页显示）
 *              路由/接口均未改动，仅调整导航视觉与页面容器。
 * @author 第八组（成员D）
 * @date 2026-12-01
 */
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { useUserStore } from '../stores/user';

const route = useRoute();
const userStore = useUserStore();

interface TabItem {
  label: string;
  to: string;
  icon: string;
}

const tabs: TabItem[] = [
  { label: '首页', to: '/home', icon: 'home-o' },
  { label: 'AI导览', to: '/interaction', icon: 'service-o' },
  { label: '失物招领', to: '/lost-found', icon: 'records' },
  { label: '我的', to: '/profile', icon: 'user-o' },
];

const tabPaths = tabs.map((tab) => tab.to);
const showTabbar = computed(() => tabPaths.includes(route.path));

const navLinks = [
  { label: '首页', to: '/home' },
  { label: 'AI导览', to: '/interaction' },
  { label: '游玩攻略', to: '/routes' },
  { label: '景点导览', to: '/pois' },
  { label: 'AI导航', to: '/navigate' },
  { label: '失物招领', to: '/lost-found' },
  { label: '特色商品', to: '/shop' },
];

const userName = computed(
  () => userStore.userInfo?.displayName || userStore.userInfo?.username || '',
);

function isActive(to: string): boolean {
  return to === '/home' ? route.path === '/home' : route.path === to || route.path.startsWith(`${to}/`);
}
</script>

<template>
  <div class="site-layout" :class="{ 'site-layout--tab': showTabbar }">
    <!-- 桌面顶部导航 -->
    <header class="site-header">
      <div class="site-header__inner">
        <router-link class="site-brand" to="/home">
          <span class="site-brand__mark">西湖</span>
          <span class="site-brand__text">
            <strong>西湖景区 · AI 导览</strong>
            <small>WEST LAKE AI GUIDE</small>
          </span>
        </router-link>

        <nav class="site-nav">
          <router-link
            v-for="link in navLinks"
            :key="link.to"
            :to="link.to"
            class="site-nav__link"
            :class="{ 'site-nav__link--active': isActive(link.to) }"
          >
            {{ link.label }}
          </router-link>
        </nav>

        <div class="site-actions">
          <router-link v-if="userStore.isAdmin" to="/admin" class="site-action-link">
            管理后台
          </router-link>
          <router-link
            :to="userStore.isLoggedIn ? '/profile' : '/login'"
            class="site-user"
          >
            <span class="site-user__avatar">{{ userName ? userName.charAt(0) : '客' }}</span>
            <span>{{ userStore.isLoggedIn ? userName : '登录' }}</span>
          </router-link>
        </div>
      </div>
    </header>

    <!-- 内容区 -->
    <main class="site-content">
      <router-view />
    </main>

    <footer class="site-footer">
      西湖景区 AI 数字人导览 · 第八组课程项目 · 页面数据仅供演示
    </footer>

    <!-- 移动端底部 TabBar -->
    <van-tabbar v-if="showTabbar" class="site-tabbar" route safe-area-inset-bottom>
      <van-tabbar-item
        v-for="tab in tabs"
        :key="tab.to"
        :to="tab.to"
        :icon="tab.icon"
      >
        {{ tab.label }}
      </van-tabbar-item>
    </van-tabbar>
  </div>
</template>

<style scoped>
.site-layout {
  --site-text-muted: #657169;
  display: flex;
  flex-direction: column;
  min-height: 100vh;
  background: var(--color-bg);
}

.site-header {
  display: none;
}

.site-content {
  flex: 1;
  width: 100%;
}

.site-layout--tab .site-content {
  padding-bottom: calc(50px + env(safe-area-inset-bottom));
}

.site-footer {
  display: none;
}

@media (min-width: 960px) {
  .site-header {
    display: block;
    position: sticky;
    top: 0;
    z-index: var(--z-sticky);
    background: rgba(255, 255, 255, 0.94);
    backdrop-filter: blur(10px);
    border-bottom: 1px solid var(--color-border);
  }

  .site-header__inner {
    display: flex;
    align-items: center;
    gap: 24px;
    max-width: 1200px;
    height: 64px;
    margin: 0 auto;
    padding: 0 32px;
  }

  .site-brand {
    display: flex;
    align-items: center;
    gap: 10px;
    text-decoration: none;
    color: var(--color-text);
    flex-shrink: 0;
  }

  .site-brand__mark {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 36px;
    height: 36px;
    border-radius: 10px;
    background: var(--color-primary);
    color: #fff;
    font-family: var(--font-serif);
    font-size: 13px;
    letter-spacing: 1px;
  }

  .site-brand__text {
    display: flex;
    flex-direction: column;
    line-height: 1.2;
  }

  .site-brand__text strong {
    font-family: var(--font-serif);
    font-size: 15px;
    font-weight: 600;
    white-space: nowrap;
  }

  .site-brand__text small {
    font-size: 9px;
    letter-spacing: 1.6px;
    color: var(--site-text-muted);
    white-space: nowrap;
  }

  .site-nav {
    display: flex;
    align-items: center;
    gap: 2px;
    flex: 1;
    overflow-x: auto;
    scrollbar-width: none;
  }
  .site-nav::-webkit-scrollbar {
    display: none;
  }

  .site-nav__link {
    padding: 7px 11px;
    border-radius: var(--radius-full);
    font-size: 13.5px;
    color: var(--site-text-muted);
    text-decoration: none;
    white-space: nowrap;
    transition: color 0.15s, background 0.15s;
  }

  .site-nav__link:hover {
    color: var(--color-primary);
    background: var(--color-primary-soft);
  }

  .site-nav__link--active {
    color: var(--color-primary);
    background: var(--color-primary-soft);
    font-weight: 600;
  }

  .site-actions {
    display: flex;
    align-items: center;
    gap: 14px;
    flex-shrink: 0;
  }

  .site-action-link {
    font-size: 13px;
    color: var(--site-text-muted);
    text-decoration: none;
    white-space: nowrap;
  }
  .site-action-link:hover {
    color: var(--color-primary);
  }

  .site-user {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 5px 12px 5px 5px;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-full);
    background: var(--color-surface);
    color: var(--color-text);
    font-size: 13px;
    text-decoration: none;
    white-space: nowrap;
    transition: border-color 0.15s;
  }
  .site-user:hover {
    border-color: var(--color-primary);
  }

  .site-user__avatar {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 26px;
    height: 26px;
    border-radius: 50%;
    background: var(--color-primary-soft);
    color: var(--color-primary);
    font-size: 12px;
    font-weight: 600;
  }

  .site-content {
    max-width: 1200px;
    margin: 0 auto;
    padding: 28px 32px 56px;
  }

  .site-layout--tab .site-content {
    padding-bottom: 56px;
  }

  .site-footer {
    display: block;
    padding: 20px 32px;
    border-top: 1px solid var(--color-border);
    background: var(--color-surface);
    color: var(--site-text-muted);
    font-size: 12px;
    text-align: center;
  }

  .site-tabbar {
    display: none !important;
  }
}
</style>
