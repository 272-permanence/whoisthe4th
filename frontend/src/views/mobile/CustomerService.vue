<script setup lang="ts">
/**
 * @file 用户端：在线客服聊天页面
 * @author 第八组
 * @date 2026-11-17
 * @description 移动端客服聊天窗口，自动匿名连接，Socket.IO namespace /cs。
 *
 * ============================== 答辩速记（调用链） ==============================
 * 路由 /cs（移动端底部/入口进入）
 * 进入页面 onMounted → autoJoin() → useCsSocket().connect('user', { userId, nickname, token })
 *   → socket.io-client 连接 namespace /cs（backend/src/ws/index.ts initCsSocket 挂载）
 *   → 发送 ClientEvents.REGISTER → handleRegister 登记在线用户（ws/store.ts）
 *   → 游客可匿名连接（userId 客户端生成）；已登录则带 userStore 的 id/token。
 * 发送消息 → socket.emit(USER_SEND, { content })
 *   → 后端 handleUserSend：校验长度≤1000、1 秒≤5 条频率限制
 *   → 内存 ws/store.addMessage（会话历史）+ 推送给在线客服 + ws/db.saveCsMessage 落 cs_message 表（MySQL）
 *   → 自己收到回显消息 → 页面 byMessages 渲染。
 * 接收客服消息：监听服务端事件（ServerEvents）追加 messages。
 * 离开页面 onBeforeUnmount → disconnect 断开连接，后端 handleDisconnect 清理在线状态。
 * 【注意】本页面是实时通道，不走 REST 接口；REST /api/v1/cs/*（routes/cs.ts）仅管理员工作台用。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useCsSocket } from '../../composables/useCsSocket';
import { useUserStore } from '../../stores/user';

const router = useRouter();
const userStore = useUserStore();

const {
  status,
  messages,
  connect,
  disconnect,
  userSend,
} = useCsSocket();

const inputText = ref('');
const joinError = ref('');
const listRef = ref<HTMLElement | null>(null);
const joined = ref(false);

/** 连接状态文案 */
const statusText = computed(() => {
  switch (status.value) {
    case 'connecting': return '连接中…';
    case 'connected': return '在线客服';
    case 'disconnected': return '已断开，正在重连';
    case 'error': return '连接异常，点击重试';
    default: return '准备连接';
  }
});

/** 当前是否可以发送 */
const canSend = computed(() => status.value === 'connected' && joined.value);

/**
 * 自动连接：已登录用户用真实昵称+userId，未登录用匿名
 */
async function autoJoin(): Promise<void> {
  joinError.value = '';
  try {
    if (userStore.isLoggedIn && userStore.userInfo) {
      // 已登录：用真实昵称和 userId，客服工作台显示真实身份
      const info = userStore.userInfo;
      await connect('user', {
        nickname: info.displayName || info.username,
        userId: info.id,
        token: userStore.token,
      });
    } else {
      // 未登录：匿名
      await connect('user', { nickname: '匿名访客' });
    }
    joined.value = true;
  } catch (err) {
    joinError.value = err instanceof Error ? err.message : '连接失败';
  }
}

/**
 * 发送消息
 */
function onSend(): void {
  const text = inputText.value.trim();
  if (!text || !canSend.value) return;

  userSend(text);
  inputText.value = '';
}

/** 消息追加时自动滚动到底 */
watch(
  () => messages.value.length,
  async () => {
    await nextTick();
    const el = listRef.value;
    if (el) el.scrollTop = el.scrollHeight;
  },
);

function goBack(): void {
  if (window.history.length > 1) router.back();
  else router.replace('/profile');
}

onMounted(() => {
  void autoJoin();
});

onBeforeUnmount(() => {
  disconnect();
});
</script>

