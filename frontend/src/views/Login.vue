<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue';
import { useRouter, useRoute } from 'vue-router';
import QRCode from 'qrcode';
import {
  loginApi,
  registerApi,
  getCaptchaApi,
  getProvidersApi,
  sendEmailCodeApi,
  emailLoginApi,
  sendPhoneCodeApi,
  phoneLoginApi,
  createWechatQrApi,
  pollWechatQrApi,
  mockWechatScanApi,
  mockWechatConfirmApi,
  ssoConsumeApi,
  certLoginApi,
  checkUsernameApi,
  type LoginResult,
  type ProviderStatus,
  type WechatQrStatus
} from '../api/auth';
import { useUserStore } from '../stores/user';

const router = useRouter();
const route = useRoute();
const userStore = useUserStore();

/** 登录方式：账号密码 / 邮箱验证码 / 手机号验证码 / 微信扫码 / 统一认证 / 数字证书 */
type LoginMethod = 'password' | 'email' | 'phone' | 'wechat' | 'sso' | 'cert';

const methodTabs: { key: LoginMethod; label: string; icon: string }[] = [
  { key: 'password', label: '账号密码', icon: '🔑' },
  { key: 'email', label: '邮箱验证码', icon: '✉️' },
  { key: 'phone', label: '手机号验证码', icon: '📱' },
  { key: 'wechat', label: '微信扫码', icon: '💬' },
  { key: 'sso', label: '统一认证', icon: '🏛️' },
  { key: 'cert', label: '数字证书', icon: '🔒' }
];

const method = ref<LoginMethod>('password');
const loading = ref(false);
const errorMsg = ref('');
const successMsg = ref('');

// 密码显隐切换（小眼睛）
const showPassword = ref(false);
function togglePassword() {
  showPassword.value = !showPassword.value;
}

// 注册实时查重（debounce）
const usernameStatus = ref<'idle' | 'checking' | 'available' | 'taken' | 'invalid'>('idle');
let checkTimer: ReturnType<typeof setTimeout> | null = null;
function onUsernameInput() {
  if (mode.value !== 'register') {
    usernameStatus.value = 'idle';
    return;
  }
  const v = username.value.trim();
  if (!v || v.length < 2) {
    usernameStatus.value = 'idle';
    return;
  }
  if (checkTimer) clearTimeout(checkTimer);
  usernameStatus.value = 'checking';
  checkTimer = setTimeout(async () => {
    try {
      const exists = await checkUsernameApi(v);
      usernameStatus.value = exists ? 'taken' : 'available';
    } catch {
      usernameStatus.value = 'idle';
    }
  }, 350);
}

/** 各通道模式（用于展示「演示模式」标识） */
const providers = ref<ProviderStatus | null>(null);

/** 是否全部为 mock 演示模式 */
const demoMode = computed(() => {
  const p = providers.value;
  return !!p && p.email.mode === 'mock' && p.phone.mode === 'mock' && p.wechat.mode === 'mock' && p.sso.mode === 'mock' && p.cert.mode === 'mock';
});

const panelTitle = computed(
  () =>
    ({
      password: mode.value === 'login' ? '欢迎回来' : '创建账号',
      email: '邮箱验证码登录',
      phone: '手机号验证码登录',
      wechat: '微信扫码登录',
      sso: '统一身份认证',
      cert: '数字证书登录'
    })[method.value]
);

// ========================== 账号密码 ==========================

const mode = ref<'login' | 'register'>('login');
const username = ref('');
const password = ref('');
const nickname = ref('');

// 图形验证码
const captchaId = ref('');
const captchaCode = ref('');
const captchaSvg = ref('');
const captchaLoading = ref(false);

