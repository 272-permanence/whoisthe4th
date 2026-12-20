/**
 * @file 接口测试共享状态读取
 * @author 第八组
 * @date 2026-12-17
 * @description
 *   globalSetup 在起服务后会先注册/登录好测试账号，把结果写进 tests/.tmp/api-state.json；
 *   各个测试文件只读这份状态，避免每个文件都去注册账号（后端注册限流 5 次/小时/IP）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** 后端工程根目录（tests/api/setup → backend） */
export const BACKEND_ROOT = path.resolve(HERE, '../../..');

/** 状态文件绝对路径 */
export const STATE_FILE = path.join(BACKEND_ROOT, 'tests/.tmp/api-state.json');

export interface Account {
  username: string;
  password: string;
  token: string;
  userId: number;
}

export interface ApiState {
  baseUrl: string;
  /** 主流程用户：下单 / 失物招领 / 埋点都用他 */
  userA: Account;
  /** 第二个用户：专门用来验证「越权访问别人的订单」 */
  userB: Account;
  /** 管理员：后台接口、日志查询 */
  admin: Account;
}

let cache: ApiState | null = null;

/** 读取共享状态（必须由 globalSetup 先写入） */
export function getState(): ApiState {
  if (cache) return cache;
  if (!fs.existsSync(STATE_FILE)) {
    throw new Error(`缺少测试状态文件 ${STATE_FILE}，请用 npm run test:api 运行（会先起服务并准备账号）`);
  }
  cache = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) as ApiState;
  return cache;
}
