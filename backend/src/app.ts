/**
 * @file 应用入口：中间件注册、路由挂载、统一错误处理
 * @author 第八组
 * @date 2026-10-15
 * @description 景区导览 AI 数字人后端服务入口（合并 A/B/C/D 全部路由 + 日志系统 + Redis）
 */

// ========== 全局 DNS 补丁（放在最顶部，所有 import 之前） ==========
// Windows 梯子/TUN 模式会劫持 Node c-ares 的 DNS 服务器（指向 127.0.0.1），
// 导致 dns.resolve4/resolve6 永远 ETIMEOUT；而系统 getaddrinfo（dns.lookup）
// 仍走真实 DNS。这里把 c-ares 的 resolve4/resolve6 重写为系统 lookup 实现，
// 覆盖 nodemailer、阿里云 SDK 等所有使用 c-ares 的模块。
import nodeDns from 'node:dns';
/** 本版 @types/node 未导出 ResolveCallback，这里本地声明（addresses 用 unknown 兼容字符串/带 TTL 两种重载） */
type DnsResolveCallback = (err: NodeJS.ErrnoException | null, addresses: unknown) => void;
const origResolve4 = nodeDns.resolve4.bind(nodeDns);
const origResolve6 = nodeDns.resolve6.bind(nodeDns);
(nodeDns as any).resolve4 = (
  hostname: string,
  optionsOrCallback?: nodeDns.ResolveOptions | DnsResolveCallback,
  callback?: DnsResolveCallback,
) => {
  // 支持 (hostname, callback) 和 (hostname, options, callback) 两种签名
  const cb: DnsResolveCallback =
    typeof optionsOrCallback === 'function' ? optionsOrCallback : callback!;
  if (typeof optionsOrCallback === 'object') {
    // 有 options，透传给原始 resolve4（如果 c-ares 不通，nodemailer 自己会 fallback 到 dns.lookup）
    return (origResolve4 as any)(hostname, optionsOrCallback, cb);
  }
  // 没 options，直接调用系统 dns.lookup
  nodeDns.lookup(hostname, { all: true }, (err, addresses) => {
    if (err) return cb(err as NodeJS.ErrnoException, []);
    cb(null, (addresses as nodeDns.LookupAddress[]).map(a => a.address));
  });
};
(nodeDns as any).resolve6 = (
  hostname: string,
  optionsOrCallback?: nodeDns.ResolveOptions | DnsResolveCallback,
  callback?: DnsResolveCallback,
) => {
  const cb: DnsResolveCallback =
    typeof optionsOrCallback === 'function' ? optionsOrCallback : callback!;
  if (typeof optionsOrCallback === 'object') {
    return (origResolve6 as any)(hostname, optionsOrCallback, cb);
  }
  nodeDns.lookup(hostname, { all: true, family: 6 }, (err, addresses) => {
    if (err) return cb(err as NodeJS.ErrnoException, []);
    cb(null, (addresses as nodeDns.LookupAddress[]).map(a => a.address));
  });
};

