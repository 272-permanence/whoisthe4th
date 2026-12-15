/**
 * @file 邮件发送服务（SMTP，基于 nodemailer）
 * @author 第八组（成员C）
 * @date 2026-11-10
 * @description 统一身份认证的邮箱验证码发信通道。
 *              - QQ 邮箱：SMTP_HOST=smtp.qq.com，端口 465（SSL），密码填「授权码」
 *              - 163 邮箱：SMTP_HOST=smtp.163.com，端口 465（SSL），密码填「授权码」
 *              - 企业邮箱 / 学校邮箱：按运维给的 host / port / 是否 SSL 填写
 */
import nodemailer, { type Transporter } from 'nodemailer';
import dns from 'node:dns';
import { config } from '../config.js';

/** 发件通道缓存：key 为发件邮箱，主账号与备用账号各自复用连接池 */
const transporters = new Map<string, Transporter>();

/**
 * 懒加载 SMTP 连接池：只有真正发信时才校验配置，mock 模式不受影响
 * @param user 发件邮箱（同时作为 SMTP 登录账号）
 * @param pass 邮箱授权码
 */
async function getTransporter(user: string, pass: string): Promise<Transporter> {
  const cached = transporters.get(user);
  if (cached) return cached;

  const { smtpHost, smtpPort, smtpSecure } = config.unified.email;
  if (!smtpHost || !user || !pass) {
    throw new Error(
      'SMTP 未配置完整：请在后端 .env 填写 SMTP_HOST / SMTP_USER / SMTP_PASS（QQ 邮箱需填授权码）'
    );
  }

  /**
   * 关键：手动用系统 DNS（dns.lookup）把 smtpHost 解析成 IP。
   * 原因：新版 nodemailer 内部用 c-ares（dns.resolve4/resolve6），
   *       Windows 梯子/TUN 模式会把 c-ares 的 DNS 劫持到 127.0.0.1，
   *       导致 resolve4/resolve6 永远超时；而系统 getaddrinfo（dns.lookup）
   *       仍走真实 DNS，正常返回 IP。
   *       用 IP 作为 host 让 nodemailer 直接 skip 内部 DNS 解析，
   *       同时 servername 保留原域名用于 TLS SNI（证书验证用域名，不是 IP）。
   */
  const { address: hostIp } = await dns.promises.lookup(smtpHost);

  const transporter = nodemailer.createTransport({
    host: hostIp,
    servername: smtpHost,
    port: smtpPort,
    secure: smtpSecure,
    auth: { user, pass },
  });
  transporters.set(user, transporter);
  return transporter;
}

/**
 * 发送登录验证码邮件
 * @param to 收件邮箱
 * @param code 6 位验证码
 * @param ttlMinutes 有效期（分钟）
 */
export async function sendLoginCodeMail(to: string, code: string, ttlMinutes: number): Promise<void> {
  const { smtpUser, smtpPass, smtpAltUser, smtpAltPass, from } = config.unified.email;

  /** 邮件正文：主/备账号共用，仅发件人不同 */
  const buildMail = (sender: string) => ({
    from: `"西湖文化 AI 导览" <${sender}>`,
    to,
    subject: `【西湖文化 AI 导览】登录验证码 ${code}`,
    text: `您的登录验证码是 ${code}，${ttlMinutes} 分钟内有效。如非本人操作请忽略本邮件。`,
    html: `
      <div style="max-width:480px;margin:0 auto;padding:24px;font-family:-apple-system,'PingFang SC','Microsoft YaHei',sans-serif;color:#1a2420;">
        <h2 style="margin:0 0 16px;font-size:18px;color:#0f766e;">西湖文化 AI 导览</h2>
        <p style="margin:0 0 12px;font-size:14px;color:#55605b;">您正在登录导览系统，本次验证码为：</p>
        <p style="margin:0 0 16px;font-size:28px;font-weight:600;letter-spacing:8px;color:#0f766e;">${code}</p>
        <p style="margin:0;font-size:13px;color:#6b7470;">验证码 ${ttlMinutes} 分钟内有效，请勿泄露给他人。如非本人操作，请忽略本邮件。</p>
      </div>
    `
  });

  try {
    await (await getTransporter(smtpUser, smtpPass)).sendMail(buildMail(from || smtpUser));
  } catch (err) {
    // 主账号失败（触发每日限额 / 风控 / 授权码失效）时切备用账号，避免演示当场发不出信
    if (!smtpAltUser || !smtpAltPass) throw err;
    await (await getTransporter(smtpAltUser, smtpAltPass)).sendMail(buildMail(smtpAltUser));
  }
}