/** SVG 转 data URL 供 <img> 渲染 */
const captchaSrc = computed(() =>
  captchaSvg.value ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(captchaSvg.value)}` : ''
);

/** 拉取/刷新验证码 */
async function loadCaptcha() {
  captchaLoading.value = true;
  try {
    const data = await getCaptchaApi();
    captchaId.value = data.captchaId;
    captchaSvg.value = data.svg;
    captchaCode.value = '';
  } catch {
    captchaSvg.value = '';
    errorMsg.value = '验证码加载失败，请点击重试';
  } finally {
    captchaLoading.value = false;
  }
}

async function handleSubmit() {
  errorMsg.value = '';
  successMsg.value = '';
  if (!username.value.trim() || !password.value.trim()) {
    errorMsg.value = '请填写用户名和密码';
    return;
  }
  if (password.value.length < 6) {
    errorMsg.value = '密码至少 6 位';
    return;
  }
  if (!captchaId.value || !captchaCode.value.trim()) {
    errorMsg.value = '请填写验证码';
    return;
  }
  loading.value = true;
  try {
    if (mode.value === 'register') {
      if (usernameStatus.value === 'taken') {
        errorMsg.value = '该用户名已被占用，请换一个';
        loading.value = false;
        return;
      }
      await registerApi(
        username.value.trim(),
        password.value,
        nickname.value.trim() || undefined,
        captchaId.value,
        captchaCode.value.trim()
      );
      mode.value = 'login';
      password.value = '';
      successMsg.value = '注册成功，请使用新账号登录';
      await loadCaptcha();
      return;
    }

    const loginResult = await loginApi(
      username.value.trim(),
      password.value,
      captchaId.value,
      captchaCode.value.trim()
    );
    afterLogin(loginResult);
  } catch (err: unknown) {
    errorMsg.value = err instanceof Error ? err.message : '操作失败';
    await loadCaptcha();
  } finally {
    loading.value = false;
  }
}

function switchMode() {
  mode.value = mode.value === 'login' ? 'register' : 'login';
  errorMsg.value = '';
  successMsg.value = '';
  loadCaptcha();
}

// ========================== 邮箱验证码 ==========================

const email = ref('');
const emailCode = ref('');
const sending = ref(false);
const countdown = ref(0);
const devCode = ref('');
let countdownTimer: ReturnType<typeof setInterval> | null = null;

async function handleSendCode() {
  errorMsg.value = '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.value.trim())) {
    errorMsg.value = '请输入正确的邮箱地址';
    return;
  }
  sending.value = true;
  try {
    const res = await sendEmailCodeApi(email.value.trim());
    devCode.value = res.devCode ?? '';
    countdown.value = res.cooldownSec;
    startCountdown();
  } catch (err: unknown) {
    errorMsg.value = err instanceof Error ? err.message : '验证码发送失败';
  } finally {
    sending.value = false;
  }
}

function startCountdown() {
  if (countdownTimer) clearInterval(countdownTimer);
  countdownTimer = setInterval(() => {
    countdown.value -= 1;
    if (countdown.value <= 0 && countdownTimer) {
      clearInterval(countdownTimer);
      countdownTimer = null;
    }
  }, 1000);
}

async function handleEmailLogin() {
  errorMsg.value = '';
  if (!email.value.trim()) {
    errorMsg.value = '请输入邮箱地址';
    return;
  }
  if (!emailCode.value.trim()) {
    errorMsg.value = '请输入邮箱验证码';
    return;
  }
  loading.value = true;
  try {
    afterLogin(await emailLoginApi(email.value.trim(), emailCode.value.trim()));
  } catch (err: unknown) {
    errorMsg.value = err instanceof Error ? err.message : '登录失败';
  } finally {
    loading.value = false;
  }
}

// ========================== 手机号验证码 ==========================

const phone = ref('');
const phoneCode = ref('');
const phoneSending = ref(false);
const phoneCountdown = ref(0);
const phoneDevCode = ref('');
let phoneCountdownTimer: ReturnType<typeof setInterval> | null = null;

const PHONE_REGEX = /^1[3-9]\d{9}$/;

async function handleSendPhoneCode() {
  errorMsg.value = '';
  if (!PHONE_REGEX.test(phone.value.trim())) {
    errorMsg.value = '请输入正确的 11 位手机号';
    return;
  }
  phoneSending.value = true;
  try {
    const res = await sendPhoneCodeApi(phone.value.trim());
    phoneDevCode.value = res.devCode ?? '';
    phoneCountdown.value = res.cooldownSec;
    if (phoneCountdownTimer) clearInterval(phoneCountdownTimer);
    phoneCountdownTimer = setInterval(() => {
      phoneCountdown.value -= 1;
      if (phoneCountdown.value <= 0 && phoneCountdownTimer) {
        clearInterval(phoneCountdownTimer);
        phoneCountdownTimer = null;
      }
    }, 1000);
  } catch (err: unknown) {
    errorMsg.value = err instanceof Error ? err.message : '验证码发送失败';
  } finally {
    phoneSending.value = false;
  }
}

async function handlePhoneLogin() {
  errorMsg.value = '';
  if (!PHONE_REGEX.test(phone.value.trim())) {
    errorMsg.value = '请输入正确的 11 位手机号';
    return;
  }
  if (!phoneCode.value.trim()) {
    errorMsg.value = '请输入手机号验证码';
    return;
  }
  loading.value = true;
  try {
    afterLogin(await phoneLoginApi(phone.value.trim(), phoneCode.value.trim()));
  } catch (err: unknown) {
    errorMsg.value = err instanceof Error ? err.message : '登录失败';
  } finally {
    loading.value = false;
  }
}

// ========================== 微信扫码（演示：真机扫 / 按钮模拟 双通道） ==========================

const qrScene = ref('');
const qrUrl = ref('');           // 后端返回的真实 URL，用于生成可扫二维码
const qrSvgHtml = ref('');       // qrcode 库生成的真实 SVG
const qrStatus = ref<WechatQrStatus>('pending');
const qrExpiresIn = ref(0);
let qrTimer: ReturnType<typeof setInterval> | null = null;
let qrTicker: ReturnType<typeof setInterval> | null = null;

const qrStatusText = computed(() => {
  if (!qrScene.value) return '正在生成二维码…';
  if (qrStatus.value === 'scanned') return '已扫码，请在手机端确认登录';
  if (qrStatus.value === 'confirmed') return '登录成功，正在跳转…';
  if (qrStatus.value === 'expired') return '二维码已过期，点击刷新';
  return `请使用微信扫一扫（${qrExpiresIn.value}s 后失效）`;
});

async function initWechatQr() {
  stopQrPolling();
  errorMsg.value = '';
  try {
    const data = await createWechatQrApi();
    qrScene.value = data.sceneId;
    qrUrl.value = data.qrText;
    qrStatus.value = 'pending';
    qrExpiresIn.value = data.expiresIn;

    // 用 qrcode 库生成真实可扫的 SVG
    qrSvgHtml.value = await QRCode.toString(data.qrText, {
      type: 'svg',
      margin: 1,
      width: 200,
      color: { dark: '#1a2420', light: '#ffffff' }
    });

    qrTimer = setInterval(pollQrStatus, 1500);
    qrTicker = setInterval(() => {
      if (qrExpiresIn.value > 0) qrExpiresIn.value -= 1;
    }, 1000);
  } catch (err: unknown) {
    errorMsg.value = err instanceof Error ? err.message : '二维码生成失败';
  }
}

async function pollQrStatus() {
  if (!qrScene.value) return;
  try {
    const data = await pollWechatQrApi(qrScene.value);
    qrStatus.value = data.status;
    if (data.status === 'confirmed' && data.user && data.token) {
      stopQrPolling();
      afterLogin({ user: data.user, token: data.token });
    } else if (data.status === 'expired') {
      stopQrPolling();
    }
  } catch {
    // 轮询失败静默重试
  }
}

function stopQrPolling() {
  if (qrTimer) clearInterval(qrTimer);
  if (qrTicker) clearInterval(qrTicker);
  qrTimer = null;
  qrTicker = null;
}

async function handleMockScan() {
  errorMsg.value = '';
  try {
    await mockWechatScanApi(qrScene.value);
    qrStatus.value = 'scanned';
  } catch (err: unknown) {
    errorMsg.value = err instanceof Error ? err.message : '操作失败';
  }
}

async function handleMockConfirm() {
  errorMsg.value = '';
  try {
    await mockWechatConfirmApi(qrScene.value);
    qrStatus.value = 'confirmed';
  } catch (err: unknown) {
    errorMsg.value = err instanceof Error ? err.message : '操作失败';
  }
}

// ========================== 统一认证（模拟） ==========================

const ssoLoading = ref(false);

function handleSsoLogin() {
  // 标准 CAS 流程：跳到独立 SSO 平台，认证成功后平台 302 回 /login?ticket=xxx
  errorMsg.value = '';
  ssoLoading.value = true;
  const service = `${window.location.origin}/login`;
  window.location.href = `/sso-platform/login?service=${encodeURIComponent(service)}`;
}

// ========================== 数字证书 ==========================

const certInput = ref<HTMLInputElement | null>(null);
const certFile = ref<File | null>(null);
const dragging = ref(false);
const certLoading = ref(false);

function setCertFile(file: File) {
  errorMsg.value = '';
  const ext = (file.name.split('.').pop() ?? '').toLowerCase();
  if (!['cer', 'crt', 'pem', 'pfx', 'p12'].includes(ext)) {
    errorMsg.value = '仅支持 .cer / .crt / .pem / .pfx 格式的证书文件';
    return;
  }
  if (file.size > 2 * 1024 * 1024) {
    errorMsg.value = '证书文件不能超过 2MB';
    return;
  }
  certFile.value = file;
}

function handleCertChange(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  if (file) setCertFile(file);
  input.value = '';
}

function handleCertDrop(e: DragEvent) {
  dragging.value = false;
  const file = e.dataTransfer?.files?.[0];
  if (file) setCertFile(file);
}

async function handleCertLogin() {
  if (!certFile.value) return;
  errorMsg.value = '';
  certLoading.value = true;
  try {
    afterLogin(await certLoginApi(certFile.value));
  } catch (err: unknown) {
    errorMsg.value = err instanceof Error ? err.message : '证书登录失败';
  } finally {
    certLoading.value = false;
  }
}

// ========================== 通用 ==========================

function afterLogin(result: LoginResult) {
  // 同步真实登录态到全局 store，否则 /dashboard 路由守卫读不到 token
  userStore.setToken(result.token);
  // 保留后端返回的真实 role（admin / operator / user → visitor），不要降级
  const rawRole = result.user.role;
  const backendRole: 'admin' | 'operator' | 'visitor' =
    rawRole === 'admin' || rawRole === 'operator' ? rawRole : 'visitor';
  userStore.setUserInfo({
    id: String(result.user.id),
    username: result.user.username,
    displayName: result.user.nickname ?? result.user.username,
    role: backendRole,
  });

  const redirect = route.query.redirect as string | undefined;
  if (redirect) {
    router.replace(redirect);
  } else if (backendRole === 'admin' || backendRole === 'operator') {
    // operator（运营/客服）也进后台，参与客服回复
    router.replace('/admin');
  } else {
    router.replace('/');
  }
}

function switchMethod(next: LoginMethod) {
  if (method.value === next) return;
  method.value = next;
  errorMsg.value = '';
  successMsg.value = '';
  devCode.value = '';
  stopQrPolling();
  qrScene.value = '';
  if (next === 'wechat') initWechatQr();
  if (next === 'cert') certFile.value = null;
}

onMounted(async () => {
  loadCaptcha();
  providers.value = await getProvidersApi();

  // SSO 平台 302 回调：/login?ticket=xxx → 消费票据换 JWT
  const ticket = route.query.ticket;
  if (typeof ticket === 'string' && ticket) {
    method.value = 'sso';
    ssoLoading.value = true;
    try {
      afterLogin(await ssoConsumeApi(ticket));
    } catch (err: unknown) {
      errorMsg.value = err instanceof Error ? err.message : '统一认证票据无效或已过期';
      // 清掉地址栏里的 ticket，避免刷新时重复消费
      router.replace('/login');
    } finally {
      ssoLoading.value = false;
    }
  }
});

onUnmounted(() => {
  stopQrPolling();
  if (countdownTimer) clearInterval(countdownTimer);
  if (phoneCountdownTimer) clearInterval(phoneCountdownTimer);
  if (checkTimer) clearTimeout(checkTimer);
});
</script>

<template>
  <div class="login-page split">
    <!-- 左侧品牌展示区 -->
    <div class="hero">
      <div class="hero-bg"></div>
      <div class="hero-content">
        <div class="hero-badge">
          <span class="hero-badge-dot"></span>
          AI 智能导览平台
        </div>
        <h1 class="hero-title">
          漫步西湖<br />
          <span class="hero-title-accent">文化触手可及</span>
        </h1>
        <p class="hero-sub">
          融合 LLM 与 RAG 的沉浸式文化导览系统，让每一处景点都能被听懂、被读透。
        </p>
        <ul class="hero-features">
          <li><span class="hero-feat-icon">✨</span>AI 智能问答与数字人语音交互</li>
          <li><span class="hero-feat-icon">🏛️</span>景点路线 · 文化内容一站式聚合</li>
          <li><span class="hero-feat-icon">📊</span>运营数据可视化大屏</li>
        </ul>
      </div>
      <div class="hero-footer">
        © 第八组 · 西湖文化 AI 导览系统
      </div>
    </div>

    <!-- 右侧登录卡片 -->
    <div class="login-card-wrap">
      <div class="login-card">
        <div class="title-row">
          <div>
            <h2 class="login-title">{{ panelTitle }}</h2>
            <p v-if="method === 'password'" class="login-sub">{{ mode === 'login' ? '使用您的账号密码登录系统' : '填写以下信息创建新账号' }}</p>
          </div>
          <span v-if="demoMode" class="demo-tag">演示模式</span>
        </div>

        <!-- 登录方式切换 -->
        <div class="method-tabs" role="tablist">
          <button
            v-for="tab in methodTabs"
            :key="tab.key"
            type="button"
            role="tab"
            class="method-tab"
            :class="{ active: method === tab.key }"
            :aria-selected="method === tab.key"
            @click="switchMethod(tab.key)"
          >
            <span class="tab-icon">{{ tab.icon }}</span>
            <span class="tab-label">{{ tab.label }}</span>
          </button>
        </div>

        <!-- 1. 账号密码 -->
        <form v-if="method === 'password'" @submit.prevent="handleSubmit" class="login-form">
          <div class="form-row">
            <label class="label" for="login-username">用户名</label>
            <div class="input-wrap">
              <input
                id="login-username"
                v-model="username"
                class="input"
                type="text"
                placeholder="admin"
                autocomplete="username"
                @input="onUsernameInput"
              />
              <!-- 注册时实时查重状态 -->
              <span
                v-if="mode === 'register' && usernameStatus !== 'idle'"
                class="field-hint"
                :class="`field-hint--${usernameStatus}`"
              >
                <template v-if="usernameStatus === 'checking'">检查中…</template>
                <template v-else-if="usernameStatus === 'available'">✓ 可以使用</template>
                <template v-else-if="usernameStatus === 'taken'">✗ 已被占用</template>
              </span>
            </div>
          </div>

          <div class="form-row">
            <label class="label" for="login-password">密码</label>
            <div class="input-wrap">
              <input
                id="login-password"
                v-model="password"
                class="input input--with-action"
                :type="showPassword ? 'text' : 'password'"
                placeholder="至少 6 位"
                :autocomplete="mode === 'login' ? 'current-password' : 'new-password'"
              />
              <button
                type="button"
                class="input-action"
                :aria-label="showPassword ? '隐藏密码' : '显示密码'"
                @click="togglePassword"
              >
                <svg v-if="showPassword" class="eye-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
                  <circle cx="12" cy="12" r="3" />
                </svg>
                <svg v-else class="eye-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M17.94 17.94A10.94 10.94 0 0 1 12 19c-6.5 0-10-7-10-7a18.5 18.5 0 0 1 3.17-4.19" />
                  <path d="M9.9 4.24A10.94 10.94 0 0 1 12 4c6.5 0 10 7 10 7a18.5 18.5 0 0 1-2.16 3.19" />
                  <path d="M14.12 14.12A3 3 0 1 1 9.88 9.88" />
                  <line x1="1" y1="1" x2="23" y2="23" />
                </svg>
              </button>
            </div>
          </div>

          <div class="form-row" v-if="mode === 'register'">
            <label class="label" for="login-nickname">昵称（可选）</label>
            <input id="login-nickname" v-model="nickname" class="input" type="text" placeholder="给自己起个昵称" />
          </div>

          <div class="form-row">
            <label class="label" for="login-captcha">验证码</label>
            <div class="captcha-row">
              <input
                id="login-captcha"
                v-model="captchaCode"
                class="input"
                type="text"
                maxlength="4"
                placeholder="4 位验证码"
                autocomplete="off"
              />
              <img
                v-if="captchaSrc"
                class="captcha-img"
                :src="captchaSrc"
                alt="验证码"
                title="点击刷新"
                @click="loadCaptcha"
              />
              <div v-else class="captcha-img captcha-placeholder" @click="loadCaptcha">
                {{ captchaLoading ? '加载中' : '点击获取' }}
              </div>
            </div>
          </div>

          <p v-if="errorMsg" class="error-bar form-error">{{ errorMsg }}</p>
          <p v-if="successMsg" class="success-bar form-error">{{ successMsg }}</p>

          <button type="submit" :disabled="loading" class="btn btn-primary submit-btn">
            {{ loading ? '处理中...' : (mode === 'login' ? '登录' : '注册') }}
          </button>

          <button type="button" class="switch-btn" @click="switchMode">
            {{ mode === 'login' ? '没有账号？去注册' : '已有账号？去登录' }}
          </button>

          <p v-if="mode === 'login'" class="hint">默认管理员：<code>admin / admin123</code></p>
        </form>

        <!-- 2. 邮箱验证码 -->
        <form v-else-if="method === 'email'" @submit.prevent="handleEmailLogin" class="login-form">
          <div class="form-row">
            <label class="label" for="login-email">邮箱</label>
            <input
              id="login-email"
              v-model="email"
              class="input"
              type="email"
              placeholder="you@example.com"
              autocomplete="email"
            />
          </div>

          <div class="form-row">
            <label class="label" for="login-email-code">验证码</label>
            <div class="code-row">
              <input
                id="login-email-code"
                v-model="emailCode"
                class="input"
                type="text"
                maxlength="6"
                placeholder="6 位验证码"
                autocomplete="one-time-code"
              />
              <button
                type="button"
                class="btn btn-secondary send-btn"
                :disabled="sending || countdown > 0"
                @click="handleSendCode"
              >
                {{ countdown > 0 ? `${countdown}s 后重发` : (sending ? '发送中...' : '获取验证码') }}
              </button>
            </div>
          </div>

          <p v-if="devCode" class="demo-tip">
            演示模式已模拟发信，验证码：<strong class="nums">{{ devCode }}</strong>
          </p>

          <p v-if="errorMsg" class="error-bar form-error">{{ errorMsg }}</p>

          <button type="submit" :disabled="loading" class="btn btn-primary submit-btn">
            {{ loading ? '登录中...' : '登录 / 注册' }}
          </button>

          <p class="hint">首次使用邮箱验证码登录会自动创建普通账号</p>
        </form>

        <!-- 3. 手机号验证码 -->
        <form v-else-if="method === 'phone'" @submit.prevent="handlePhoneLogin" class="login-form">
          <div class="form-row">
            <label class="label" for="login-phone">手机号</label>
            <input
              id="login-phone"
              v-model="phone"
              class="input"
              type="tel"
              maxlength="11"
              placeholder="请输入 11 位手机号"
              autocomplete="tel"
            />
          </div>

          <div class="form-row">
            <label class="label" for="login-phone-code">验证码</label>
            <div class="code-row">
              <input
                id="login-phone-code"
                v-model="phoneCode"
                class="input"
                type="text"
                maxlength="6"
                placeholder="6 位验证码"
                autocomplete="one-time-code"
              />
              <button
                type="button"
                class="btn btn-secondary send-btn"
                :disabled="phoneSending || phoneCountdown > 0"
                @click="handleSendPhoneCode"
              >
                {{ phoneCountdown > 0 ? `${phoneCountdown}s 后重发` : (phoneSending ? '发送中...' : '获取验证码') }}
              </button>
            </div>
          </div>

          <p v-if="phoneDevCode" class="demo-tip">
            演示模式已模拟发信，验证码：<strong class="nums">{{ phoneDevCode }}</strong>
          </p>

          <p v-if="errorMsg" class="error-bar form-error">{{ errorMsg }}</p>

          <button type="submit" :disabled="loading" class="btn btn-primary submit-btn">
            {{ loading ? '登录中...' : '登录 / 注册' }}
          </button>

          <p class="hint">首次使用手机号验证码登录会自动创建普通账号</p>
        </form>

        <!-- 4. 微信扫码 -->
        <div v-else-if="method === 'wechat'" class="wechat-panel">
          <div class="qr-box">
            <div class="qr-img" v-html="qrSvgHtml"></div>
            <div v-if="qrStatus === 'scanned'" class="qr-mask">
              <span>已扫码<br />请在手机端确认</span>
            </div>
            <div v-if="qrStatus === 'expired'" class="qr-mask qr-expired" @click="initWechatQr">
              <span>二维码已过期<br />点击刷新</span>
            </div>
          </div>

          <p class="qr-status">{{ qrStatusText }}</p>

          <p v-if="errorMsg" class="error-bar form-error">{{ errorMsg }}</p>

          <p class="hint">用手机微信扫一扫二维码登录。如果 localhost 手机扫不到，可以用下方按钮模拟</p>

          <div class="demo-actions">
            <button
              type="button"
              class="btn btn-secondary demo-btn"
              :disabled="qrStatus !== 'pending'"
              @click="handleMockScan"
            >
              模拟手机扫码
            </button>
            <button
              type="button"
              class="btn btn-secondary demo-btn"
              :disabled="qrStatus !== 'scanned'"
              @click="handleMockConfirm"
            >
              模拟手机确认
            </button>
          </div>
        </div>

        <!-- 4. 统一身份认证 -->
        <div v-else-if="method === 'sso'" class="sso-panel">
          <div class="sso-card">
            <div class="sso-logo">
              <span class="sso-mark">SSO</span>
              <span class="sso-name">统一身份认证平台</span>
            </div>
            <p class="sso-desc">使用学校统一身份认证账号登录导览系统，无需单独注册</p>
            <button type="button" class="btn btn-primary submit-btn" :disabled="ssoLoading" @click="handleSsoLogin">
              {{ ssoLoading ? '认证中...' : '前往统一认证登录' }}
            </button>
          </div>

          <p v-if="errorMsg" class="error-bar form-error">{{ errorMsg }}</p>
          <p class="hint">将跳转至学校统一身份认证平台，使用学号 / 工号与统一密码登录</p>
        </div>

        <!-- 5. 数字证书 -->
        <div v-else class="cert-panel">
          <div
            class="drop-zone"
            :class="{ dragging, selected: !!certFile }"
            @click="certInput?.click()"
            @dragover.prevent="dragging = true"
            @dragleave.prevent="dragging = false"
            @drop.prevent="handleCertDrop"
          >
            <template v-if="!certFile">
              <div class="drop-title">点击或拖拽上传证书文件</div>
              <div class="drop-sub">支持 .cer / .crt / .pem / .pfx，不超过 2MB</div>
            </template>
            <template v-else>
              <div class="drop-title">{{ certFile.name }}</div>
              <div class="drop-sub">{{ (certFile.size / 1024).toFixed(1) }} KB · 点击可重新选择</div>
            </template>
          </div>
          <input
            ref="certInput"
            class="file-hidden"
            type="file"
            accept=".cer,.crt,.pem,.pfx,.p12"
            @change="handleCertChange"
          />

          <p v-if="errorMsg" class="error-bar form-error">{{ errorMsg }}</p>

          <button type="button" class="btn btn-primary submit-btn" :disabled="certLoading || !certFile" @click="handleCertLogin">
            {{ certLoading ? '验证中...' : '验证证书并登录' }}
          </button>

          <p class="hint">演示模式：仅校验文件可读并计算证书指纹，不做真实 CA 链验签</p>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* ============================================================
   登录页：左右分屏布局
   左 55% = 品牌展示区（西湖风景 + 青绿渐变遮罩 + slogan）
   右 45% = 登录卡片
   ============================================================ */

.login-page {
  min-height: 100vh;
  display: flex;
  color: var(--color-text);
  font-family: var(--font-sans);
  background: #ffffff;
}

/* ---------- 左侧品牌展示区 ---------- */
.hero {
  position: relative;
  flex: 0 0 55%;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  padding: 48px 56px;
  overflow: hidden;
}

.hero-bg {
  position: absolute;
  inset: 0;
  background-image: url('https://trae-api-cn.mchost.guru/api/ide/v1/text_to_image?prompt=West%20Lake%20Hangzhou%20spring%20view%20sunset%20reflection%20ancient%20Chinese%20style&image_size=landscape_16_9');
  background-size: cover;
  background-position: center;
  background-repeat: no-repeat;
  z-index: 0;
}

/* 青绿渐变遮罩 + 暗化，让上面的白字清晰可读 */
.hero-bg::after {
  content: '';
  position: absolute;
  inset: 0;
  background: linear-gradient(135deg, rgba(15, 118, 110, 0.85) 0%, rgba(7, 89, 85, 0.9) 100%);
}

.hero-content {
  position: relative;
  z-index: 1;
  margin-top: auto;
  margin-bottom: auto;
}

.hero-badge {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 6px 14px;
  border-radius: 100px;
  background: rgba(255, 255, 255, 0.18);
  backdrop-filter: blur(8px);
  color: #ffffff;
  font-size: 13px;
  font-weight: 500;
  margin-bottom: 28px;
  letter-spacing: 0.02em;
}
.hero-badge-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #4ade80;
  box-shadow: 0 0 8px rgba(74, 222, 128, 0.6);
}

.hero-title {
  font-family: var(--font-serif);
  font-size: 52px;
  font-weight: 700;
  color: #ffffff;
  line-height: 1.2;
  margin: 0 0 20px;
  letter-spacing: 0.02em;
}
.hero-title-accent {
  background: linear-gradient(90deg, #99f6e4 0%, #ffffff 100%);
  -webkit-background-clip: text;
  -webkit-text-fill-color: transparent;
  background-clip: text;
}

.hero-sub {
  font-size: 16px;
  line-height: 1.7;
  color: rgba(255, 255, 255, 0.85);
  margin: 0 0 40px;
  max-width: 460px;
}

.hero-features {
  list-style: none;
  padding: 0;
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.hero-features li {
  display: flex;
  align-items: center;
  gap: 12px;
  color: rgba(255, 255, 255, 0.9);
  font-size: 14px;
  line-height: 1.5;
}
.hero-feat-icon {
  font-size: 16px;
  width: 24px;
  flex-shrink: 0;
}

.hero-footer {
  position: relative;
  z-index: 1;
  color: rgba(255, 255, 255, 0.55);
  font-size: 12px;
  letter-spacing: 0.05em;
}

/* ---------- 右侧登录卡片区 ---------- */
.login-card-wrap {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 40px;
  background: #ffffff;
  overflow-y: auto;
}

.login-card {
  width: 100%;
  max-width: 420px;
}

.title-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-3);
  margin-bottom: var(--space-6);
}

.login-title {
  margin: 0;
  font-family: var(--font-serif);
  font-size: 28px;
  font-weight: 700;
  color: var(--color-text);
  line-height: 1.3;
}
.login-sub {
  margin: 6px 0 0;
  font-size: 14px;
  color: var(--color-text-2);
  line-height: 1.5;
}

.demo-tag {
  flex-shrink: 0;
  font-size: 12px;
  color: var(--color-primary);
  background: var(--color-primary-soft);
  border-radius: 100px;
  padding: 4px 10px;
  font-weight: 500;
}

/* ---------- 登录方式标签：分段控件 ---------- */
.method-tabs {
  display: grid;
  grid-template-columns: repeat(5, 1fr);
  gap: 6px;
  padding: 4px;
  background: var(--color-bg);
  border-radius: 12px;
  margin-bottom: 28px;
  border: 1px solid var(--color-border);
}
.method-tab {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 10px 4px;
  background: none;
  border: none;
  border-radius: 10px;
  font-family: var(--font-sans);
  color: var(--color-text-2);
  cursor: pointer;
  transition: background 0.15s, color 0.15s, box-shadow 0.15s;
}
.method-tab:hover {
  color: var(--color-text);
  background: rgba(15, 118, 110, 0.06);
}
.method-tab.active {
  background: #ffffff;
  color: var(--color-primary);
  font-weight: 600;
  box-shadow: 0 2px 8px rgba(15, 118, 110, 0.12), 0 0 0 1px rgba(15, 118, 110, 0.1);
}
.tab-icon {
  font-size: 20px;
  line-height: 1;
}
.tab-label {
  font-size: 11px;
  white-space: nowrap;
}

/* ---------- 表单 ---------- */
.login-form .form-row {
  margin-bottom: var(--space-4);
}
.form-error {
  margin: 0 0 var(--space-4);
}

/* 带操作按钮/状态提示的输入框容器 */
.input-wrap {
  position: relative;
  display: flex;
  flex-direction: column;
}
.input--with-action {
  padding-right: 42px;
}
.input-action {
  position: absolute;
  right: 4px;
  top: 50%;
  transform: translateY(-50%);
  width: 36px;
  height: 36px;
  border: none;
  background: transparent;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--color-text-2);
  font-size: 18px;
  border-radius: 6px;
  transition: background 0.15s;
}
.input-action:hover {
  background: var(--color-bg);
  color: var(--color-text);
}
.eye-svg {
  width: 20px;
  height: 20px;
  display: block;
  flex-shrink: 0;
}

/* 注册实时查重状态提示 */
.field-hint {
  position: absolute;
  right: 12px;
  top: 50%;
  transform: translateY(-50%);
  font-size: 12px;
  white-space: nowrap;
  padding: 2px 8px;
  border-radius: 4px;
  background: var(--color-bg);
}
.field-hint--checking {
  color: var(--color-text-2);
}
.field-hint--available {
  color: #059669;
  background: rgba(5, 150, 105, 0.08);
}
.field-hint--taken {
  color: #dc2626;
  background: rgba(220, 38, 38, 0.08);
}
/* password input 有小眼睛时，username input 的状态提示位置不变（absolute 按各自 input-wrap 定位） */

.captcha-row,
.code-row {
  display: flex;
  gap: var(--space-3);
  align-items: stretch;
}
.captcha-row .input,
.code-row .input {
  flex: 1;
  min-width: 0;
}
.captcha-img {
  flex: 0 0 auto;
  width: 120px;
  height: 40px;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  background: var(--color-bg);
  cursor: pointer;
  object-fit: cover;
}
.captcha-placeholder {
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: var(--text-meta);
  color: var(--color-text-2);
}
.send-btn {
  flex: 0 0 auto;
  width: 118px;
  height: 40px;
}

.success-bar {
  color: var(--color-primary);
}

.submit-btn {
  width: 100%;
  height: 44px;
  font-size: 15px;
  font-weight: 600;
  border-radius: 10px;
}

.switch-btn {
  display: block;
  width: 100%;
  margin-top: 16px;
  background: none;
  border: none;
  font-size: 13px;
  color: var(--color-primary);
  cursor: pointer;
  font-family: var(--font-sans);
}
.switch-btn:hover {
  text-decoration: underline;
}

.hint {
  text-align: center;
  font-size: 12px;
  color: var(--color-text-2);
  margin: 20px 0 0;
  line-height: 1.6;
}
.hint code {
  background: var(--color-bg);
  border: 1px solid var(--color-border);
  padding: 1px 6px;
  border-radius: 4px;
  font-size: 11px;
}

/* 演示提示条 */
.demo-tip {
  margin: 0 0 16px;
  padding: 10px 14px;
  background: var(--color-primary-soft);
  color: var(--color-primary);
  border-radius: 8px;
  font-size: 13px;
}
.demo-tip strong {
  letter-spacing: 0.15em;
  font-size: 15px;
}

/* ---------- 微信扫码 ---------- */
.wechat-panel {
  text-align: center;
}
.qr-box {
  position: relative;
  width: 200px;
  height: 200px;
  margin: 0 auto var(--space-3);
  padding: var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: 12px;
  background: #fff;
  box-shadow: 0 2px 12px rgba(0, 0, 0, 0.04);
}
.qr-img {
  width: 100%;
  height: 100%;
}
.qr-img :deep(svg) {
  display: block;
  width: 100%;
  height: 100%;
}
.qr-mask {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(255, 255, 255, 0.92);
  border-radius: 12px;
  font-size: 13px;
  color: var(--color-text);
  line-height: 1.7;
}
.qr-expired {
  cursor: pointer;
  color: var(--color-primary);
}
.qr-status {
  margin: 0 0 20px;
  font-size: 13px;
  color: var(--color-text-2);
}
.demo-actions {
  display: flex;
  gap: 12px;
}
.demo-btn {
  flex: 1;
  height: 40px;
}

/* ---------- 统一认证 ---------- */
.sso-card {
  border: 1px solid var(--color-border);
  border-radius: 12px;
  padding: 28px 24px;
  background: var(--color-bg);
  text-align: center;
}
.sso-logo {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-3);
  margin-bottom: var(--space-3);
}
.sso-mark {
  font-size: 12px;
  font-weight: 700;
  color: #fff;
  background: var(--color-primary);
  border-radius: 6px;
  padding: 4px 10px;
  letter-spacing: 0.08em;
}
.sso-name {
  font-size: 15px;
  font-weight: 600;
  color: var(--color-text);
}
.sso-desc {
  margin: 0 0 24px;
  font-size: 13px;
  color: var(--color-text-2);
  line-height: 1.6;
}

/* ---------- 数字证书 ---------- */
.drop-zone {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  min-height: 140px;
  padding: var(--space-4);
  border: 2px dashed var(--color-border);
  border-radius: 12px;
  background: var(--color-bg);
  cursor: pointer;
  text-align: center;
  transition: border-color 0.15s, background 0.15s;
}
.drop-zone:hover,
.drop-zone.dragging {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
}
.drop-zone.selected {
  border-style: solid;
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
}
.drop-title {
  font-size: 14px;
  font-weight: 500;
  color: var(--color-text);
  word-break: break-all;
}
.drop-sub {
  font-size: 12px;
  color: var(--color-text-2);
}
.file-hidden {
  display: none;
}

/* ---------- 响应式：768px 以下切换单栏 ---------- */
@media (max-width: 900px) {
  .hero {
    padding: 40px;
  }
  .hero-title {
    font-size: 40px;
  }
}

@media (max-width: 768px) {
  .login-page.split {
    flex-direction: column;
  }
  .hero {
    flex: none;
    min-height: 240px;
    padding: 32px 28px;
  }
  .hero-content {
    margin: 0;
  }
  .hero-title {
    font-size: 28px;
  }
  .hero-sub {
    font-size: 13px;
    margin-bottom: 0;
  }
  .hero-features {
    display: none;
  }
  .hero-footer {
    display: none;
  }
  .login-card-wrap {
    padding: 32px 24px;
  }
  .method-tabs {
    grid-template-columns: repeat(5, 1fr);
    gap: 3px;
    padding: 3px;
  }
  .method-tab {
    padding: 8px 2px;
    gap: 4px;
  }
  .tab-icon {
    font-size: 16px;
  }
  .tab-label {
    font-size: 10px;
  }
}
</style>