import express, { type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import multer from 'multer';
import http from 'node:http';
import { config, checkSecurityConfig } from './config.js';
import { ErrorCodeEnum } from './constants/errorCodes.js';
import { HttpError } from './utils/httpError.js';
import { createLogger } from './common/logger.js';
import { initCsSocket } from './ws/index.js';
import { initCsTables } from './ws/db.js';
// 对话链路表结构迁移：旧库自动补 conversation.uid 等增量列，保证各成员本机都能多轮对话
import { ensureChatSchema } from './services/chatSchema.js';

// ========== 路由导入 ==========
// 成员A：语音交互 + 数据分析
import chatRouter from './routes/chat.js';
import analyticsRouter, { cleanupAnalytics, startAnalyticsPush } from './analytics/routes.js';
import asrTtsRouter from './routes/asrTts.js';
import ttsRouter from './routes/tts.js';

// 成员B：高德路径规划代理（导航页用）
import navigationRouter from './routes/navigation.js';

// 成员C：知识库 + 鉴权 + 内容管理 + 图片上传 + 统一身份认证 6 通道
import kbRouter from './routes/kb.js';
import authRouter from './routes/auth.js';
import unifiedAuthRouter from './routes/unifiedAuth.js';
import ssoPlatformRouter from './routes/ssoPlatform.js';
import productRouter from './routes/product.js';
import seckillRouter from './routes/seckill.js';
import contentRouter from './routes/content.js';
import adminContentRouter from './routes/adminContent.js';
import userRouter from './routes/user.js';
import uploadRouter, { UPLOAD_DIR } from './routes/upload.js';

// 成员D：移动端模块 + 日志审计
import lostFoundRouter from './routes/lostFound.js';
import homeRouter from './routes/home.js';
import guideRouter from './routes/guide.js';
import poiRouter from './routes/poi.js';
import logsRouter from './routes/logs.js';
import csRouter from './routes/cs.js';
// 成员C：ES 全文/语义搜索模块
import searchRouter, { initSearchModule } from './search/routes.js';
// 成员D：订单与支付
import orderRouter from './routes/order.js';
import paymentRouter from './routes/payment.js';
import { getPaymentProvider } from './services/payment/index.js';

// ========== 初始化函数 & 中间件 ==========
import { initAnalyticsTables, closeDb } from './analytics/db.js';
import { initUserProfileTable } from './analytics/profileService.js';
import { initTables as initLostFoundTables } from './lostFound/db.js';
import { initTables as initLogTables } from './services/logService.js';
import { syncAdminAccountsFromMysql } from './services/authService.js';
import { ensureSeckillDemo } from './services/seckillStore.js';
import { startLogQueueConsumer, stopLogQueueConsumer } from './services/logQueue.js';
import { initRedis, closeRedis } from './common/redis.js';
import { startJobScheduler, stopJobScheduler } from './jobs/scheduler.js';
import { traceIdMiddleware } from './middleware/traceId.js';
import { authMiddleware } from './middleware/auth.js';
import { operationLogMiddleware } from './middleware/operationLog.js';
import { logError } from './services/errorLogger.js';

const log = createLogger('app');
const app = express();

// ========== 安全响应头：防 MIME 嗅探、点击劫持、 Referer 泄露 ==========
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'geolocation=(self), microphone=(self), camera=()');
  // 本项目 API 只返回 JSON、页面由前端/ Nginx 托管，故不下发 CSP（避免误伤静态资源）
  next();
});

/**
 * 局域网调试来源判定：手机直连电脑 IP 调试时 Origin 是内网地址，不能一律拒绝
 * 只放行 10.x / 172.16-31.x / 192.168.x / localhost / 127.0.0.1
 */
function isPrivateLanOrigin(origin: string): boolean {
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  const host = url.hostname;
  // 端口也收窄到前端 dev / preview 常用端口，避免任意局域网站点带凭证访问
  const port = url.port || (url.protocol === 'https:' ? '443' : '80');
  if (!['5173', '4173', '80', '443'].includes(port)) return false;
  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    /^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host) ||
    /^192\.168\.\d{1,3}\.\d{1,3}$/.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}$/.test(host)
  );
}

// ========== SSO 模拟平台：浏览器导航 + 原生表单提交，必须在 CORS 之前挂载 ==========
// 它是独立 HTML 页面（/sso-platform/login），表单 POST 会被跨域白名单当成非法来源拦掉，故提前挂载
app.use('/sso-platform', ssoPlatformRouter);

// ========== CORS：默认只放行配置来源与局域网调试地址，不再允许任意站点 ==========
app.use(cors({
  origin(origin, callback) {
    // 无 Origin（同源请求、curl、服务端调用）直接放行
    if (!origin) {
      callback(null, true);
      return;
    }
    if (config.cors.allowAll || config.cors.origins.includes(origin) || isPrivateLanOrigin(origin)) {
      callback(null, true);
      return;
    }
    log.WARN(`CORS 拦截不允许的来源: ${origin}`);
    callback(new HttpError(403, ErrorCodeEnum.FORBIDDEN, `不允许的跨域来源: ${origin}`));
  },
  credentials: true,
  exposedHeaders: ['X-Trace-Id', 'Retry-After']
}));

app.use(express.json());

// 全链路追踪：确定 traceId 并写入 req.traceId + 响应头（放在所有中间件与业务路由之前）
app.use(traceIdMiddleware);

// 全局 JWT 解析：有合法 token 自动填充 req.user，无 token 放行（强制登录由各路由 requireAuth 完成）
app.use(authMiddleware);