<template>
  <div class="cs-user">
    <!-- 顶部栏 -->
    <header class="cs-user__header">
      <button class="cs-user__back" @click="goBack">←</button>
      <span class="cs-user__avatar">客服</span>
      <div class="cs-user__meta">
        <span class="cs-user__title">在线客服</span>
        <span class="cs-user__status">
          <span
            :class="['cs-user__dot', status === 'connected' ? 'cs-user__dot--ok' : 'cs-user__dot--warn']"
          />
          {{ statusText }}
        </span>
      </div>
    </header>

    <!-- 连接失败提示 -->
    <div v-if="joinError" class="cs-user__join-error">
      <span>{{ joinError }}</span>
      <button class="cs-user__retry" @click="autoJoin">重试</button>
    </div>

    <!-- 聊天区 -->
    <section ref="listRef" class="cs-user__list">
      <!-- 空态 -->
      <div v-if="messages.length === 0 && joined" class="cs-user__empty">
        <p class="cs-user__empty-title">👋 你好</p>
        <p class="cs-user__empty-sub">请描述你的问题，客服会尽快回复</p>
      </div>

      <template v-for="msg in messages" :key="msg.id">
        <!-- 系统消息（客服接入/离开通知） -->
        <div v-if="msg.senderId.startsWith('sys-')" class="cs-user__system-wrap">
          <span class="cs-user__system">{{ msg.content }}</span>
        </div>
        <!-- 普通消息 -->
        <div
          v-else
          :class="['cs-user__bubble', msg.role === 'user' ? 'cs-user__bubble--me' : 'cs-user__bubble--them']"
        >
          <div class="cs-user__bubble-text">{{ msg.content }}</div>
          <div class="cs-user__bubble-time">
            {{ new Date(msg.timestamp).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) }}
          </div>
        </div>
      </template>
    </section>

    <!-- 底部输入 -->
    <footer class="cs-user__input">
      <input
        v-model="inputText"
        class="cs-user__text"
        type="text"
        placeholder="请输入问题…"
        :disabled="!canSend"
        maxlength="500"
        @keyup.enter="onSend"
      />
      <button
        class="cs-user__send"
        :disabled="!canSend || !inputText.trim()"
        @click="onSend"
      >发送</button>
    </footer>
  </div>
</template>

