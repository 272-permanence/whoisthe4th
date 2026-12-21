<script setup lang="ts">
/**
 * @file 移动端 AI 导览语音聊天页面
 * @author 第八组（成员A）
 * @date 2026-11-10
 * @description 复用成员A的多模态交互引擎（语音采集 + 识别 + LLM + TTS 流式播报），
 *              以移动端紧凑布局呈现：顶部数字人（与 PC 端 /interact 统一为 Live2D，
 *              加载失败自动降级 Canvas 小导）+ 对话气泡列表 + 底部输入区。
 *              替换 D 之前临时挂在 TabBar 上的 PC 端 InteractionView.vue。
 */
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import Avatar from '../../components/common/Avatar.vue';
import Live2dAvatar from '../../components/interaction/Live2dAvatar.vue';
import { useAudioCapture } from '../../composables/useAudioCapture';
import { useTtsStream } from '../../composables/useTtsStream';
import { transcribeAudio } from '../../api/asrTts';
import { buildGuideReply } from '../../utils/guideReply';
import {
  clearCachedTurns,
  getChatSessionId,
  loadCachedTurns,
  resetChatSession,
  saveCachedTurns,
  saveChatSessionId,
} from '../../utils/chatPersistence';
import { trackAutoBind, trackClick } from '../../utils/track';
import type { ChatRole, ChatTurn } from '../../types/interaction';

/** 常用问题快捷选项 */
const PRESET_QUESTIONS = ['西湖有哪些必看景点？', '雷峰塔有什么历史故事？', '推荐一条两小时游览路线'];

/** userId（匿名伪 ID，用于 analytics/log 去重） */
const userId = 'u-' + (typeof sessionStorage !== 'undefined' ? (sessionStorage.getItem('anon_uid') || (() => { const v = Math.random().toString(36).slice(2, 10); sessionStorage.setItem('anon_uid', v); return v; })()) : Math.random().toString(36).slice(2, 10));

const turns = ref<ChatTurn[]>([]);
const isRecognizing = ref(false);
const pipelineError = ref('');
const inputText = ref('');
/** 当前会话 ID：与后端多轮对话上下文、本地对话记录一一对应 */
const chatSessionId = ref(getChatSessionId());
/** 对话气泡滚动容器的 ref，用于自动滚到底 */
const listRef = ref<HTMLElement | null>(null);
/** 每轮 AI 回复的评分状态：{ turnId: 'positive' | 'negative' | null } */
const ratedTurns = ref<Record<string, 'positive' | 'negative'>>({});

/** 流式语音合成 */
const {
  isStreaming,
  mouthOpen,
  provider,
  errorMessage: ttsError,
  speak,
  stop: stopSpeaking,
} = useTtsStream();

/** 语音采集 */
const {
  isRecording,
  vadState,
  level,
  errorMessage: captureError,
  startRecording,
  stopRecording,
} = useAudioCapture({ onSpeechEnd: handleSpeechEnd });

const displayError = computed(() => pipelineError.value || captureError.value || ttsError.value);
const isBusy = computed(() => isRecognizing.value || isStreaming.value);

/** 桌面端断点：与 CSS media query @media (min-width: 960px) 保持一致 */
const isDesktop = ref(typeof window !== 'undefined' ? window.innerWidth >= 960 : false);
function onResize(): void {
  isDesktop.value = window.innerWidth >= 960;
}
onMounted(() => {
  // 恢复上次的对话记录：退出页面 / 刷新浏览器后回来仍能看到历史内容
  turns.value = loadCachedTurns();
  trackAutoBind();
  window.addEventListener('resize', onResize);
});
onUnmounted(() => {
  window.removeEventListener('resize', onResize);
});

/** 与 PC 端 /interact 统一：优先 Live2D 数字人，加载失败（弱网/CDN 超时）时降级为 Canvas 小导 */
const useLive2d = ref(true);
/** Live2D 降级原因，用于在顶栏说明当前渲染方式 */
const live2dFallbackReason = ref('');

/** 数字人渲染方式说明，与 PC 页文案保持一致 */
const avatarRenderer = computed(() => {
  if (useLive2d.value) return 'Live2D 模型 · 口型同步';
  return `Canvas 兜底${live2dFallbackReason.value === '' ? '' : `（${live2dFallbackReason.value}）`}`;
});

/**
 * Live2D 加载失败时切换到 Canvas 数字人
 * @param reason 失败原因
 */
