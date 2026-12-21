/**
 * @file 鉴权中间件单元测试
 * @author 第八组
 * @date 2026-12-12
 * @description 覆盖 authMiddleware / requireAuth / requireRole 的全部分支：
 *              401（缺 token / token 无效）、403（角色不足）、423（账号锁定）、
 *              以及 authMiddleware 对 disabled / 已删除用户 / 数据库异常的处理。
 *              依赖的 authService 被整体 mock，测试不连 MySQL、不启动 Express。
 *
 * 【测试对象】
 *   backend/src/middleware/auth.ts 导出的四个中间件：
 *     - authMiddleware：全局挂载，只“尝试解析” JWT 填充 req.user，不强制登录
 *     - requireAuth   ：必须登录，否则 401；账号锁定时 423
 *     - requireRole   ：校验角色，角色不足 403
 *     - requireAdmin  ：requireRole('admin') 的别名
 *
 * 【为什么要 mock】
 *   鉴权依赖 verifyToken（验 JWT）、isAccountLocked（查 Redis/内存锁定状态）、
 *   getUserById（查 MySQL 用户）。真连这些依赖会让测试又慢又依赖环境，
 *   而且“token 过期、账号锁定、账号禁用、用户被删”这些状态在真实环境很难构造。
 *   所以这里用 vi.mock 把整个 authService 换成可编程的桩函数，
 *   就能在毫秒内精确模拟任意状态。
 *
 * 【运行方式】
 *   cd backend && npm test
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response, NextFunction } from 'express';

/**
 * vi.hoisted 的作用：
 *   vi.mock 的工厂函数会在模块导入前被提升执行，此时普通顶层变量还没初始化。
 *   用 vi.hoisted 把桩函数提前创建，保证 mock 工厂里能安全引用它们。
 *   三个桩分别对应 authService 的三个导出函数。
 */
const mocks = vi.hoisted(() => ({
  verifyToken: vi.fn(), // 验 token：正常返回 payload，异常/过期时 throw
  isAccountLocked: vi.fn(), // 查锁定：返回剩余锁定毫秒数，0 表示未锁定
  getUserById: vi.fn(), // 查用户：返回用户记录，null 表示用户不存在
  getTokenVersion: vi.fn(), // 查 token 版本：用于校验改密/登出后的旧 token
}));

// 把真实的 authService 整体替换为上面的桩，测试期间不会触达数据库
vi.mock('../../services/authService.js', () => ({
  verifyToken: mocks.verifyToken,
  isAccountLocked: mocks.isAccountLocked,
  getUserById: mocks.getUserById,
  getTokenVersion: mocks.getTokenVersion,
}));

import { authMiddleware, requireAuth, requireRole, requireAdmin } from '../auth.js';
import { HttpError } from '../../utils/httpError.js';
import { ErrorCodeEnum } from '../../constants/errorCodes.js';

/** JWT payload 的最小形状，仅包含测试关心的字段 */
interface JwtPayloadLike {
  uid: number;
  username: string;
  role: 'admin' | 'user';
}

/** 预置的 admin 用户 payload */
const ADMIN: JwtPayloadLike = { uid: 1, username: 'admin', role: 'admin' };
/** 预置的普通用户 payload */
const NORMAL_USER: JwtPayloadLike = { uid: 2, username: 'zhangsan', role: 'user' };

/**
 * 构造一个最小可用的假 Request 对象。
 * 只提供中间件会用到的 headers 字段，避免引入真实 Express。
 */
function makeReq(headers: Record<string, string> = {}): Request {
  return { headers } as unknown as Request;
}

/**
 * 构造假 Response 对象，并额外返回一个 headers 字典，
 * 用于断言中间件是否写入了 Retry-After 之类的响应头。
 */
function makeRes(): { res: Response; headers: Record<string, string> } {
  const headers: Record<string, string> = {};
  const res = {
    setHeader: (name: string, value: string) => {
      headers[name] = value;
    },
  } as unknown as Response;
  return { res, headers };
}

/**
 * 构造假 next 函数，并把每次调用参数记录到 calls 数组：
 *   - 正常放行时 next() 无参调用 → calls[0] === undefined
 *   - 出错时 next(error) → calls[0] === error
 */
function makeNext(): { next: NextFunction; calls: unknown[] } {
  const calls: unknown[] = [];
  const next = ((err?: unknown) => {
    calls.push(err);
  }) as unknown as NextFunction;
  return { next, calls };
}

/**
 * 捕获同步抛出的 HttpError，便于直接断言 status / code / message。
 * 如果函数没有抛错，则测试自动失败（说明分支没走到）。
 */
function catchHttpError(fn: () => void): HttpError {
  try {
    fn();
  } catch (error) {
    if (error instanceof HttpError) return error;
    throw error;
  }
  throw new Error('预期抛出 HttpError，但函数正常返回了');
}

