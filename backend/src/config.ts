/**
 * @file 后端配置管理模块
 * @author 第八组（成员A）
 * @date 2026-10-15
 * @description 统一从环境变量读取服务配置（端口、ASR/TTS 提供方、超时时间等）。
 *              业务代码禁止硬编码端口、URL、超时时间等魔法值。
 */
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { KB_EMBEDDING_DIMENSION } from './constants/kbConstants.js';

dotenv.config();

/** 后端工程根目录（src/ 与编译产物 dist/ 都只比根目录深一层） */
const BACKEND_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// ---------- 默认值：所有魔法值在此统一声明 ----------
const DEFAULT_PORT = 8000;
const DEFAULT_FRONTEND_URL = 'http://localhost:5173';
const DEFAULT_UPLOAD_MAX_BYTES = 20 * 1024 * 1024;
const DEFAULT_ASR_TIMEOUT_MS = 30_000;
const DEFAULT_ASR_LANGUAGE = 'zh';
const DEFAULT_ASR_MOCK_TEXT = '西湖景区有哪些值得游览的景点？';
const DEFAULT_WHISPER_API_URL = 'https://api.openai.com/v1';
const DEFAULT_WHISPER_MODEL = 'whisper-1';
const DEFAULT_TTS_VOICE = 'zh-CN-XiaoxiaoNeural';
const DEFAULT_TTS_RATE = '+0%';
const DEFAULT_TTS_VOLUME = '+0%';
const DEFAULT_TTS_PITCH = '+0Hz';
const DEFAULT_TTS_MOCK_SAMPLE_RATE = 24_000;
/** JWT 示例密钥：值等于它说明没配置过，生产环境必须拒绝启动 */
const DEFAULT_JWT_SECRET = 'scenic-ai-dev-secret-change-in-production-2026';
/** JWT 密钥最小字节数，低于该长度签名强度不足 */
const MIN_JWT_SECRET_BYTES = 32;

/** 未配置 JWT_SECRET 时，本次进程内生成的随机密钥（重启即失效） */
let generatedJwtSecret: string | null = null;

/**
 * 解析 JWT 密钥
 * @description 仍是仓库示例值时：
 *              production → 原样返回，交给 checkSecurityConfig 拒绝启动；
 *              其他环境 → 生成进程级随机密钥，避免任何人用公开默认密钥伪造 token
 */
function resolveJwtSecret(): string {
  const configured = readText('JWT_SECRET', DEFAULT_JWT_SECRET);
  if (configured !== DEFAULT_JWT_SECRET) return configured;
  if (process.env.NODE_ENV === 'production') return configured;
  if (!generatedJwtSecret) {
    generatedJwtSecret = crypto.randomBytes(48).toString('hex');
    // eslint-disable-next-line no-console
    console.warn('[config] JWT_SECRET 未配置，已生成本次进程的随机密钥（重启后需重新登录）');
  }
  return generatedJwtSecret;
}
const DEFAULT_DASHSCOPE_MODEL = 'qwen-plus';
/** DashScope OpenAI 兼容端点（中国区） */
const DASHSCOPE_BASE_URL = 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions';
/** 知识库默认向量模型（需与成员B 的 RAG 链路保持一致） */
const DEFAULT_EMBEDDING_MODEL = 'bge-m3';
/** MySQL 默认端口：全组统一单实例 3306，读写分离部署时用环境变量覆盖 */
const DEFAULT_DB_MASTER_PORT = 3306;
const DEFAULT_DB_SLAVE_PORT = 3306;
/** Redis 消息队列默认地址（Memurai / Redis 7 兼容） */
const DEFAULT_REDIS_URL = 'redis://127.0.0.1:6379';

/** ASR 提供方：mock 离线桩 / whisper-api 远程接口 / whisper-cli 本地 Whisper 可执行程序 */
export type AsrProvider = 'mock' | 'whisper-api' | 'whisper-cli';

/** TTS 提供方：edge 微软 Edge 在线合成（Python edge-tts）/ mock 离线合成（无网络演示用） */
export type TtsProvider = 'edge' | 'mock';

/**
 * 读取字符串型环境变量
 * @param name 环境变量名
 * @param fallback 未配置时的默认值
 * @returns 环境变量值或默认值
 */
function readText(name: string, fallback: string): string {
  const value = process.env[name];
  return value === undefined || value.trim() === '' ? fallback : value.trim();
}