function handleLive2dUnavailable(reason: string): void {
  live2dFallbackReason.value = reason;
  useLive2d.value = false;
}

/** 数字人状态文案 */
const avatarStatus = computed(() => {
  if (isStreaming.value) return '正在播报…';
  if (isRecognizing.value) return '正在识别…';
  if (isRecording.value) return vadState.value === 'speech' ? '听到你了…' : '等待说话…';
  return '点按下方按钮，开始聊天';
});

/**
 * 追加一条对话消息
 */
function appendTurn(role: ChatRole, text: string): void {
  turns.value.push({
    id: `${Date.now()}-${turns.value.length}`,
    role,
    text,
    createdAt: Date.now(),
  });
}

/**
 * 对话列表变动时自动滚到底
 */
watch(
  () => turns.value.length,
  async () => {
    await nextTick();
    const el = listRef.value;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }
);

/**
 * 对话记录变化时写入本地缓存，退出页面 / 刷新浏览器后重新进入仍可查看
 */
watch(
  turns,
  (value) => {
    saveCachedTurns(value);
  },
  { deep: true }
);

/**
 * 提问：写入对话记录并让数字人播报回答
 */
async function askQuestion(question: string): Promise<void> {
  const trimmed = question.trim();
  if (!trimmed) {
    pipelineError.value = '请输入有效问题';
    return;
  }
  trackClick('mobile-ask-question', 'mobile-chat', { questionPreview: trimmed.slice(0, 30) });

  if (isStreaming.value) stopSpeaking();
  pipelineError.value = '';
  inputText.value = '';
  appendTurn('user', trimmed);

  const assistantIndex = turns.value.length;
  appendTurn('assistant', '…');

  try {
    const fullText = await buildGuideReply(
      trimmed,
      (sentence) => speak(sentence),
      (err) => { pipelineError.value = err; },
      {
        sessionId: chatSessionId.value,
        // 后端确认的会话 ID 落盘，下次提问沿用它继续多轮对话
        onSessionId: (id) => {
          chatSessionId.value = id;
          saveChatSessionId(id);
        },
      }
    );
    turns.value[assistantIndex].text = fullText;
  } catch (error) {
    const msg = error instanceof Error ? error.message : '服务暂不可用';
    turns.value[assistantIndex].text = `抱歉，${msg}`;
    pipelineError.value = msg;
  }
}

/**
 * 清空对话记录并开启新会话（同时重置后端多轮对话上下文）
 */
function clearConversation(): void {
  if (isStreaming.value) stopSpeaking();
  turns.value = [];
  ratedTurns.value = {};
  pipelineError.value = '';
  clearCachedTurns();
  chatSessionId.value = resetChatSession();
}

/**
 * 语音采集结束后的处理
 */
async function handleSpeechEnd(wav: Blob): Promise<void> {
  isRecognizing.value = true;
  pipelineError.value = '';
  try {
    const result = await transcribeAudio(wav);
    const question = result.text.trim();
    if (!question) {
      pipelineError.value = '没听清，请再说一次';
      return;
    }
    askQuestion(question);
  } catch (error) {
    pipelineError.value = error instanceof Error ? error.message : '语音识别失败';
  } finally {
    isRecognizing.value = false;
  }
}

/**
 * 表单提交（文字输入）
 */
function onSubmit(): void {
  askQuestion(inputText.value);
}

/**
 * 主动好评/差评：调 analytics/log 带 userRating，直接记为显式情感反馈
 * 一个 turn 只能评一次，已评的 turn 再点可切换
 */
async function onRate(turnId: string, rating: 'positive' | 'negative'): Promise<void> {
  const current = ratedTurns.value[turnId];
  // 同一操作再点一次 = 撤销；不同操作 = 切换
  const effective: 'positive' | 'negative' | null = current === rating ? null : rating;

  // 找到该 turn 对应的 user 提问（turns 数组里 turn 前面最近一个 user 气泡）
  const idx = turns.value.findIndex(t => t.id === turnId);
  let userMessage = '';
  for (let i = idx - 1; i >= 0; i--) {
    if (turns.value[i].role === 'user') { userMessage = turns.value[i].text; break; }
  }
  if (!userMessage) return;
  const assistantReply = turns.value[idx]?.text ?? '';

  try {
    if (effective) {
      ratedTurns.value[turnId] = effective;
      await fetch('/api/v1/analytics/log', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          message: userMessage,
          response: assistantReply,
          scenicSpot: null,
          userRating: effective,
        }),
      });
      trackClick(`chat-${effective === 'positive' ? 'like' : 'dislike'}`, 'mobile-chat', { turnId });
    } else {
      delete ratedTurns.value[turnId];
    }
  } catch (err) {
    // 埋点失败不影响主流程
    console.warn('[chat] 评分上报失败', err);
  }
}
</script>