// 操作日志中间件：在 traceId 与 req.user 就绪后、业务路由之前挂载，
// 自动记录所有 /api/v1/* 请求（登录/日志接口自身已跳过），异步落库不阻塞响应。
app.use(operationLogMiddleware);

// ========== 静态托管：用户端可直接访问后台上传的图片 ==========
app.use('/uploads', express.static(UPLOAD_DIR, { maxAge: '7d' }));

// ========== 路由挂载 ==========
// 成员A
app.use('/api/v1/chat', chatRouter);
app.use('/api/v1/analytics', analyticsRouter);
app.use('/api/v1/asr-tts', asrTtsRouter);
app.use('/api/v1/tts', ttsRouter);

// 成员B：高德路径规划代理（导航页用，B 独有路由）
app.use('/api/v1/navigation', navigationRouter);

// 成员C
app.use('/api/v1/kb', kbRouter);
app.use('/api/v1/auth', authRouter);
// 统一身份认证 6 通道：captcha / providers / phone / email / wechat / sso / cert
app.use('/api/v1/auth', unifiedAuthRouter);
// SSO 模拟平台已在 CORS 之前挂载（见表单导航说明），此处不再重复挂载
app.use('/api/v1/products', productRouter);
// 成员A：商品秒杀（后台设置，首页特色商品顶部展示）
app.use('/api/v1/seckill', seckillRouter);
app.use('/api/v1/content', contentRouter);
app.use('/api/v1/admin/content', adminContentRouter);
app.use('/api/v1/admin/users', userRouter);
app.use('/api/v1/admin/upload', uploadRouter);
// 成员C：ES 全文检索 / 联想 / 语义 / 纠错 / 深分页
app.use('/api/v1/search', searchRouter);

// 成员D
app.use('/api/v1/lost-found', lostFoundRouter);
app.use('/api/v1/home', homeRouter);
app.use('/api/v1/routes', guideRouter);
app.use('/api/v1/poi', poiRouter);
app.use('/api/v1/logs', logsRouter);
app.use('/api/v1/cs', csRouter);

// 成员D：商品订单 + mock 支付链路（真实渠道接入见 services/payment/provider.ts）
app.use('/api/v1/orders', orderRouter);
// mock 收银回调仅在模拟支付模式且非生产环境挂载；换成真实 provider 后由各自的验签通知接口接管
if (getPaymentProvider().name === 'mock' && process.env.NODE_ENV !== 'production') {
  app.use('/api/v1/payments', paymentRouter);
}

// ========== 健康检查 ==========
app.get('/health', (_req, res) => {
  res.json({ status: 'ok', message: '景区导览 AI 后端 (Node.js) 运行中' });
});

// ========== 统一错误处理（必须在所有路由之后）==========
app.use((error: unknown, req: Request, res: Response, _next: NextFunction) => {
  // 统一异常控制：所有未捕获异常都进 errorLogger（Pino 文件 + error_log 表双写，异步不阻塞）
  void logError(error, req);

  if (error instanceof HttpError) {
    res.status(error.status).json({ code: error.code, message: error.message });
    return;
  }
  if (error instanceof multer.MulterError) {
    const code = error.code === 'LIMIT_FILE_SIZE' ? ErrorCodeEnum.PAYLOAD_TOO_LARGE : ErrorCodeEnum.INVALID_AUDIO;
    res.status(400).json({ code, message: `音频上传失败: ${error.message}` });
    return;
  }
  log.ERROR(`未处理异常: ${String(error)}`);
  res.status(500).json({ code: ErrorCodeEnum.INTERNAL_ERROR, message: '服务器内部错误' });
});