<style scoped>
.cs-user {
  display: flex;
  flex-direction: column;
  height: 100vh;
  height: 100dvh;
  background: var(--color-bg, #F7F6F2);
  font-family: var(--font-sans);
}

/* ===== 顶部栏 ===== */
.cs-user__header {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 16px;
  background: linear-gradient(135deg, #526F61 0%, #3F564B 100%);
  color: #fff;
  position: sticky;
  top: 0;
  z-index: 10;
  box-shadow: 0 2px 10px rgba(63, 86, 75, 0.25);
}
.cs-user__back {
  background: none;
  border: none;
  color: #fff;
  font-size: 22px;
  cursor: pointer;
  padding: 0;
  line-height: 1;
}
.cs-user__avatar {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.18);
  border: 1px solid rgba(255, 255, 255, 0.4);
  font-family: var(--font-serif);
  font-size: 12px;
  letter-spacing: 1px;
}
.cs-user__meta {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
}
.cs-user__title {
  font-family: var(--font-serif);
  font-size: 16px;
  font-weight: 600;
}
.cs-user__status {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  opacity: 0.9;
}
.cs-user__dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  display: inline-block;
}
.cs-user__dot--ok { background: #7EE0A3; box-shadow: 0 0 6px rgba(126, 224, 163, 0.6); }
.cs-user__dot--warn { background: #F0C674; }

/* ===== 连接错误提示 ===== */
.cs-user__join-error {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 10px 16px;
  background: var(--color-danger-soft, #F2DFDF);
  border-bottom: 1px solid #f3d4d0;
  color: var(--color-danger, #C45F55);
  font-size: 13px;
}
.cs-user__retry {
  padding: 4px 12px;
  border: 1px solid var(--color-danger, #C45F55);
  border-radius: 999px;
  background: transparent;
  color: var(--color-danger, #C45F55);
  font-size: 12px;
  cursor: pointer;
}

/* ===== 消息列表 ===== */
.cs-user__list {
  flex: 1;
  overflow-y: auto;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

/* 气泡 */
.cs-user__bubble {
  max-width: 75%;
  padding: 10px 14px;
  border-radius: 14px;
  word-break: break-word;
}
.cs-user__bubble--me {
  align-self: flex-end;
  background: var(--color-primary, #526F61);
  color: #fff;
  border-bottom-right-radius: 4px;
}
.cs-user__bubble--them {
  align-self: flex-start;
  background: var(--color-surface, #fff);
  color: var(--color-text, #303A35);
  border: 1px solid var(--color-border, #E8E8E2);
  border-bottom-left-radius: 4px;
}
.cs-user__bubble-text {
  font-size: 15px;
  line-height: 1.6;
  white-space: pre-wrap;
}
.cs-user__bubble-time {
  font-size: 11px;
  opacity: 0.55;
  margin-top: 6px;
  text-align: right;
}
.cs-user__bubble--them .cs-user__bubble-time { text-align: left; }

/* 系统提示：居中的淡色小字，不用气泡 */
.cs-user__system-wrap {
  align-self: center;
  width: 100%;
  text-align: center;
  padding: 2px 0;
}
.cs-user__system {
  font-size: 11px;
  line-height: 1.5;
  color: var(--color-text-3, #A5AAA5);
  letter-spacing: 0.2px;
}

/* 空态 */
.cs-user__empty {
  padding: 70px 20px;
  text-align: center;
}
.cs-user__empty-title {
  margin: 0 0 8px;
  font-family: var(--font-serif);
  font-size: 18px;
  font-weight: 600;
  color: var(--color-text, #303A35);
}
.cs-user__empty-sub {
  margin: 0;
  font-size: 14px;
  color: var(--color-text-2, #7B827D);
}

/* ===== 底部输入 ===== */
.cs-user__input {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 14px calc(10px + env(safe-area-inset-bottom));
  background: var(--color-surface, #fff);
  border-top: 1px solid var(--color-border, #E8E8E2);
  position: sticky;
  bottom: 0;
}
.cs-user__text {
  flex: 1;
  min-width: 0;
  padding: 11px 14px;
  border: 1px solid var(--color-border, #E8E8E2);
  border-radius: 999px;
  background: var(--color-bg, #F7F6F2);
  font-size: 15px;
  outline: none;
  color: var(--color-text, #303A35);
  transition: border-color 0.2s, background 0.2s;
}
.cs-user__text::placeholder {
  color: var(--color-text-3, #A5AAA5);
}
.cs-user__text:focus {
  border-color: var(--color-primary, #526F61);
  background: var(--color-surface, #fff);
}
.cs-user__text:disabled { opacity: 0.55; }

.cs-user__send {
  flex-shrink: 0;
  padding: 10px 18px;
  border: none;
  border-radius: 999px;
  background: var(--color-primary, #526F61);
  color: #fff;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  transition: background 0.2s;
}
.cs-user__send:hover:not(:disabled) {
  background: var(--color-primary-hover, #425C50);
}
.cs-user__send:disabled { opacity: 0.5; cursor: not-allowed; }

/* ===== 桌面：居中聊天卡片 ===== */
@media (min-width: 960px) {
  .cs-user {
    max-width: 760px;
    height: calc(100vh - 64px - 84px);
    min-height: 520px;
    margin: 0 auto;
    background: var(--color-surface);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-md);
    overflow: hidden;
  }

  .cs-user__header {
    position: static;
    box-shadow: none;
    padding: 14px 20px;
  }

  .cs-user__list {
    padding: 24px;
    background: var(--color-bg);
  }

  .cs-user__input {
    position: static;
    padding: 14px 20px 16px;
  }
}
</style>
