﻿﻿﻿/**
 * @file 成员C 专属数据库：auth.db
 * @author 第八组（成员C）
 * @date 2026-11-03
 * @description 存放 admin_user（后台账户）、product（商品）两张表。
 *              与其他成员的 db 文件独立，迁移时只需替换这里的 getDb() 实现。
 */
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { fileURLToPath } from 'node:url';
import { createLogger } from '../common/logger.js';

const logger = createLogger('auth-db');

// ============ 内容管理（成员C的 content/adminContent 路由使用） ============
export type ContentType = 'carousel' | 'scenic' | 'route' | 'announcement' | 'about';

// ============ 用户/商品（成员C的 c-auth-product 分支） ============

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// 成员C 的数据库：放到系统临时目录，绕开 backend 目录的锁问题
// TODO: 生产环境改回 backend/data/auth.db
const os = await import('node:os');
const DB_PATH = path.resolve(os.tmpdir(), 'whoisthe4th-auth.db');
const DB_DIR = path.dirname(DB_PATH);
console.log('[auth-db] DB_PATH=', DB_PATH);

let db: Database.Database | null = null;

/** 获取 C 模块专属的 SQLite 数据库单例 */
export function getAuthDb(): Database.Database {
  if (!db) {
    fs.mkdirSync(DB_DIR, { recursive: true });
    db = new Database(DB_PATH);
    // tsx 运行时 pragma WAL 会导致 SQLITE_CANTOPEN，auth.db 暂不开启 WAL
    initTables(db);
    seedDefaultAdmin(db);
    seedDefaultProducts(db);
    backfillProductImages(db);
  }
  return db;
}

/** 安全补列：SQLite 不支持 ALTER TABLE ADD COLUMN IF NOT EXISTS，需要手动检查 */
function addColumnIfNotExists(db: Database.Database, table: string, column: string, ddl: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!cols.some(c => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
  }
}

/** 初始化数据表（幂等） */
function initTables(database: Database.Database): void {
  database.exec(`
    -- 后台用户表（含 role + status + 全部外部身份绑定列）
    CREATE TABLE IF NOT EXISTS admin_user (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      username      TEXT    NOT NULL UNIQUE,
      password_hash TEXT    NOT NULL,
      role          TEXT    NOT NULL DEFAULT 'user',
      nickname      TEXT,
      status        TEXT    NOT NULL DEFAULT 'active',
      email         TEXT,
      phone         TEXT,
      wechat_openid TEXT,
      sso_uid       TEXT,
      cert_fingerprint TEXT,
      created_at    DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at    DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_admin_user_username ON admin_user(username);
    CREATE INDEX IF NOT EXISTS idx_admin_user_role     ON admin_user(role);

    -- 商品表
    CREATE TABLE IF NOT EXISTS product (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      name         TEXT    NOT NULL,
      description  TEXT,
      price        REAL    NOT NULL DEFAULT 0,
      stock        INTEGER NOT NULL DEFAULT 0,
      category     TEXT,
      image_url    TEXT,
      created_at   DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at   DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_product_category ON product(category);
    CREATE INDEX IF NOT EXISTS idx_product_name     ON product(name);

    -- 商品点赞/收藏记录（同一用户对同一商品同一动作去重）
    CREATE TABLE IF NOT EXISTS product_like (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL,
      user_id    TEXT    NOT NULL DEFAULT 'anonymous',
      action     TEXT    NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(product_id, user_id, action)
    );

    CREATE INDEX IF NOT EXISTS idx_product_like_pid ON product_like(product_id);

    -- CMS 内容表（content / adminContent 路由使用）
    CREATE TABLE IF NOT EXISTS content (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      type        TEXT    NOT NULL,
      title       TEXT    NOT NULL,
      subtitle    TEXT,
      content     TEXT,
      image_url   TEXT,
      extra_json  TEXT,
      sort_order  INTEGER NOT NULL DEFAULT 0,
      published   INTEGER NOT NULL DEFAULT 1,
      created_at  DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at  DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_content_type      ON content(type);
    CREATE INDEX IF NOT EXISTS idx_content_published ON content(published);
  `);

  // 对已存在的老库（队友之前的 auth.db）幂等补列
  migrateSchema(database);
}

