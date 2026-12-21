<script setup lang="ts">
/**
 * @file 语音交互主页面
 * @author 第八组（成员A）
 * @date 2026-10-15
 * @description 成员A「多模态语音交互引擎」的端到端编排页面：
 *              语音采集与 VAD 自动断句 → 上传后端语音识别 → 生成回答 → SSE 流式语音合成 →
 *              数字人播报并同步口型。文字提问与语音提问共用同一条链路。
 *              数字人优先使用 Live2D 模型渲染口型，模型不可用时降级为 Canvas 数字人。
 */
import { computed, ref, watch, onMounted } from 'vue'
import ConversationList from '../components/interaction/ConversationList.vue'
import Avatar from '../components/common/Avatar.vue'
import Live2dAvatar from '../components/interaction/Live2dAvatar.vue'
import TextInputBar from '../components/interaction/TextInputBar.vue'
import VoiceInputButton from '../components/interaction/VoiceInputButton.vue'
import { transcribeAudio } from '../api/asrTts'
import { useAudioCapture } from '../composables/useAudioCapture'
import { useTtsStream } from '../composables/useTtsStream'
import type { ChatRole, ChatTurn } from '../types/interaction'
import { buildGuideReply } from '../utils/guideReply'
import {
  clearCachedTurns,
  getChatSessionId,
  loadCachedTurns,
  resetChatSession,
  saveCachedTurns,
  saveChatSessionId
} from '../utils/chatPersistence'
import { trackAutoBind, trackClick } from '../utils/track'

/** 常用问题快捷选项，方便无麦克风时演示 */
const PRESET_QUESTIONS = ['西湖有哪些必看景点？', '雷峰塔有什么历史故事？', '推荐一条两小时的游览路线']

const turns = ref<ChatTurn[]>([])
const isRecognizing = ref(false)
const pipelineError = ref('')
/** 当前会话 ID：与后端多轮对话上下文、本地对话记录一一对应 */
const chatSessionId = ref(getChatSessionId())
/** 数字人是否使用 Live2D 渲染，加载失败后置为 false 并降级为 Canvas 数字人 */
const useLive2d = ref(true)
/** Live2D 降级原因，用于在界面上说明当前渲染方式 */
const live2dFallbackReason = ref('')

/** 流式语音合成：口型开合度由播放中的音频振幅实时驱动 */
const {
  isStreaming,
  mouthOpen,
  provider,
  errorMessage: ttsError,
  speak,
  stop: stopSpeaking
} = useTtsStream()

/** 语音采集：检测到用户停止说话后自动断句并回调 */
const {
  isRecording,
  vadState,
  level,
  errorMessage: captureError,
  startRecording,
  stopRecording
} = useAudioCapture({ onSpeechEnd: handleSpeechEnd })

/** 需要展示给用户的错误提示，多来源取第一个非空值 */
const displayError = computed(() => pipelineError.value || captureError.value || ttsError.value)

/** 识别与播报期间需要禁用输入控件 */
const isBusy = computed(() => isRecognizing.value || isStreaming.value)

/** 数字人状态文案 */
const avatarStatus = computed(() => {
  if (isStreaming.value) {
    return '正在为你播报…'
  }
  if (isRecognizing.value) {
    return '正在识别你的语音…'
  }
  return '等待你的提问'
})

/** 数字人渲染方式说明 */
const avatarRenderer = computed(() => {
  if (useLive2d.value) {
    return 'Live2D 模型 · 口型同步'
  }
  return `Canvas 兜底${live2dFallbackReason.value === '' ? '' : `（${live2dFallbackReason.value}）`}`
})

/**
 * Live2D 加载失败时切换到 Canvas 数字人
 * @param reason 失败原因
 */
function handleLive2dUnavailable(reason: string): void {
  live2dFallbackReason.value = reason
  useLive2d.value = false
}

/**
 * 追加一条对话消息
 * @param role 消息角色
 * @param text 消息文本
 */
