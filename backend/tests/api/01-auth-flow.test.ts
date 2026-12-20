/**
 * @file 01 · 登录 / 注册 / 会话 全链路（接口级）
 * @author 第八组
 * @date 2026-12-17
 * @description
 *   覆盖「游客进入系统」这一段最容易被漏掉的链路：
 *     图形验证码 → 用户名查重 → 注册（参数校验 / 验证码校验 / 重复名校验）
 *     → 密码登录 → 带 token 取当前用户 → 无 token / 改 token 被拒
 *   全部打真实 HTTP，验证码从 SVG 文本节点里反解，不做任何打桩。
 */
import { describe, it, expect } from 'vitest';
import { api, freshCaptcha, getState, registerUser, uniqueUsername, waitFor } from './client.js';

const PASSWORD = 'Test@2026';

describe('图形验证码', () => {
  it('返回 UUID 形式的 captchaId 和可渲染的 SVG', async () => {
    const res = await api('/api/v1/auth/captcha');
    expect(res.status).toBe(200);
    const { captchaId, svg } = res.body.data;
    expect(captchaId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg.trimEnd().endsWith('</svg>')).toBe(true);
  });

  it('每次请求的 captchaId 都不相同', async () => {
    const [a, b] = await Promise.all([freshCaptcha(), freshCaptcha()]);
    expect(a.captchaId).not.toBe(b.captchaId);
  });
});

describe('注册', () => {
  it('缺少密码 → 400', async () => {
    const captcha = await freshCaptcha();
    const res = await api('/api/v1/auth/register', {
      method: 'POST',
      body: { username: uniqueUsername('nopwd'), ...captcha },
    });
    expect(res.status).toBe(400);
    expect(res.body.code).not.toBe(0);
  });

  it('密码不足 6 位 → 400', async () => {
    const captcha = await freshCaptcha();
    const res = await api('/api/v1/auth/register', {
      method: 'POST',
      body: { username: uniqueUsername('short'), password: '123', ...captcha },
    });
    expect(res.status).toBe(400);
  });

  it('验证码错误 → 401，且账号不会被创建', async () => {
    const username = uniqueUsername('badcap');
    const res = await api('/api/v1/auth/register', {
      method: 'POST',
      body: { username, password: PASSWORD, captchaId: 'not-exist', captchaCode: '0000' },
    });
    expect(res.status).toBe(401);
    const check = await api(`/api/v1/auth/check-username/${encodeURIComponent(username)}`);
    expect(check.body.data.exists).toBe(false);
  });

  it('验证码正确 → 201，用户名查重转为已存在', async () => {
    const username = uniqueUsername('newbie');
    const before = await api(`/api/v1/auth/check-username/${encodeURIComponent(username)}`);
    expect(before.body.data.exists).toBe(false);

    const captcha = await freshCaptcha();
    const res = await api('/api/v1/auth/register', {
      method: 'POST',
      body: { username, password: PASSWORD, nickname: '新注册游客', ...captcha },
    });
    expect(res.status).toBe(201);
    expect(res.body.data.id).toBeGreaterThan(0);

    const after = await api(`/api/v1/auth/check-username/${encodeURIComponent(username)}`);
    expect(after.body.data.exists).toBe(true);
  });

  it('同名重复注册 → 409', async () => {
    const { username } = await registerUser('dup');
    const captcha = await freshCaptcha();
    const res = await api('/api/v1/auth/register', {
      method: 'POST',
      body: { username, password: PASSWORD, ...captcha },
    });
    expect(res.status).toBe(409);
  });
});

describe('登录与会话', () => {
  it('密码错误 → 401', async () => {
    const { username } = await registerUser('wrongpwd');
    const captcha = await freshCaptcha();
    const res = await api('/api/v1/auth/login', {
      method: 'POST',
      body: { username, password: 'WrongPassword123', ...captcha },
    });
    expect(res.status).toBe(401);
    expect(res.body.code).not.toBe(0);
  });

  it('验证码缺失 → 400，且在比对密码之前就被拦截', async () => {
    const { userA } = getState();
    const res = await api('/api/v1/auth/login', {
      method: 'POST',
      body: { username: userA.username, password: userA.password },
    });
    expect(res.status).toBe(400);
    expect(res.body.message).toContain('验证码');
  });

  it('登录成功返回 token 与安全用户信息（不回传密码哈希）', async () => {
    const { userA } = getState();
    const captcha = await freshCaptcha();
    const res = await api('/api/v1/auth/login', {
      method: 'POST',
      body: { username: userA.username, password: userA.password, ...captcha },
    });
    expect(res.status).toBe(200);
    expect(typeof res.body.data.token).toBe('string');
    expect(res.body.data.user.id).toBe(userA.userId);
    const serialized = JSON.stringify(res.body.data.user);
    expect(serialized).not.toMatch(/password_hash|passwordHash/i);
  });

  it('GET /auth/me 带 token → 返回当前用户', async () => {
    const { userA } = getState();
    const res = await api('/api/v1/auth/me', { token: userA.token });
    expect(res.status).toBe(200);
    expect(res.body.data.id).toBe(userA.userId);
    expect(res.body.data.username).toBe(userA.username);
  });

  it('GET /auth/me 无 token → 401', async () => {
    const res = await api('/api/v1/auth/me');
    expect(res.status).toBe(401);
  });

  it('GET /auth/me 用被篡改的 token → 401（不能靠改 payload 提权）', async () => {
    const { userA } = getState();
    const [header, payload] = userA.token.split('.');
    const forgedPayload = Buffer.from(
      JSON.stringify({ ...JSON.parse(Buffer.from(payload, 'base64url').toString()), role: 'admin' }),
    ).toString('base64url');
    const res = await api('/api/v1/auth/me', { token: `${header}.${forgedPayload}.forged-signature` });
    expect(res.status).toBe(401);
  });

  it('登录会写 login_log，管理员能查到成功记录（审核链路可用）', async () => {
    const { admin } = getState();
    // login_log 里 username 是脱敏后存的（fl***8 这种），所以按结果类型查，不按原用户名查
    const data = await waitFor(async () => {
      const res = await api('/api/v1/logs/login?loginResult=success&pageSize=5', { token: admin.token });
      expect(res.status).toBe(200);
      return res.body.data.total > 0 ? res.body.data : null;
    }, { label: 'login_log 落库' });
    expect(data.list[0].login_result).toBe('success');
  });
});
