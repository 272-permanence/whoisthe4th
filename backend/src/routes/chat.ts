import { Router, Request, Response } from 'express';
import { config } from '../config.js';
import { searchKnowledge, getDocument } from '../services/kbKnowledgeBaseService.js';
import { saveConversation, saveRagSources, newSessionId, ensureSession, loadSessionHistory } from '../services/conversationStore.js';
import { initSseStream, sendSseEvent, startSseHeartbeat, SseEventEnum } from '../common/sse.js';
import { createLogger } from '../common/logger.js';
import { ErrorCodeEnum } from '../common/errorCodes.js';
import { analyzeSentiment } from '../analytics/sentiment.js';
import { executeWrite } from '../analytics/db.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();
const log = createLogger('chat-stream');

/** 请求体限量：防止匿名/循环调用刷爆 DashScope 额度或顶满模型上下文 */
const MAX_MESSAGES = 20;
const MAX_MESSAGE_CHARS = 2000;
const MAX_TOTAL_CHARS = 8000;
/** 单次回答的最大 token 数，显式传给 DashScope */
const DASHSCOPE_MAX_TOKENS = 1200;
/** 允许的消息角色 */
const ALLOWED_ROLES = new Set(['user', 'assistant', 'system']);

/**
 * 校验入参 messages / message 的数量与长度
 * @returns 错误提示文本；null 表示校验通过
 */
function validateChatPayload(rawMessages: unknown, rawMessage: unknown): string | null {
  if (Array.isArray(rawMessages) && rawMessages.length > 0) {
    if (rawMessages.length > MAX_MESSAGES) {
      return `messages 最多允许 ${MAX_MESSAGES} 条`;
    }
    let totalChars = 0;
    for (const item of rawMessages) {
      if (!item || typeof item !== 'object') return 'messages 元素格式错误';
      const { role, content } = item as { role?: unknown; content?: unknown };
      if (typeof role !== 'string' || !ALLOWED_ROLES.has(role)) return 'messages 中存在非法 role';
      if (typeof content !== 'string') return 'messages 中 content 必须为字符串';
      if (content.length > MAX_MESSAGE_CHARS) return `单条消息不能超过 ${MAX_MESSAGE_CHARS} 字`;
      totalChars += content.length;
    }
    if (totalChars > MAX_TOTAL_CHARS) return `消息合计不能超过 ${MAX_TOTAL_CHARS} 字`;
    return null;
  }
  if (typeof rawMessage === 'string' && rawMessage.trim()) {
    if (rawMessage.length > MAX_MESSAGE_CHARS) return `单条消息不能超过 ${MAX_MESSAGE_CHARS} 字`;
    return null;
  }
  return '请提供 message (string) 或 messages (array) 参数';
}

/** RAG 引用来源（前端展示用） */
interface RagSource {
  docName: string;
  snippet: string;
  score?: number;
}

/** 检索知识块 → 拼进 system prompt 的前缀 */
function buildRagContext(hits: Array<{ text: string; documentId: string; score: number }>): string {
  if (hits.length === 0) return '';
  const passages = hits
    .map((h, i) => `[知识块${i + 1}] ${h.text}`)
    .join('\n\n');
  return `以下是知识库中检索到的相关内容，请**优先基于这些内容**回答用户问题：\n\n${passages}\n\n（回答时请自然融入，不必逐条标注知识块编号）\n\n用户问题：`;
}

/** 从检索结果构建前端可展示的 sources */
function buildSources(hits: Array<{ text: string; documentId: string; score: number }>): RagSource[] {
  return hits.map((h) => {
    const doc = getDocument(h.documentId);
    return {
      docName: doc?.fileName ?? h.documentId,
      snippet: h.text,
      score: h.score,
    };
  });
}

