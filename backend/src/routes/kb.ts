/**
 * @file 知识库管理路由
 * @author 第八组 成员C
 * @date 2026-10-15
 * @description 提供文档上传、解析进度 SSE 推送、知识库 CRUD 与语义检索接口。
 *              接口前缀：/api/v1/kb
 */

import { mkdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Router, type Request, type Response, type NextFunction } from 'express';
import multer from 'multer';
import rateLimit from 'express-rate-limit';
import { config } from '../config.js';
import {
  KB_SSE_EVENT_PROGRESS,
  KB_SSE_HEARTBEAT_MS,
  KB_SUPPORTED_EXTENSIONS,
  KbStageEnum
} from '../constants/kbConstants.js';
import { requireAdmin, requireAuth } from '../middleware/auth.js';
import { HttpError } from '../utils/httpError.js';
import { getTask, subscribeTask, type KbParseTask } from '../services/kbTaskStore.js';
import {
  deleteDocument,
  listDocuments,
  registerDocument,
  reindexDocument,
  runIngestPipeline,
  searchKnowledge
} from '../services/kbKnowledgeBaseService.js';

const router = Router();

/**
 * 归一化路由参数，Express 5 的 params 值类型为 string | string[]
 * @param value 原始路由参数值
 * @returns 单个字符串形式的参数值
 */
function normalizeParam(value: string | string[]): string {
  return Array.isArray(value) ? value[0] : value;
}

/** 上传文件体积上限：10MB（原 50MB 收紧，避免大文件占用磁盘与解析资源） */
const KB_UPLOAD_MAX_BYTES = 10 * 1024 * 1024;

/**
 * 上传文件落盘目录名：backend/uploads-private
 * 注意：不能使用 constants 里的 KB_UPLOAD_DIR_NAME（值为 uploads），
 * 因为 app.ts 用 express.static 公开托管了 backend/uploads，
 * 知识库原始文档必须存放在与之物理隔离的私有目录，避免被 /uploads/xxx 直接下载。
 * 如需前端下载原文，应通过带鉴权的接口读取（当前前端仅上传/列表/删除/检索，未依赖静态 URL）。
 */
const KB_PRIVATE_UPLOAD_DIR_NAME = 'uploads-private';

/** 上传文件落盘目录：backend/uploads-private（私有，不被静态托管） */
const uploadDir = fileURLToPath(new URL(`../../${KB_PRIVATE_UPLOAD_DIR_NAME}`, import.meta.url));
mkdirSync(uploadDir, { recursive: true });

/** 上传限流窗口（毫秒） */
const KB_UPLOAD_RATE_WINDOW_MS = 60 * 1000;

/** 上传限流阈值：每 IP 每窗口允许的次数 */
const KB_UPLOAD_RATE_MAX = 5;

/**
 * 知识库上传限流：每 IP 每分钟 5 次
 * 响应格式与 middleware/rateLimit.ts 中的 limiter 保持一致（429 + code/message/retryAfterSec + Retry-After 头）
 */
const kbUploadLimiter = rateLimit({
  windowMs: KB_UPLOAD_RATE_WINDOW_MS,
  max: KB_UPLOAD_RATE_MAX,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: (_req: Request, res: Response) => {
    const retryAfterSec = Math.ceil(KB_UPLOAD_RATE_WINDOW_MS / 1000);
    res.setHeader('Retry-After', String(retryAfterSec));
    res.status(429).json({
      code: 429,
      message: '知识库上传过于频繁，请稍后再试',
      retryAfterSec
    });
  }
});

const upload = multer({
  storage: multer.diskStorage({
    destination: uploadDir,
    filename: (_req, file, callback) => {
      callback(null, `${Date.now()}-${randomUUID()}${extname(file.originalname)}`);
    }
  }),
  limits: { fileSize: KB_UPLOAD_MAX_BYTES },
  fileFilter: (_req, file, callback) => {
    const extension = extname(file.originalname).slice(1).toLowerCase();
    if (!KB_SUPPORTED_EXTENSIONS.includes(extension as (typeof KB_SUPPORTED_EXTENSIONS)[number])) {
      callback(new Error(`不支持的文件类型：.${extension}`));
      return;
    }
    callback(null, true);
  }
});

/**
 * 上传文档并触发异步入库（仅管理员）
 * POST /api/v1/kb/documents
 */
router.post(
  '/documents',
  requireAuth,
  requireAdmin,
  kbUploadLimiter,
  upload.single('file'),
  (req: Request, res: Response) => {
    const file = req.file;
    if (!file) {
      res.status(400).json({ code: 400, message: '未接收到文件，请使用 form-data 字段名 file' });
      return;
    }

    const { task, document } = registerDocument({
      documentId: randomUUID(),
      fileName: file.originalname,
      extension: extname(file.originalname).slice(1).toLowerCase(),
      filePath: file.path,
      sizeBytes: file.size
    });

    // 入库耗时较长，先返回任务标识，前端据此建立 SSE 连接
    void runIngestPipeline(document, task.taskId);

    res.status(202).json({
      code: 0,
      message: '文件已接收，正在后台解析',
      data: { taskId: task.taskId, documentId: document.documentId }
    });
  }
);