<template>
  <div class="mobile-chat">
    <!-- 顶部数字人：移动端为横条，桌面端变为左侧舞台 -->
    <header class="mobile-chat__header">
      <div
        class="mobile-chat__avatar-wrap"
        :class="{ 'mobile-chat__avatar-wrap--live2d': useLive2d }"
      >
        <Live2dAvatar
          v-if="useLive2d"
          :height="isDesktop ? '340px' : '64px'"
          :mouth-open="mouthOpen"
          :is-speaking="isStreaming"
          @unavailable="handleLive2dUnavailable"
        />
        <Avatar
          v-else
          mode="lip-sync"
          :size="isDesktop ? 'lg' : 'md'"
          :mouth-open="mouthOpen"
          :is-speaking="isStreaming"
        />
      </div>
      <div class="mobile-chat__meta">
        <span class="mobile-chat__name">小导 · 数字人</span>
        <span class="mobile-chat__status">{{ avatarStatus }}</span>
        <span class="mobile-chat__engine">渲染方式：{{ avatarRenderer }}</span>
        <span v-if="provider" class="mobile-chat__engine">语音引擎：{{ provider }}</span>
      </div>
      <p class="mobile-chat__stage-hint">按住麦克风或直接打字，问我关于西湖的一切</p>
      <button
        v-if="isStreaming"
        class="mobile-chat__stop"
        type="button"
        @click="stopSpeaking"
      >■ 停止播报</button>
      <button
        class="mobile-chat__reset"
        type="button"
        title="清空对话记录，开启新会话"
        :disabled="turns.length === 0"
        @click="clearConversation"
      >清空</button>
    </header>

    <!-- 对话气泡列表 -->
    <section ref="listRef" class="mobile-chat__list">
      <div
        v-for="turn in turns"
        :key="turn.id"
        :class="['mobile-chat__turn-wrapper', turn.role === 'user' ? 'mobile-chat__turn-wrapper--user' : 'mobile-chat__turn-wrapper--assistant']"
      >
        <div
          :class="['mobile-chat__bubble', turn.role === 'user' ? 'mobile-chat__bubble--user' : 'mobile-chat__bubble--assistant']"
        >
          {{ turn.text }}
        </div>

        <!-- assistant 气泡下方：👍👎 主动好评（用户消息不显示） -->
        <div
          v-if="turn.role === 'assistant'"
          class="mobile-chat__rate-bar"
        >
          <button
            class="mobile-chat__rate-btn"
            :class="{ 'mobile-chat__rate-btn--active': ratedTurns[turn.id] === 'positive' }"
            type="button"
            title="好评"
            @click="onRate(turn.id, 'positive')"
          >👍 好评</button>
          <button
            class="mobile-chat__rate-btn"
            :class="{ 'mobile-chat__rate-btn--active': ratedTurns[turn.id] === 'negative' }"
            type="button"
            title="差评"
            @click="onRate(turn.id, 'negative')"
          >👎 差评</button>
        </div>
      </div>

      <!-- 空态提示 -->
      <div v-if="turns.length === 0" class="mobile-chat__empty">
        <p class="mobile-chat__empty-title">嗨，我是小导</p>
        <p class="mobile-chat__empty-sub">按下方麦克风说话，或点选快捷问题</p>
        <div class="mobile-chat__presets">
          <button
            v-for="q in PRESET_QUESTIONS"
            :key="q"
            type="button"
            class="mobile-chat__preset-chip"
            :disabled="isBusy"
            @click="askQuestion(q)"
          >{{ q }}</button>
        </div>
      </div>
    </section>

    <!-- 错误提示条 -->
    <p v-if="displayError" class="mobile-chat__error">{{ displayError }}</p>

    <!-- 底部输入区 -->
    <footer class="mobile-chat__input">
      <!-- 语音录音按钮（大号圆形，移动端主交互） -->
      <button
        :class="['mobile-chat__mic', isRecording ? 'mobile-chat__mic--recording' : '']"
        type="button"
        :disabled="isBusy && !isRecording"
        @touchstart.prevent="startRecording"
        @touchend.prevent="stopRecording"
        @mousedown.prevent="startRecording"
        @mouseup.prevent="stopRecording"
      >
        <svg class="mobile-chat__mic-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <rect x="9" y="2.8" width="6" height="11" rx="3" />
          <path d="M5.5 11.2a6.5 6.5 0 0 0 13 0" />
          <path d="M12 17.8v3.4" />
          <path d="M8.8 21.2h6.4" />
        </svg>
      </button>

      <!-- 实时音量条（仅录音时显示） -->
      <div v-if="isRecording" class="mobile-chat__level">
        <div class="mobile-chat__level-bar" :style="{ width: `${level * 100}%` }" />
      </div>

      <!-- 文字输入 -->
      <form class="mobile-chat__text-form" @submit.prevent="onSubmit">
        <input
          v-model="inputText"
          class="mobile-chat__text-input"
          type="text"
          placeholder="输入问题…"
          :disabled="isBusy"
        />
        <button
          class="mobile-chat__send"
          type="submit"
          :disabled="isBusy || !inputText.trim()"
        >发送</button>
      </form>
    </footer>
  </div>
