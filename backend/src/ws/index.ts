/**
 * @file 客服聊天 Socket.IO 事件处理入口
 * @author 第八组
 * @date 2026-11-17
 * @description 挂载到现有 Express HTTP server，处理用户注册/消息收发/客服上线等事件。
 *              客户端连接 namespace: /cs
 */
import { Server, type Socket } from 'socket.io';
import type { Server as HttpServer } from 'http';
import { createLogger } from '../common/logger.js';
import { config } from '../config.js';
import {
  ClientEvents,
  ServerEvents,
  type OnlineUser,
  type ChatMessage,
  type Agent,
} from './types.js';
import {
  addOnlineUser,
  removeOnlineUser,
  getOnlineUser,
  getOnlineUserBySocket,
  getAllOnlineUsers,
  addAgent,
  removeAgent,
  getAgent,
  getAgentBySocket,
  getAllAgents,
  agentServeUser,
  agentReleaseUser,
  addMessage,
  getMessages,
  genMsgId,
  getConversationId,
  getUnreadCount,
  clearUnread,
} from './store.js';
import { loadCsHistory, saveCsMessage } from './db.js';

const log = createLogger('cs-socket');

/** 客服 namespace */
let io: Server | null = null;

/**
 * 初始化 Socket.IO 并挂载到 HTTP server
 * @param httpServer Express 启动时的 http.Server 实例
 */
export function initCsSocket(httpServer: HttpServer): void {
  io = new Server(httpServer, {
    cors: {
      origin: config.frontendUrl,
      credentials: true,
    },
    // 保持连接配置（和现有 SSE 心跳呼应）
    pingInterval: 20000,
    pingTimeout: 20000,
    connectTimeout: 10000,
  });

  // 客服聊天专属 namespace：/cs
  const nsp = io.of('/cs');

  nsp.on('connection', (socket: Socket) => {
    log.INFO(`[WS] 新连接 socketId=${socket.id}`);

    // ========== 用户/客服注册 ==========
    // 客户端连接后必须先 send cs:register，服务端确认身份后才开始路由消息
    socket.on(ClientEvents.REGISTER, (payload: RegisterPayload, ack?: (...args: unknown[]) => void) => {
      handleRegister(socket, payload, ack);
    });

    // ========== 用户发消息 ==========
    socket.on(ClientEvents.USER_SEND, (payload: SendPayload) => {
      handleUserSend(socket, payload);
    });

    // ========== 客服发消息 ==========
    socket.on(ClientEvents.AGENT_SEND, (payload: SendPayload) => {
      handleAgentSend(socket, payload);
    });

    // ========== 客服接入用户 ==========
    socket.on(ClientEvents.AGENT_JOIN, (payload: AgentJoinPayload, ack?: (...args: unknown[]) => void) => {
      void handleAgentJoin(socket, payload, ack);
    });

    // ========== 客服完成服务 ==========
    socket.on(ClientEvents.AGENT_LEAVE, (payload: AgentLeavePayload) => {
      handleAgentLeave(socket, payload);
    });

    // ========== 断开连接 ==========
    socket.on('disconnect', (reason) => {
      handleDisconnect(socket, reason);
    });

    socket.on('connect_error', (err) => {
      log.ERROR(`[WS] 连接错误: ${err.message}`);
    });
  });

  log.INFO('[WS] 客服聊天 Socket.IO 已挂载到 namespace /cs');
}

// ========== 事件载荷类型 ==========

interface RegisterPayload {
  /** 'user' | 'agent' */
  role: 'user' | 'agent';
  /** 昵称（用户可填，客服必填） */
  nickname?: string;
  /** 登录用户的 userId（可选） */
  userId?: string;
  /** 登录态 token（可选，用于校验客服身份） */
  token?: string;
}

interface RegisterAck {
  ok: boolean;
  user?: { id: string; nickname: string; role: 'user' | 'agent' };
  error?: string;
}

interface SendPayload {
  /** 消息内容 */
  content: string;
  /** 接收方：user 发时传 agentId（可选，MVP 默认发给当前服务的客服）；agent 发时必填 userId */
  targetId?: string;
}

interface AgentJoinPayload {
  /** 要接入的 userId */
  userId: string;
}

interface AgentLeavePayload {
  /** 要离开的 userId（可选，不传则释放当前服务） */
  userId?: string;
}

// ========== 事件处理函数 ==========

