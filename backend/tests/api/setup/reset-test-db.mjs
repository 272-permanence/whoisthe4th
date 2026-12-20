/**
 * @file 测试库重建脚本（接口级自动化专用）
 * @author 第八组
 * @date 2026-12-17
 * @description
 *   把演示库 scenic_ai 的「结构 + 数据」整体克隆成独立测试库 scenic_ai_test。
 *   每次跑 `npm run test:api` 前自动执行，保证：
 *     1. 测试写操作（下单 / 发布失物招领 / 埋点）不会污染演示数据；
 *     2. 用例不依赖上一次运行残留的数据，可重复执行；
 *     3. 真实表结构与 MySQL 行为（事务、唯一键、状态机条件 UPDATE）都被覆盖。
 *
 *   可通过环境变量覆盖：
 *     TEST_DB_NAME   测试库名，默认 scenic_ai_test
 *     SOURCE_DB_NAME 克隆源库名，默认 scenic_ai
 *     MYSQL_BIN_DIR  mysql / mysqldump 所在目录
 *     DB_HOST / DB_MASTER_PORT / DB_USER / DB_PASSWORD 连接信息（与后端 .env 一致）
 */
import { spawn } from 'node:child_process';
import path from 'node:path';

const DEFAULT_MYSQL_BIN = 'C:\\Program Files\\MySQL\\MySQL Server 8.4\\bin';
const MYSQL_BIN_DIR = process.env.MYSQL_BIN_DIR || DEFAULT_MYSQL_BIN;
const MYSQL = path.join(MYSQL_BIN_DIR, 'mysql.exe');
const MYSQLDUMP = path.join(MYSQL_BIN_DIR, 'mysqldump.exe');

const HOST = process.env.DB_HOST && process.env.DB_HOST !== 'localhost-unconfigured'
  ? process.env.DB_HOST
  : '127.0.0.1';
const PORT = process.env.DB_MASTER_PORT || process.env.DB_PORT || '3306';
const USER = process.env.DB_USER || 'root';
const PASSWORD = process.env.DB_PASSWORD || '';
const TEST_DB = process.env.TEST_DB_NAME || 'scenic_ai_test';
const SOURCE_DB = process.env.SOURCE_DB_NAME || 'scenic_ai';

/** 公共连接参数 */
function connArgs() {
  const args = ['-h', HOST, '-P', String(PORT), '-u', USER];
  if (PASSWORD) args.push(`-p${PASSWORD}`);
  return args;
}

/** 执行一条 SQL（无输出） */
function runSql(sql, database) {
  return new Promise((resolve, reject) => {
    const args = [...connArgs(), '--default-character-set=utf8mb4', '-e', sql];
    if (database) args.push(database);
    const child = spawn(MYSQL, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '';
    child.stderr.on('data', (d) => { err += d.toString(); });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`mysql 执行失败(${code}): ${err.trim() || sql}`));
    });
  });
}

/** 把源库 dump 直接灌进测试库（流式，不落中间文件） */
function cloneDatabase() {
  return new Promise((resolve, reject) => {
    const dump = spawn(MYSQLDUMP, [
      ...connArgs(),
      '--single-transaction',
      '--skip-lock-tables',
      '--no-tablespaces',
      '--set-gtid-purged=OFF',
      '--default-character-set=utf8mb4',
      '--routines',
      '--events',
      SOURCE_DB,
    ], { stdio: ['ignore', 'pipe', 'pipe'] });

    const load = spawn(MYSQL, [...connArgs(), '--default-character-set=utf8mb4', TEST_DB], {
      stdio: ['pipe', 'ignore', 'pipe'],
    });

    let dumpErr = '';
    let loadErr = '';
    dump.stderr.on('data', (d) => { dumpErr += d.toString(); });
    load.stderr.on('data', (d) => { loadErr += d.toString(); });
    dump.stdout.pipe(load.stdin);

    let done = 0;
    const finish = () => {
      done += 1;
      if (done < 2) return;
      if (loadErr.trim()) reject(new Error(`导入测试库失败: ${loadErr.trim()}`));
      else if (dumpErr.trim()) reject(new Error(`导出源库失败: ${dumpErr.trim()}`));
      else resolve();
    };
    dump.on('error', reject);
    load.on('error', reject);
    dump.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(`mysqldump 退出码 ${code}: ${dumpErr.trim()}`));
        return;
      }
      finish();
    });
    load.on('close', finish);
  });
}

async function main() {
  const started = Date.now();
  await runSql(`DROP DATABASE IF EXISTS \`${TEST_DB}\`; CREATE DATABASE \`${TEST_DB}\` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci;`);
  await cloneDatabase();
  // 测试库不和从库打交道：显式确认 admin 账号存在（登录用例依赖 admin / admin123）
  await runSql(
    `INSERT INTO admin_user (username, password_hash, role, nickname, status)
     SELECT 'admin', password_hash, 'admin', '管理员', 'active'
     FROM \`${SOURCE_DB}\`.admin_user WHERE username = 'admin'
     ON DUPLICATE KEY UPDATE status = 'active';`,
    TEST_DB,
  );
  console.log(`[test-db] ${TEST_DB} 已重建（源库 ${SOURCE_DB}，耗时 ${Date.now() - started}ms）`);
}

main().catch((err) => {
  console.error(`[test-db] 重建失败: ${err.message}`);
  process.exit(1);
});
