/**
 * @file 客服聊天 Socket.IO 客户端 composable
 * @author 第八组
 * @date 2026-11-17
 * @description 封装 socket.io-client，供用户端客服聊天页 + 客服工作台复用。
 *              核心职责：连接管理、身份注册、消息收发、连接状态追踪。
 *
 * ============================== 答辩速记（前后端事件对应） ==============================
 * 连接目标：API_BASE_URL + namespace /cs（socket.io-client io(url + CS_NAMESPACE)）。
 * 事件名常量 EVENTS 必须与后端 backend/src/ws/types.ts 的 ClientEvents/ServerEvents 完全一致：
 *   客户端发 → 后端 ws/index.ts 监听：
 *     cs:register   → handleRegister（用户/客服注册；客服带 token 由后端验 JWT admin）
 *     cs:user:send  → handleUserSend（用户发消息：限长 1000、1 秒最多 5 条、内存+落库）
 *     cs:agent:send → handleAgentSend（客服发消息）
 *     cs:agent:join / cs:agent:leave → 客服接入/结束服务
 *   后端回推 → 客户端 on 监听：
 *     cs:registered / cs:new_message / cs:user_list / cs:user_online / cs:user_offline 等
 * 两个页面共用：
 *   CustomerService.vue（用户端，自动匿名连接，可带登录 userId/token）
 *   CsWorkbench.vue（管理员端，必须 admin 登录，token 传给后端校验身份）
 * 状态：status 反映 connecting/connected/disconnected/error，页面据此展示连接状态。
 * 边界：HTTP 的 /api/v1/cs/* 只给管理员初始拉列表/历史，实时收发全走这里的长连接。
 */
import { ref, readonly } from 'vue';
import { io, type Socket } from 'socket.io-client';
import { API_BASE_URL } from '../constants/apiConstants';

/** 聊天消息结构（和后端 types.ts 保持一致） */
export interface CsMessage {
  id: string;
  role: 'user' | 'agent';
  senderId: string;
  senderName: string;
  content: string;
  timestamp: number;
  conversationId: string;
}

/** 注册成功返回的身份信息 */
export interface CsIdentity {
  id: string;
  nickname: string;
  role: 'user' | 'agent';
}

/** 在线用户（客服工作台视角） */
export interface CsOnlineUser {
  id: string;
  nickname: string;
  isLoggedIn: boolean;
  connectedAt: number;
  conversationId: string;
  /** 用户发来、管理员尚未查看的消息数（>0 时左侧显示红点） */
  unread: number;
  servingAgent: string | null;
}

/** 客服连接状态 */
export type CsConnectionStatus = 'idle' | 'connecting' | 'connected' | 'disconnected' | 'error';

/** Socket.IO namespace */
const CS_NAMESPACE = '/cs';

/** 后端事件名（和后端 ws/types.ts 保持一致） */
const EVENTS = {
  REGISTER: 'cs:register',
  REGISTERED: 'cs:registered',
  USER_SEND: 'cs:user:send',
  AGENT_SEND: 'cs:agent:send',
  AGENT_JOIN: 'cs:agent:join',
  AGENT_LEAVE: 'cs:agent:leave',
  NEW_MESSAGE: 'cs:new_message',
  USER_ONLINE: 'cs:user_online',
  USER_OFFLINE: 'cs:user_offline',
  USER_LIST: 'cs:user_list',
  AGENT_CONNECTED: 'cs:agent_connected',
  AGENT_DISCONNECTED: 'cs:agent_disconnected',
  ERROR: 'cs:error',
} as const;