// ========== 启动服务 ==========
// 数据表初始化失败不阻断，便于无 MySQL 环境下独立开发；Redis 连不上则自动降级
async function bootstrap(): Promise<void> {
  try {
    try {
      await initAnalyticsTables();
    } catch (e) {
      log.WARN(`analytics 数据表初始化跳过（MySQL 不可用）: ${String(e)}`);
    }
    try {
      await initLostFoundTables();
    } catch (e) {
      log.WARN(`lost-found 数据表初始化跳过（MySQL 不可用）: ${String(e)}`);
    }
    try {
      await initLogTables();
    } catch (e) {
      log.WARN(`logs 数据表初始化跳过（MySQL 不可用）: ${String(e)}`);
    }
    // 客服会话消息表：保证重启/重新登录后仍能回看历史对话
    try {
      await initCsTables();
    } catch (e) {
      log.WARN(`客服会话表初始化跳过（MySQL 不可用，退化为纯内存）: ${String(e)}`);
    }

    // 对话链路表结构：建表 + 自动补 conversation.uid 等增量列，
    // 老库不必手动执行 SQL，各成员本机启动后多轮对话与聊天记录即可用
    try {
      await ensureChatSchema();
    } catch (e) {
      log.WARN(`对话表结构迁移跳过（MySQL 不可用，多轮对话将退化为内存）: ${String(e)}`);
    }

    // 秒杀表：建表 + 表为空时自动补一场演示活动，保证任何一台机器启动后前台都能看到秒杀
    try {
      await ensureSeckillDemo();
    } catch (e) {
      log.WARN(`秒杀表初始化跳过（MySQL 不可用）: ${String(e)}`);
    }

    // 后端通过 SQL / seed 写入 MySQL admin_user 的管理员账号，同步到本地认证库后才能登录后台/客服
    try {
      await syncAdminAccountsFromMysql();
    } catch (e) {
      log.WARN(`管理员账号同步跳过（MySQL 不可用）: ${String(e)}`);
    }

    // 画像表可用才启动定时任务，避免 MySQL 未启动时每 10 秒刷错误日志
    let profileTableReady = false;
    try {
      await initUserProfileTable();
      profileTableReady = true;
    } catch (e) {
      log.WARN(`user_profile 表初始化跳过（MySQL 不可用）: ${String(e)}`);
    }

    // Redis 消息队列：连不上不影响启动，日志改为直写、大屏退回本机推送
    const redisReady = await initRedis();
    if (redisReady) {
      await startLogQueueConsumer();
    }
    await startAnalyticsPush();

    // ES 搜索模块：不可用时仅告警，不影响主服务启动
    void initSearchModule().catch((e) => {
      log.WARN(`ES 搜索模块初始化跳过: ${String(e)}`);
    });

    if (profileTableReady) {
      startJobScheduler();
    } else {
      log.WARN('MySQL 不可用，定时任务未启动');
    }

    // 启动安全自检：密钥仍是示例值时告警，生产环境直接拒绝启动
    try {
      for (const warning of checkSecurityConfig()) {
        log.WARN(warning);
      }
    } catch (error) {
      // 进程即将退出，异步日志来不及 flush，这里用同步输出
      // eslint-disable-next-line no-console
      console.error(`[启动中止] ${error instanceof Error ? error.message : String(error)}`);
      process.exit(1);
    }

    // 创建 HTTP server（Socket.IO 需要挂载在同一个 server 上）
    const server = http.createServer(app);

    // 挂载客服聊天 Socket.IO
    initCsSocket(server);

    server.listen(config.port, () => {
      log.INFO(`后端服务已启动: http://localhost:${config.port}`);
      log.INFO(`允许跨域的前端地址: ${config.frontendUrl}`);
      log.INFO(`语音交互接口: POST /api/v1/asr-tts/asr | GET /api/v1/tts/stream (新) | GET /api/v1/asr-tts/tts/stream (旧，redirect)`);
      log.INFO(`日志审计接口: GET /api/v1/logs/{operation|error|login} | GET /api/v1/logs/trace/:traceId`);
      log.INFO(`大屏统计: GET /api/v1/analytics/stats | SSE /api/v1/analytics/stream`);
      log.INFO(`客服聊天: Socket.IO namespace /cs`);
    });
  } catch (error) {
    log.ERROR(`后端服务启动失败: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}

// 优雅关闭：先停消费者与定时器，再断开 Redis / MySQL
async function shutdown(signal: string): Promise<void> {
  log.INFO(`收到 ${signal}，正在关闭服务...`);
  stopJobScheduler();
  await stopLogQueueConsumer();
  await cleanupAnalytics();
  await closeRedis();
  await closeDb();
  process.exit(0);
}

process.once('SIGINT', () => {
  void shutdown('SIGINT');
});
process.once('SIGTERM', () => {
  void shutdown('SIGTERM');
});

bootstrap();
