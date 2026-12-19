/**
 * @file 图片上传路由（admin 专属，挂在 /api/v1/admin/upload）
 * @author 第八组（成员C）
 * @date 2026-11-05
 * @description CMS 内容图片上传：multer diskStorage 存到 backend/uploads/，
 *              返回 { url } 供前端直接填入 image_url 字段。
 *              静态访问由 app.ts 的 express.static 提供（/uploads/xxx.jpg）。
 */
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Router, type Request, type Response } from 'express';
import multer from 'multer';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { HttpError } from '../utils/httpError.js';
import { ErrorCodeEnum } from '../constants/errorCodes.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const BACKEND_ROOT = path.resolve(__dirname, '../..');
export const UPLOAD_DIR = path.resolve(BACKEND_ROOT, 'uploads');

// 启动时确保目录存在
if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

const ALLOWED_MIME = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif'
]);
const MAX_SIZE = 5 * 1024 * 1024; // 5MB

/**
 * 扩展名由 MIME 推导，不信任 originalname
 * 否则攻击者可用 image/png 的 MIME 搭配 .html 文件名，落盘后被静态托管当页面执行
 */
const EXT_BY_MIME: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif'
};

/**
 * 文件头魔数校验：MIME 是客户端声明的，可伪造，必须读前 12 字节确认真实类型
 * @param filePath 落盘后的绝对路径
 */
function isRealImage(filePath: string): boolean {
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(12);
    const read = fs.readSync(fd, buf, 0, 12, 0);
    if (read < 4) return false;
    // JPEG: FF D8 FF
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return true;
    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return true;
    // GIF: "GIF8"
    if (buf.subarray(0, 4).toString('latin1') === 'GIF8') return true;
    // WEBP: "RIFF" .... "WEBP"
    if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') {
      return true;
    }
    return false;
  } finally {
    fs.closeSync(fd);
  }
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => {
    const rand = crypto.randomBytes(8).toString('hex');
    cb(null, `${Date.now()}-${rand}${EXT_BY_MIME[file.mimetype] ?? '.jpg'}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: MAX_SIZE },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_MIME.has(file.mimetype)) {
      cb(new HttpError(400, ErrorCodeEnum.INVALID_PARAM, `不支持的图片类型: ${file.mimetype}`));
      return;
    }
    cb(null, true);
  }
});

const router = Router();
router.use(requireAuth, requireRole('admin'));

/** POST / - 上传图片，字段名 image，返回 { url } */
router.post('/', upload.single('image'), (req: Request, res: Response) => {
  if (!req.file) {
    throw new HttpError(400, ErrorCodeEnum.INVALID_PARAM, '未收到图片文件（字段名应为 image）');
  }
  // 二次校验真实文件类型，不匹配则删除已落盘文件，防止伪造 MIME 上传非图片内容
  if (!isRealImage(req.file.path)) {
    fs.unlinkSync(req.file.path);
    throw new HttpError(400, ErrorCodeEnum.INVALID_PARAM, '文件内容不是有效图片（文件头校验失败）');
  }
  // 返回相对 URL，前端拼接 baseURL 即可访问
  res.status(201).json({
    code: 0,
    message: 'ok',
    data: {
      url: `/uploads/${req.file.filename}`,
      filename: req.file.filename,
      size: req.file.size
    }
  });
});

export default router;
