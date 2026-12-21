/**
 * 给 demo 用户注册真实账号，让大屏画像能显示 username。
 * 账号: alice / bob / carol，密码统一 demo123。
 * 用法：tsx src/jobs/registerDemoUsers.ts
 */

import bcrypt from 'bcryptjs';
import { createUser, findUserByUsername } from '../services/authDb.js';

const DEMO_USERS = [
  { username: 'alice', password: 'demo123', nickname: 'Alice（深度浏览派）', role: 'user' as const },
  { username: 'bob',   password: 'demo123', nickname: 'Bob（收藏狂人）',     role: 'user' as const },
  { username: 'carol', password: 'demo123', nickname: 'Carol（景点爱好者）', role: 'user' as const },
];

async function main(): Promise<void> {
  for (const u of DEMO_USERS) {
    const existing = await findUserByUsername(u.username);
    if (existing) {
      console.log(`已存在 user#${existing.id} ${u.username}`);
    } else {
      const id = await createUser({
        username: u.username,
        passwordHash: bcrypt.hashSync(u.password, 10),
        role: u.role,
        nickname: u.nickname,
      });
      console.log(`注册成功 user#${id} ${u.username} 密码=${u.password}`);
    }
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
