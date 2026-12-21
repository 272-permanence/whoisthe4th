<script setup lang="ts">
/**
 * @file 个人中心页（成员D · 骨架 → 成员C · 真实登录态 + 退出跳登录 + 商品入口）
 * @description 登录态由 Pinia userStore 管理，退出后直接 router.replace('/login')
 * @author 第八组（成员D + 成员C）
 * @date 2026-11-25（2026-12-01 双端视觉改版）
 */
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import { showToast, showConfirmDialog } from 'vant';
import { useUserStore } from '../../stores/user';
import { changePasswordApi } from '../../api/auth';

const router = useRouter();
const userStore = useUserStore();

const displayName = computed(() => userStore.userInfo?.displayName || userStore.userInfo?.username || '游客');
const username = computed(() => userStore.userInfo?.username || '—');
const userId = computed(() => userStore.userInfo?.id || '—');
const isAdmin = computed(() => userStore.isAdmin);

const roleLabel = computed(() => {
  const r = userStore.userInfo?.role;
  if (r === 'admin') return '管理员';
  if (r === 'operator') return '运营';
  return '普通用户';
});

/** 菜单分组 — 全部走 router.push 跳转 */

interface MenuItem {
  icon: string;
  label: string;
  desc: string;
  danger?: boolean;
  onClick: () => unknown;
}

interface MenuGroup {
  key: 'services' | 'news' | 'security' | 'help' | 'admin' | 'account';
  title: string;
  hidden?: boolean;
  items: MenuItem[];
}

const menuGroups = computed<MenuGroup[]>(() => [
  {
    key: 'services',
    title: '我的服务',
    items: [
      { icon: 'shop-o', label: '文创商城', desc: '景区周边好物', onClick: () => router.push('/products') },
      { icon: 'star-o', label: '我的收藏', desc: '收藏的文创好物', onClick: () => router.push('/favorites') },
      { icon: 'location-o', label: '我的发布', desc: '查看我发布的失物招领', onClick: () => router.push('/lost-found?mine=1') },
      { icon: 'orders-o', label: '我的订单', desc: '商品购买记录', onClick: () => router.push('/orders') },
    ],
  },
  {
    key: 'news',
    title: '景区资讯',
    items: [
      { icon: 'volume-o', label: '景区公告', desc: '最新通知与活动', onClick: () => router.push('/announcements') },
    ],
  },
  {
    key: 'admin',
    title: '管理',
    hidden: !isAdmin.value,
    items: [
      { icon: 'apps-o', label: '管理后台', desc: '', onClick: () => router.push('/admin') },
    ],
  },
  {
    key: 'help',
    title: '帮助与设置',
    items: [
      { icon: 'contact', label: '在线客服', desc: '7×24 小时', onClick: () => router.push(isAdmin.value ? '/admin/cs' : '/cs') },
      { icon: 'question-o', label: '关于景区 AI', desc: '', onClick: () => showToast('v1.0 · 第八组课程项目') },
    ],
  },
  {
    key: 'security',
    title: '账号安全',
    hidden: !userStore.isLoggedIn,
    items: [
      { icon: 'lock', label: '修改密码', desc: '定期更换更安全', onClick: openPasswordDialog },
    ],
  },
  {
    key: 'account',
    title: '账号',
    items: [
      {
        icon: 'replay',
        label: userStore.isLoggedIn ? '退出登录' : '去登录',
        desc: userStore.isLoggedIn ? '清除本地登录态并返回登录页' : '',
        danger: true,
        onClick: () => {
          if (userStore.isLoggedIn) doLogout();
          else router.push('/login');
        },
      },
    ],
  },
]);

/** 桌面端两列分组：左列「我的服务 / 景区资讯」，右列「账号安全 / 帮助与设置 / 管理 / 账号」 */
const leftGroupKeys: MenuGroup['key'][] = ['services', 'news'];
const rightGroupKeys: MenuGroup['key'][] = ['security', 'help', 'admin', 'account'];
const menuColumns = computed(() => [
  menuGroups.value.filter((g) => leftGroupKeys.includes(g.key)),
  menuGroups.value.filter((g) => rightGroupKeys.includes(g.key)),
]);