// POST /api/v1/chat/stream  ——  SSE 流式接口
// 入参兼容两种格式：
//   单轮对话: { message: string }
//   多轮对话: { messages: [{ role: 'user'|'assistant', content: string }, ...] }
router.post('/stream', requireAuth, async (req: Request, res: Response) => {
  const { message, messages } = req.body || {};

  // 参数校验（鉴权后还限制条数/单条长度/总长度）
  const payloadError = validateChatPayload(messages, message);
  if (payloadError) {
    res.status(400).json({ error: payloadError, code: ErrorCodeEnum.INVALID_PARAM });
    log.WARN(`参数校验失败: ${payloadError}`);
    return;
  }

  let chatMessages: Array<{ role: string; content: string }>;
  let userQuestion = '';
  if (Array.isArray(messages) && messages.length > 0) {
    // 拷贝一份，避免直接修改请求体（后续会注入 RAG system prompt）
    chatMessages = messages.map((m: { role: string; content: string }) => ({ role: m.role, content: m.content }));
    // 取最后一条用户消息做 RAG 检索
    const lastUser = [...chatMessages].reverse().find(m => m.role === 'user');
    userQuestion = lastUser?.content ?? '';
  } else {
    userQuestion = message;
    chatMessages = [
      { role: 'system', content: '你是一个专业的景区导览AI助手，能够生动地介绍景区历史、文化和亮点。请用中文回答。' },
      { role: 'user', content: message },
    ];
  }

  // ========== RAG 语义检索 ==========
  let ragSources: RagSource[] = [];
  try {
    if (userQuestion) {
      const hits = await searchKnowledge(userQuestion, 5);
      if (hits.length > 0) {
        ragSources = buildSources(hits);
        const ragContext = buildRagContext(hits);
        // 把检索到的知识块注入到 system prompt
        const systemMsg = chatMessages.find(m => m.role === 'system');
        if (systemMsg) {
          systemMsg.content += '\n\n' + ragContext;
        } else {
          chatMessages.unshift({
            role: 'system',
            content: '你是一个专业的景区导览AI助手。\n\n' + ragContext,
          });
        }
        log.INFO(`RAG 检索到 ${hits.length} 个知识块，来源: ${ragSources.map(s => s.docName).join(', ')}`);
      } else {
        log.INFO('RAG 知识库未命中（可能尚未上传文档或向量库为空），直接使用 LLM 回答');
      }
    }
  } catch (err) {
    log.WARN(`RAG 检索失败，降级为纯 LLM 回答: ${err instanceof Error ? err.message : err}`);
  }

  // 设置 SSE 响应头（用队友 common/sse.ts 统一封装）
  // 注意：cors() 中间件已在 app.ts 处理跨域，此处不再手动 setHeader
  initSseStream(res);

  // 心跳保活（队友 common/sse.ts 统一封装，默认 15s）
  const stopHeartbeat = startSseHeartbeat(res);

  try {
    // ========== 会话管理 ==========
    // 会话归属当前登录用户：loading 历史时按 uid 过滤，防止拿到他人 sessionId 越权读取/续聊
    const uid = req.user?.uid ?? null;
    const providedSessionId =
      typeof req.body?.sessionId === 'string' && req.body.sessionId.trim() !== ''
        ? req.body.sessionId.trim()
        : null;
    let sessionId = providedSessionId ?? newSessionId();
    let isNewSession = providedSessionId === null;
    let history: Awaited<ReturnType<typeof loadSessionHistory>> = [];

    if (!isNewSession) {
      history = await loadSessionHistory(sessionId, uid);
      if (history.length === 0) {
        // sessionId 不存在或不属于当前用户：视为新会话，不复用他人 sessionId
        sessionId = newSessionId();
        isNewSession = true;
      }
    }

    // 确保 chat_session 存在（首条消息时自动生成会话标题）
    await ensureSession(
      sessionId,
      uid !== null ? String(uid) : req.body?.userId,
      isNewSession ? (userQuestion.length > 30 ? userQuestion.slice(0, 30) + '...' : userQuestion) : undefined
    );

    // 多轮对话：加载历史作为 LLM 上下文（最多最近 10 条）
    if (!isNewSession && history.length > 0) {
      const recent = history.slice(-10);
      const historyMessages = recent.map(h => ({ role: h.role, content: h.content }));
      // 把历史插到 system 和当前用户消息之间
      const systemMsgs = chatMessages.filter(m => m.role === 'system');
      const nonSystemMsgs = chatMessages.filter(m => m.role !== 'system');
      chatMessages = [...systemMsgs, ...historyMessages, ...nonSystemMsgs];
      log.INFO(`多轮对话: session=${sessionId} 加载历史 ${history.length} 条，取最近 ${recent.length} 条`);
    }

    // ========== LLM 流式生成（API Key 未配置时自动 mock 降级）==========
    const fullAssistantReply = config.dashscope.apiKey && config.dashscope.apiKey !== 'sk-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx'
      ? await streamFromDashScope(chatMessages, res, ragSources, sessionId)
      : await streamMockReply(chatMessages, res, ragSources, sessionId);

    // ========== 持久化到 MySQL ==========
    const ragUsed = ragSources.length > 0;

    // 保存 user 消息
    await saveConversation(sessionId, 'user', userQuestion, false, uid);

    // 保存 assistant 回复（拿到刚生成的完整内容）
    const assistantConvId = await saveConversation(sessionId, 'assistant', fullAssistantReply, ragUsed, uid);

    // 保存 RAG 引用来源
    if (ragUsed) {
      await saveRagSources(assistantConvId, ragSources.map(s => ({
        convId: assistantConvId,
        docName: s.docName,
        snippet: s.snippet,
        score: s.score,
      })));
    }
    log.INFO(`conversation-store 已持久化 session=${sessionId} ragUsed=${ragUsed}`);

    // ========== 大屏埋点：写入 interaction_log + sentiment_data ==========
    // 数字人问答完成后，把这次交互上报到数据看板（不影响主流程，失败仅打日志）
    try {
      if (userQuestion) {
        const { score, label } = analyzeSentiment(userQuestion);
        const logResult = await executeWrite<{ insertId: number }>(
          `INSERT INTO interaction_log (user_id, message, response, scenic_spot)
           VALUES (?, ?, ?, ?)`,
          [sessionId, userQuestion, fullAssistantReply || null, null]
        );
        await executeWrite(
          `INSERT INTO sentiment_data (log_id, score, label, model) VALUES (?, ?, ?, ?)`,
          [logResult.insertId, score, label, 'lexicon-v1']
        );
        log.INFO(`大屏埋点 logId=${logResult.insertId} label=${label}`);
      }
    } catch (err) {
      log.WARN(`大屏埋点写入失败（不影响主流程）: ${err instanceof Error ? err.message : err}`);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    log.ERROR(`SSE ERROR: ${msg}`);
    sendSseEvent(res, SseEventEnum.ERROR, { message: msg, code: ErrorCodeEnum.INTERNAL_ERROR });
    sendSseEvent(res, SseEventEnum.DONE, {});
  } finally {
    stopHeartbeat();
    try { res.end(); } catch { /* 已关闭 */ }
  }
});

/**
 * DashScope API Key 未配置时的 mock 降级：逐 token 输出模板回答，
 * 保持与真实 LLM 相同的 SSE 事件格式，前端无需任何改动即可播放。
 */
async function streamMockReply(
  messages: Array<{ role: string; content: string }>,
  res: Response,
  ragSources: RagSource[] = [],
  sessionId?: string,
): Promise<string> {
  const userMsg = [...messages].reverse().find(m => m.role === 'user')?.content ?? '';
  const mockTemplates = [
    `关于「${userMsg}」，西湖景区有很多值得探索的地方。`,
    '推荐您先游览断桥残雪，这是西湖十景之一，免费开放。',
    '如果您有一整天的时间，可以按断桥 → 白堤 → 平湖秋月 → 孤山 → 西泠桥的顺序游览。',
    '午餐可以考虑楼外楼的西湖醋鱼，是杭州的传统名菜。',
  ];
  const fullText = mockTemplates.join('');

  // 逐字推送 token，模拟流式输出（每 40ms 一个字）
  for (let i = 0; i < fullText.length; i++) {
    sendSseEvent(res, 'token', { content: fullText[i] }, i);
    await new Promise(r => setTimeout(r, 40));
  }
  sendSseEvent(res, SseEventEnum.DONE, { fullContent: fullText, sources: ragSources, sessionId }, fullText.length);
  log.INFO(`chat-mock 返回 mock 回答（${fullText.length} 字），DASHSCOPE_API_KEY 未配置`);
  return fullText;
}

/**
 * 向后端客户端（DashScope）发起流式请求，转发给前端
 * @param messages 对话消息数组
 * @param res Express Response
 * @param ragSources RAG 引用来源
 * @param sessionId 会话 ID（多轮对话用）
 */
async function streamFromDashScope(
  messages: Array<{ role: string; content: string }>,
  res: Response,
  ragSources: RagSource[] = [],
  sessionId?: string,
): Promise<string> {
  const { apiKey, model, baseUrl } = config.dashscope;

  if (!apiKey || apiKey === 'sk-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx') {
    throw new Error('DASHSCOPE_API_KEY 未配置，请在 .env 中设置');
  }

  const upstream = await fetch(baseUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({ model, stream: true, max_tokens: DASHSCOPE_MAX_TOKENS, messages }),
  });

  if (!upstream.ok || !upstream.body) {
    const errText = await upstream.text().catch(() => '');
    throw new Error(`DashScope 请求失败 [${upstream.status}]: ${errText}`);
  }

  // 按 SSE 事件边界解析上游流
  const reader = upstream.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let seq = 0;
  let fullContent = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });

    let idx: number;
    while ((idx = buffer.indexOf('\n\n')) !== -1) {
      const eventStr = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 2);

      if (!eventStr) continue;

      const dataLines = eventStr
        .split('\n')
        .filter(line => line.startsWith('data:'))
        .map(line => line.slice(5).trim());

      for (const line of dataLines) {
        if (line === '[DONE]') continue;

        try {
          const json = JSON.parse(line);
          const delta = json?.choices?.[0]?.delta?.content ?? '';
          if (delta) {
            fullContent += delta;
            sendSseEvent(res, 'token', { content: delta }, seq++);
          }
        } catch {
          // 忽略无法解析的行
        }
      }
    }
  }

  sendSseEvent(res, SseEventEnum.DONE, {
    fullContent,
    sources: ragSources.length > 0 ? ragSources : undefined,
    sessionId,
  });

  return fullContent;
}

export default router;
