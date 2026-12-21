/**
 * @file ASR/TTS 控制器
 * @author 第八组（成员A）
 * @date 2026-10-15
 * @description 编排语音识别（上传音频返回文本）与语音合成（SSE 流式推送音频分片）请求，
 *              负责参数校验、错误码转换、SSE 事件下发与断线续传。
 */
import { randomUUID } from 'node:crypto';
import type { Request, Response } from 'express';
import { config } from '../config.js';
import { ErrorCodeEnum } from '../constants/errorCodes.js';
import { transcribeAudio } from '../services/asrService.js';
import { createTtsStream, type TtsStream } from '../services/ttsService.js';
import { convertAudioTo16kWav } from '../services/audioConverter.js';
import { initSseStream, sendSseEvent, startSseHeartbeat, SseEventEnum } from '../common/sse.js';
import { createLogger } from '../common/logger.js';
import { insertAudioLog, insertAsrResult } from '../services/db.js';

const logger = createLogger('asr-controller');

/** 单次合成文本长度上限（字符） */
const MAX_TTS_TEXT_LENGTH = 500;
/** 续传序号的合法下界 */
const MIN_RESUME_SEQ = 0;

/** 允许上传的音频 MIME 类型白名单（安全规约要求校验文件类型，防止上传恶意文件） */
export const ALLOWED_AUDIO_MIME_TYPES = new Set([
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/mpeg',
  'audio/mp3',
  'audio/webm',
  'audio/ogg',
  'audio/mp4',
  'audio/x-m4a'
]);

/**
 * 判断音频 MIME 是否在白名单内
 * @param mimetype 上传文件声明的 MIME，可能带参数（如 audio/webm;codecs=opus）
 */
export function isAllowedAudioMime(mimetype: string): boolean {
  const base = mimetype.split(';')[0]?.trim().toLowerCase() ?? '';
  return ALLOWED_AUDIO_MIME_TYPES.has(base);
}

/**
 * 解析查询参数中的断线续传序号
 * @param raw 原始查询值
 * @returns 合法序号，缺失或非法时返回 0
 */
function parseLastSeq(raw: unknown): number {
  if (typeof raw !== 'string') {
    return MIN_RESUME_SEQ;
  }
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > MIN_RESUME_SEQ ? parsed : MIN_RESUME_SEQ;
}

/**
 * 语音转文字：接收 multipart/form-data 中的 audio 字段
 * @param req Express 请求对象，音频由 multer 解析到 req.file
 * @param res Express 响应对象
 */
export async function handleTranscribe(req: Request, res: Response): Promise<void> {
  const file = req.file;
  if (file === undefined) {
    res.status(400).json({ code: ErrorCodeEnum.INVALID_AUDIO, message: '缺少 audio 音频文件字段' });
    return;
  }
  if (!isAllowedAudioMime(file.mimetype)) {
    res.status(400).json({ code: ErrorCodeEnum.INVALID_AUDIO, message: `不支持的音频类型: ${file.mimetype}` });
    return;
  }

  // 为本次请求生成唯一 id，贯穿 audio_log → asr_result
  const requestId = randomUUID();
  const originalName = file.originalname === '' ? 'audio.wav' : file.originalname;

  // 先插录音元数据（此时还没识别，失败也保留上传记录便于排查）
  let audioLogId: number | undefined;
  try {
    audioLogId = insertAudioLog({
      requestId,
      filename: originalName,
      mimetype: file.mimetype,
      sizeBytes: file.size
    });
  } catch (err) {
    logger.WARN(`audio_log 写入失败（不影响主流程）: ${err instanceof Error ? err.message : err}`);
  }

  try {
    // 手机端 MediaRecorder 可能生成 webm/ogg → 统一转成 Whisper 原生能吃的 WAV 16kHz mono
    // ffmpeg 不可用时自动降级（原样返回），不阻断主流程
    const converted = await convertAudioTo16kWav(file.buffer, file.mimetype, originalName);
    if (converted.converted) {
      logger.INFO(`音频已转换: ${file.mimetype}/${originalName} → ${converted.mimetype}/${converted.filename}`);
    }

    const result = await transcribeAudio({
      buffer: converted.buffer,
      mimetype: converted.mimetype,
      filename: converted.filename
    });
    // 成功：写 asr_result（status=success）
    try {
      insertAsrResult({
        requestId,
        audioLogId,
        provider: result.provider,
        text: result.text,
        durationMs: result.durationMs,
        status: 'success'
      });
    } catch (err) {
      logger.WARN(`asr_result(success) 写入失败: ${err instanceof Error ? err.message : err}`);
    }
    res.json({ code: 0, message: 'success', data: result });
  } catch (error) {
    // 失败也写 asr_result（status=failed + errorMessage），便于后续统计故障率
    try {
      insertAsrResult({
        requestId,
        audioLogId,
        provider: config.asr.provider,
        status: 'failed',
        errorMessage: error instanceof Error ? error.message : '未知错误'
      });
    } catch (err) {
      logger.WARN(`asr_result(failed) 写入失败: ${err instanceof Error ? err.message : err}`);
    }
    logger.ERROR(`语音识别失败: ${error instanceof Error ? error.message : error}`);
    res.status(500).json({
      code: ErrorCodeEnum.ASR_FAILED,
      message: error instanceof Error ? error.message : '语音识别失败'
    });
  }
}

