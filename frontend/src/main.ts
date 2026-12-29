/**
 * @file 前端入口：Vue 应用挂载、路由、状态管理、全局错误捕获
 * @author 第八组
 * @date 2026-10-27
 *
 * ============================== 答辩速记（D 负责的全局错误捕获） ==============================
 * L24-L58 是成员D 加的日志系统前端错误入口，三条错误来源都汇到 trackError：
 * 1) app.config.errorHandler：Vue 组件渲染/生命周期内抛出的错误
 *      → trackError(err, { source:'vue-errorHandler', info })
 * 2) window.onerror：全局 JS 运行时错误
 *      → trackError(error, { source:'window.onerror', scriptSource, lineno, colno })
 * 3) window.addEventListener('unhandledrejection')：未捕获的 Promise rejection
 *      → trackError(error, { source:'unhandledrejection' })
 * trackError（utils/track.ts）→ 裸 fetch POST /api/v1/logs/error（带 X-Trace-Id）
 *   → 后端 routes/logs.ts POST '/error' → saveErrorLog → 日志队列 → error_log 表
 *   → 管理员在 LogCenter 错误日志 Tab / 全链路追踪里能按 traceId 查到。
 * 设计原因：前端异常如果只 console.error，线上无法留存；统一上报后能结合 traceId
 * 和同一时间段的接口操作日志（operation_log）一起定位。
 * 注意：trackError 内部有 try/catch 且失败只 console.warn，避免上报失败再触发错误循环。
 * L6-L7 的 import './bootstrap' 是首页请求预热（成员D），在 Vue 模块加载期间并行请求首页数据。
 */
// 【性能优化】首个 import：框架代码加载期间就并行拉取首页数据（详见 bootstrap.ts）
import './bootstrap';
import { createApp } from 'vue';
import { createPinia } from 'pinia';
// 【性能优化】不再全量引入 vant/lib/index.css（约 197KB）
// 普通组件样式由 unplugin-vue-components + VantResolver 按需自动注入；
// 这里只需手动补充函数式调用的 Toast / Dialog 样式
import 'vant/es/toast/style';
import 'vant/es/dialog/style';
import './style.css';
import './styles/tokens.css';
import './styles/vant-theme.css';
import App from './App.vue';
import router from './router';
import { trackError } from './utils/track';

const app = createApp(App);

// ============ 全局错误捕获（成员D · 日志系统）============

// 1. Vue 组件渲染/生命周期错误
app.config.errorHandler = (err, _vm, info) => {
  console.error('[Vue errorHandler]', err, info);
  trackError(err instanceof Error ? err : new Error(String(err)), {
    source: 'vue-errorHandler',
    info,
  });
};

// 2. 全局 JS 运行时错误
window.onerror = (message, source, lineno, colno, err) => {
  console.error('[window.onerror]', message, source, lineno, colno, err);
  const error = err instanceof Error
    ? err
    : new Error(typeof message === 'string' ? message : String(message));
  trackError(error, {
    source: 'window.onerror',
    scriptSource: source,
    lineno,
    colno,
  });
};

// 3. 未捕获的 Promise rejection
window.addEventListener('unhandledrejection', (event) => {
  console.error('[unhandledrejection]', event.reason);
  const error = event.reason instanceof Error
    ? event.reason
    : new Error(String(event.reason));
  trackError(error, {
    source: 'unhandledrejection',
  });
});

// ========================================================

app.use(createPinia());
app.use(router);
app.mount('#app');
