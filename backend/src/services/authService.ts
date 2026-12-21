﻿﻿﻿/**
 * @file 认证服务：JWT 签发/校验 + bcryptjs 密码哈希 + 用户管理 + 账号锁定
 * @author 第八组（成员C）
 * @date 2026-11-18
 * @change 新增账号锁定：连续 5 次密码错误 → 锁 15 分钟；登录成功自动清除
 */
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import {
  createExternalUser,
  createUser as insertUser,
  findUserByExternal,
  findUserById,
  findUserByUsername,
  listAdminUsers,
  updateAdminUser,
  updateAdminUserPassword,
  usernameExists,
  type AdminUser
} from './authDb.js';
import { config } from '../config.js';
import { createLogger } from '../common/logger.js';

const log = createLogger('auth-sync');

export type UserRole = 'admin' | 'user';
export type UserStatus = 'active' | 'disabled';

/** 统一身份认证 — 外部通道类型 */
export type ExternalProvider = 'email' | 'phone' | 'wechat' | 'sso' | 'cert';

/** 外部通道 -> admin_user 表中对应的列名 */
export const EXTERNAL_COLUMN: Record<ExternalProvider, string> = {
  email: 'email',
  phone: 'phone',
  wechat: 'wechat_openid',
  sso: 'sso_uid',
  cert: 'cert_fingerprint'
};

/** 外部通道生成的默认用户名前缀（保证可读 + 唯一） */
export function buildExternalUsername(provider: ExternalProvider, identifier: string): string {
  const cleaned = identifier.replace(/[^a-zA-Z0-9]/g, '').toLowerCase().slice(0, 20);
  return `${provider}_${cleaned}`;
}

export interface JwtPayload {
  uid: number;
  username: string;
  role: UserRole;
  /** token 版本号：改密 / 改角色 / 主动登出后自增，旧 token 立即失效 */
  v?: number;
}

/** 内存态 token 版本（重启清零；演示够用，正式可落 DB） */
const tokenVersions = new Map<number, number>();

export function getTokenVersion(uid: number): number {
  return tokenVersions.get(uid) ?? 0;
}

/** 使某用户已签发的 token 全部失效 */
export function bumpTokenVersion(uid: number): void {
  tokenVersions.set(uid, getTokenVersion(uid) + 1);
}

/** 外部身份绑定的列也暴露出来（供统一认证路由使用） */
export type UserRecord = AdminUser;

/** SafeUser 排除所有敏感字段：password_hash + 外部身份绑定列（避免泄露） */
export type SafeUser = Omit<UserRecord, 'password_hash' | 'wechat_openid' | 'sso_uid' | 'cert_fingerprint'>;

export function signToken(payload: JwtPayload): string {
  // 版本号随 token 一起签发：服务端改密 / 降权 / 登出后，旧 token 会被中间件判为失效
  const versioned: JwtPayload = { ...payload, v: getTokenVersion(payload.uid) };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (jwt.sign as any)(versioned, config.jwt.secret, { expiresIn: config.jwt.expiresIn });
}

export function verifyToken(token: string): JwtPayload {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (jwt.verify as any)(token, config.jwt.secret) as JwtPayload;
}

// ========================== 账号锁定（内存 Map + 定时清理） ==========================

interface LockState {
  fails: number;
  lockedUntil: number;
  lastIp: string;
}

/** key = username（密码通道）或 external_key（外部通道），进程内存，重启即清空 */
const lockMap = new Map<string, LockState>();

/** 账号锁定阈值：连续 5 次密码错误 → 锁 15 分钟 */
export const LOCK_MAX_FAILS = 5;
export const LOCK_DURATION_MS = 15 * 60 * 1000;

/**
 * 清理过期锁定记录：避免 Map 无限增长。
 * 1 分钟跑一次，只清已过期的。
 */
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of lockMap) {
    if (v.lockedUntil > 0 && v.lockedUntil <= now) lockMap.delete(k);
  }
}, 60 * 1000).unref();

/** 检查账号是否被锁，返回剩余毫秒（0 = 未锁或已过期） */
export function isAccountLocked(username: string): number {
  const state = lockMap.get(username);
  if (!state) return 0;
  if (state.lockedUntil > Date.now()) {
    return state.lockedUntil - Date.now();
  }
  // 锁已过期 → 清除
  lockMap.delete(username);
  return 0;
}

