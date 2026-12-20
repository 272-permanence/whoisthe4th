import { defineConfig, devices } from '@playwright/test';

/**
 * @file Playwright E2E 配置（全流程）
 * @author 第八组
 * @date 2026-12-17
 * @description
 *   E2E 会真实写数据（下单、发布失物招领），所以后端固定连「独立测试库 scenic_ai_test」：
 *     - 启动前先跑 backend/tests/api/setup/reset-test-db.mjs 重建测试库
 *     - 关掉 Redis / 外部 LLM，验证码保持开启（和线上一致）
 *   因此跑 E2E 前请先停掉本地已在跑的 8000 端口后端，避免 Playwright 复用到连演示库的进程。
 */
export default defineConfig({
  testDir: './tests/e2e',
  timeout: 60 * 1000,
  expect: { timeout: 10 * 1000 },
  workers: 1,
  fullyParallel: false,
  use: {
    baseURL: 'http://localhost:5173',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    ...devices['Desktop Chrome'],
    channel: 'msedge',
  },
  // E2E 需要前后端同时在跑：没有现成服务时由 Playwright 自动拉起
  webServer: [
    {
      command: 'npm run dev:e2e',
      cwd: '../backend',
      url: 'http://127.0.0.1:8000/health',
      // 必须用测试库，不能复用连演示库的进程，否则会把演示数据写脏
      reuseExistingServer: false,
      timeout: 180 * 1000,
      env: {
        NODE_ENV: 'test',
        DB_NAME: 'scenic_ai_test',
        DB_SLAVE_HOST: '127.0.0.1',
        DB_SLAVE_PORT: '3306',
        REDIS_ENABLED: 'false',
        DASHSCOPE_API_KEY: '',
        ASR_PROVIDER: 'mock',
        TTS_PROVIDER: 'mock',
        PAY_PROVIDER: 'mock',
        CAPTCHA_SKIP: 'false',
        RATE_LIMIT_REGISTER_MAX: '200',
        RATE_LIMIT_PASSWORD_LOGIN_MAX: '200',
        RATE_LIMIT_LOGIN_FAIL_MAX: '200',
        LOG_LEVEL: 'warn',
      },
    },
    {
      command: 'npm run dev',
      cwd: '.',
      url: 'http://127.0.0.1:5173',
      reuseExistingServer: true,
      timeout: 120 * 1000,
    },
  ],
});