/**
 * 读取整数型环境变量
 * @param name 环境变量名
 * @param fallback 未配置或非法时的默认值
 * @returns 解析后的整数
 */
function readInt(name: string, fallback: number): number {
  const parsed = Number.parseInt(readText(name, String(fallback)), 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export const config = {
  port: readInt('PORT', DEFAULT_PORT),
  frontendUrl: readText('FRONTEND_URL', DEFAULT_FRONTEND_URL),
  /** 跨域来源控制：默认只放行前端地址与额外配置；CORS_ALLOW_ALL=true 仅用于本地排查 */
  cors: {
    origins: [
      readText('FRONTEND_URL', DEFAULT_FRONTEND_URL),
      ...readText('CORS_ORIGINS', '')
        .split(',')
        .map((item) => item.trim())
        .filter((item) => item.length > 0)
    ],
    allowAll: readText('CORS_ALLOW_ALL', 'false') === 'true'
  },
  /** 单次音频上传的体积上限（字节） */
  uploadMaxBytes: readInt('UPLOAD_MAX_BYTES', DEFAULT_UPLOAD_MAX_BYTES),

  // DashScope 配置（OpenAI 兼容模式），供成员B 的流式问答接口使用
  dashscope: {
    apiKey: readText('DASHSCOPE_API_KEY', ''),
    model: readText('DASHSCOPE_MODEL', DEFAULT_DASHSCOPE_MODEL),
    baseUrl: DASHSCOPE_BASE_URL
  },

  // 高德地图（成员B：导航页）
  amap: {
    jsKey: readText('AMAP_JS_KEY', ''),
    jsSecurityCode: readText('AMAP_JS_SECURITY_CODE', ''),
    webServiceKey: readText('AMAP_WEB_SERVICE_KEY', ''),
    directionWalkingUrl: 'https://restapi.amap.com/v3/direction/walking',
    directionDrivingUrl: 'https://restapi.amap.com/v3/direction/driving',
    directionDrivingAvoidUrl: 'https://restapi.amap.com/v3/direction/driving?extensions=all&strategy=10'
  },

  asr: {
    provider: readText('ASR_PROVIDER', 'mock') as AsrProvider,
    language: readText('ASR_LANGUAGE', DEFAULT_ASR_LANGUAGE),
    timeoutMs: readInt('ASR_TIMEOUT_MS', DEFAULT_ASR_TIMEOUT_MS),
    /** OpenAI 兼容的语音识别接口地址，如硅基流动、阿里云百炼的 /v1 均可复用 */
    whisperApiUrl: readText('WHISPER_API_URL', DEFAULT_WHISPER_API_URL),
    whisperApiKey: readText('WHISPER_API_KEY', ''),
    whisperModel: readText('WHISPER_MODEL', DEFAULT_WHISPER_MODEL),
    /** mock 提供方返回的固定文本（离线演示用） */
    mockText: readText('ASR_MOCK_TEXT', DEFAULT_ASR_MOCK_TEXT),
    /** whisper-cli 提供方：可执行程序，如 python 或 whisper-cli（whisper.cpp） */
    cliBin: readText('ASR_CLI_BIN', 'python'),
    /** whisper-cli 提供方：参数模板，{audio} 会被替换为临时 WAV 文件路径 */
    cliArgs: readText(
      'ASR_CLI_ARGS',
      // 脚本路径可能包含空格，必须用双引号包裹，否则会被拆成多个参数
      `"${path.join(BACKEND_ROOT, 'scripts', 'whisper_transcribe.py')}" --audio {audio} --model small`
    )
  },

  tts: {
    provider: readText('TTS_PROVIDER', 'edge') as TtsProvider,
    /** 具备 edge-tts 依赖的 Python 解释器路径 */
    python: readText('TTS_PYTHON', 'python'),
    /** 流式合成脚本路径 */
    edgeScript: readText('TTS_EDGE_SCRIPT', path.join(BACKEND_ROOT, 'scripts', 'edge_tts_stream.py')),
    voice: readText('TTS_VOICE', DEFAULT_TTS_VOICE),
    rate: readText('TTS_RATE', DEFAULT_TTS_RATE),
    volume: readText('TTS_VOLUME', DEFAULT_TTS_VOLUME),
    pitch: readText('TTS_PITCH', DEFAULT_TTS_PITCH),
    /** mock 提供方生成的音频采样率 */
    mockSampleRate: readInt('TTS_MOCK_SAMPLE_RATE', DEFAULT_TTS_MOCK_SAMPLE_RATE)
  },

  // 知识库（成员C）：向量库与向量化服务配置
  /** Qdrant 服务地址，留空则使用进程内内存向量库 */
  qdrantUrl: readText('QDRANT_URL', ''),
  /** 向量服务地址（OpenAI 兼容接口），留空则使用本地确定性伪向量 */
  embeddingApiUrl: readText('EMBEDDING_API_URL', ''),
  /** 向量服务访问凭证 */
  embeddingApiKey: readText('EMBEDDING_API_KEY', ''),
  /** 向量模型名，需与成员B 的 RAG 链路保持一致 */
  embeddingModel: readText('EMBEDDING_MODEL', DEFAULT_EMBEDDING_MODEL),
  /** 向量维度，需与成员B 的 RAG 链路保持一致 */
  embeddingDimension: readInt('EMBEDDING_DIMENSION', KB_EMBEDDING_DIMENSION),

  // MySQL 物理数据库（任务3）
  mysql: {
    host: readText('DB_HOST', 'localhost-unconfigured'),
    port: readInt('DB_PORT', 3306),
    user: readText('DB_USER', 'root'),
    password: readText('DB_PASSWORD', ''),
    database: readText('DB_NAME', 'scenic_ai')
  },

  // MySQL 读写分离（成员D 牵头，全组复用）
  db: {
    database: readText('DB_NAME', 'scenic_ai'),
    user: readText('DB_USER', 'root'),
    password: readText('DB_PASSWORD', ''),
    master: {
      host: readText('DB_MASTER_HOST', '127.0.0.1'),
      port: readInt('DB_MASTER_PORT', DEFAULT_DB_MASTER_PORT)
    },
    slave: {
      host: readText('DB_SLAVE_HOST', '127.0.0.1'),
      port: readInt('DB_SLAVE_PORT', DEFAULT_DB_SLAVE_PORT)
    }
  },

  /**
   * Redis 消息队列（成员D · 数据洞察模块牵头）
   * REDIS_ENABLED=false 或 Redis 连不上时自动降级：日志直写 MySQL、大屏仅本机推送
   */
  redis: {
    enabled: readText('REDIS_ENABLED', 'true') !== 'false',
    url: readText('REDIS_URL', DEFAULT_REDIS_URL),
    /** 日志消息的 Stream 键名 */
    logStream: readText('REDIS_LOG_STREAM', 'scenic:log:stream'),
    /** 日志消费者组名 */
    logGroup: readText('REDIS_LOG_GROUP', 'log-writer'),
    /** 大屏统计的 Pub/Sub 频道名 */
    statsChannel: readText('REDIS_STATS_CHANNEL', 'scenic:stats'),
    /** 大屏定时推送的分布式锁键名（只让一个节点算统计并发布） */
    statsLockKey: readText('REDIS_STATS_LOCK_KEY', 'scenic:stats:pusher')
  },

  // JWT 认证配置（成员C）
  jwt: {
    secret: resolveJwtSecret(),
    expiresIn: readText('JWT_EXPIRES_IN', '7d')
  },

  // 支付（成员D · mock 支付链路）：mock 为演示收银台，接入真实渠道后实现 provider 再切换
  pay: {
    provider: readText('PAY_PROVIDER', 'mock')
  },

  // 统一身份认证（成员C）：默认全部为 mock 演示模式，无需外部资质
  unified: {
    /**
     * 演示免密入口总开关：sso mock-login / 微信 mock 扫码 / 证书 mock 上传
     * 生产环境默认关闭，避免上线后残留免密后门
     */
    demo: {
      enabled: readText('DEMO_AUTH_ENABLED', process.env.NODE_ENV === 'production' ? 'false' : 'true') === 'true'
    },
    email: {
      /** mock：不真正发信，验证码直接返回前端演示；smtp：接入真实邮件服务 */
      provider: readText('EMAIL_PROVIDER', 'mock') as 'mock' | 'smtp',
      smtpHost: readText('SMTP_HOST', 'smtp.qq.com'),
      smtpPort: readInt('SMTP_PORT', 465),
      /** 465 端口走 SSL 直连，587 端口需关闭（STARTTLS） */
      smtpSecure: readText('SMTP_SECURE', 'true') !== 'false',
      smtpUser: readText('SMTP_USER', ''),
      /** QQ / 163 等邮箱填「授权码」，不是登录密码 */
      smtpPass: readText('SMTP_PASS', ''),
      /** 备用发件账号：主账号发信失败（如触发每日限额）时自动切换 */
      smtpAltUser: readText('SMTP_ALT_USER', ''),
      smtpAltPass: readText('SMTP_ALT_PASS', ''),
      from: readText('SMTP_FROM', 'noreply@scenic-ai.local'),
      /** 验证码有效期 / 重发冷却（秒） */
      codeTtlSec: readInt('EMAIL_CODE_TTL', 300),
      cooldownSec: readInt('EMAIL_CODE_COOLDOWN', 60),
      /** mock 模式下是否把验证码回传给前端（仅演示环境开启） */
      exposeCode: readText('EMAIL_EXPOSE_CODE', 'true') === 'true'
    },
    phone: {
      /** mock：验证码直接返回前端演示；sms：接入阿里云 SMS 真实发信 */
      provider: readText('PHONE_PROVIDER', 'mock') as 'mock' | 'sms',
      /** 验证码有效期（秒） */
      codeTtlSec: readInt('PHONE_CODE_TTL', 300),
      /** 发送冷却时间（秒） */
      cooldownSec: readInt('PHONE_CODE_COOLDOWN', 60),
      /** mock 模式下是否把验证码回传给前端 */
      exposeCode: readText('PHONE_EXPOSE_CODE', 'true') === 'true',
      // ---------- 阿里云 SMS（provider=sms 时必填）----------
      /** RAM 子账号 AccessKey ID（推荐使用子账号并仅授予 dysms 权限） */
      accessKeyId: readText('ALIYUN_SMS_ACCESS_KEY_ID', ''),
      /** RAM 子账号 AccessKey Secret */
      accessKeySecret: readText('ALIYUN_SMS_ACCESS_KEY_SECRET', ''),
      /** 短信签名（阿里云短信控制台申请后获得，如「景区AI」） */
      signName: readText('ALIYUN_SMS_SIGN_NAME', ''),
      /** 短信模板 Code（阿里云控制台模板详情页获取，如 SMS_123456789） */
      templateCode: readText('ALIYUN_SMS_TEMPLATE_CODE', '')
    },
    wechat: {
      /** 微信开放平台网站应用（扫码登录）资质 */
      appId: readText('WECHAT_APP_ID', ''),
      appSecret: readText('WECHAT_APP_SECRET', ''),
      /** mock：二维码为本地模拟，无需真实 AppID */
      mock: readText('WECHAT_MODE', 'mock') !== 'real',
      /** 二维码有效期（秒） */
      qrTtlSec: readInt('WECHAT_QR_TTL', 120)
    },
    sso: {
      /** mock：本地点一下即返回票据；real：对接学校统一认证平台 */
      mode: readText('SSO_MODE', 'mock') as 'mock' | 'real',
      endpoint: readText('SSO_ENDPOINT', ''),
      clientId: readText('SSO_CLIENT_ID', '')
    },
    cert: {
      /** mock：仅校验证书文件可读 + 计算指纹；ca：对接真实 CA 证书验签 */
      mode: readText('CERT_MODE', 'mock') as 'mock' | 'ca',
      caCertPath: readText('CA_CERT_PATH', '')
    }
  }
} as const;

/**
 * 启动安全自检：检查密钥类配置是否还停留在示例值
 * @description 开发环境返回告警（不阻断本地调试）；生产环境（NODE_ENV=production）直接抛错拒绝启动，
 *              避免带着示例密钥上线导致 token 可被伪造
 * @returns 需要打印的告警列表
 */
export function checkSecurityConfig(): string[] {
  const warnings: string[] = [];
  const secret = config.jwt.secret;

  if (!secret) {
    throw new Error('JWT_SECRET 未配置：请在 backend/.env 中设置至少 32 字节的随机字符串');
  }
  if (secret === DEFAULT_JWT_SECRET) {
    warnings.push('JWT_SECRET 仍是仓库里的示例值，任何人都能伪造 token；生产环境必须替换');
  }
  if (Buffer.byteLength(secret, 'utf8') < MIN_JWT_SECRET_BYTES) {
    warnings.push(`JWT_SECRET 长度不足 ${MIN_JWT_SECRET_BYTES} 字节，签名强度不够`);
  }
  if (process.env.NODE_ENV === 'production' && warnings.length > 0) {
    throw new Error(`生产环境安全自检未通过：${warnings.join('；')}`);
  }
  return warnings;
}