function appendTurn(role: ChatRole, text: string): void {
  turns.value.push({
    id: `${Date.now()}-${turns.value.length}`,
    role,
    text,
    createdAt: Date.now()
  })
}

/**
 * 提问：写入对话记录并让数字人播报回答
 * 接入成员B的 LLM 流式接口：边生成边分句，每凑够一句就触发 TTS 播报
 * @param question 用户提问
 */
async function askQuestion(question: string): Promise<void> {
  const trimmed = question.trim()
  if (trimmed === '') {
    pipelineError.value = '请输入有效的问题'
    return
  }
  // 手动埋点：用户发起提问（文字/语音共用此入口）
  trackClick('ask-question', 'interaction', { questionPreview: trimmed.slice(0, 50) })
  if (isStreaming.value) {
    stopSpeaking()
  }
  pipelineError.value = ''
  appendTurn('user', trimmed)

  // 先插入一条占位的 assistant 消息，流式更新内容
  const assistantTurnIndex = turns.value.length
  appendTurn('assistant', '…')

  try {
    const fullText = await buildGuideReply(
      trimmed,
      // 每凑够一句就播报
      (sentence) => {
        speak(sentence)
      },
      // 错误处理
      (err) => {
        pipelineError.value = err
      },
      {
        sessionId: chatSessionId.value,
        // 后端确认的会话 ID 落盘，下次提问沿用它继续多轮对话
        onSessionId: (id) => {
          chatSessionId.value = id
          saveChatSessionId(id)
        }
      }
    )
    // 流式结束后，把完整文本写入对话记录
    turns.value[assistantTurnIndex].text = fullText
  } catch (error) {
    const msg = error instanceof Error ? error.message : '服务暂时不可用'
    turns.value[assistantTurnIndex].text = `抱歉，${msg}`
    pipelineError.value = msg
  }
}

/**
 * 清空对话记录并开启新会话（同时重置后端多轮对话上下文）
 */
function clearConversation(): void {
  if (isStreaming.value) {
    stopSpeaking()
  }
  turns.value = []
  pipelineError.value = ''
  clearCachedTurns()
  chatSessionId.value = resetChatSession()
}

/**
 * 语音采集结束后的处理：上传识别 → 写入提问 → 触发播报
 * @param wav 编码好的 16kHz 单声道 WAV 录音
 */
async function handleSpeechEnd(wav: Blob): Promise<void> {
  isRecognizing.value = true
  pipelineError.value = ''
  try {
    const result = await transcribeAudio(wav)
    const question = result.text.trim()
    if (question === '') {
      pipelineError.value = '没有识别到有效内容，请再说一次'
      return
    }
    askQuestion(question)
  } catch (error) {
    pipelineError.value = error instanceof Error ? error.message : '语音识别失败'
  } finally {
    isRecognizing.value = false
  }
}

/**
 * 对话记录变化时写入本地缓存，退出页面 / 刷新浏览器后重新进入仍可查看
 */
watch(
  turns,
  (value) => {
    saveCachedTurns(value)
  },
  { deep: true }
)

// 页面挂载时恢复上次对话记录，并自动绑定 data-track 埋点
onMounted(() => {
  turns.value = loadCachedTurns()
  trackAutoBind()
})
</script>