/** 注册身份 */
function handleRegister(socket: Socket, payload: RegisterPayload, ack?: (res: RegisterAck) => void): void {
  const { role, nickname = '访客', userId, token } = payload;

  if (role === 'agent') {
    // ---------- 客服注册 ----------
    // MVP：暂不严格校验 token（由前端路由守卫保证只有 admin 角色能进客服工作台）
    // 正式环境应校验 JWT 的 role === 'admin'
    const agentId = userId ?? `agent-${socket.id.slice(0, 6)}`;
    const agent: Agent = {
      id: agentId,
      nickname: nickname || `客服-${agentId.slice(0, 4)}`,
      socketId: socket.id,
      servingUserId: null,
    };
    addAgent(agent);
    socket.data.role = 'agent';
    socket.data.agentId = agentId;
    socket.data.agentNickname = agent.nickname;

    // 客服加入全局房间（接收用户上线/列表通知）
    socket.join('agents');

    log.INFO(`[WS] 客服上线 id=${agentId} nickname=${agent.nickname}`);

    // 推给客服：当前在线用户列表
    socket.emit(ServerEvents.USER_LIST, getAllOnlineUsers());

    ack?.({ ok: true, user: { id: agentId, nickname: agent.nickname, role: 'agent' } });
  } else {
    // ---------- 用户注册 ----------
    // 匿名用户用 socket.id 生成临时 ID，登录用户用 userId
    const finalUserId = userId ?? `anon-${socket.id.slice(0, 8)}`;
    const user: OnlineUser = {
      id: finalUserId,
      nickname: nickname || (userId ? `用户-${userId.slice(-4)}` : `访客-${socket.id.slice(0, 4)}`),
      isLoggedIn: !!userId,
      socketId: socket.id,
      connectedAt: Date.now(),
    };
    addOnlineUser(user);
    socket.data.role = 'user';
    socket.data.userId = finalUserId;

    // 每个用户一个专属房间，客服发消息时直接推到这个房间
    socket.join(`user-${finalUserId}`);

    log.INFO(`[WS] 用户上线 id=${finalUserId} nickname=${user.nickname}`);

    // 广播给所有在线客服：有新用户上线
    socket.to('agents').emit(ServerEvents.USER_ONLINE, user);

    // 同时刷新所有客服的在线用户列表
    socket.to('agents').emit(ServerEvents.USER_LIST, getAllOnlineUsers());

    // 回复用户：注册成功
    ack?.({ ok: true, user: { id: finalUserId, nickname: user.nickname, role: 'user' } });

    // 已登录用户再次进入：回放历史消息，重新登录后仍能看到之前的对话
    if (userId) {
      void replayHistoryToUser(socket, finalUserId);
    }
  }
}

/** 用户发消息 → 推给服务该用户的客服 */
function handleUserSend(socket: Socket, payload: SendPayload): void {
  const userId = socket.data.userId as string | undefined;
  if (!userId) {
    socket.emit(ServerEvents.ERROR, { message: '未注册，请先 cs:register' });
    return;
  }

  const user = getOnlineUser(userId);
  if (!user) return;

  const content = payload.content?.trim();
  if (!content) return;

  const conversationId = getConversationId(userId);
  const msg: ChatMessage = {
    id: genMsgId(),
    role: 'user',
    senderId: userId,
    senderName: user.nickname,
    content,
    timestamp: Date.now(),
    conversationId,
  };
  addMessage(conversationId, msg);
  persistConversationMessage(msg, userId, user.nickname);

  // 回显给发送者自己（用户发完立刻能看到自己的消息）
  socket.emit(ServerEvents.NEW_MESSAGE, msg);

  // 会话共享：已接入该会话的管理员实时收到完整消息
  // 同时广播给 agents 房间：未点开该用户的管理员也能收到，前端按 conversationId 过滤，
  // 避免把别的会话内容混进当前对话，只用于提示「有新消息」
  const convId = convRoom(userId);
  const hasWatcher = (socket.nsp.adapter.rooms.get(convId)?.size ?? 0) > 0;
  socket.nsp.to(convId).to('agents').emit(ServerEvents.NEW_MESSAGE, msg);

  // 已经有管理员在看这个会话，视为已读，避免左侧列表长期挂红点
  if (hasWatcher) {
    clearUnread(conversationId);
  }

  // 刷新所有管理员的在线用户列表（未读数、服务中状态实时同步）
  socket.nsp.to('agents').emit(ServerEvents.USER_LIST, getAllOnlineUserList());

  log.INFO(`[WS] 用户 ${userId} 发消息 (${content.length}字) → 广播给全部在线管理员`);
}

