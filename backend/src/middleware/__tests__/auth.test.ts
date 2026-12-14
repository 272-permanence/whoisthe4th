/**
 * @file 鉴权中间件单元测试
 * @author 第八组
 * @date 2026-12-12
 * @description 覆盖 authMiddleware / requireAuth / requireRole 的全部分支：
 *              401（缺 token / token 无效）、403（角色不足）、423（账号锁定）、
 *              以及 authMiddleware 对 disabled / 已删除用户 / 数据库异常的处理。
 *              依赖的 authService 被整体 mock，测试不连 MySQL、不启动 Express。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response, NextFunction } from 'express';

const mocks = vi.hoisted(() => ({
  verifyToken: vi.fn(),
  isAccountLocked: vi.fn(),
  getUserById: vi.fn(),
}));

vi.mock('../../services/authService.js', () => ({
  verifyToken: mocks.verifyToken,
  isAccountLocked: mocks.isAccountLocked,
  getUserById: mocks.getUserById,
}));

import { authMiddleware, requireAuth, requireRole, requireAdmin } from '../auth.js';
import { HttpError } from '../../utils/httpError.js';
import { ErrorCodeEnum } from '../../constants/errorCodes.js';

interface JwtPayloadLike {
  uid: number;
  username: string;
  role: 'admin' | 'user';
}

const ADMIN: JwtPayloadLike = { uid: 1, username: 'admin', role: 'admin' };
const NORMAL_USER: JwtPayloadLike = { uid: 2, username: 'zhangsan', role: 'user' };

function makeReq(headers: Record<string, string> = {}): Request {
  return { headers } as unknown as Request;
}

function makeRes(): { res: Response; headers: Record<string, string> } {
  const headers: Record<string, string> = {};
  const res = {
    setHeader: (name: string, value: string) => {
      headers[name] = value;
    },
  } as unknown as Response;
  return { res, headers };
}

function makeNext(): { next: NextFunction; calls: unknown[] } {
  const calls: unknown[] = [];
  const next = ((err?: unknown) => {
    calls.push(err);
  }) as unknown as NextFunction;
  return { next, calls };
}

/** 捕获同步抛出的 HttpError，便于断言 status / code / message */
function catchHttpError(fn: () => void): HttpError {
  try {
    fn();
  } catch (error) {
    if (error instanceof HttpError) return error;
    throw error;
  }
  throw new Error('预期抛出 HttpError，但函数正常返回了');
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.isAccountLocked.mockReturnValue(0);
  mocks.getUserById.mockResolvedValue({ uid: 1, username: 'admin', role: 'admin', status: 'active' });
});

describe('requireAuth - 必须登录', () => {
  it('缺少 Authorization 头 → 401', () => {
    const req = makeReq();
    const { res } = makeRes();
    const { next } = makeNext();

    const err = catchHttpError(() => requireAuth(req, res, next));

    expect(err.status).toBe(401);
    expect(err.code).toBe(ErrorCodeEnum.UNAUTHORIZED);
    expect(err.message).toContain('缺少 Authorization');
  });

  it('Authorization 不是 Bearer 前缀（如 Basic）→ 401', () => {
    const req = makeReq({ authorization: 'Basic dXNlcjpwYXNz' });
    const { res } = makeRes();
    const { next } = makeNext();

    const err = catchHttpError(() => requireAuth(req, res, next));

    expect(err.status).toBe(401);
    expect(err.code).toBe(ErrorCodeEnum.UNAUTHORIZED);
  });

  it('Bearer 后为空串 → 401（verifyToken 判无效）', () => {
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
    const req = makeReq({ authorization: 'Bearer valid.token.here' });
    req.user = { ...ADMIN, role: 'admin' };
    const { res } = makeRes();
    const { next, calls } = makeNext();

    requireAuth(req, res, next);

    expect(calls).toHaveLength(1);
    expect(calls[0]).toBeUndefined();
    expect(mocks.verifyToken).not.toHaveBeenCalled();
  });

  it('账号锁定中 → 423，并设置 Retry-After 头', () => {
    const req = makeReq({ authorization: 'Bearer valid.token.here' });
    req.accountLockedMs = 90 * 1000;
    const { res, headers } = makeRes();
    const { next } = makeNext();

    const err = catchHttpError(() => requireAuth(req, res, next));

    expect(err.status).toBe(423);
    expect(err.code).toBe(ErrorCodeEnum.FORBIDDEN);
    expect(err.message).toContain('90 秒');
    expect(headers['Retry-After']).toBe('90');
  });
});

describe('requireRole - 角色校验', () => {
  it('未登录（req.user 为空）→ 401', () => {
    const req = makeReq();
    const { res } = makeRes();
    const { next } = makeNext();

    const err = catchHttpError(() => requireRole('admin')(req, res, next));

    expect(err.status).toBe(401);
    expect(err.message).toContain('未登录');
  });

  it('普通用户访问 admin 接口 → 403', () => {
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
    const req = makeReq();
    req.user = { ...ADMIN, role: 'admin' };
    const { res } = makeRes();
    const { next, calls } = makeNext();

    requireRole('admin')(req, res, next);

    expect(calls).toHaveLength(1);
    expect(calls[0]).toBeUndefined();
  });

  it('requireAdmin 是 requireRole("admin") 的别名，对 user 角色同样返回 403', () => {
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
    const req = makeReq();
    const { res } = makeRes();
    const { next, calls } = makeNext();

    await authMiddleware(req, res, next);

    expect(calls).toHaveLength(1);
    expect(req.user).toBeUndefined();
  });

  it('有效 token + 账号正常 → 填充 req.user', async () => {
    mocks.verifyToken.mockReturnValue(ADMIN);
    const req = makeReq({ authorization: 'Bearer valid.token.here' });
    const { res } = makeRes();
    const { next, calls } = makeNext();

    await authMiddleware(req, res, next);

    expect(req.user).toEqual(ADMIN);
    expect(calls).toHaveLength(1);
  });

  it('账号已锁定 → 填充 accountLockedMs，不填充 req.user', async () => {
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
    mocks.verifyToken.mockReturnValue({ ...NORMAL_USER, role: 'user' });
    mocks.getUserById.mockResolvedValue(null);
    const req = makeReq({ authorization: 'Bearer valid.token.here' });
    const { res } = makeRes();
    const { next } = makeNext();

    await authMiddleware(req, res, next);

    expect(req.user).toBeUndefined();
  });

  it('账号被禁用（status=disabled）→ 不填充 req.user，旧 token 立即失效', async () => {
    mocks.verifyToken.mockReturnValue({ ...NORMAL_USER, role: 'user' });
    mocks.getUserById.mockResolvedValue({ uid: 2, username: 'zhangsan', role: 'user', status: 'disabled' });
    const req = makeReq({ authorization: 'Bearer valid.token.here' });
    const { res } = makeRes();
    const { next } = makeNext();

    await authMiddleware(req, res, next);

    expect(req.user).toBeUndefined();
  });

  it('token 无效 → 不抛错，交给 requireAuth 统一处理', async () => {
    mocks.verifyToken.mockImplementation(() => {
      throw new Error('jwt invalid');
    });
    const req = makeReq({ authorization: 'Bearer bad.token.here' });
    const { res } = makeRes();
    const { next, calls } = makeNext();

    await expect(authMiddleware(req, res, next)).resolves.toBeUndefined();

    expect(req.user).toBeUndefined();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toBeUndefined();
  });

  it('数据库异常（getUserById 抛错）→ 通过 next(error) 交给全局错误处理', async () => {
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
