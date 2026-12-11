// 运行: cd backend; node scripts/verify-db.js
// 比对：1) 本地 MySQL 所有表的 CREATE 定义  vs  仓库 sql/ 目录
//       2) 关键表的行数和代表行  vs  仓库种子 SQL
import fs from 'fs';
import path from 'path';
import mysql from 'mysql2/promise';
import dotenv from 'dotenv';
dotenv.config();

const DB = process.env.DB_NAME || 'scenic_ai';
const HOST = process.env.DB_MASTER_HOST || '127.0.0.1';
const PORT = Number(process.env.DB_MASTER_PORT || 3306);
const USER = process.env.DB_USER || 'root';
const PASS = process.env.DB_PASSWORD || '';

console.log(`[DB] ${USER}@${HOST}:${PORT}/${DB}`);

const conn = await mysql.createConnection({ host: HOST, port: PORT, user: USER, password: PASS, database: DB, multipleStatements: true });

// ---- 1) 所有实际表 ----
const [tables] = await conn.execute(`
  SELECT TABLE_NAME, TABLE_COMMENT, TABLE_ROWS, AUTO_INCREMENT, CREATE_TIME, UPDATE_TIME
  FROM information_schema.TABLES WHERE TABLE_SCHEMA=? ORDER BY TABLE_NAME`, [DB]);

console.log(`\n=== [1] 本地 MySQL 表清单 (${tables.length} 张) ===`);
for (const t of tables) {
  const [rows] = await conn.execute(`SHOW CREATE TABLE \`${t.TABLE_NAME}\``);
  const createSQL = rows[0]['Create Table'];
  const tableInfo = { name: t.TABLE_NAME, comment: t.TABLE_COMMENT, createTime: t.CREATE_TIME, updateTime: t.UPDATE_TIME, createSQL };
  // 提取行数
  const [cnt] = await conn.execute(`SELECT COUNT(*) AS c FROM \`${t.TABLE_NAME}\``);
  console.log(`  - ${t.TABLE_NAME.padEnd(26)} | rows=${cnt[0].c.toString().padStart(5)} | ${t.TABLE_COMMENT || ''}${t.UPDATE_TIME ? ' | 更新: ' + t.UPDATE_TIME : ''}`);
  tableInfo.rowCount = cnt[0].c;
  globalThis.__tables = globalThis.__tables || [];
  globalThis.__tables.push(tableInfo);
}

// ---- 2) 列出仓库 SQL 文件 ----
const sqlDir = path.resolve('sql');
const repoSQLFiles = fs.readdirSync(sqlDir).filter(f => f.endsWith('.sql')).sort();
console.log(`\n=== [2] 仓库 sql/ 文件 (${repoSQLFiles.length} 个) ===`);
repoSQLFiles.forEach(f => console.log(`  - ${f}`));

// 从所有仓库 SQL 里 parse 出 CREATE TABLE 里的表名
const repoTablesFromSQL = new Set();
const repoTableCreates = {};
for (const file of repoSQLFiles) {
  const content = fs.readFileSync(path.join(sqlDir, file), 'utf8');
  // 匹配 CREATE TABLE `xxx` (
  const re = /CREATE\s+(?:TABLE\s+IF\s+NOT\s+EXISTS|TABLE)\s+`?([a-zA-Z_][a-zA-Z0-9_]*)`?/gi;
  let m;
  while ((m = re.exec(content)) !== null) {
    repoTablesFromSQL.add(m[1].toLowerCase());
  }
}

const localTableNames = new Set(globalThis.__tables.map(t => t.name.toLowerCase()));
const onlyLocal = [...localTableNames].filter(n => !repoTablesFromSQL.has(n)).sort();
const onlyRepo  = [...repoTablesFromSQL].filter(n => !localTableNames.has(n)).sort();