// ========================== 修改密码 ==========================
const pwdVisible = ref(false);
const oldPassword = ref('');
const newPassword = ref('');
const confirmPassword = ref('');
const pwdLoading = ref(false);

function openPasswordDialog(): void {
  oldPassword.value = '';
  newPassword.value = '';
  confirmPassword.value = '';
  pwdVisible.value = true;
}

async function submitPassword(): Promise<void> {
  if (!oldPassword.value) {
    showToast('请输入原密码');
    return;
  }
  if (newPassword.value.length < 6) {
    showToast('新密码至少 6 位');
    return;
  }
  if (newPassword.value !== confirmPassword.value) {
    showToast('两次输入的新密码不一致');
    return;
  }
  if (newPassword.value === oldPassword.value) {
    showToast('新密码不能与原密码相同');
    return;
  }

  pwdLoading.value = true;
  try {
    await changePasswordApi(oldPassword.value, newPassword.value);
    pwdVisible.value = false;
    showToast({ message: '密码已修改，请重新登录', position: 'top' });
    // 改密后清掉本地登录态，强制用新密码重新登录
    setTimeout(() => {
      userStore.logout();
      router.replace({ name: 'login', query: { redirect: '/profile' } });
    }, 600);
  } catch (err: unknown) {
    showToast({ message: err instanceof Error ? err.message : '修改失败', position: 'top' });
  } finally {
    pwdLoading.value = false;
  }
}

async function doLogout() {
  try {
    await showConfirmDialog({
      title: '确认退出',
      message: '退出后需要重新登录才能使用账号功能',
      confirmButtonText: '退出',
      confirmButtonColor: '#C45F55',
    });
  } catch {
    return; // 用户点了取消
  }
  userStore.logout();
  showToast({ message: '已退出登录', position: 'top' });
  // 直接跳登录页（带 redirect 让守卫自动处理）
  router.replace({ name: 'login', query: { redirect: '/profile' } });
}
</script>

<template>
  <div class="profile-page">
    <!-- 顶部渐变用户卡片 -->
    <div class="user-card">
      <div class="bg-decor"></div>
      <div class="card-content">
        <div class="avatar">
          <van-icon name="user-o" size="36" />
        </div>
        <div class="user-info">
          <div class="user-name">
            {{ displayName }}
            <van-tag
              v-if="userStore.isLoggedIn"
              :type="isAdmin ? 'primary' : 'default'"
              size="medium"
              round
            >
              {{ roleLabel }}
            </van-tag>
          </div>
          <div class="user-meta">
            <span v-if="userStore.isLoggedIn">ID: {{ userId }}</span>
            <span v-else>未登录</span>
            <span class="dot">·</span>
            <span>@{{ username }}</span>
          </div>
        </div>
        <van-button
          v-if="!userStore.isLoggedIn"
          class="login-btn"
          round
          size="small"
          @click="router.push('/login')"
        >
          登录
        </van-button>
      </div>

      <!-- 桌面端：账号操作移入用户卡 -->
      <div class="user-card__actions">
        <van-button
          v-if="userStore.isLoggedIn"
          class="user-card__logout"
          round
          block
          @click="doLogout"
        >
          退出登录
        </van-button>
        <van-button
          v-else
          class="user-card__login"
          round
          block
          @click="router.push('/login')"
        >
          立即登录
        </van-button>
      </div>
    </div>

    <!-- 菜单分组：移动端单列（.menu-col display:contents），桌面端两列各自纵向堆叠 -->
    <div class="menu-grid">
      <div v-for="(col, colIdx) in menuColumns" :key="colIdx" class="menu-col">
        <section
          v-for="group in col"
          :key="group.key"
          v-show="!group.hidden"
          :class="['menu-section', `menu-section--${group.key}`]"
        >
          <van-cell-group inset class="menu-group">
            <template #title>
              <span class="menu-title">{{ group.title }}</span>
            </template>
            <van-cell
              v-for="item in group.items"
              :key="item.label"
              :title="item.label"
              :icon="item.icon"
              :value="item.desc || undefined"
              is-link
              :class="{ 'cell-danger': (item as { danger?: boolean }).danger }"
              @click="item.onClick"
            />
          </van-cell-group>
        </section>
      </div>
    </div>

    <p class="page-footer">景区导览 AI · 第八组 · v1.0</p>

    <!-- 修改密码弹层 -->
    <van-popup v-model:show="pwdVisible" position="center" round closeable class="pwd-popup">
      <div class="pwd-panel">
        <h2 class="pwd-title">修改密码</h2>
        <p class="pwd-sub">修改成功后需要用新密码重新登录</p>
        <van-cell-group inset class="pwd-fields">
          <van-field
            v-model="oldPassword"
            type="password"
            label="原密码"
            placeholder="请输入当前登录密码"
            autocomplete="current-password"
          />
          <van-field
            v-model="newPassword"
            type="password"
            label="新密码"
            placeholder="6-64 位"
            autocomplete="new-password"
          />
          <van-field
            v-model="confirmPassword"
            type="password"
            label="确认新密码"
            placeholder="再次输入新密码"
            autocomplete="new-password"
          />
        </van-cell-group>
        <van-button
          class="pwd-submit"
          type="primary"
          round
          block
          :loading="pwdLoading"
          loading-text="提交中..."
          @click="submitPassword"
        >
          确认修改
        </van-button>
      </div>
    </van-popup>
  </div>