</template>

<style scoped>
/* ===== 整体容器 ===== */
.mobile-chat {
  display: flex;
  flex-direction: column;
  height: calc(100vh - 50px - env(safe-area-inset-bottom));
  height: calc(100dvh - 50px - env(safe-area-inset-bottom));
  background: var(--color-bg);
}

/* ===== 顶部数字人（移动端横条） ===== */
.mobile-chat__header {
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

.mobile-chat__avatar-wrap {
  flex-shrink: 0;
  width: 56px;
  height: 63px;
  border-radius: 50%;
  overflow: hidden;
  background: rgba(255, 255, 255, 0.12);
  border: 2px solid rgba(255, 255, 255, 0.4);
  display: flex;
  align-items: center;
  justify-content: center;
}

/* Live2D 模式：组件自身按 height="64px" 适配容器，不再整体缩放 */
.mobile-chat__avatar-wrap--live2d {
  transform: none;
}

/* 小尺寸顶栏不展示加载提示文字，避免溢出圆形裁剪区 */
.mobile-chat__avatar-wrap--live2d :deep(.live2d-avatar__hint) {
  display: none;
}

.mobile-chat__meta {
  display: flex;
  flex-direction: column;
  gap: 2px;
  flex: 1;
  min-width: 0;
}

.mobile-chat__name {
  font-size: 15px;
  font-weight: 600;
  letter-spacing: 0.3px;
}

.mobile-chat__status {
  font-size: 12px;
  opacity: 0.9;
}

.mobile-chat__engine {
  font-size: 11px;
  opacity: 0.7;
}

.mobile-chat__stage-hint {
  display: none;
}

.mobile-chat__stop {
  flex-shrink: 0;
  padding: 6px 10px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.5);
  background: rgba(255, 255, 255, 0.15);
  color: #fff;
  font-size: 12px;
  cursor: pointer;
}

/* 清空对话记录（同时开启新会话） */
.mobile-chat__reset {
  flex-shrink: 0;
  padding: 6px 10px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.35);
  background: transparent;
  color: #fff;
  font-size: 12px;
  cursor: pointer;
}

.mobile-chat__reset:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

