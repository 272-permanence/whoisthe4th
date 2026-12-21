/**
 * @file ASR/TTS 路由模块
 * @author 第八组（成员A）
 * @date 2026-10-15
 * @description 语音识别（POST 上传音频）与语音合成（GET SSE 流式输出）接口的路由层。
 *              两个接口均需登录（requireAuth），并按 IP 限流 20 次/分钟；
 *              音频类型白名单前置到 multer，不合规文件直接拒收，不会先进内存。
 */
import { Router } from 'express';
import multer from 'multer';
import { config } from '../config.js';
import { handleTranscribe, isAllowedAudioMime } from '../controllers/asrTtsController.js';
import { ErrorCodeEnum } from '../constants/errorCodes.js';
import { HttpError } from '../utils/httpError.js';
import { requireAuth, requireSseAuth } from '../middleware/auth.js';
import { voiceLimiter } from '../middleware/rateLimit.js';

const upload = multer({
  // 音频体积较小，直接放内存，避免落盘带来的清理成本
  storage: multer.memoryStorage(),
  limits: { fileSize: config.uploadMaxBytes, files: 1, fields: 8 },
  // MIME 白名单前置：不合规的文件在解析阶段就拒收，避免 20MB 缓冲先占满内存
  fileFilter: (_req, file, cb) => {
    if (isAllowedAudioMime(file.mimetype)) {
      cb(null, true);
      return;
    }
    cb(new HttpError(400, ErrorCodeEnum.INVALID_AUDIO, `不支持的音频类型: ${file.mimetype}`));
  }
});

const router = Router();

/** 语音转文字：multipart/form-data，音频字段名固定为 audio；先鉴权再解析文件体 */
router.post('/asr', requireAuth, voiceLimiter, upload.single('audio'), handleTranscribe);

/**
 * 旧的 TTS SSE 路径（带多余的 asr-tts 前缀），重定向到新的 /api/v1/tts/stream。
 * 保留一个版本再删 —— 等全组客户端都改完就移掉。
 * 307 重定向不会带上自定义请求头，token 放在查询参数里一起转过去。
 */
router.get('/tts/stream', requireSseAuth, voiceLimiter, (req, res) => {
  const rawText = req.query.text;
  const text = typeof rawText === 'string' ? rawText : '';
  const rawToken = req.query.token;
  const token = typeof rawToken === 'string' ? rawToken : '';
  const target =
    '/api/v1/tts/stream?text=' + encodeURIComponent(text) + (token === '' ? '' : `&token=${encodeURIComponent(token)}`);
  res.redirect(307, target);
});

export default router;