</template>

<style scoped>
.profile-page {
  padding-bottom: 24px;
}

/* ============ 用户卡片 ============ */
.user-card {
  position: relative;
  overflow: hidden;
  padding: 28px 20px 26px;
  background:
    radial-gradient(circle at 88% 0%, rgba(255, 255, 255, 0.16) 0%, transparent 45%),
    linear-gradient(135deg, #3F564B 0%, #5F7D6D 55%, #8FA898 100%);
  color: #fff;
}
.bg-decor {
  position: absolute;
  right: -40px;
  bottom: -50px;
  width: 180px;
  height: 180px;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.08);
}
.bg-decor::after {
  content: '';
  position: absolute;
  left: -90px;
  top: -70px;
  width: 120px;
  height: 120px;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.08);
}
.card-content {
  position: relative;
  display: flex;
  align-items: center;
  gap: 14px;
}
.avatar {
  width: 64px;
  height: 64px;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.22);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  border: 2px solid rgba(255, 255, 255, 0.4);
}
.user-info {
  flex: 1;
  min-width: 0;
}
.user-name {
  font-family: var(--font-serif);
  font-size: 20px;
  font-weight: 600;
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.user-card :deep(.van-tag) {
  background: rgba(255, 255, 255, 0.22);
  border: none;
  color: #fff;
}
.user-meta {
  font-size: 12px;
  opacity: 0.85;
  margin-top: 4px;
  display: flex;
  align-items: center;
  gap: 6px;
}
.user-meta .dot {
  opacity: 0.6;
}
.login-btn {
  flex-shrink: 0;
  background: #fff;
  border: none;
  color: var(--color-primary);
  font-weight: 600;
  padding: 0 20px;
}

/* 桌面端账号操作按钮（移动端隐藏） */
.user-card__actions {
  display: none;
}

/* ============ 菜单 ============ */
.menu-grid {
  display: grid;
  grid-template-columns: 1fr;
  gap: 14px;
  padding: 16px 12px 0;
}

/* 移动端让两列容器"透明"，分组仍按单列依次排列 */
.menu-col {
  display: contents;
}

.menu-section {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.menu-group {
  margin: 0;
  border: 1px solid var(--color-border);
  border-radius: 10px;
  overflow: hidden;
  background: var(--color-surface);
  box-shadow: 0 1px 2px rgba(47, 79, 62, 0.04);
}

/* Vant inset 组标题是卡片的兄弟节点，压缩默认留白 */
.menu-section :deep(.van-cell-group__title--inset) {
  padding: 0 4px 8px;
}

.menu-title {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  font-weight: 600;
  color: var(--color-text-2);
  letter-spacing: 1px;
}

.menu-title::before {
  content: '';
  width: 3px;
  height: 12px;
  border-radius: 2px;
  background: var(--color-primary);
}

.menu-section :deep(.van-cell) {
  padding-top: 13px;
  padding-bottom: 13px;
  transition: background 0.15s;
}

.menu-section :deep(.van-cell:hover) {
  background: rgba(82, 111, 97, 0.05);
}

.cell-danger {
  color: var(--color-danger) !important;
}
:deep(.cell-danger .van-cell__title) {
  color: var(--color-danger);
}

.page-footer {
  text-align: center;
  font-size: 11px;
  color: var(--color-text-3);
  margin-top: 28px;
}

/* ============ 修改密码弹层（屏幕居中卡片） ============ */
.pwd-popup {
  /* 桌面固定 440px 卡片，窄屏左右各留 16px，不贴边 */
  width: min(440px, calc(100vw - 32px));
  max-height: 82vh;
  border-radius: 16px;
  box-shadow: 0 16px 48px rgba(0, 0, 0, 0.24);
}
.pwd-panel {
  padding: 26px 0 26px;
}
.pwd-title {
  font-family: var(--font-serif);
  font-size: 18px;
  font-weight: 600;
  color: var(--color-text);
  margin: 0 20px 4px;
}
.pwd-sub {
  font-size: 12px;
  color: var(--color-text-3);
  margin: 0 20px 16px;
}
.pwd-fields {
  margin-bottom: 18px;
}
.pwd-submit {
  width: calc(100% - 40px);
  margin: 0 20px;
}

/* ============ 桌面 ============ */
@media (min-width: 960px) {
  .profile-page {
    display: grid;
    grid-template-columns: 300px minmax(0, 1fr);
    gap: 28px;
    align-items: start;
    padding-bottom: 48px;
  }

  .user-card {
    position: sticky;
    top: 88px;
    border-radius: 12px;
    padding: 36px 30px 28px;
    box-shadow: 0 10px 30px rgba(47, 79, 62, 0.18);
  }
  .card-content {
    flex-direction: column;
    align-items: flex-start;
    gap: 16px;
  }
  .avatar {
    width: 88px;
    height: 88px;
  }
  .user-name {
    font-size: 26px;
  }
  .user-meta {
    flex-wrap: wrap;
    font-size: 13px;
  }
  /* 桌面端登录按钮由 user-card__actions 提供 */
  .login-btn {
    display: none;
  }

  .user-card__actions {
    display: flex;
    width: 100%;
    margin-top: 26px;
    padding-top: 22px;
    border-top: 1px solid rgba(255, 255, 255, 0.22);
  }
  .user-card__logout {
    background: rgba(255, 255, 255, 0.12);
    border: 1px solid rgba(255, 255, 255, 0.42);
    color: #fff;
    font-weight: 600;
  }
  .user-card__logout:hover {
    background: rgba(255, 255, 255, 0.22);
    border-color: rgba(255, 255, 255, 0.62);
  }
  .user-card__login {
    background: #fff;
    border: none;
    color: var(--color-primary);
    font-weight: 600;
  }

  .menu-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 24px;
    padding: 0;
    align-items: start;
  }
  /* 桌面端两列各自纵向堆叠，互不拉高，不会出现大块空白 */
  .menu-col {
    display: flex;
    flex-direction: column;
    gap: 22px;
    min-width: 0;
  }
  .menu-section :deep(.van-cell) {
    padding: 15px 18px;
  }
  .menu-section :deep(.van-cell__title) {
    font-size: 14px;
  }
  /* 账号操作已在左侧用户卡中，菜单区不再重复 */
  .menu-section--account {
    display: none !important;
  }

  .page-footer {
    grid-column: 1 / -1;
    margin-top: 8px;
  }
}
</style>