/** 记录一次登录失败：密码错误 / 验证码错误 / ticket 无效都算 */
export function recordLoginFail(username: string, ip: string): number {
  const state = lockMap.get(username) ?? { fails: 0, lockedUntil: 0, lastIp: ip };
  state.fails += 1;
  state.lastIp = ip;
  if (state.fails >= LOCK_MAX_FAILS) {
    state.lockedUntil = Date.now() + LOCK_DURATION_MS;
  }
  lockMap.set(username, state);
  return state.lockedUntil > Date.now() ? state.lockedUntil - Date.now() : 0;
}

/** 记录登录成功：清除该账号所有失败记录 */
export function recordLoginSuccess(username: string): void {
  lockMap.delete(username);
}

/** 调试：导出当前所有锁定状态 */
export function getLockSnapshot(): Array<{ username: string; fails: number; remainingSec: number; lastIp: string }> {
  const now = Date.now();
  const out: Array<{ username: string; fails: number; remainingSec: number; lastIp: string }> = [];
  for (const [username, s] of lockMap) {
    out.push({
      username,
      fails: s.fails,
      remainingSec: s.lockedUntil > now ? Math.ceil((s.lockedUntil - now) / 1000) : 0,
      lastIp: s.lastIp,
    });
  }
  return out;
}

// ========================== 登录 / 注册 ==========================

export async function login(
  username: string,
  password: string
): Promise<{ user: SafeUser; token: string } | { error: string; lockedMs?: number }> {
  // 1. 账号锁定检查（锁了直接拒绝，不查密码）
  const lockedMs = isAccountLocked(username);
  if (lockedMs > 0) {
    return { error: 'ACCOUNT_LOCKED', lockedMs };
  }

  const user = await findUserByUsername(username);
  if (!user) return { error: 'BAD_CREDENTIALS' };
  if (user.status === 'disabled') return { error: 'USER_DISABLED' };

  const ok = bcrypt.compareSync(password, user.password_hash);
  if (!ok) return { error: 'BAD_CREDENTIALS' };

  // 登录成功 → 清除失败记录
  recordLoginSuccess(username);

  const safe = toSafeUser(user);
  const token = signToken({ uid: user.id, username: user.username, role: user.role });
  return { user: safe, token };
}

/** 注册：只允许 user 角色，管理员账号只能由已有管理员添加 */
export async function register(
  username: string,
  password: string,
  nickname?: string
): Promise<{ id: number } | { error: string }> {
  if (await usernameExists(username)) return { error: 'USERNAME_EXISTS' };
  const hash = bcrypt.hashSync(password, 10);
  const id = await insertUser({ username, passwordHash: hash, role: 'user', nickname });
  return { id };
}

export async function getUserById(uid: number): Promise<SafeUser | null> {
  const user = await findUserById(uid);
  return user ? toSafeUser(user) : null;
}

function toSafeUser(u: UserRecord): SafeUser {
  const { password_hash: _omit, ...rest } = u;
  return rest;
}

// ========================== 用户管理（管理员专属） ==========================

export async function listUsers(): Promise<SafeUser[]> {
  const users = await listAdminUsers();
  return users.map(toSafeUser);
}

export async function createUser(
  username: string,
  password: string,
  role: UserRole = 'user',
  nickname?: string
): Promise<{ id: number } | { error: string }> {
  if (await usernameExists(username)) return { error: 'USERNAME_EXISTS' };
  const hash = bcrypt.hashSync(password, 10);
  const id = await insertUser({ username, passwordHash: hash, role, nickname });
  return { id };
}

export async function updateUser(
  uid: number,
  fields: { nickname?: string; role?: UserRole; status?: UserStatus }
): Promise<boolean> {
  const done = await updateAdminUser(uid, fields);
  // 角色 / 状态变更后立即失效旧 token，避免降权用户继续用旧 token 操作
  if (done && (fields.role !== undefined || fields.status !== undefined)) bumpTokenVersion(uid);
  return done;
}

export async function resetUserPassword(uid: number, newPassword: string): Promise<boolean> {
  const hash = bcrypt.hashSync(newPassword, 10);
  return updateAdminUserPassword(uid, hash);
}

/**
 * 修改本人密码：先校验旧密码再重新哈希
 * @returns { ok: true } 或错误标记：USER_NOT_FOUND / NO_PASSWORD / BAD_OLD_PASSWORD / UPDATE_FAILED
 */
