/**
 * @file 客服聊天 REST 路由（供 HTTP GET 接口使用）
 * @author 第八组
 * @date 2026-11-17
 * @description 客服工作台页面刷新时，通过 REST 拉取初始数据；
 *              实时消息收发仍走 Socket.IO namespace /cs。
 *
 * ============================== 答辩速记（调用链 + 双通道边界） ==============================
 * 挂载：app.ts app.use('/api/v1/cs', csRouter)，与 Socket.IO 共用同一个 HTTP server。
 * 【实时通道（不经过本文件）】
 *   用户端 CustomerService.vue / 管理员端 CsWorkbench.vue
 *     → composables/useCsSocket.ts（socket.io-client）
 *     → namespace /cs → backend/src/ws/index.ts（initCsSocket 挂载）
 *     → 内存路由 ws/store.ts（在线用户/客服/会话）+ 落库 ws/db.ts（cs_message）。
 * 【REST 通道（本文件，全部仅管理员）】
 *   本文件下方 router.use(requireAuth, requireRole('admin'))：未登录 401、非 admin 403。
 *   GET /api/v1/cs/conversations → CsWorkbench 初始会话列表 → ws/db.ts listCsConversations
 *     （MySQL 查 cs_message 最近会话，从库 executeRead）
 *   GET /api/v1/cs/users        → 当前在线用户列表 → ws/index.ts getAllOnlineUserList（内存 ws/store）
 *   GET /api/v1/cs/history/:userId → 某用户与客服的会话历史（内存 ws/index.ts getConversationHistory）
 * 【用户端页面】CustomerService.vue 通过 useCsSocket 自动匿名连接（游客也能咨询）；
 *   管理员端 CsWorkbench.vue 需 admin 登录，以客服身份连接。
 * 【易错点】
 *   - 历史消息的读取接口取的是内存会话（ws/store），不是 cs_message 表；
 *     但消息发送时 ws/index.ts 会调保存函数写入 cs_message（见 ws/db.ts）。
 *   - MySQL 不可用时 ws/db.ts 的建表/落库只告警不抛错，客服退化为纯内存模式。
 *   - 文件作者标注为“第八组”，客服链路按接口归属讲，不要归给 A/B/C。
 */
import { Router, type Request, type Response } from 'express';
import { getAllOnlineUserList, getConversationHistory } from '../ws/index.js';
import { listCsConversations } from '../ws/db.js';
import { createLogger } from '../common/logger.js';
import { requireAuth, requireRole } from '../middleware/auth.js';

const router = Router();
const log = createLogger('cs-rest');

/**
 * 客服工作台全部接口仅管理员可读：
 * 会话列表、在线用户列表、任意用户的聊天记录都属于后台数据，匿名一律 401。
 */
router.use(requireAuth, requireRole('admin'));

/**
 * GET /api/v1/cs/conversations
 * 客服工作台：历史会话列表（含已离线用户，保证重新登录后仍能看到之前的对话）
 */
router.get('/conversations', async (_req: Request, res: Response) => {
  try {
    const list = await listCsConversations();
    res.json({ code: 0, message: 'ok', data: list });
  } catch (error) {
    log.WARN(`读取历史会话列表失败: ${String(error)}`);
    res.json({ code: 0, message: 'ok', data: [] });
  }
});

/**
 * GET /api/v1/cs/users
 * 客服工作台：获取当前在线用户列表（含未读数）
 */
router.get('/users', (_req: Request, res: Response) => {
  const list = getAllOnlineUserList();
  res.json({ code: 0, message: 'ok', data: list });
});

/**
 * GET /api/v1/cs/history/:userId
 * 客服工作台：拉取某用户的完整会话历史
 */
router.get('/history/:userId', (req: Request, res: Response) => {
  const { userId } = req.params;
  if (!userId) {
    res.status(400).json({ code: 4001, message: '缺少 userId 参数', data: null });
    return;
  }
  const history = getConversationHistory(userId);
  log.INFO(`拉取会话历史 userId=${userId} count=${history.length}`);
  res.json({ code: 0, message: 'ok', data: history });
});

export default router;
