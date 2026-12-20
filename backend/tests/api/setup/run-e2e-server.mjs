/**
 * @file E2E / 压测专用后端启动器
 * @author 第八组
 * @date 2026-12-17
 * @description
 *   为什么需要这个包装脚本：
 *     npm script 里跨平台写环境变量很别扭（Windows 用 set、类 Unix 用 export），
 *     而这个「测试专用后端」必须固定一组安全的环境变量，否则很容易踩两个坑：
 *       1. 忘了切 DB_NAME → 直接写演示库 scenic_ai
 *       2. 忘了把从库指向主库 → 刚发布的数据从从库读不到（读写分离延迟）
 *   这里用 Node 统一设好，再拉起 src/app.ts，Playwright 和 k6 都走同一条命令。
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** 后端工程根目录（tests/api/setup → backend） */
const HERE = path.dirname(fileURLToPath(import.meta.url));
const BACKEND_ROOT = path.resolve(HERE, '../../..');

const tsxCli = path.join(BACKEND_ROOT, 'node_modules/tsx/dist/cli.mjs');

const env = {
  ...process.env,
  NODE_ENV: 'test',
  PORT: process.env.PORT || '8000',
  // 独立测试库（由 reset-test-db.mjs 保证已重建）
  DB_NAME: process.env.TEST_DB_NAME || 'scenic_ai_test',
  // 本地不依赖主从复制：读写都打同一实例，避免「写成功但立刻读不到」
  DB_SLAVE_HOST: process.env.DB_MASTER_HOST || '127.0.0.1',
  DB_SLAVE_PORT: process.env.DB_MASTER_PORT || process.env.DB_PORT || '3306',
  // 外部依赖全部降级为本地实现
  REDIS_ENABLED: 'false',
  DASHSCOPE_API_KEY: '',
  ASR_PROVIDER: 'mock',
  TTS_PROVIDER: 'mock',
  PAY_PROVIDER: 'mock',
  // 验证码保持开启（和线上一致），但限流阈值放宽，避免用例互相 429
  CAPTCHA_SKIP: 'false',
  RATE_LIMIT_REGISTER_MAX: '200',
  RATE_LIMIT_PASSWORD_LOGIN_MAX: '200',
  RATE_LIMIT_LOGIN_FAIL_MAX: '200',
  LOG_LEVEL: process.env.LOG_LEVEL || 'warn',
};

const child = spawn(process.execPath, [tsxCli, 'src/app.ts'], {
  cwd: BACKEND_ROOT,
  env,
  stdio: 'inherit',
});

console.log(`[e2e-server] 测试后端启动中：PORT=${env.PORT} DB=${env.DB_NAME} 从库=${env.DB_SLAVE_HOST}:${env.DB_SLAVE_PORT}`);

const shutdown = (signal) => {
  child.kill(signal);
};
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
child.on('exit', (code) => process.exit(code ?? 0));