<template>
  <div class="interaction-page">
    <header class="interaction-page__header">
      <div class="interaction-page__heading">
        <h1 class="interaction-page__title">景区导览 AI 数字人</h1>
        <p class="interaction-page__subtitle">成员A · 多模态语音交互引擎：语音识别 + 流式语音合成 + 口型同步</p>
      </div>
      <button
        class="interaction-page__reset"
        type="button"
        :disabled="turns.length === 0"
        @click="clearConversation"
      >清空对话记录</button>
    </header>
    <section class="interaction">
    <aside class="interaction__avatar">
      <Live2dAvatar
        v-if="useLive2d"
        height="520px"
        :mouth-open="mouthOpen"
        :is-speaking="isStreaming"
        @unavailable="handleLive2dUnavailable"
      />
      <Avatar v-else size="lg" mode="lip-sync" :mouth-open="mouthOpen" :is-speaking="isStreaming" />
      <h2 class="interaction__name">数字人导览员 · 小导</h2>
      <p class="interaction__status">{{ avatarStatus }}</p>
      <p class="interaction__engine">渲染方式：{{ avatarRenderer }}</p>
      <p class="interaction__engine">语音合成引擎：{{ provider === '' ? '未启动' : provider }}</p>
      <button v-if="isStreaming" class="interaction__stop" type="button" data-track="interaction:stop-speaking" @click="stopSpeaking">
        停止播报
      </button>
    </aside>

    <div class="interaction__console">
      <ConversationList :turns="turns" />
      <p v-if="displayError !== ''" class="interaction__error">{{ displayError }}</p>
      <div class="interaction__controls">
        <VoiceInputButton
          :is-recording="isRecording"
          :is-busy="isRecognizing"
          :level="level"
          :vad-state="vadState"
          @start="startRecording"
          @stop="stopRecording"
        />
        <TextInputBar :disabled="isBusy" :presets="PRESET_QUESTIONS" @submit="askQuestion" />
      </div>
    </div>
    </section>
  </div>
</template>

<style scoped>
.interaction-page {
  display: flex;
  flex-direction: column;
  gap: 20px;
  width: 100%;
  max-width: 1280px;
  margin: 0 auto;
  padding: 32px 20px 48px;
}

.interaction-page__header {
  display: flex;
  flex-direction: row;
  justify-content: space-between;
  align-items: flex-start;
  gap: 16px;
}

.interaction-page__heading {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.interaction-page__reset {
  flex-shrink: 0;
  padding: 8px 16px;
  border-radius: 999px;
  border: 1px solid rgba(148, 197, 255, 0.35);
  background: rgba(148, 197, 255, 0.08);
  color: #b9d4f2;
  font-size: 13px;
  cursor: pointer;
}

.interaction-page__reset:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.interaction-page__title {
  margin: 0;
  font-size: 26px;
  font-weight: 600;
  letter-spacing: 0.5px;
  color: var(--color-text);
}

.interaction-page__subtitle {
  margin: 0;
  font-size: 13px;
  color: #86a8cd;
}

.interaction {
  display: grid;
  grid-template-columns: 500px minmax(0, 1fr);
  gap: 24px;
  width: 100%;
  align-items: stretch;
}

.interaction__avatar {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 24px 20px 20px;
  border-radius: 18px;
  background: rgba(255, 255, 255, 0.05);
  border: 1px solid rgba(148, 197, 255, 0.16);
  backdrop-filter: blur(6px);
}

.interaction__name {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  color: var(--color-text);
}

.interaction__status {
  margin: 0;
  font-size: 13px;
  color: #8fb6e0;
}

.interaction__engine {
  margin: 0;
  font-size: 12px;
  color: #6f8fb5;
}

.interaction__stop {
  margin-top: 10px;
  padding: 8px 18px;
  border-radius: 999px;
  border: 1px solid rgba(248, 113, 113, 0.5);
  background: rgba(248, 113, 113, 0.12);
  color: #fecaca;
  font-size: 13px;
  cursor: pointer;
}

.interaction__console {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 20px;
  border-radius: 18px;
  background: rgba(255, 255, 255, 0.04);
  border: 1px solid rgba(148, 197, 255, 0.14);
}

.interaction__error {
  margin: 0;
  padding: 10px 14px;
  border-radius: 10px;
  background: rgba(248, 113, 113, 0.12);
  border: 1px solid rgba(248, 113, 113, 0.35);
  color: #fecaca;
  font-size: 13px;
}

.interaction__controls {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

@media (max-width: 960px) {
  .interaction {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
