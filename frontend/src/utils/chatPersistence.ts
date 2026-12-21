/**
 * @file AI 导览对话记录本地持久化
 * @author 第八组（成员A）
 * @date 2026-12-21
 * @description 数字人导览页（移动端 /interaction、PC 端 /interact）的对话记录与会话 ID
 *              统一存到 localStorage：退出页面 / 刷新浏览器后再进入仍能看到历史对话；
 *              同一个 sessionId 会随每次提问上报后端，后端据此加载历史消息作为多轮对话上下文。
 */
import type { ChatTurn } from '../types/interaction';

/** 会话 ID 存储键（前后端多轮对话上下文靠它串起来） */
const SESSION_KEY = 'guide_chat_session_id';
/** 对话记录存储键 */
const TURNS_KEY = 'guide_chat_turns';
/** 本地最多缓存的对话条数，避免 localStorage 无限增长 */
const MAX_CACHED_TURNS = 100;
/** 流式回答的占位文本，不写入缓存，避免中途退出后刷新看到“…” */
const PLACEHOLDER_TEXT = '…';

/** localStorage 不可用时的内存兜底 */
let memorySessionId = '';
let memoryTurns: ChatTurn[] = [];

/**
 * 读取 localStorage，异常（隐私模式 / 被禁用）时返回 null
 */
function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/**
 * 写入 localStorage，异常时静默失败
 */
function writeStorage(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // localStorage 不可用时只保留内存态
  }
}

/**
 * 删除 localStorage 键，异常时静默失败
 */
function removeStorage(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // 忽略
  }
}

/**
 * 生成一个会话 ID（优先 UUID，老浏览器退回时间戳 + 随机串）
 */
function createSessionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

/**
 * 获取当前会话 ID：没有则生成并落盘，保证同一浏览器始终是同一个会话
 */
export function getChatSessionId(): string {
  if (memorySessionId !== '') return memorySessionId;
  const cached = readStorage(SESSION_KEY);
  memorySessionId = cached !== null && cached !== '' ? cached : createSessionId();
  writeStorage(SESSION_KEY, memorySessionId);
  return memorySessionId;
}

/**
 * 保存后端返回的会话 ID（后端未按前端传入的 ID 建会话时以它为准）
 * @param sessionId 会话唯一标识
 */
export function saveChatSessionId(sessionId: string): void {
  if (sessionId === '') return;
  memorySessionId = sessionId;
  writeStorage(SESSION_KEY, sessionId);
}

/**
 * 重置会话：生成新的会话 ID，让数字人开启一段全新的对话上下文
 * @returns 新的会话 ID
 */
export function resetChatSession(): string {
  memorySessionId = createSessionId();
  writeStorage(SESSION_KEY, memorySessionId);
  return memorySessionId;
}

/**
 * 判断任意值是否为合法的对话消息
 */
function isChatTurn(value: unknown): value is ChatTurn {
  if (typeof value !== 'object' || value === null) return false;
  const turn = value as Partial<ChatTurn>;
  return (
    (turn.role === 'user' || turn.role === 'assistant') &&
    typeof turn.id === 'string' &&
    typeof turn.text === 'string' &&
    typeof turn.createdAt === 'number'
  );
}

/**
 * 读取本地缓存的对话记录
 * @returns 对话消息数组，无缓存或解析失败时返回空数组
 */
export function loadCachedTurns(): ChatTurn[] {
  const raw = readStorage(TURNS_KEY);
  if (raw === null || raw === '') return memoryTurns.slice();
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isChatTurn);
  } catch {
    return [];
  }
}

/**
 * 把对话记录写入本地缓存（过滤空消息与流式占位消息）
 * @param turns 当前对话消息列表
 */
export function saveCachedTurns(turns: ChatTurn[]): void {
  const usable = turns
    .filter(turn => turn.text.trim() !== '' && turn.text !== PLACEHOLDER_TEXT)
    .slice(-MAX_CACHED_TURNS);
  memoryTurns = usable;
  writeStorage(TURNS_KEY, JSON.stringify(usable));
}

/**
 * 清空本地缓存的对话记录
 */
export function clearCachedTurns(): void {
  memoryTurns = [];
  removeStorage(TURNS_KEY);
}