/** composable 返回值类型 */
export interface UseCsSocketReturn {
  /** 连接状态（只读） */
  status: Readonly<ReturnType<typeof ref<CsConnectionStatus>>>['value'];
  /** 当前身份信息 */
  identity: Readonly<ReturnType<typeof ref<CsIdentity | null>>>['value'];
  /** 当前收到的所有消息（按角色过滤，只保留自己相关的） */
  messages: Readonly<ReturnType<typeof ref<CsMessage[]>>>['value'];
  /** 当前在线用户列表（客服工作台才有数据） */
  onlineUsers: Readonly<ReturnType<typeof ref<CsOnlineUser[]>>>['value'];
  /** 连接并注册身份（客服必须带管理员 token） */
  connect: (role: 'user' | 'agent', opts?: { nickname?: string; userId?: string; token?: string }) => Promise<CsIdentity>;
  /** 断开连接 */
  disconnect: () => void;
  /** 用户发消息 */
  userSend: (content: string) => void;
  /** 客服发消息 */
  agentSend: (targetUserId: string, content: string) => void;
  /** 客服接入用户（返回该用户的历史消息） */
  agentJoin: (userId: string) => Promise<CsMessage[]>;
  /** 客服离开用户 */
  agentLeave: (userId?: string) => void;
  /** 清空本地消息列表（切会话时用） */
  clearMessages: () => void;
}

/** 单例：全局 socket 实例，避免多次 connect */
let _socket: Socket | null = null;

/**
 * 读取登录 token（与 stores/user 的持久化键保持一致）
 * 客服身份要凭管理员 token 才能注册，REST 接口也要带同一个 token
 */
function getAuthToken(): string {
  return localStorage.getItem('whoisthe4th_token') || localStorage.getItem('token') || '';
}

/** 携带登录 token 的请求头（未登录时为空对象） */
function authHeader(): Record<string, string> {
  const token = getAuthToken();
  return token === '' ? {} : { Authorization: `Bearer ${token}` };
}

/**
 * 客服当前正在查看的会话 ID（conversationId）
 * 其他会话的新消息不塞进对话区，只通过左侧列表未读数提示，避免消息串台
 */
let _activeConversationId: string | null = null;

