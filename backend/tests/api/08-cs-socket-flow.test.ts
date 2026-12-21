/**
 * @file 08 · 在线客服实时收发（Socket.IO /cs）
 * @author 第八组
 * @date 2026-12-17
 * @description
 *   客服链路是 REST + WebSocket 双通道，HTTP 用例测不到消息实时路由。
 *   这里用 socket.io-client 开两个真实连接（游客 + 客服）：
 *     注册身份 → 用户发消息 → 用户端收到自己的回显 → 客服端收到同一条消息
 *     → REST 历史接口能查到这条消息。
 *   验证的是「游客在景区问客服」这条主链路真的能通。
 */
import { describe, it, expect, afterEach } from 'vitest';
import { io, type Socket } from 'socket.io-client';
import { baseUrl, getState } from './client.js';

const sockets: Socket[] = [];

/** 连接 /cs 并完成身份注册（客服必须带管理员 token） */
function connectCs(role: 'user' | 'agent', id: string, nickname: string, token?: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = io(`${baseUrl()}/cs`, { transports: ['websocket'], reconnection: false, timeout: 8000 });
    sockets.push(socket);
    const timer = setTimeout(() => reject(new Error(`${role} 注册超时`)), 10_000);

    socket.on('connect', () => {
      socket.emit('cs:register', { role, userId: id, nickname, token }, (ack: any) => {
        clearTimeout(timer);
        if (ack?.ok) resolve(socket);
        else reject(new Error(`${role} 注册失败: ${JSON.stringify(ack)}`));
      });
    });
    socket.on('connect_error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

/** 管理员客服 socket（带管理员 token） */
function connectAgent(): Promise<Socket> {
  return connectCs('agent', 'admin', '接口测试客服', getState().admin.token);
}

/** 等待某个事件，返回其载荷 */
function once<T = any>(socket: Socket, event: string, filter: (payload: T) => boolean = () => true): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`等待事件 ${event} 超时`));
    }, 8000);
    const handler = (payload: T) => {
      if (!filter(payload)) return;
      clearTimeout(timer);
      socket.off(event, handler);
      resolve(payload);
    };
    socket.on(event, handler);
  });
}

afterEach(() => {
  while (sockets.length) sockets.pop()?.disconnect();
});

describe('客服实时消息', () => {
  it('匿名 socket 注册客服被拒绝（不能靠 role=agent 冒充）', async () => {
    const socket = io(`${baseUrl()}/cs`, { transports: ['websocket'], reconnection: false, timeout: 8000 });
    sockets.push(socket);
    await new Promise<void>((resolve) => socket.on('connect', () => resolve()));

    const ack = await new Promise<any>((resolve) => {
      socket.emit('cs:register', { role: 'agent', userId: 'fake-admin', nickname: '冒充客服' }, resolve);
    });
    expect(ack?.ok).toBe(false);
  });

  it('用户发消息：自己收到回显，客服实时收到同一条，历史接口可查', async () => {
    const { userA, admin } = getState();
    const userSocket = await connectCs('user', String(userA.userId), '接口测试游客');
    const agentSocket = await connectAgent();

    const content = `我在苏堤捡到一张校园卡-${Date.now()}`;
    const userEcho = once(userSocket, 'cs:new_message', (m: any) => m.content === content);
    const agentReceive = once(agentSocket, 'cs:new_message', (m: any) => m.content === content);

    userSocket.emit('cs:user:send', { content });

    const [echo, received] = await Promise.all([userEcho, agentReceive]);
    expect(echo.role).toBe('user');
    expect(echo.senderId).toBe(String(userA.userId));
    expect(received.content).toBe(content);
    expect(received.conversationId).toBe(echo.conversationId);

    // 消息应持久化，REST 历史接口能查到（刷新页面不丢对话）
    const history = await fetch(`${baseUrl()}/api/v1/cs/history/${userA.userId}`, {
      headers: { Authorization: `Bearer ${admin.token}` },
    });
    const json: any = await history.json();
    expect(json.data.some((m: any) => m.content === content)).toBe(true);
  });

  it('客服发消息，用户端能实时收到', async () => {
    const { userA } = getState();
    const userSocket = await connectCs('user', String(userA.userId), '接口测试游客');
    const agentSocket = await connectAgent();

    const reply = `已收到，请到游客中心领取-${Date.now()}`;
    const userReceive = once(userSocket, 'cs:new_message', (m: any) => m.content === reply);
    agentSocket.emit('cs:agent:send', { content: reply, targetId: String(userA.userId) });

    const msg = await userReceive;
    expect(msg.role).toBe('agent');
    expect(msg.content).toBe(reply);
  });

  it('在线用户列表包含刚上线的用户', async () => {
    const { userA, admin } = getState();
    await connectCs('user', String(userA.userId), '接口测试游客');

    // 上线通知是推给 agents 房间的，这里直接查 REST 更稳定
    const res = await fetch(`${baseUrl()}/api/v1/cs/users`, {
      headers: { Authorization: `Bearer ${admin.token}` },
    });
    const json: any = await res.json();
    expect(json.data.some((u: any) => String(u.id) === String(userA.userId))).toBe(true);
  });

  it('超长消息（>1000 字）被拒绝，不会落库', async () => {
    const { userA } = getState();
    const userSocket = await connectCs('user', String(userA.userId), '接口测试游客');

    const ack = await new Promise<any>((resolve) => {
      userSocket.emit('cs:user:send', { content: '刷'.repeat(1001) }, resolve);
    });
    expect(ack?.ok).toBe(false);
    expect(String(ack?.error)).toContain('1000');
  });

  it('未注册就发消息 → 服务端回 cs:error，而不是静默丢包', async () => {
    const socket = io(`${baseUrl()}/cs`, { transports: ['websocket'], reconnection: false, timeout: 8000 });
    sockets.push(socket);
    await new Promise<void>((resolve) => socket.on('connect', () => resolve()));

    const errorEvent = once(socket, 'cs:error');
    socket.emit('cs:user:send', { content: '未注册直接发' });
    const err = await errorEvent;
    expect(String(err.message)).toContain('注册');
  });
});