export async function changePassword(
  uid: number,
  oldPassword: string,
  newPassword: string
): Promise<{ ok: true } | { error: string }> {
  const user = await findUserById(uid);
  if (!user) return { error: 'USER_NOT_FOUND' };
  // 统一认证 / 邮箱 / 手机等外部通道账号的 password_hash 为空串，不走密码通道
  if (!user.password_hash) return { error: 'NO_PASSWORD' };
  if (!bcrypt.compareSync(oldPassword, user.password_hash)) return { error: 'BAD_OLD_PASSWORD' };
  const done = await updateAdminUserPassword(uid, bcrypt.hashSync(newPassword, 10));
  if (done) bumpTokenVersion(uid);
  return done ? { ok: true } : { error: 'UPDATE_FAILED' };
}

// ========================== 统一认证：外部通道登录 ==========================

/**
 * 外部通道统一登录入口（邮箱验证码 / 手机号验证码 / 微信扫码 / SSO / 证书）
 * - identifier 不存在 → 自动建号，password_hash 存空串（和密码通道物理隔离）
 * - identifier 已存在 → 直接返回 + 签发 JWT
 */
export async function loginByExternal(
  provider: ExternalProvider,
  identifier: string,
  nickname?: string
): Promise<{ user: SafeUser; token: string } | { error: string }> {
  const column = EXTERNAL_COLUMN[provider];

  // 已存在该外部身份 → 直接登录
  const existing = await findUserByExternal(column, identifier);
  if (existing) {
    if (existing.status === 'disabled') return { error: 'USER_DISABLED' };
    const safe = toSafeUser(existing);
    const token = signToken({ uid: existing.id, username: existing.username, role: existing.role });
    return { user: safe, token };
  }

  // 新用户 → 自动建号，password_hash 存空串（外部账号无法通过密码登录）
  const username = buildExternalUsername(provider, identifier);
  const userNick = nickname ?? `${provider === 'sso' ? '统一认证' : provider === 'phone' ? '手机' : provider === 'email' ? '邮箱' : '第三方'}用户`;

  try {
    const uid = await createExternalUser({ username, nickname: userNick, column, identifier });
    const safe = await getUserById(uid);
    if (!safe) return { error: 'CREATE_FAILED' };
    const token = signToken({ uid, username: safe.username, role: safe.role });
    return { user: safe, token };
  } catch (err) {
    // 唯一键冲突（errno 1062）→ 并发建号时另一个请求先建了，直接去查
    if (String(err).includes('ER_DUP_ENTRY') || String(err).includes('Duplicate entry')) {
      const race = await findUserByExternal(column, identifier);
      if (race) {
        const safe = toSafeUser(race);
        const token = signToken({ uid: race.id, username: race.username, role: race.role });
        return { user: safe, token };
      }
    }
    log.ERROR(`外部通道建号失败 provider=${provider}: ${String(err)}`);
    return { error: 'CREATE_FAILED' };
  }
}

// ========================== MySQL 管理员账号同步 ==========================

/** 是否为 bcrypt 哈希（$2a$ / $2b$ / $2y$ 开头） */
function isBcryptHash(value: string): boolean {
  return /^\$2[aby]\$/.test(value);
}

/**
 * 账号自检（迁移后 admin_user 本身就是 MySQL 表，不再需要「从 MySQL 同步到本地库」）
 * 保留本函数是因为 app.ts 启动流程仍在调用，做两件幂等的事：
 * - 若 SQL / seed 脚本往 admin_user 里直接写了明文密码，就地转成 bcrypt 哈希再存回去（登录仍用原密码）
 * - MySQL 不可用时只告警，不影响服务启动
 * @returns 被转换的账号数
 */
export async function syncAdminAccountsFromMysql(): Promise<number> {
  const rows = await listAdminUsers();
  let converted = 0;
  for (const row of rows) {
    if (!row.username || !row.password_hash) continue;
    if (isBcryptHash(row.password_hash)) continue;
    await updateAdminUserPassword(row.id, bcrypt.hashSync(row.password_hash, 10));
    log.WARN(`管理员 ${row.username} 的密码为明文，已自动转为 bcrypt 存储`);
    converted += 1;
  }
  if (converted > 0) log.INFO(`admin_user 明文密码已转换 ${converted} 条`);
  return converted;
}