/* ===== 对话列表 ===== */
.mobile-chat__list {
  flex: 1;
  overflow-y: auto;
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

/* 气泡基础样式 */
.mobile-chat__turn-wrapper {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.mobile-chat__turn-wrapper--user { align-items: flex-end; }
.mobile-chat__turn-wrapper--assistant { align-items: flex-start; }

.mobile-chat__bubble {
  max-width: 78%;
  padding: 10px 14px;
  border-radius: 16px;
  font-size: 14px;
  line-height: 1.55;
  word-break: break-word;
  white-space: pre-wrap;
}

.mobile-chat__bubble--user {
  background: var(--color-primary, #526F61);
  color: #fff;
  border-bottom-right-radius: 4px;
  box-shadow: 0 2px 8px rgba(82, 111, 97, 0.22);
}

.mobile-chat__bubble--assistant {
  background: var(--color-surface, #fff);
  color: var(--color-text, #303A35);
  border: 1px solid var(--color-border, #E8E8E2);
  border-bottom-left-radius: 4px;
  box-shadow: none;
}

/* 好评/差评按钮组 */
.mobile-chat__rate-bar {
  display: flex;
  gap: 6px;
  padding-left: 4px;
}
.mobile-chat__rate-btn {
  font-size: 11px;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid var(--color-border, #E8E8E2);
  background: var(--color-surface, #fff);
  color: var(--color-text-3, #A5AAA5);
  cursor: pointer;
  transition: all 0.15s;
}
.mobile-chat__rate-btn--active {
  background: var(--color-primary, #526F61);
  border-color: var(--color-primary, #526F61);
  color: #fff;
}
.mobile-chat__rate-btn:active { transform: scale(0.94); }

/* 空态 */
.mobile-chat__empty {
  padding: 40px 20px 20px;
  text-align: center;
  color: var(--color-text-2, #7B827D);
}

.mobile-chat__empty-title {
  margin: 0 0 4px;
  font-family: var(--font-serif);
  font-size: 18px;
  font-weight: 600;
  color: var(--color-text, #303A35);
}

.mobile-chat__empty-sub {
  margin: 0 0 20px;
  font-size: 13px;
}

.mobile-chat__presets {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  justify-content: center;
}

.mobile-chat__preset-chip {
  padding: 8px 14px;
  border-radius: 999px;
  border: 1px solid var(--color-primary, #526F61);
  background: var(--color-surface, #fff);
  color: var(--color-primary, #526F61);
  font-size: 13px;
  cursor: pointer;
  transition: background 0.2s, color 0.2s;
}

.mobile-chat__preset-chip:active {
  background: var(--color-primary, #526F61);
  color: #fff;
}

.mobile-chat__preset-chip:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

/* ===== 错误提示 ===== */
.mobile-chat__error {
  margin: 0 14px 6px;
  padding: 8px 12px;
  border-radius: var(--radius-sm);
  background: var(--color-danger-soft, #F2DFDF);
  border: 1px solid #f3d4d0;
  color: var(--color-danger, #C45F55);
  font-size: 12px;
  text-align: center;
}

/* ===== 底部输入区 ===== */
.mobile-chat__input {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 14px calc(10px + env(safe-area-inset-bottom));
  background: var(--color-surface, #fff);
  border-top: 1px solid var(--color-border, #E8E8E2);
  position: sticky;
  bottom: 0;
  z-index: 10;
}

/* 麦克风按钮（大号圆形） */
.mobile-chat__mic {
  position: relative;
  flex-shrink: 0;
  width: 54px;
  height: 54px;
  border-radius: 50%;
  border: none;
  background: linear-gradient(160deg, #6a8a79, var(--color-primary, #526F61));
  color: #fff;
  display: flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 4px 12px rgba(82, 111, 97, 0.35), inset 0 1px 0 rgba(255, 255, 255, 0.25);
  transition: transform 0.1s, background 0.2s, box-shadow 0.2s;
  touch-action: none;
  cursor: pointer;
}

.mobile-chat__mic-icon {
  width: 24px;
  height: 24px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.7;
  stroke-linecap: round;
  stroke-linejoin: round;
  pointer-events: none;
}

.mobile-chat__mic:active {
  transform: scale(0.93);
}

.mobile-chat__mic:disabled {
  background: #C8CBC7;
  box-shadow: none;
  cursor: not-allowed;
}

.mobile-chat__mic--recording {
  background: linear-gradient(160deg, #d47066, var(--color-danger, #C45F55));
  animation: mic-pulse 1.2s ease-in-out infinite;
}

/* 录音时向外扩散的呼吸光环 */
.mobile-chat__mic--recording::after {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: 50%;
  border: 1px solid rgba(196, 95, 85, 0.6);
  animation: mic-ring 1.6s ease-out infinite;
  pointer-events: none;
}

@keyframes mic-pulse {
  0%, 100% { box-shadow: 0 3px 10px rgba(196, 95, 85, 0.4), inset 0 1px 0 rgba(255, 255, 255, 0.25); }
  50%      { box-shadow: 0 3px 20px rgba(196, 95, 85, 0.7), inset 0 1px 0 rgba(255, 255, 255, 0.25); }
}

@keyframes mic-ring {
  0% {
    transform: scale(1);
    opacity: 0.8;
  }
  100% {
    transform: scale(1.45);
    opacity: 0;
  }
}

/* 音量条 */
.mobile-chat__level {
  position: absolute;
  bottom: 70px;
  left: 14px;
  width: 52px;
  height: 4px;
  border-radius: 2px;
  background: rgba(196, 95, 85, 0.2);
  overflow: hidden;
}

.mobile-chat__level-bar {
  height: 100%;
  background: var(--color-danger, #C45F55);
  border-radius: 2px;
  transition: width 0.08s linear;
}

/* 文字输入 */
.mobile-chat__text-form {
  flex: 1;
  display: flex;
  gap: 8px;
  min-width: 0;
}

.mobile-chat__text-input {
  flex: 1;
  min-width: 0;
  padding: 10px 14px;
  border-radius: 999px;
  border: 1px solid var(--color-border, #E8E8E2);
  background: var(--color-bg, #F7F6F2);
  font-size: 14px;
  color: var(--color-text, #303A35);
  outline: none;
  transition: border-color 0.2s, background 0.2s;
}

.mobile-chat__text-input:focus {
  border-color: var(--color-primary, #526F61);
  background: var(--color-surface, #fff);
}

.mobile-chat__text-input:disabled {
  opacity: 0.5;
}

.mobile-chat__send {
  flex-shrink: 0;
  padding: 10px 16px;
  border-radius: 999px;
  border: none;
  background: var(--color-primary, #526F61);
  color: #fff;
  font-size: 14px;
  cursor: pointer;
  transition: background 0.2s;
}

.mobile-chat__send:active {
  background: var(--color-primary-hover, #425C50);
}

.mobile-chat__send:disabled {
  background: #C8CBC7;
  cursor: not-allowed;
}

/* ===== 桌面：左侧数字人舞台 + 右侧聊天面板 ===== */
@media (min-width: 960px) {
  .mobile-chat {
    display: grid;
    grid-template-columns: 460px minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr) auto auto;
    grid-template-areas:
      'stage list'
      'stage error'
      'stage input';
    height: calc(100vh - 64px - 84px);
    min-height: 640px;
    max-width: 1160px;
    margin: 0 auto;
    background: var(--color-surface);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-md);
    overflow: hidden;
  }

  .mobile-chat__header {
    grid-area: stage;
    position: static;
    flex-direction: column;
    justify-content: center;
    align-items: center;
    gap: 18px;
    padding: 40px 28px;
    text-align: center;
    color: var(--color-text);
    border-right: 1px solid var(--color-border);
    background:
      radial-gradient(circle at 50% 8%, rgba(82, 111, 97, 0.14) 0%, transparent 58%),
      linear-gradient(180deg, #F5F8F5 0%, #E9EFEA 100%);
    box-shadow: none;
  }

  .mobile-chat__avatar-wrap {
    order: -1;
    width: 400px;
    height: 420px;
    border-radius: var(--radius-md);
    border: 1px solid #D6E1D9;
    background: rgba(255, 255, 255, 0.65);
  }

  .mobile-chat__avatar-wrap :deep(canvas) {
    width: 100%;
    height: 100%;
    object-fit: contain;
  }

  .mobile-chat__meta {
    flex: 0;
    align-items: center;
    gap: 4px;
  }
  .mobile-chat__name {
    font-family: var(--font-serif);
    font-size: 20px;
    color: var(--color-text);
  }
  .mobile-chat__status {
    font-size: 13px;
    color: var(--color-text-2);
    opacity: 1;
  }
  .mobile-chat__engine {
    font-size: 11px;
    color: var(--color-text-3);
    opacity: 1;
  }

  .mobile-chat__stage-hint {
    display: block;
    margin: 0;
    max-width: 240px;
    font-size: 12px;
    line-height: 1.7;
    color: var(--color-text-2);
  }

  .mobile-chat__stop {
    border-color: rgba(196, 95, 85, 0.45);
    background: rgba(196, 95, 85, 0.08);
    color: var(--color-danger);
  }

  .mobile-chat__reset {
    border-color: rgba(82, 111, 97, 0.35);
    color: var(--color-text-2);
  }

  .mobile-chat__list {
    grid-area: list;
    padding: 24px 28px;
    background: var(--color-bg);
  }

  .mobile-chat__bubble {
    max-width: 70%;
  }

  .mobile-chat__error {
    grid-area: error;
    margin: 0 28px 10px;
  }

  .mobile-chat__input {
    grid-area: input;
    position: static;
    padding: 14px 24px 16px;
  }

  .mobile-chat__level {
    left: 24px;
  }
}
</style>
