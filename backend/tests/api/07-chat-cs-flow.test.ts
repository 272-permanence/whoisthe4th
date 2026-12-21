/**
 * @file 07 · AI 导览对话（SSE 流式）+ 在线客服 REST
 * @author 第八组
 * @date 2026-12-17
 * @description
 *   AI 导览是项目的招牌功能，链路上有三段容易断的地方：
 *     1. POST /chat/stream 的 SSE 事件格式（前端靠 event: token / done 逐字播放）
 *     2. 会话落库（多轮对话要能接着上文）
 *     3. 客服 REST 接口能拉到在线用户与会话历史
 *   测试环境把 DASHSCOPE_API_KEY 置空，走后端内置 mock 流式回复，
 *   因此断言稳定、不花外部额度，同时事件格式与真实 LLM 完全一致。
 */
import { describe, it, expect } from 'vitest';
import { getState, baseUrl, api } from './client.js';

/** 发一次 SSE 请求，收集完整响应文本（chat/stream 已加 requireAuth，默认带测试用户 token） */
async function chatStream(
  payload: Record<string, unknown>,
  token: string | null = getState().userA.token
): Promise<{ status: number; text: string; contentType: string }> {
  const res = await fetch(`${baseUrl()}/api/v1/chat/stream`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(payload),
  });
  const text = await res.text();
  return { status: res.status, text, contentType: res.headers.get('content-type') ?? '' };
}

/** 从 SSE 文本里取出所有事件名 */
function sseEvents(text: string): string[] {
  return Array.from(text.matchAll(/^event:\s*(\S+)/gm)).map((m) => m[1]);
}

describe('AI 导览 SSE 流式对话', () => {
  it('单轮提问返回 SSE 流：有 token 事件，最后以 done 收尾', async () => {
    const { status, text, contentType } = await chatStream({ message: '西湖有哪些值得一去的景点？' });
    expect(status).toBe(200);
    expect(contentType).toContain('text/event-stream');

    const events = sseEvents(text);
    expect(events.length).toBeGreaterThan(0);
    expect(events).toContain('token');
    expect(events).toContain('done');
    expect(events[events.length - 1]).toBe('done');

    // 回复内容应当和问题相关（mock 模板会把问题原文带进首句）
    expect(text).toContain('西湖');
  });

  it('done 事件里返回 sessionId，前端可据此续聊', async () => {
    const { text } = await chatStream({ message: '断桥为什么叫断桥？' });
    const doneLine = text.split('\n').filter((l) => l.includes('"sessionId"')).pop() ?? '';
    expect(doneLine).not.toBe('');
    const payload = JSON.parse(doneLine.replace(/^data:\s*/, '')) as { sessionId?: string };
    expect(typeof payload.sessionId).toBe('string');
    expect(payload.sessionId!.length).toBeGreaterThan(0);
  });

  it('多轮对话能带着 sessionId 继续提问', async () => {
    const first = await chatStream({ message: '推荐一条半日游路线' });
    const doneLine = first.text.split('\n').filter((l) => l.includes('"sessionId"')).pop() ?? '';
    const sessionId = JSON.parse(doneLine.replace(/^data:\s*/, '')).sessionId as string;

    const second = await chatStream({
      messages: [
        { role: 'user', content: '推荐一条半日游路线' },
        { role: 'assistant', content: '可以走断桥到白堤。' },
        { role: 'user', content: '那午饭吃什么？' },
      ],
      sessionId,
    });
    expect(second.status).toBe(200);
    expect(sseEvents(second.text)).toContain('done');
    expect(second.text).toContain('午饭');
  });

  it('既没有 message 也没有 messages → 400', async () => {
    const res = await chatStream({});
    expect(res.status).toBe(400);
  });

  it('无 token → 401', async () => {
    const res = await chatStream({ message: '西湖有哪些景点？' }, null);
    expect(res.status).toBe(401);
  });

  it('messages 超过 20 条 → 400', async () => {
    const messages = Array.from({ length: 100 }, () => ({ role: 'user', content: '你好' }));
    const res = await chatStream({ messages });
    expect(res.status).toBe(400);
  });
});

describe('在线客服 REST（仅管理员可读）', () => {
  it('无 token 一律 401，匿名拿不到在线列表与会话记录', async () => {
    const paths = ['/api/v1/cs/users', '/api/v1/cs/conversations', '/api/v1/cs/history/u1'];
    for (const path of paths) {
      const res = await api(path);
      expect(res.status, `未登录访问 ${path}`).toBe(401);
    }
  });

  it('普通用户 token → 403（已登录也不能读别人的会话）', async () => {
    const { userA } = getState();
    const res = await api('/api/v1/cs/history/u1', { token: userA.token });
    expect(res.status).toBe(403);
  });

  it('管理员 token：在线用户列表可读，返回数组', async () => {
    const { admin } = getState();
    const res = await api('/api/v1/cs/users', { token: admin.token });
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.data)).toBe(true);
  });

  it('管理员 token：会话历史按 userId 返回数组（无记录时为空数组，不 500）', async () => {
    const { userA, admin } = getState();
    const res = await api(`/api/v1/cs/history/${userA.userId}`, { token: admin.token });
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.data)).toBe(true);
  });

  it('管理员 token：历史会话列表可读（客服工作台首屏数据）', async () => {
    const { admin } = getState();
    const res = await api('/api/v1/cs/conversations', { token: admin.token });
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.data)).toBe(true);
  });
});

describe('语音链路接口契约（mock 提供方）', () => {
  it('ASR 无 token → 401（匿名不能刷识别额度）', async () => {
    const res = await fetch(`${baseUrl()}/api/v1/asr-tts/asr`, { method: 'POST', body: new FormData() });
    expect(res.status).toBe(401);
  });

  it('ASR 已登录但不带文件 → 400（前端应先录音再上传）', async () => {
    const { admin } = getState();
    const res = await fetch(`${baseUrl()}/api/v1/asr-tts/asr`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${admin.token}` },
      body: new FormData(),
    });
    expect(res.status).toBe(400);
  });

  it('TTS 无 token → 401', async () => {
    const res = await fetch(`${baseUrl()}/api/v1/tts/stream?text=你好`);
    expect(res.status).toBe(401);
  });

  it('TTS 已登录但缺 text → 400', async () => {
    const { admin } = getState();
    const res = await fetch(`${baseUrl()}/api/v1/tts/stream`, {
      headers: { Authorization: `Bearer ${admin.token}` },
    });
    expect(res.status).toBe(400);
  });

  it('TTS 支持 ?token= 传登录态（EventSource 带不了请求头）', async () => {
    const { admin } = getState();
    const res = await fetch(`${baseUrl()}/api/v1/tts/stream?token=${encodeURIComponent(admin.token)}`);
    // 鉴权通过后才会走到「text 不能为空」的 400，说明 token 查询参数生效
    expect(res.status).toBe(400);
  });
});