// 每条用例开始前重置桩状态，避免用例之间互相污染
beforeEach(() => {
  vi.clearAllMocks();
  // 默认：账号未锁定、用户存在且状态正常、token 版本匹配（payload.v 缺省按 0 处理）
  mocks.isAccountLocked.mockReturnValue(0);
  mocks.getUserById.mockResolvedValue({ uid: 1, username: 'admin', role: 'admin', status: 'active' });
  mocks.getTokenVersion.mockReturnValue(0);
});

describe('requireAuth - 必须登录', () => {
  it('缺少 Authorization 头 → 401', () => {
    // 未携带任何凭证访问需要登录的接口，必须拒绝
    const req = makeReq();
    const { res } = makeRes();
    const { next } = makeNext();

    const err = catchHttpError(() => requireAuth(req, res, next));

    expect(err.status).toBe(401);
    expect(err.code).toBe(ErrorCodeEnum.UNAUTHORIZED);
    expect(err.message).toContain('缺少 Authorization');
  });

  it('Authorization 不是 Bearer 前缀（如 Basic）→ 401', () => {
    // 只接受 Bearer 方案，Basic 等其他认证方式一律拒绝
    const req = makeReq({ authorization: 'Basic dXNlcjpwYXNz' });
    const { res } = makeRes();
    const { next } = makeNext();

    const err = catchHttpError(() => requireAuth(req, res, next));

    expect(err.status).toBe(401);
    expect(err.code).toBe(ErrorCodeEnum.UNAUTHORIZED);
  });

  it('Bearer 后为空串 → 401（verifyToken 判无效）', () => {
    // "Bearer " 后面没有 token，验签会抛错，应转换为 401 而不是 500
    mocks.verifyToken.mockImplementation(() => {
      throw new Error('jwt malformed');
    });
    const req = makeReq({ authorization: 'Bearer ' });
    const { res } = makeRes();
    const { next } = makeNext();

    const err = catchHttpError(() => requireAuth(req, res, next));

    expect(err.status).toBe(401);
    expect(err.message).toContain('token 无效或已过期');
  });

  it('token 无效或过期 → 401 且提示 token 无效', () => {
    // 模拟 jwt 过期：verifyToken 抛错，中间件应统一转成 401
    mocks.verifyToken.mockImplementation(() => {
      throw new Error('jwt expired');
    });
    const req = makeReq({ authorization: 'Bearer expired.token.here' });
    const { res } = makeRes();
    const { next } = makeNext();

    const err = catchHttpError(() => requireAuth(req, res, next));

    expect(err.status).toBe(401);
    expect(err.code).toBe(ErrorCodeEnum.UNAUTHORIZED);
    expect(err.message).toContain('token 无效或已过期');
  });

  it('authMiddleware 已填充 req.user → 直接放行，不重复解析 token', () => {
    // 性能优化验证：上游全局中间件已解析过 token，requireAuth 不应再验一次
    const req = makeReq({ authorization: 'Bearer valid.token.here' });
    req.user = { ...ADMIN, role: 'admin' };
    const { res } = makeRes();
    const { next, calls } = makeNext();

    requireAuth(req, res, next);

    expect(calls).toHaveLength(1);
    expect(calls[0]).toBeUndefined(); // 无参调用 next，代表放行
    expect(mocks.verifyToken).not.toHaveBeenCalled(); // 确认没有重复验签
  });

  it('账号锁定中 → 423，并设置 Retry-After 头', () => {
    // 423 Locked 表示账号暂时被锁，Retry-After 告诉客户端多久后可重试
    const req = makeReq({ authorization: 'Bearer valid.token.here' });
    req.accountLockedMs = 90 * 1000;
    const { res, headers } = makeRes();
    const { next } = makeNext();

    const err = catchHttpError(() => requireAuth(req, res, next));

    expect(err.status).toBe(423);
    expect(err.code).toBe(ErrorCodeEnum.FORBIDDEN);
    expect(err.message).toContain('90 秒');
    expect(headers['Retry-After']).toBe('90'); // 毫秒换算成秒
  });
});

describe('requireRole - 角色校验', () => {
  it('未登录（req.user 为空）→ 401', () => {
    // 没登录就没有角色，应返回 401 而不是 403
    const req = makeReq();
    const { res } = makeRes();
    const { next } = makeNext();

    const err = catchHttpError(() => requireRole('admin')(req, res, next));

    expect(err.status).toBe(401);
    expect(err.message).toContain('未登录');
  });

  it('普通用户访问 admin 接口 → 403', () => {
    // 已登录但权限不够，返回 403 Forbidden
    const req = makeReq();
    req.user = { ...NORMAL_USER, role: 'user' };
    const { res } = makeRes();
    const { next } = makeNext();

    const err = catchHttpError(() => requireRole('admin')(req, res, next));

    expect(err.status).toBe(403);
    expect(err.code).toBe(ErrorCodeEnum.FORBIDDEN);
    expect(err.message).toContain('需要 admin 角色');
  });

  it('角色匹配 → 调用 next 放行', () => {
    // 角色命中时正常放行，且 next 必须无参调用
    const req = makeReq();
    req.user = { ...ADMIN, role: 'admin' };
    const { res } = makeRes();
    const { next, calls } = makeNext();

    requireRole('admin')(req, res, next);

    expect(calls).toHaveLength(1);
    expect(calls[0]).toBeUndefined();
  });

  it('requireAdmin 是 requireRole("admin") 的别名，对 user 角色同样返回 403', () => {
    // 验证别名等价性，防止两个导出实现出现分叉
    const req = makeReq();
    req.user = { ...NORMAL_USER, role: 'user' };
    const { res } = makeRes();
    const { next } = makeNext();

    const err = catchHttpError(() => requireAdmin(req, res, next));

    expect(err.status).toBe(403);
  });
});