/**
 * 查询入库任务快照（需登录）
 * GET /api/v1/kb/tasks/:taskId
 */
router.get('/tasks/:taskId', requireAuth, (req: Request, res: Response) => {
  const task = getTask(normalizeParam(req.params.taskId));
  if (!task) {
    res.status(404).json({ code: 404, message: '任务不存在或已过期' });
    return;
  }
  res.json({ code: 0, message: 'ok', data: task });
});

/**
 * 订阅入库进度（SSE，需登录）
 * GET /api/v1/kb/tasks/:taskId/progress
 * 事件格式：event: progress / data: {"percent":45,"stage":"chunking"}
 * 注意：该接口需携带 Authorization 头，浏览器原生 EventSource 无法自定义请求头，
 *       前端需改用带 header 的 fetch 流式读取。
 */
router.get('/tasks/:taskId/progress', requireAuth, (req: Request, res: Response) => {
  const taskId = normalizeParam(req.params.taskId);
  const task = getTask(taskId);
  if (!task) {
    res.status(404).json({ code: 404, message: '任务不存在或已过期' });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('Access-Control-Allow-Origin', config.frontendUrl);

  let finished = false;
  const push = (snapshot: KbParseTask): void => {
    if (finished) {
      return;
    }
    const data = {
      percent: snapshot.percent,
      stage: snapshot.stage,
      message: snapshot.message,
      chunkCount: snapshot.chunkCount,
      fileName: snapshot.fileName,
      documentId: snapshot.documentId,
      error: snapshot.error
    };
    res.write(`event: ${KB_SSE_EVENT_PROGRESS}\ndata: ${JSON.stringify(data)}\n\n`);

    if (snapshot.stage === KbStageEnum.DONE || snapshot.stage === KbStageEnum.FAILED) {
      finished = true;
      unsubscribe();
      res.end();
    }
  };

  const unsubscribe = subscribeTask(taskId, push);
  // 心跳包保持连接，避免代理超时断开
  const heartbeat = setInterval(() => res.write(': keep-alive\n\n'), KB_SSE_HEARTBEAT_MS);

  req.on('close', () => {
    clearInterval(heartbeat);
    unsubscribe();
    finished = true;
  });

  push(task);
});

/**
 * 查询知识库文档列表（需登录）
 * GET /api/v1/kb/documents
 */
router.get('/documents', requireAuth, (_req: Request, res: Response) => {
  res.json({ code: 0, message: 'ok', data: listDocuments() });
});

/**
 * 删除文档及其向量（仅管理员）
 * DELETE /api/v1/kb/documents/:documentId
 */
router.delete('/documents/:documentId', requireAuth, requireAdmin, async (req: Request, res: Response) => {
  const removed = await deleteDocument(normalizeParam(req.params.documentId));
  if (!removed) {
    res.status(404).json({ code: 404, message: '文档不存在' });
    return;
  }
  res.json({ code: 0, message: '文档已删除' });
});

/**
 * 重建文档索引（仅管理员）
 * POST /api/v1/kb/documents/:documentId/reindex
 */
router.post('/documents/:documentId/reindex', requireAuth, requireAdmin, async (req: Request, res: Response) => {
  const documentId = normalizeParam(req.params.documentId);
  const document = listDocuments().find((item) => item.documentId === documentId);
  if (!document) {
    res.status(404).json({ code: 404, message: '文档不存在' });
    return;
  }
  // 复用上传任务的进度通道：先建任务再执行，保证前端能立刻建立 SSE 连接
  const { task } = registerDocument({
    documentId,
    fileName: document.fileName,
    extension: document.extension,
    filePath: document.filePath,
    sizeBytes: document.sizeBytes
  });
  void reindexDocument(documentId, task.taskId);
  res.status(202).json({ code: 0, message: '已开始重建索引', data: { taskId: task.taskId, documentId } });
});

/**
 * 知识库语义检索（需登录；联调自检 / 供成员B 的 RAG 复用）
 * POST /api/v1/kb/search
 */
router.post('/search', requireAuth, async (req: Request, res: Response) => {
  const { query, topK } = (req.body ?? {}) as { query?: string; topK?: number };
  if (!query) {
    res.status(400).json({ code: 400, message: 'query 不能为空' });
    return;
  }
  const hits = await searchKnowledge(query, topK ?? 5);
  res.json({ code: 0, message: 'ok', data: hits });
});

/**
 * 统一处理 multer 抛出的上传异常
 * 鉴权/权限异常（HttpError）不在此处理，交回全局错误中间件保持 401/403/423 语义
 */
router.use((error: Error, _req: Request, res: Response, next: NextFunction) => {
  if (error instanceof HttpError) {
    next(error);
    return;
  }
  if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') {
    res.status(413).json({ code: 413, message: `文件超过 ${KB_UPLOAD_MAX_BYTES / 1024 / 1024}MB 上限` });
    return;
  }
  res.status(400).json({ code: 400, message: error.message });
});

export default router;
