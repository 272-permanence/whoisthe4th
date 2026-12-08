import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

const dbPath = path.resolve(os.tmpdir(), 'whoisthe4th-auth.db');
const snapshotPath = fileURLToPath(new URL('../sql/05_product_snapshot_sqlite.sql', import.meta.url));

if (!fs.existsSync(dbPath)) {
  throw new Error(`未找到 ${dbPath}，请先启动一次后端再执行商品同步`);
}

const db = new Database(dbPath);
try {
  db.exec(fs.readFileSync(snapshotPath, 'utf8'));
  const { count } = db.prepare('SELECT COUNT(*) AS count FROM product').get();
  console.log(`商品快照同步完成：${count} 件商品，数据库：${dbPath}`);
} finally {
  db.close();
}