/** 客服发消息 → 推给对应用户 */
function handleAgentSend(socket: Socket, payload: SendPayload): void {
  const agentId = socket.data.agentId as string | undefined;
  if (!agentId) {
    socket.emit(ServerEvents.ERROR, { message: '未注册为客服，请先 cs:register' });
    return;
  }

  const agent = getAgent(agentId);
  if (!agent) return;

  const targetUserId = payload.targetId ?? agent.servingUserId;
  if (!targetUserId) {
    socket.emit(ServerEvents.ERROR, { message: '未指定目标用户' });
    return;
  }

  const content = payload.content?.trim();
  if (!content) return;

  const conversationId = getConversationId(targetUserId);
  const msg: ChatMessage = {
    id: genMsgId(),
    role: 'agent',
    senderId: agentId,
    senderName: (socket.data.agentNickname as string | undefined) ?? agent.nickname,
    content,
    timestamp: Date.now(),
    conversationId,
  };
  addMessage(conversationId, msg);
  persistConversationMessage(msg, targetUserId, getOnlineUser(targetUserId)?.nickname ?? '用户');

  // 推给目标用户（用户在 user-{userId} 房间）
  socket.nsp.to(`user-${targetUserId}`).emit(ServerEvents.NEW_MESSAGE, msg);

  // 会话共享：其他正在看该用户会话的管理员也实时看到这条回复（发送者本人在房间内，只收到一次）
  socket.nsp.to(convRoom(targetUserId)).emit(ServerEvents.NEW_MESSAGE, msg);

  log.INFO(`[WS] 客服 ${agentId} → 用户 ${targetUserId} (${content.length}字)`);
}

/** 客服接入某个用户（在线用户走实时，离线用户也能打开历史会话） */
async function handleAgentJoin(
  socket: Socket,
  payload: AgentJoinPayload,
  ack?: (res: { ok: boolean; messages?: ChatMessage[]; online?: boolean; error?: string }) => void,
): Promise<void> {
  const agentId = socket.data.agentId as string | undefined;
  if (!agentId) {
    ack?.({ ok: false, error: '未注册为客服' });
    return;
  }

  const { userId } = payload;
  if (!userId) {
    ack?.({ ok: false, error: '缺少 userId' });
    return;
  }

  const user = getOnlineUser(userId);

  // 会话共享：接入 = 加入该用户的会话房间，房间内所有管理员实时同步消息
  const room = convRoom(userId);
  const alreadyWatched = (socket.nsp.adapter.rooms.get(room)?.size ?? 0) > 0;
  socket.join(room);
  if (user) {
    agentServeUser(agentId, userId);
  }

  // 管理员已看到该会话，清掉未读并同步给其他管理员
  clearUnread(getConversationId(userId));
  socket.nsp.to('agents').emit(ServerEvents.USER_LIST, getAllOnlineUserList());

  // 通知用户：客服已接入（只有第一个接入的管理员触发，避免用户收到多条“已接入”）
  if (!alreadyWatched && user) {
    socket.nsp.to(`user-${userId}`).emit(ServerEvents.AGENT_CONNECTED, {
      agentId,
      nickname: getAgent(agentId)?.nickname ?? '客服',
    });
  }

  log.INFO(`[WS] 客服 ${agentId} 接入用户 ${userId}${user ? '' : '（用户已离线，仅回看历史）'}`);

  // 返回该会话历史消息给客服（MySQL 持久化 + 内存未落库部分）
  const history = await loadSessionHistory(userId);
  ack?.({ ok: true, messages: history, online: !!user });
}

/**
 * 会话历史：以 MySQL 为准，叠加内存中尚未落库的消息，按 id 去重后按时间排序
 * @param userId 会话归属用户 ID
 */
async function loadSessionHistory(userId: string): Promise<ChatMessage[]> {
  const conversationId = getConversationId(userId);
  const memoryMessages = getMessages(conversationId);

  let persisted: ChatMessage[] = [];
  try {
    persisted = await loadCsHistory(conversationId);
  } catch (error) {
    log.WARN(`读取会话历史失败 conversationId=${conversationId}: ${String(error)}`);
  }

  if (persisted.length === 0) {
    return [...memoryMessages];
  }

  const merged = new Map<string, ChatMessage>();
  for (const msg of persisted) merged.set(msg.id, msg);
  for (const msg of memoryMessages) merged.set(msg.id, msg);
  return Array.from(merged.values()).sort((a, b) => a.timestamp - b.timestamp);
}

/**
 * 会话消息落库（异步写，失败只告警，不影响实时收发）
 */
function persistConversationMessage(msg: ChatMessage, userId: string, nickname: string): void {
  void saveCsMessage(msg, userId, nickname).catch((error) => {
    log.WARN(`会话消息落库失败 conversationId=${msg.conversationId}: ${String(error)}`);
  });
}

/**
 * 给用户回放历史消息：已登录用户重新进入客服页时恢复之前的对话
 */
