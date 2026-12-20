/**
 * @file 接口测试全局装配（vitest globalSetup）
 * @author 第八组
 * @date 2026-12-17
 * @description
 *   一次 `npm run test:api` 的完整准备过程：
 *     1. 重建独立测试库 scenic_ai_test（克隆演示库结构 + 数据）
 *     2. 用测试环境变量启动真实后端（8100 端口），Redis / ES / LLM 全部走降级
 *     3. 等 /health 就绪
 *     4. 注册并登录三套账号（主流程用户 / 越权对照用户 / 管理员），写入状态文件
 *     5. 全部用例结束后关闭服务进程
 *
 *   为什么不用 supertest 直接挂 app：
 *     app.ts 在 import 时会自己 bootstrap + listen，且装配了定时任务、Redis、
 *     Socket.IO。用真实进程 + 真实端口，测的就是线上那条路径，也顺带覆盖启动装配。
 */
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { BACKEND_ROOT, STATE_FILE, type ApiState } from './state.js';

const PORT = Number(process.env.API_TEST_PORT || 8100);
const BASE = `http://127.0.0.1:${PORT}`;
const TMP_DIR = path.join(BACKEND_ROOT, 'tests/.tmp');
const SERVER_LOG = path.join(TMP_DIR, 'api-server.log');
const TEST_DB = process.env.TEST_DB_NAME || 'scenic_ai_test';

/** 被测服务的运行环境：隔离数据 + 关掉所有外部依赖 */
function serverEnv(): NodeJS.ProcessEnv {
  return {
    ...process.env,
    PORT: String(PORT),
    NODE_ENV: 'test',
    // 数据隔离：读写都指向测试库，从库也指向同一实例（本地不依赖主从复制）
    DB_NAME: TEST_DB,
    DB_SLAVE_HOST: process.env.DB_MASTER_HOST || '127.0.0.1',
    DB_SLAVE_PORT: process.env.DB_MASTER_PORT || '3306',
    // 外部依赖降级：Redis 关闭、LLM 走内置 mock 回复（保证断言可重复）
    REDIS_ENABLED: 'false',
    DASHSCOPE_API_KEY: '',
    ASR_PROVIDER: 'mock',
    TTS_PROVIDER: 'mock',
    // 邮件 / 短信 / 微信 / SSO / 证书 全部 mock（.env 默认即 mock，这里显式写死）
    EMAIL_PROVIDER: 'mock',
    PHONE_PROVIDER: 'mock',
    WECHAT_MODE: 'mock',
    SSO_MODE: 'mock',
    CERT_MODE: 'mock',
    PAY_PROVIDER: 'mock',
    LOG_LEVEL: 'warn',
    // .env 里本地开发开着 CAPTCHA_SKIP=true；接口测试必须打开验证码，才能真正测到这条链路
    CAPTCHA_SKIP: 'false',
    // 接口测试会反复注册/登录同一个 IP，放宽限流阈值（生产默认值不变）
    RATE_LIMIT_REGISTER_MAX: '200',
    RATE_LIMIT_PASSWORD_LOGIN_MAX: '200',
    RATE_LIMIT_LOGIN_FAIL_MAX: '200',
  };
}

/** 跑数据库重建脚本 */
function resetDatabase(): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(BACKEND_ROOT, 'tests/api/setup/reset-test-db.mjs')], {
      cwd: BACKEND_ROOT,
      env: serverEnv(),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    child.stdout.on('data', (d) => { out += d.toString(); });
    child.stderr.on('data', (d) => { out += d.toString(); });
    child.on('error', reject);
    child.on('close', (code) => {
      process.stdout.write(out);
      if (code === 0) resolve();
      else reject(new Error(`测试库重建失败（退出码 ${code}）`));
    });
  });
}

/** 启动被测后端 */
function startServer(): ChildProcess {
  const tsxCli = path.join(BACKEND_ROOT, 'node_modules/tsx/dist/cli.mjs');
  const logStream = fs.createWriteStream(SERVER_LOG, { flags: 'w' });
  const child = spawn(process.execPath, [tsxCli, 'src/app.ts'], {
    cwd: BACKEND_ROOT,
    env: serverEnv(),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout?.pipe(logStream);
  child.stderr?.pipe(logStream);
  return child;
}

/** 轮询 /health 直到服务就绪 */
async function waitHealthy(timeoutMs = 120_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE}/health`);
      if (res.ok) return;
    } catch {
      /* 还没起来 */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  const tail = fs.existsSync(SERVER_LOG) ? fs.readFileSync(SERVER_LOG, 'utf8').slice(-2000) : '';
  throw new Error(`后端 ${BASE} 未在 ${timeoutMs}ms 内就绪，日志尾部：\n${tail}`);
}

/** 关闭服务：Windows 下 node 子进程需要 taskkill /T 才能带走全部子进程 */
function stopServer(child: ChildProcess | null): Promise<void> {
  return new Promise((resolve) => {
    if (!child || child.exitCode !== null) {
      resolve();
      return;
    }
    if (process.platform === 'win32') {
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
        .on('close', () => resolve())
        .on('error', () => resolve());
      return;
    }
    child.on('close', () => resolve());
    child.kill('SIGTERM');
  });
}

// ---------------- 账号准备（走真实注册 / 登录接口） ----------------

async function post(pathname: string, body: unknown): Promise<any> {
  const res = await fetch(`${BASE}${pathname}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`POST ${pathname} → ${res.status} ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

function captchaCode(svg: string): string {
  return Array.from(svg.matchAll(/>(\d)<\/text>/g)).map((m) => m[1]).join('');
}

async function freshCaptcha(): Promise<{ captchaId: string; captchaCode: string }> {
  const res = await fetch(`${BASE}/api/v1/auth/captcha`);
  const json: any = await res.json();
  return { captchaId: json.data.captchaId, captchaCode: captchaCode(json.data.svg) };
}

async function seedUser(prefix: string): Promise<ApiState['userA']> {
  const username = `${prefix}${Date.now().toString(36)}`;
  const password = 'Test@2026';
  const c1 = await freshCaptcha();
  await post('/api/v1/auth/register', { username, password, nickname: prefix, ...c1 });
  const c2 = await freshCaptcha();
  const login = await post('/api/v1/auth/login', { username, password, ...c2 });
  return { username, password, token: login.data.token, userId: login.data.user.id };
}

let server: ChildProcess | null = null;

/** vitest globalSetup 入口 */
export async function setup(): Promise<void> {
  fs.mkdirSync(TMP_DIR, { recursive: true });
  await resetDatabase();
  server = startServer();
  await waitHealthy();

  const adminCaptcha = await freshCaptcha();
  const adminLogin = await post('/api/v1/auth/login', { username: 'admin', password: 'admin123', ...adminCaptcha });

  const state: ApiState = {
    baseUrl: BASE,
    userA: await seedUser('flowa'),
    userB: await seedUser('flowb'),
    admin: { username: 'admin', password: 'admin123', token: adminLogin.data.token, userId: adminLogin.data.user.id },
  };
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), 'utf8');
  console.log(`[api-test] 服务就绪 ${BASE}，测试库 ${TEST_DB}，账号: ${state.userA.username} / ${state.userB.username} / admin`);
}

/** vitest globalTeardown 入口 */
export async function teardown(): Promise<void> {
  await stopServer(server);
  server = null;
}