console.log(`\n=== [3] 表集合差异 ===`);
console.log(`  本地有但仓库 SQL 没建表的 (${onlyLocal.length}): ${onlyLocal.join(', ') || '(无)'}`);
console.log(`  仓库 SQL 里声明但本地不存在的 (${onlyRepo.length}): ${onlyRepo.join(', ') || '(无)'}`);

// ---- 3) 关键字段 & 索引 & 触发器 ----
console.log(`\n=== [4] 关键表字段/索引/触发器 ===`);
const KEY_TABLES = ['interaction_log','sentiment_data','operation_log','error_log','login_log','lost_found','product','product_like','poi','route','digital_human_config','admin_user','t_role','t_user_role','knowledge_doc','conversation','chat_session'];

for (const name of KEY_TABLES) {
  try {
    const [cols] = await conn.execute(`SHOW COLUMNS FROM \`${name}\``);
    const [idxs] = await conn.execute(`SHOW INDEX FROM \`${name}\``);
    const [tri]  = await conn.execute(`SHOW TRIGGERS LIKE '${name}'`);
    console.log(`\n--- ${name} (${cols.length} 列, ${new Set(idxs.map(i=>i.Key_name)).size} 索引, ${tri.length} 触发器) ---`);
    cols.forEach(c => console.log(`    ${c.Field.padEnd(24)} ${c.Type.padEnd(22)} ${c.Null==='NO'?'NOT NULL':'NULL'.padEnd(9)} ${c.Default !== null ? 'DEFAULT='+c.Default : ''} ${c.Key ? '['+c.Key+']' : ''}`));
    if (idxs.length) {
      const byKey = {};
      for (const i of idxs) {
        byKey[i.Key_name] = byKey[i.Key_name] || { unique: i.Non_unique===0, cols: [] };
        byKey[i.Key_name].cols.push(i.Column_name);
      }
      console.log(`  索引: ${Object.entries(byKey).map(([k,v]) => (v.unique?'UNIQUE ':'INDEX ')+k+'('+v.cols.join(',')+')').join(', ')}`);
    }
    if (tri.length) console.log(`  触发器: ${tri.map(t=>`${t.TRIGGER_NAME} ${t.STATEMENT}`).join(' | ')}`);
  } catch (e) {
    console.log(`  ${name}: ${e.message}`);
  }
}

// ---- 4) 种子数据快照 ----
console.log(`\n=== [5] 种子数据快照 ===`);
const SNAPSHOT = [
  ['digital_human_config', 'config_key', 'config_value'],
  ['poi', 'id,name,category,status', 'id ASC'],
  ['route','id,name,theme,estimated_minutes','id ASC'],
  ['lost_found','id,type,category,title,status','id ASC LIMIT 15'],
  ['product','id,name,category,status,like_count,favorite_count,sales','id ASC'],
  ['admin_user','username,role,status','username'],
];
for (const [tbl, cols, order] of SNAPSHOT) {
  try {
    const [cnt] = await conn.execute(`SELECT COUNT(*) c FROM \`${tbl}\``);
    const [rows] = await conn.execute(`SELECT ${cols} FROM \`${tbl}\` ORDER BY ${order} LIMIT 5`);
    console.log(`\n  ${tbl}  总行=${cnt[0].c}  前5行:`);
    rows.forEach(r => console.log('    ' + JSON.stringify(r)));
  } catch (e) {
    console.log(`  ${tbl}: ${e.message}`);
  }
}

// ---- 5) SQLite 文件（orderStore/authDb）----
import { readFileSync } from 'fs';
const sqlitePaths = [
  path.resolve('src/services/orderStore.ts'),
  path.resolve('src/services/authDb.ts'),
];
console.log(`\n=== [6] SQLite 内部文件 ===`);
for (const f of sqlitePaths) {
  if (fs.existsSync(f)) {
    const c = fs.readFileSync(f, 'utf8');
    const m = c.match(/sqlite|SQLite|better-sqlite|node:sqlite/g);
    console.log(`  ${path.basename(f)}: SQLite 关键字=${m ? m.length : 0}`);
  }
}

await conn.end();
console.log('\n✓ verify-done');