export function useCsSocket() {
  const status = ref<CsConnectionStatus>('idle');
  const identity = ref<CsIdentity | null>(null);
  const messages = ref<CsMessage[]>([]);
  const onlineUsers = ref<CsOnlineUser[]>([]);

  /**
   * 建立 Socket.IO 连接
   */
  function _ensureSocket(): Socket {
    if (_socket && _socket.connected) return _socket;

    status.value = 'connecting';

    _socket = io(API_BASE_URL + CS_NAMESPACE, {
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: 10,
      reconnectionDelay: 1000,
      withCredentials: true,
    });

    _socket.on('connect', () => {
      status.value = 'connected';
    });

    _socket.on('disconnect', (reason) => {
      status.value = reason === 'io client disconnect' ? 'disconnected' : 'error';
    });

    _socket.on('connect_error', () => {
      status.value = 'error';
    });

    // ======== 服务端事件监听 ========
    _socket.on(EVENTS.REGISTERED, () => {
      // ack 回调已经处理，这里可以忽略
    });

    _socket.on(EVENTS.NEW_MESSAGE, (msg: CsMessage) => {
      // 客服视角：服务端会把所有用户的消息推给全部管理员，
      // 这里只接收当前打开会话的消息，其余会话靠左侧未读红点提示
      if (identity.value?.role === 'agent' && _activeConversationId !== msg.conversationId) {
        return;
      }
      messages.value.push(msg);
    });

    _socket.on(EVENTS.USER_ONLINE, (_user: CsOnlineUser) => {
      // 客服视角：有新用户上线
      if (identity.value?.role === 'agent') {
        // 刷新列表
        _refreshUserList();
      }
    });

    _socket.on(EVENTS.USER_OFFLINE, (_data: { userId: string }) => {
      if (identity.value?.role === 'agent') {
        _refreshUserList();
      }
    });

    _socket.on(EVENTS.USER_LIST, (list: CsOnlineUser[]) => {
      onlineUsers.value = list;
    });

    _socket.on(EVENTS.AGENT_CONNECTED, (info: { agentId: string; nickname: string }) => {
      // 用户视角：客服接入提示，用 sys- 前缀标记为系统提示，
      // 页面渲染为居中的淡色小字，而不是聊天气泡
      messages.value.push({
        id: `sys-${Date.now()}-connected`,
        role: 'agent',
        senderId: `sys-${info.agentId}`,
        senderName: info.nickname,
        content: `客服 ${info.nickname} 已接入`,
        timestamp: Date.now(),
        conversationId: '',
      });
    });

    _socket.on(EVENTS.AGENT_DISCONNECTED, () => {
      // 用户视角：客服离开
      messages.value.push({
        id: `sys-${Date.now()}-disconnected`,
        role: 'agent',
        senderId: 'sys-system',
        senderName: '客服',
        content: '客服已离开，请稍候',
        timestamp: Date.now(),
        conversationId: '',
      });
    });

    _socket.on(EVENTS.ERROR, (err: { message: string }) => {
      console.warn('[CS] 服务端错误:', err.message);
    });

    return _socket;
  }

  /**
   * 刷新在线用户列表（客服视角）
   * 走 REST 接口（GET /api/v1/cs/users）比 Socket 事件更稳妥
   */
  async function _refreshUserList(): Promise<void> {
    try {
      const resp = await fetch(`${API_BASE_URL}/api/v1/cs/users`, { headers: authHeader() });
      const json = await resp.json();
      if (json?.code === 0) {
        onlineUsers.value = json.data as CsOnlineUser[];
      }
    } catch {
      // 静默失败（Socket 事件本身也会推送列表，这是兜底）
    }
  }

  /**
   * 连接并注册身份
   */
  function connect(
    role: 'user' | 'agent',
    opts: { nickname?: string; userId?: string; token?: string } = {},
  ): Promise<CsIdentity> {
    return new Promise((resolve, reject) => {
      const sock = _ensureSocket();

      // 如果还没连上，等 connect 事件
      if (!sock.connected) {
        sock.once('connect', () => {
          _doRegister(sock, role, opts, resolve, reject);
        });
      } else {
        _doRegister(sock, role, opts, resolve, reject);
      }
    });
  }

  function _doRegister(
    sock: Socket,
    role: 'user' | 'agent',
    opts: { nickname?: string; userId?: string; token?: string },
    resolve: (id: CsIdentity) => void,
    reject: (err: Error) => void,
  ): void {
    sock.emit(
      EVENTS.REGISTER,
      { role, nickname: opts.nickname, userId: opts.userId, token: opts.token },
      (ack: { ok: boolean; user?: CsIdentity; error?: string }) => {
        if (ack.ok && ack.user) {
          identity.value = ack.user;
          resolve(ack.user);
        } else {
          reject(new Error(ack.error ?? '注册失败'));
        }
      },
    );
  }

  function disconnect(): void {
    _socket?.disconnect();
    _socket = null;
    status.value = 'idle';
    identity.value = null;
    _activeConversationId = null;
  }

  function userSend(content: string): void {
    if (!_socket || !identity.value || identity.value.role !== 'user') return;
    _socket.emit(EVENTS.USER_SEND, { content });
  }

  function agentSend(targetUserId: string, content: string): void {
    if (!_socket || !identity.value || identity.value.role !== 'agent') return;
    _socket.emit(EVENTS.AGENT_SEND, { content, targetId: targetUserId });
  }

  function agentJoin(userId: string): Promise<CsMessage[]> {
    return new Promise((resolve, reject) => {
      if (!_socket) {
        reject(new Error('未连接'));
        return;
      }
      // 先标记当前会话，避免历史消息返回前到达的实时消息被过滤掉
      _activeConversationId = `conv-${userId}`;
      _socket.emit(
        EVENTS.AGENT_JOIN,
        { userId },
        (ack: { ok: boolean; messages?: CsMessage[]; error?: string }) => {
          if (ack.ok) {
            messages.value = ack.messages ?? [];
            resolve(ack.messages ?? []);
          } else {
            reject(new Error(ack.error ?? '接入失败'));
          }
        },
      );
    });
  }

  function agentLeave(userId?: string): void {
    if (!_socket) return;
    // 离开会话后不再接收该会话的实时消息，避免切走后仍往对话区追加
    if (userId === undefined || _activeConversationId === `conv-${userId}`) {
      _activeConversationId = null;
    }
    _socket.emit(EVENTS.AGENT_LEAVE, { userId });
  }

  function clearMessages(): void {
    messages.value = [];
  }

  return {
    status: readonly(status),
    identity: readonly(identity),
    messages: readonly(messages),
    onlineUsers: readonly(onlineUsers),
    connect,
    disconnect,
    userSend,
    agentSend,
    agentJoin,
    agentLeave,
    clearMessages,
  };
}