async function replayHistoryToUser(socket: Socket, userId: string): Promise<void> {
  const history = await loadSessionHistory(userId);
  for (const msg of history) {
    socket.emit(ServerEvents.NEW_MESSAGE, msg);
  }
}

/** 客服完成服务 */
function handleAgentLeave(socket: Socket, payload: AgentLeavePayload): void {
  const agentId = socket.data.agentId as string | undefined;
  if (!agentId) return;

  const agent = getAgent(agentId);
  if (!agent) return;

  const leaveUserId = payload.userId ?? agent.servingUserId;
  if (leaveUserId) {
    const room = convRoom(leaveUserId);
    socket.leave(room);
    agentReleaseUser(agentId);
    // 只有最后一位管理员离开该会话时，才通知用户客服已离开
    if ((socket.nsp.adapter.rooms.get(room)?.size ?? 0) === 0) {
      socket.nsp.to(`user-${leaveUserId}`).emit(ServerEvents.AGENT_DISCONNECTED, { agentId });
    }
    // 同步「服务中」状态给所有管理员
    socket.nsp.to('agents').emit(ServerEvents.USER_LIST, getAllOnlineUserList());
    log.INFO(`[WS] 客服 ${agentId} 离开用户 ${leaveUserId}`);
  }
}

/** 断开连接 */
function handleDisconnect(socket: Socket, reason: string): void {
  log.INFO(`[WS] 断开 socketId=${socket.id} reason=${reason}`);

  const role = socket.data.role as 'user' | 'agent' | undefined;

  if (role === 'agent') {
    const agentId = socket.data.agentId as string;
    const agent = getAgent(agentId);
    const servingUserId = agent?.servingUserId;
    removeAgent(agentId);

    // 只有最后一位管理员离开该会话时，才通知用户客服已离开
    if (servingUserId) {
      const room = convRoom(servingUserId);
      if ((socket.nsp.adapter.rooms.get(room)?.size ?? 0) === 0) {
        socket.nsp.to(`user-${servingUserId}`).emit(ServerEvents.AGENT_DISCONNECTED, { agentId });
      }
    }
    // 管理员掉线后，其余管理员的工作台需要刷新「服务中」状态
    socket.nsp.to('agents').emit(ServerEvents.USER_LIST, getAllOnlineUserList());
  } else if (role === 'user') {
    const userId = socket.data.userId as string;
    removeOnlineUser(userId);

    // 广播给所有客服
    socket.to('agents').emit(ServerEvents.USER_OFFLINE, { userId });
    socket.to('agents').emit(ServerEvents.USER_LIST, getAllOnlineUsers());
  }
}

// ========== 公共工具：发送消息辅助 ==========

/** 用户会话房间名：所有接入了该会话的管理员都在这个房间里（会话共享） */
function convRoom(userId: string): string {
  return `conv-${userId}`;
}

/**
 * 给某个用户推消息（可用于系统通知等非 Socket 触发场景）
 */
export function pushToUser(userId: string, event: string, data: unknown): void {
  if (!io) return;
  const nsp = io.of('/cs');
  nsp.to(`user-${userId}`).emit(event, data);
}

/**
 * 给所有客服推消息
 */
export function pushToAgents(event: string, data: unknown): void {
  if (!io) return;
  const nsp = io.of('/cs');
  nsp.to('agents').emit(event, data);
}

/**
 * 公共 HTTP 接口获取会话历史（给客服工作台页面刷新时调用）
 */
export function getConversationHistory(userId: string): ChatMessage[] {
  return getMessages(getConversationId(userId));
}

/**
 * 获取所有在线用户（含未读数）—— 供客服工作台列表页 HTTP 接口使用
 */
export interface UserListItem {
  id: string;
  nickname: string;
  isLoggedIn: boolean;
  connectedAt: number;
  unread: number;
  conversationId: string;
  /** 当前服务的客服昵称（如果有） */
  servingAgent: string | null;
}

export function getAllOnlineUserList(): UserListItem[] {
  const agents = getAllAgents();
  return getAllOnlineUsers().map(u => {
    const convId = getConversationId(u.id);
    // 会话共享：一个用户可以同时有多位管理员在看，全部列出
    const servingAgents = agents.filter(a => a.servingUserId === u.id).map(a => a.nickname);
    return {
      id: u.id,
      nickname: u.nickname,
      isLoggedIn: u.isLoggedIn,
      connectedAt: u.connectedAt,
      unread: getUnreadCount(convId), // 用户发来且管理员还没看过的消息数
      conversationId: convId,
      servingAgent: servingAgents.length ? servingAgents.join('、') : null,
    };
  });
}