describe('authMiddleware - 全局 JWT 解析（不强制登录）', () => {
  it('无 Authorization 头 → 静默放行，不填充 req.user', async () => {
    // 设计意图：公开接口（首页、景点列表）不能因为没登录就不可用，
    // 所以没 token 时静默放行，让后续 requireAuth 决定是否拦截
    const req = makeReq();
    const { res } = makeRes();
    const { next, calls } = makeNext();

    await authMiddleware(req, res, next);

    expect(calls).toHaveLength(1);
    expect(req.user).toBeUndefined();
  });

  it('有效 token + 账号正常 → 填充 req.user', async () => {
    // 正常路径：验签通过、账号正常，把用户信息挂到 req.user 供后续使用
    mocks.verifyToken.mockReturnValue(ADMIN);
    const req = makeReq({ authorization: 'Bearer valid.token.here' });
    const { res } = makeRes();
    const { next, calls } = makeNext();

    await authMiddleware(req, res, next);

    expect(req.user).toEqual(ADMIN);
    expect(calls).toHaveLength(1);
  });

  it('账号已锁定 → 填充 accountLockedMs，不填充 req.user', async () => {
    // 锁定状态不直接报错，而是把剩余时间挂到 req 上，
    // 由 requireAuth 决定是否返回 423（公开接口仍可访问）
    mocks.verifyToken.mockReturnValue(NORMAL_USER);
    mocks.isAccountLocked.mockReturnValue(120 * 1000);
    const req = makeReq({ authorization: 'Bearer valid.token.here' });
    const { res } = makeRes();
    const { next } = makeNext();

    await authMiddleware(req, res, next);

    expect(req.accountLockedMs).toBe(120 * 1000);
    expect(req.user).toBeUndefined();
  });

  it('用户已被删除（getUserById 返回 null）→ 不填充 req.user', async () => {
    // token 还没过期但用户在库里已被删除，不能继续视为有效身份
    mocks.verifyToken.mockReturnValue({ ...NORMAL_USER, role: 'user' });
    mocks.getUserById.mockResolvedValue(null);
    const req = makeReq({ authorization: 'Bearer valid.token.here' });
    const { res } = makeRes();
    const { next } = makeNext();

    await authMiddleware(req, res, next);

    expect(req.user).toBeUndefined();
  });

  it('账号被禁用（status=disabled）→ 不填充 req.user，旧 token 立即失效', async () => {
    // 关键安全设计：管理员禁用账号后，用户手上未过期的旧 token 必须立刻失效，
    // 而不是等到 token 自然过期
    mocks.verifyToken.mockReturnValue({ ...NORMAL_USER, role: 'user' });
    mocks.getUserById.mockResolvedValue({ uid: 2, username: 'zhangsan', role: 'user', status: 'disabled' });
    const req = makeReq({ authorization: 'Bearer valid.token.here' });
    const { res } = makeRes();
    const { next } = makeNext();

    await authMiddleware(req, res, next);

    expect(req.user).toBeUndefined();
  });

  it('token 无效 → 不抛错，交给 requireAuth 统一处理', async () => {
    // 关键设计：authMiddleware 是全局挂载的，如果它对脏 token 直接抛错，
    // 公开接口会因为客户端带了一个坏 token 而整体不可用。
    // 所以这里必须静默放行，把 401 的判断留给 requireAuth。
    mocks.verifyToken.mockImplementation(() => {
      throw new Error('jwt invalid');
    });
    const req = makeReq({ authorization: 'Bearer bad.token.here' });
    const { res } = makeRes();
    const { next, calls } = makeNext();

    await expect(authMiddleware(req, res, next)).resolves.toBeUndefined();

    expect(req.user).toBeUndefined();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toBeUndefined(); // 无参 next，代表放行而非报错
  });

  it('数据库异常（getUserById 抛错）→ 通过 next(error) 交给全局错误处理', async () => {
    // 真实故障（如 MySQL 连接断开）不能被吞掉，必须交给全局错误处理器，
    // 否则问题会被静默隐藏，线上难以排查
    const dbError = new Error('MySQL connection lost');
    mocks.verifyToken.mockReturnValue(ADMIN);
    mocks.getUserById.mockRejectedValue(dbError);
    const req = makeReq({ authorization: 'Bearer valid.token.here' });
    const { res } = makeRes();
    const { next, calls } = makeNext();

    await authMiddleware(req, res, next);

    expect(calls).toHaveLength(1);
    expect(calls[0]).toBe(dbError);
    expect(req.user).toBeUndefined();
  });
});