/** 对已存在的老库补列（队友 main 之前只做了账号密码，现在加统一认证外部身份列） */
function migrateSchema(db: Database.Database): void {
  addColumnIfNotExists(db, 'admin_user', 'status', "TEXT NOT NULL DEFAULT 'active'");
  addColumnIfNotExists(db, 'admin_user', 'email', 'TEXT');
  addColumnIfNotExists(db, 'admin_user', 'phone', 'TEXT');
  addColumnIfNotExists(db, 'admin_user', 'wechat_openid', 'TEXT');
  addColumnIfNotExists(db, 'admin_user', 'sso_uid', 'TEXT');
  addColumnIfNotExists(db, 'admin_user', 'cert_fingerprint', 'TEXT');

  // 商品互动字段（首页热度排序 + 点赞收藏持久化，全站唯一商品数据源 = SQLite）
  addColumnIfNotExists(db, 'product', 'like_count', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfNotExists(db, 'product', 'favorite_count', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfNotExists(db, 'product', 'sales', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfNotExists(db, 'product', 'status', 'INTEGER NOT NULL DEFAULT 1');

  // SQLite UNIQUE 索引允许 NULL，一个用户可绑多个外部身份通道
  try { db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_admin_user_email ON admin_user(email)'); } catch { /* 忽略 */ }
  try { db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_admin_user_phone ON admin_user(phone)'); } catch { /* 忽略 */ }
  try { db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_admin_user_wechat ON admin_user(wechat_openid)'); } catch { /* 忽略 */ }
  try { db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_admin_user_sso ON admin_user(sso_uid)'); } catch { /* 忽略 */ }
  try { db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_admin_user_cert ON admin_user(cert_fingerprint)'); } catch { /* 忽略 */ }
}

/** 首次启动时写入一个默认管理员（username=admin, password=admin123） */
function seedDefaultAdmin(database: Database.Database): void {
  const count = database.prepare('SELECT COUNT(*) AS c FROM admin_user').get() as { c: number };
  if (count.c === 0) {
    void (async () => {
      const bcrypt = (await import('bcryptjs')).default;
      const hash = bcrypt.hashSync('admin123', 10);
      database
        .prepare(
          `INSERT INTO admin_user (username, password_hash, role, nickname) VALUES (?, ?, ?, ?)`
        )
        .run('admin', hash, 'admin', '超级管理员');
      logger.INFO('已创建默认管理员账户 admin / admin123');
    })();
  }
}

/** 首次启动时写入一批示例商品（首页「特色商品」/ 商城 /shop / 后台商品管理共用这批数据） */
function seedDefaultProducts(database: Database.Database): void {
  const count = database.prepare('SELECT COUNT(*) AS c FROM product').get() as { c: number };
  if (count.c > 0) return;

  // 图片为前端本地静态资源（frontend/public/images/products/），不走外链图床
  const rows = [
    ['西湖龙井茶叶礼盒', '特级明前龙井 100g 礼盒装，适合伴手礼', 388.00, 200, '特产', '/images/products/longjing-tea.png', 42, 18, 76],
    ['王星记扇子', '杭州老字号王星记真丝手绘折扇', 128.00, 500, '纪念品', '/images/products/wangxingji-fan.png', 23, 11, 132],
    ['西湖绸伞', '杭州特色丝绸伞，西湖十景图案', 218.00, 150, '纪念品', '/images/products/silk-umbrella.png', 31, 15, 58],
    ['张小泉剪刀套装', '百年老字号张小泉家用剪刀四件套', 99.00, 800, '日用品', '/images/products/scissors-set.png', 17, 6, 201],
    ['龙井茶糕', '龙井绿茶风味传统糕点，伴手礼首选', 58.00, 300, '食品', '/images/products/tea-cake.png', 28, 9, 155],
    ['西湖十景明信片', '手绘版西湖十景明信片套装 10张', 38.00, 1000, '文创', '/images/products/postcards.png', 15, 4, 312],
  ] as const;

  const stmt = database.prepare(
    `INSERT INTO product (name, description, price, stock, category, image_url, like_count, favorite_count, sales)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const insertMany = database.transaction(
    (items: readonly (readonly [string, string, number, number, string, string, number, number, number])[]) => {
      for (const row of items) stmt.run(...row);
    }
  );
  insertMany(rows);
  logger.INFO(`已写入 ${rows.length} 条示例商品 seed`);
}

/** 给没有图片的历史商品按分类补一张示意图（幂等，只补空值） */
function backfillProductImages(database: Database.Database): void {
  const categoryImages: Record<string, string> = {
    文创: 'https://trae-api-cn.mchost.guru/api/ide/v1/text_to_image?prompt=%E6%99%AF%E5%8C%BA%E6%96%87%E5%88%9B%E5%95%86%E5%93%81%20%E5%86%B0%E7%AE%B1%E8%B4%B4%20%E6%98%8E%E4%BF%A1%E7%89%87%20%E6%96%87%E5%88%9B%E5%91%A8%E8%BE%B9&image_size=square_hd',
    纪念: 'https://trae-api-cn.mchost.guru/api/ide/v1/text_to_image?prompt=%E6%99%AF%E5%8C%BA%E7%BA%AA%E5%BF%B5%E5%B8%81%20%E5%BE%BD%E7%AB%A0%20%E9%92%A5%E5%8C%99%E6%89%A3%20%E7%BA%AA%E5%BF%B5%E5%93%81&image_size=square_hd',
    食品: 'https://trae-api-cn.mchost.guru/api/ide/v1/text_to_image?prompt=%E6%99%AF%E5%8C%BA%E7%89%B9%E4%BA%A7%20%E6%A1%82%E8%8A%B1%E7%B3%95%20%E8%8C%B6%E5%8F%B6%20%E7%A4%BC%E7%9B%92&image_size=square_hd',
    票券: 'https://trae-api-cn.mchost.guru/api/ide/v1/text_to_image?prompt=%E6%99%AF%E5%8C%BA%E9%97%A8%E7%A5%A8%20%E9%80%9A%E7%A5%A8%20%E7%A5%A8%E5%88%B8&image_size=square_hd',
  };
  const stmt = database.prepare(
    `UPDATE product SET image_url = ? WHERE category = ? AND (image_url IS NULL OR image_url = '')`
  );
  for (const [category, url] of Object.entries(categoryImages)) {
    stmt.run(url, category);
  }
}

/** 关闭数据库（测试用） */
export function closeAuthDb(): void {
  if (db) {
    db.close();
    db = null;
  }
}

// ===================== admin_user 便捷函数 =====================

export type UserRole = 'admin' | 'user';

export interface AdminUser {
  id: number;
  username: string;
  password_hash: string;
  role: UserRole;
  nickname: string | null;
  created_at: string;
  updated_at: string;
}

/** 按用户名查询（登录/注册时校验用） */
export function findUserByUsername(username: string): AdminUser | null {
  return getAuthDb()
    .prepare('SELECT * FROM admin_user WHERE username = ?')
    .get(username) as AdminUser | null;
}

/** 按 id 查询 */
export function findUserById(id: number): AdminUser | null {
  return getAuthDb().prepare('SELECT * FROM admin_user WHERE id = ?').get(id) as AdminUser | null;
}

/**
 * 新增用户
 * @returns 新插入行的 id
 */
export function createUser(input: {
  username: string;
  passwordHash: string;
  role?: UserRole;
  nickname?: string;
}): number {
  const info = getAuthDb()
    .prepare(
      `INSERT INTO admin_user (username, password_hash, role, nickname) VALUES (?, ?, ?, ?)`
    )
    .run(
      input.username,
      input.passwordHash,
      input.role ?? 'user',
      input.nickname ?? null
    );
  return Number(info.lastInsertRowid);
}

// ===================== product 便捷函数 =====================

export interface Product {
  id: number;
  name: string;
  description: string | null;
  price: number;
  stock: number;
  category: string | null;
  image_url: string | null;
  like_count?: number;
  favorite_count?: number;
  sales?: number;
  status?: number;
  created_at: string;
  updated_at: string;
}

export interface ProductInput {
  name: string;
  description?: string;
  price: number;
  stock: number;
  category?: string;
  imageUrl?: string;
}

/** 商品列表（支持可选 category 过滤） */
export function listProducts(category?: string): Product[] {
  const sql = category
    ? 'SELECT * FROM product WHERE category = ? ORDER BY id DESC'
    : 'SELECT * FROM product ORDER BY id DESC';
  return (category
    ? getAuthDb().prepare(sql).all(category)
    : getAuthDb().prepare(sql).all()) as Product[];
}

export function findProductById(id: number): Product | null {
  return getAuthDb().prepare('SELECT * FROM product WHERE id = ?').get(id) as Product | null;
}

export function createProduct(input: ProductInput): number {
  const now = new Date().toISOString();
  const info = getAuthDb()
    .prepare(
      `INSERT INTO product (name, description, price, stock, category, image_url, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      input.name,
      input.description ?? null,
      input.price,
      input.stock,
      input.category ?? null,
      input.imageUrl ?? null,
      now,
      now
    );
  return Number(info.lastInsertRowid);
}

export function updateProduct(id: number, input: Partial<ProductInput>): number {
  const existing = findProductById(id);
  if (!existing) return 0;
  const now = new Date().toISOString();
  const stmt = getAuthDb().prepare(`
    UPDATE product
    SET name = COALESCE(?, name),
        description = COALESCE(?, description),
        price = COALESCE(?, price),
        stock = COALESCE(?, stock),
        category = COALESCE(?, category),
        image_url = COALESCE(?, image_url),
        updated_at = ?
    WHERE id = ?
  `);
  const info = stmt.run(
    input.name ?? existing.name,
    input.description ?? existing.description,
    input.price ?? existing.price,
    input.stock ?? existing.stock,
    input.category ?? existing.category,
    input.imageUrl ?? existing.image_url,
    now,
    id
  );
  return info.changes;
}

export function deleteProduct(id: number): number {
  const info = getAuthDb().prepare('DELETE FROM product WHERE id = ?').run(id);
  return info.changes;
}

/** 首页热销商品：按点赞、销量排序（status=1 只取上架） */
export function listHotProducts(limit = 6): Product[] {
  return getAuthDb()
    .prepare(
      `SELECT * FROM product WHERE status = 1
       ORDER BY like_count DESC, sales DESC, id ASC LIMIT ?`
    )
    .all(limit) as Product[];
}

/** 上架商品总数（首页统计用） */
export function countProducts(): number {
  const row = getAuthDb()
    .prepare('SELECT COUNT(*) AS c FROM product WHERE status = 1')
    .get() as { c: number };
  return row?.c ?? 0;
}

/** 商品点赞/收藏切换（同一用户同一动作幂等，返回切换后的状态与计数） */
export function toggleProductReaction(
  productId: number,
  userId: string,
  action: 'like' | 'favorite'
): { active: boolean; count: number } {
  const db = getAuthDb();
  const column = action === 'like' ? 'like_count' : 'favorite_count';
  const existing = db
    .prepare('SELECT id FROM product_like WHERE product_id = ? AND user_id = ? AND action = ?')
    .get(productId, userId, action) as { id: number } | undefined;

  if (existing) {
    db.prepare('DELETE FROM product_like WHERE id = ?').run(existing.id);
    db.prepare(`UPDATE product SET ${column} = MAX(${column} - 1, 0) WHERE id = ?`).run(productId);
  } else {
    db.prepare('INSERT OR IGNORE INTO product_like (product_id, user_id, action) VALUES (?, ?, ?)').run(
      productId,
      userId,
      action
    );
    db.prepare(`UPDATE product SET ${column} = ${column} + 1 WHERE id = ?`).run(productId);
  }

  const row = db.prepare(`SELECT ${column} AS c FROM product WHERE id = ?`).get(productId) as
    | { c: number }
    | undefined;
  return { active: !existing, count: row?.c ?? 0 };
}

/** 某用户收藏的上架商品（按收藏先后倒序，供「我的收藏」页） */
export function listFavoriteProducts(userId: string): Product[] {
  return getAuthDb()
    .prepare(
      `SELECT p.* FROM product p
       JOIN product_like pl ON pl.product_id = p.id
       WHERE pl.user_id = ? AND pl.action = 'favorite' AND p.status = 1
       ORDER BY pl.id DESC`
    )
    .all(userId) as Product[];
}

/** 某用户对某商品的点赞/收藏状态（详情页回显用） */
export function getProductReactionState(
  productId: number,
  userId: string
): { liked: boolean; favorited: boolean } {
  const rows = getAuthDb()
    .prepare('SELECT action FROM product_like WHERE product_id = ? AND user_id = ?')
    .all(productId, userId) as Array<{ action: string }>;
  return {
    liked: rows.some((r) => r.action === 'like'),
    favorited: rows.some((r) => r.action === 'favorite')
  };
}