/**
 * 文字转语音：SSE 流式输出音频分片
 * @param req Express 请求对象，文本通过查询参数 text 传入（EventSource 仅支持 GET，无法携带请求体）
 * @param res Express 响应对象
 */
export async function handleTtsStream(req: Request, res: Response): Promise<void> {
  const text = typeof req.query.text === 'string' ? req.query.text.trim() : '';
  if (text === '') {
    res.status(400).json({ code: ErrorCodeEnum.INVALID_PARAM, message: 'text 参数不能为空' });
    return;
  }
  if (text.length > MAX_TTS_TEXT_LENGTH) {
    res.status(400).json({
      code: ErrorCodeEnum.INVALID_PARAM,
      message: `text 长度不能超过 ${MAX_TTS_TEXT_LENGTH} 个字符`
    });
    return;
  }

  const lastSeq = parseLastSeq(req.query.lastSeq);
  const streamId = randomUUID();

  initSseStream(res);
  const stopHeartbeat = startSseHeartbeat(res);

  let stream: TtsStream | null = null;
  let isClientClosed = false;
  // 监听 res 而非 req：Express 4 / Node 16+ 下 req 的 close 会在请求体读取完成时提前触发，
  // 导致流式合成刚起步就被判定为「客户端断开」；res 的 close 才代表连接真正断开。
  res.on('close', () => {
    // 客户端断开（刷新页面、切换提问）时立即终止合成，避免白白消耗资源
    isClientClosed = true;
    stream?.dispose();
  });

  try {
    stream = await createTtsStream(text);
    if (isClientClosed) {
      stream.dispose();
      return;
    }
    sendSseEvent(res, SseEventEnum.META, { streamId, text, ...stream.meta });

    let seq = 0;
    for await (const chunk of stream.chunks) {
      if (isClientClosed) {
        break;
      }
      seq += 1;
      // 断线续传：跳过客户端已收到的分片
      if (seq <= lastSeq) {
        continue;
      }
      sendSseEvent(res, SseEventEnum.AUDIO, { seq, chunk: chunk.toString('base64'), byteLength: chunk.length }, seq);
    }
    if (!isClientClosed) {
      sendSseEvent(res, SseEventEnum.DONE, { streamId, totalChunks: seq, provider: stream.meta.provider });
    }
  } catch (error) {
    // 客户端主动断开（刷新页面、切换提问）造成的终止不算异常，避免日志噪音
    if (isClientClosed) {
      return;
    }
    console.error('[tts] 语音合成失败: %s', error);
    sendSseEvent(res, SseEventEnum.ERROR, {
      code: ErrorCodeEnum.TTS_FAILED,
      message: error instanceof Error ? error.message : '语音合成失败'
    });
  } finally {
    stopHeartbeat();
    stream?.dispose();
    res.end();
  }
}
