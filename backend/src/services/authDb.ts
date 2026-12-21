/**
 * @file 成员C 数据访问层：后台账号 admin_user / 商品 product / 点赞收藏 product_like / CMS 内容 content
 * @author 第八组（成员C）
 * @date 2026-11-03（初版 SQLite）/ 2026-12-08（迁移到 MySQL，全部改为异步）
 * @description
 *   1. 业务数据唯一来源 = MySQL（库 scenic_ai），复用 analytics/db.ts 的 master 连接池，本模块不再单独建池；
 *   2. 所有导出函数返回 Promise，SQL 占位符仍为 ?，调用方必须 await；
 *   3. 读写一律走主库：商品 / 账号写后必须立刻读到（新增商品后列表可见、改密码后立刻生效），
 *      单实例部署时与从库无差别，主从部署时也避免复制延迟造成「写完读不到」；
 *   4. 只做幂等建表 / 补列 / 改类型，不写死商品种子数据（商品基准由 sql/06_product_mysql_seed.sql 决定）；
 *      仅当 admin_user 整表为空时补一个演示管理员，避免全新库无法登录后台。
 */
import bcrypt from 'bcryptjs';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { executeReadMaster, executeRawDdl, executeWrite, getMasterPool, type SqlParam } from '../analytics/db.js';
import { createLogger } from '../common/logger.js';

const logger = createLogger('auth-db');

// ============ 内容管理（成员C 的 content/adminContent 路由使用） ============
export type ContentType = 'scenic' | 'announcement';

// ============ 用户/商品（成员C 的 c-auth-product 分支） ============

export type UserRole = 'admin' | 'user';
export type UserStatus = 'active' | 'disabled';

export interface AdminUser {
  id: number;
  username: string;
  password_hash: string;
  role: UserRole;
  nickname: string | null;
  status: UserStatus;
  email: string | null;
  phone: string | null;
  wechat_openid: string | null;
  sso_uid: string | null;
  cert_fingerprint: string | null;
  created_at: string;
  updated_at: string;
}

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

/* =====================================================================
 * 一、表结构初始化（幂等，进程内只跑一次）
 * ===================================================================== */

let schemaReady: Promise<void> | null = null;

/**
 * 确保 MySQL 侧表结构就绪（幂等）
 * 失败时清空缓存，下次调用可重试；调用方直接 await 即可。
 */
export function ensureAuthSchema(): Promise<void> {
  if (!schemaReady) {
    schemaReady = initSchema().catch((error: unknown) => {
      schemaReady = null;
      throw error;
    });
  }
  return schemaReady;
}

/** 建表 + 补列 + 改类型（全部幂等，不 DROP、不动已有数据） */
async function initSchema(): Promise<void> {
  // admin_user：MySQL 版已存在（rbac.sql），这里兜底建表并补齐外部身份列
  await executeWrite(`
    CREATE TABLE IF NOT EXISTS admin_user (
      id               BIGINT       NOT NULL AUTO_INCREMENT,
      username         VARCHAR(64)  NOT NULL,
      password_hash    VARCHAR(255) NOT NULL,
      display_name     VARCHAR(64)  DEFAULT NULL,
      nickname         VARCHAR(64)  DEFAULT NULL,
      role             VARCHAR(20)  NOT NULL DEFAULT 'user',
      status           VARCHAR(20)  NOT NULL DEFAULT 'active',
      email            VARCHAR(128) DEFAULT NULL,
      phone            VARCHAR(32)  DEFAULT NULL,
      wechat_openid    VARCHAR(128) DEFAULT NULL,
      sso_uid          VARCHAR(128) DEFAULT NULL,
      cert_fingerprint VARCHAR(128) DEFAULT NULL,
      last_login_at    DATETIME     DEFAULT NULL,
      created_at       TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at       DATETIME     DEFAULT NULL,
      PRIMARY KEY (id),
      UNIQUE KEY uk_admin_user_username (username)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='后台账号（成员C）'
  `);

  // product：与 sql/04_product_like.sql 保持一致，已存在时跳过
  await executeWrite(`
    CREATE TABLE IF NOT EXISTS product (
      id             INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      name           VARCHAR(200) NOT NULL,
      description    MEDIUMTEXT    NULL,
      price          DECIMAL(10,2) NOT NULL DEFAULT 0,
      stock          INT UNSIGNED  NOT NULL DEFAULT 0,
      category       VARCHAR(100)  NULL,
      image_url      VARCHAR(500)  NULL,
      like_count     INT UNSIGNED  NOT NULL DEFAULT 0,
      favorite_count INT UNSIGNED  NOT NULL DEFAULT 0,
      sales          INT UNSIGNED  NOT NULL DEFAULT 0,
      status         TINYINT       NOT NULL DEFAULT 1,
      created_at     TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at     DATETIME      DEFAULT NULL,
      INDEX idx_product_category (category),
      INDEX idx_product_status (status),
      INDEX idx_product_like (like_count)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='商品表（首页展示 + 点赞收藏持久化）'
  `);

  await executeWrite(`
    CREATE TABLE IF NOT EXISTS product_like (
      id         BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      product_id INT UNSIGNED NOT NULL,
      user_id    VARCHAR(100) NOT NULL DEFAULT 'anonymous',
      action     ENUM('like','favorite') NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uk_product_user_action (product_id, user_id, action),
      INDEX idx_product_id (product_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='商品点赞/收藏记录（去重 + 持久化）'
  `);

  // content：MySQL 侧原本没有这张表，等价迁移自 SQLite 版 DDL
  await executeWrite(`
    CREATE TABLE IF NOT EXISTS content (
      id         BIGINT       NOT NULL AUTO_INCREMENT,
      type       VARCHAR(32)  NOT NULL,
      title      VARCHAR(255) NOT NULL,
      subtitle   VARCHAR(255) DEFAULT NULL,
      content    MEDIUMTEXT   DEFAULT NULL,
      image_url  VARCHAR(500) DEFAULT NULL,
      extra_json MEDIUMTEXT   DEFAULT NULL,
      sort_order INT          NOT NULL DEFAULT 0,
      published  TINYINT      NOT NULL DEFAULT 1,
      created_at TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME      DEFAULT NULL,
      PRIMARY KEY (id),
      INDEX idx_content_type (type),
      INDEX idx_content_published (published)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='CMS 内容（成员C）'
  `);

  await ensureUpdatedAtTriggers();
  await ensureAdminUserColumns();
  await normalizeAdminUserTypes();
  await bootstrapDefaultAdmin();
  logger.INFO('auth 模块 MySQL 表结构已就绪');
}

/** MySQL 5.5 双时间戳兼容：每张表只有一个 TIMESTAMP 带默认值，
 *  updated_at 用 DATETIME + BEFORE UPDATE 触发器自动刷新 */
async function ensureUpdatedAtTriggers(): Promise<void> {
  const tables = ['admin_user', 'product', 'content'];
  for (const table of tables) {
    const triggerName = `trg_${table}_updated_at`;
    await executeRawDdl(`DROP TRIGGER IF EXISTS ${triggerName}`);
    await executeRawDdl(`
      CREATE TRIGGER ${triggerName}
      BEFORE UPDATE ON ${table}
      FOR EACH ROW
      SET NEW.updated_at = NOW()
    `);
  }
  logger.INFO(`MySQL 5.5 兼容：${tables.join(', ')} 的 updated_at 触发器已就绪`);
}

/** 当前库里某张表的列名 → 数据类型（information_schema 替代 SQLite 的 PRAGMA table_info） */
async function listColumns(table: string): Promise<Map<string, string>> {
  const rows = await executeReadMaster<RowDataPacket[]>(
    `SELECT COLUMN_NAME AS column_name, DATA_TYPE AS data_type
       FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?`,
    [table]
  );
  return new Map(rows.map((row) => [String(row.column_name).toLowerCase(), String(row.data_type).toLowerCase()]));
}

/** 幂等补列（MySQL 不支持 ADD COLUMN IF NOT EXISTS，先查 information_schema） */
async function addColumnIfMissing(table: string, column: string, ddl: string): Promise<void> {
  const columns = await listColumns(table);
  if (columns.has(column)) return;
  await executeRawDdl(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
  logger.INFO(`admin_user 补列 ${column}`);
}

/** 索引是否已存在 */
async function indexExists(table: string, index: string): Promise<boolean> {
  const rows = await executeReadMaster<RowDataPacket[]>(
    `SELECT 1 FROM information_schema.STATISTICS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ? LIMIT 1`,
    [table, index]
  );
  return rows.length > 0;
}

/** 幂等建唯一索引（外部身份一个用户一个通道只能绑一次） */
async function addUniqueIndexIfMissing(table: string, index: string, columns: string): Promise<void> {
  if (await indexExists(table, index)) return;
  await executeRawDdl(`ALTER TABLE ${table} ADD UNIQUE KEY ${index} (${columns})`);
  logger.INFO(`admin_user 补唯一索引 ${index}`);
}

/** 补齐统一认证用到的外部身份列（老库只有 username / password_hash） */
async function ensureAdminUserColumns(): Promise<void> {
  await addColumnIfMissing('admin_user', 'nickname', "VARCHAR(64) DEFAULT NULL COMMENT '显示名称'");
  await addColumnIfMissing('admin_user', 'email', "VARCHAR(128) DEFAULT NULL COMMENT '邮箱通道'");
  await addColumnIfMissing('admin_user', 'phone', "VARCHAR(32) DEFAULT NULL COMMENT '手机号通道'");
  await addColumnIfMissing('admin_user', 'wechat_openid', "VARCHAR(128) DEFAULT NULL COMMENT '微信 openid'");
  await addColumnIfMissing('admin_user', 'sso_uid', "VARCHAR(128) DEFAULT NULL COMMENT '统一认证学号/工号'");
  await addColumnIfMissing('admin_user', 'cert_fingerprint', "VARCHAR(128) DEFAULT NULL COMMENT '证书指纹'");

  await addUniqueIndexIfMissing('admin_user', 'uk_admin_user_email', 'email');
  await addUniqueIndexIfMissing('admin_user', 'uk_admin_user_phone', 'phone');
  await addUniqueIndexIfMissing('admin_user', 'uk_admin_user_wechat', 'wechat_openid');
  await addUniqueIndexIfMissing('admin_user', 'uk_admin_user_sso', 'sso_uid');
  await addUniqueIndexIfMissing('admin_user', 'uk_admin_user_cert', 'cert_fingerprint');

  // 老库用 display_name 存显示名，这里回填到 nickname（幂等，不覆盖已有 nickname）
  await executeWrite(
    `UPDATE admin_user SET nickname = display_name
      WHERE (nickname IS NULL OR nickname = '') AND display_name IS NOT NULL AND display_name <> ''`
  );
}

/**
 * 统一 role / status 的存储类型（幂等）
 * - role：enum('admin','operator') → VARCHAR(20) DEFAULT 'user'（代码会写 user / operator / admin）
 * - status：tinyint(1) → VARCHAR(20) DEFAULT 'active'（登录判断读的是 status === 'disabled'）
 */
async function normalizeAdminUserTypes(): Promise<void> {
  const columns = await listColumns('admin_user');

  if (columns.get('role') !== 'varchar') {
    await executeRawDdl(
      "ALTER TABLE admin_user MODIFY COLUMN role VARCHAR(20) NOT NULL DEFAULT 'user' COMMENT '角色：admin / operator / user'"
    );
    logger.INFO('admin_user.role 已改为 VARCHAR(20)');
  }

  if (columns.get('status') !== 'varchar') {
    await executeRawDdl(
      "ALTER TABLE admin_user MODIFY COLUMN status VARCHAR(20) NOT NULL DEFAULT 'active' COMMENT '账号状态：active / disabled'"
    );
    logger.INFO('admin_user.status 已改为 VARCHAR(20)');
  }

  // 类型改造后把历史 1/0 归一成 active/disabled（幂等：已是文本值的不会被改动）
  await executeWrite(
    `UPDATE admin_user
        SET status = CASE
          WHEN status IN ('1') THEN 'active'
          WHEN status IN ('0') THEN 'disabled'
          WHEN status IS NULL OR status = '' THEN 'active'
          ELSE status
        END`
  );
}

/**
 * 兜底：确保 admin / admin123 始终存在
 * 不管队友有没有先跑 05_seed_admin.sql（只插 wy），admin 账号都必须有。
 * 已存在则跳过（不覆盖队友改过的密码），不存在就创建。
 */
async function bootstrapDefaultAdmin(): Promise<void> {
  const exists = await executeReadMaster<RowDataPacket[]>(
    "SELECT 1 FROM admin_user WHERE username = 'admin' LIMIT 1"
  );
  if (exists.length > 0) return;
  const hash = bcrypt.hashSync('admin123', 10);
  await executeWrite(
    `INSERT INTO admin_user (username, password_hash, role, nickname, status) VALUES (?, ?, 'admin', ?, 'active')`,
    ['admin', hash, '超级管理员']
  );
  logger.INFO('admin 账号不存在，已自动创建 admin / admin123');
}

/**
 * 关闭认证库（兼容旧调用点）
 * 连接池由 analytics/db.ts 统一创建与关闭（app.ts 的 closeDb），本模块不再持有独立连接，
 * 因此这里只做占位，保证调用点 / 测试脚本不会因为缺少导出而报错。
 */
export async function closeAuthDb(): Promise<void> {
  logger.INFO('closeAuthDb 已调用：连接池由 analytics/db 统一管理，无需单独关闭');
}

/* =====================================================================
 * 二、行 → 领域对象（DECIMAL / DATETIME 转换）
 * ===================================================================== */

/** mysql2 默认把 DATETIME 映射成 Date，这里统一转成 YYYY-MM-DD HH:mm:ss */
function toDateTime(value: Date | string | null | undefined): string {
  if (!value) return '';
  if (typeof value === 'string') return value;
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())} ${pad(value.getHours())}:${pad(value.getMinutes())}:${pad(value.getSeconds())}`;
}

/** 角色归一：operator（运营）在旧链路里等价管理员，其余一律 user */
function normalizeRole(value: unknown): UserRole {
  const role = String(value ?? '').toLowerCase();
  return role === 'admin' || role === 'operator' ? 'admin' : 'user';
}

/** 状态归一：兼容 tinyint(1) 时代的 0/1 与文本 disabled */
function normalizeStatus(value: unknown): UserStatus {
  const status = String(value ?? '').toLowerCase();
  return status === 'disabled' || status === '0' || status === 'false' ? 'disabled' : 'active';
}

interface AdminUserRow extends RowDataPacket {
  id: number;
  username: string;
  password_hash: string;
  role: string | null;
  nickname: string | null;
  display_name?: string | null;
  status: string | number | null;
  email: string | null;
  phone: string | null;
  wechat_openid: string | null;
  sso_uid: string | null;
  cert_fingerprint: string | null;
  created_at: Date | string | null;
  updated_at: Date | string | null;
}

const USER_COLUMNS =
  'id, username, password_hash, role, nickname, status, email, phone, wechat_openid, sso_uid, cert_fingerprint, created_at, updated_at';

function toAdminUser(row: AdminUserRow): AdminUser {
  return {
    id: Number(row.id),
    username: row.username,
    password_hash: row.password_hash ?? '',
    role: normalizeRole(row.role),
    nickname: row.nickname ?? row.display_name ?? null,
    status: normalizeStatus(row.status),
    email: row.email ?? null,
    phone: row.phone ?? null,
    wechat_openid: row.wechat_openid ?? null,
    sso_uid: row.sso_uid ?? null,
    cert_fingerprint: row.cert_fingerprint ?? null,
    created_at: toDateTime(row.created_at),
    updated_at: toDateTime(row.updated_at)
  };
}

interface ProductRow extends RowDataPacket {
  id: number;
  name: string;
  description: string | null;
  price: string | number;
  stock: number;
  category: string | null;
  image_url: string | null;
  like_count: number | null;
  favorite_count: number | null;
  sales: number | null;
  status: number | null;
  created_at: Date | string | null;
  updated_at: Date | string | null;
}

const PRODUCT_COLUMNS =
  'id, name, description, price, stock, category, image_url, like_count, favorite_count, sales, status, created_at, updated_at';

function toProduct(row: ProductRow): Product {
  return {
    id: Number(row.id),
    name: row.name,
    description: row.description ?? null,
    price: Number(row.price ?? 0),
    stock: Number(row.stock ?? 0),
    category: row.category ?? null,
    image_url: row.image_url ?? null,
    like_count: Number(row.like_count ?? 0),
    favorite_count: Number(row.favorite_count ?? 0),
    sales: Number(row.sales ?? 0),
    status: row.status === null ? 1 : Number(row.status),
    created_at: toDateTime(row.created_at),
    updated_at: toDateTime(row.updated_at)
  };
}

/* =====================================================================
 * 三、admin_user 便捷函数
 * ===================================================================== */

/** 按用户名查询（登录/注册时校验用） */
export async function findUserByUsername(username: string): Promise<AdminUser | null> {
  await ensureAuthSchema();
  const rows = await executeReadMaster<AdminUserRow[]>(
    `SELECT ${USER_COLUMNS} FROM admin_user WHERE username = ? LIMIT 1`,
    [username]
  );
  return rows.length > 0 ? toAdminUser(rows[0]) : null;
}

/** 按 id 查询 */
export async function findUserById(id: number): Promise<AdminUser | null> {
  await ensureAuthSchema();
  const rows = await executeReadMaster<AdminUserRow[]>(
    `SELECT ${USER_COLUMNS} FROM admin_user WHERE id = ? LIMIT 1`,
    [id]
  );
  return rows.length > 0 ? toAdminUser(rows[0]) : null;
}

/** 用户名是否已占用（注册 / 查重接口用） */
export async function usernameExists(username: string): Promise<boolean> {
  await ensureAuthSchema();
  const rows = await executeReadMaster<RowDataPacket[]>(
    'SELECT 1 FROM admin_user WHERE username = ? LIMIT 1',
    [username]
  );
  return rows.length > 0;
}

/**
 * 新增用户
 * @returns 新插入行的 id
 */
export async function createUser(input: {
  username: string;
  passwordHash: string;
  role?: UserRole;
  nickname?: string;
}): Promise<number> {
  await ensureAuthSchema();
  const result = await executeWrite<ResultSetHeader>(
    `INSERT INTO admin_user (username, password_hash, role, nickname, status) VALUES (?, ?, ?, ?, 'active')`,
    [input.username, input.passwordHash, input.role ?? 'user', input.nickname ?? null]
  );
  return Number(result.insertId);
}

/** 全部账号（后台用户管理列表用） */
export async function listAdminUsers(): Promise<AdminUser[]> {
  await ensureAuthSchema();
  const rows = await executeReadMaster<AdminUserRow[]>(
    `SELECT ${USER_COLUMNS} FROM admin_user ORDER BY id DESC`
  );
  return rows.map(toAdminUser);
}

/** 更新昵称 / 角色 / 状态，返回是否命中记录 */
export async function updateAdminUser(
  uid: number,
  fields: { nickname?: string; role?: UserRole; status?: UserStatus }
): Promise<boolean> {
  await ensureAuthSchema();
  const sets: string[] = [];
  const params: SqlParam[] = [];
  if (fields.nickname !== undefined) { sets.push('nickname = ?'); params.push(fields.nickname); }
  if (fields.role !== undefined) { sets.push('role = ?'); params.push(fields.role); }
  if (fields.status !== undefined) { sets.push('status = ?'); params.push(fields.status); }
  if (sets.length === 0) return false;
  sets.push('updated_at = CURRENT_TIMESTAMP');
  params.push(uid);
  const result = await executeWrite<ResultSetHeader>(
    `UPDATE admin_user SET ${sets.join(', ')} WHERE id = ?`,
    params
  );
  return result.affectedRows > 0;
}

/** 重置密码（传 bcrypt 哈希） */
export async function updateAdminUserPassword(uid: number, passwordHash: string): Promise<boolean> {
  await ensureAuthSchema();
  const result = await executeWrite<ResultSetHeader>(
    'UPDATE admin_user SET password_hash = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
    [passwordHash, uid]
  );
  return result.affectedRows > 0;
}

/** 允许按外部身份查询/绑定的列（白名单，避免 SQL 拼接被注入） */
const EXTERNAL_COLUMNS = ['email', 'phone', 'wechat_openid', 'sso_uid', 'cert_fingerprint'] as const;
export type ExternalColumn = (typeof EXTERNAL_COLUMNS)[number];

function assertExternalColumn(column: string): ExternalColumn {
  if (!(EXTERNAL_COLUMNS as readonly string[]).includes(column)) {
    throw new Error(`不支持的统一认证列: ${column}`);
  }
  return column as ExternalColumn;
}

/** 按外部身份（邮箱 / 手机 / 微信 / SSO / 证书）查账号 */
export async function findUserByExternal(column: string, identifier: string): Promise<AdminUser | null> {
  await ensureAuthSchema();
  const col = assertExternalColumn(column);
  const rows = await executeReadMaster<AdminUserRow[]>(
    `SELECT ${USER_COLUMNS} FROM admin_user WHERE ${col} = ? LIMIT 1`,
    [identifier]
  );
  return rows.length > 0 ? toAdminUser(rows[0]) : null;
}

/** 外部通道自动建号（password_hash 存空串，与密码通道物理隔离），返回新 id */
export async function createExternalUser(input: {
  username: string;
  nickname: string;
  column: string;
  identifier: string;
}): Promise<number> {
  await ensureAuthSchema();
  const col = assertExternalColumn(input.column);
  const result = await executeWrite<ResultSetHeader>(
    `INSERT INTO admin_user (username, password_hash, role, nickname, status, ${col})
     VALUES (?, '', 'user', ?, 'active', ?)`,
    [input.username, input.nickname, input.identifier]
  );
  return Number(result.insertId);
}

/* =====================================================================
 * 四、product 便捷函数
 * ===================================================================== */

/** 商品列表（支持可选 category 过滤） */
export async function listProducts(category?: string): Promise<Product[]> {
  await ensureAuthSchema();
  const rows = category
    ? await executeReadMaster<ProductRow[]>(
        `SELECT ${PRODUCT_COLUMNS} FROM product WHERE category = ? ORDER BY id DESC`,
        [category]
      )
    : await executeReadMaster<ProductRow[]>(
        `SELECT ${PRODUCT_COLUMNS} FROM product ORDER BY id DESC`
      );
  return rows.map(toProduct);
}

export async function findProductById(id: number): Promise<Product | null> {
  await ensureAuthSchema();
  const rows = await executeReadMaster<ProductRow[]>(
    `SELECT ${PRODUCT_COLUMNS} FROM product WHERE id = ? LIMIT 1`,
    [id]
  );
  return rows.length > 0 ? toProduct(rows[0]) : null;
}

export async function createProduct(input: ProductInput): Promise<number> {
  await ensureAuthSchema();
  const result = await executeWrite<ResultSetHeader>(
    `INSERT INTO product (name, description, price, stock, category, image_url) VALUES (?, ?, ?, ?, ?, ?)`,
    [
      input.name,
      input.description ?? null,
      input.price,
      input.stock,
      input.category ?? null,
      input.imageUrl ?? null
    ]
  );
  return Number(result.insertId);
}

/**
 * 更新商品（只更新显式传入的字段）
 * @returns 命中的行数：0 表示商品不存在
 */
export async function updateProduct(id: number, input: Partial<ProductInput>): Promise<number> {
  await ensureAuthSchema();
  const existing = await findProductById(id);
  if (!existing) return 0;

  const sets: string[] = [];
  const params: SqlParam[] = [];
  if (input.name !== undefined) { sets.push('name = ?'); params.push(input.name); }
  if (input.description !== undefined) { sets.push('description = ?'); params.push(input.description); }
  if (input.price !== undefined) { sets.push('price = ?'); params.push(input.price); }
  if (input.stock !== undefined) { sets.push('stock = ?'); params.push(input.stock); }
  if (input.category !== undefined) { sets.push('category = ?'); params.push(input.category); }
  if (input.imageUrl !== undefined) { sets.push('image_url = ?'); params.push(input.imageUrl); }
  if (sets.length === 0) return 1;

  params.push(id);
  await executeWrite(`UPDATE product SET ${sets.join(', ')} WHERE id = ?`, params);
  // 商品存在即视为更新成功：MySQL 对「值未变化」的 UPDATE 返回 0，不能据此判成 404
  return 1;
}

export async function deleteProduct(id: number): Promise<number> {
  await ensureAuthSchema();
  const result = await executeWrite<ResultSetHeader>('DELETE FROM product WHERE id = ?', [id]);
  return result.affectedRows;
}

/** 首页热销商品：按点赞、销量排序（status=1 只取上架）。
 * 传 topCategory 时先把偏好品类顶到最前（画像驱动的个性化推荐）。 */
export async function listHotProducts(limit = 6, topCategory?: string | null): Promise<Product[]> {
  await ensureAuthSchema();
  const safeLimit = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 6;
  let rows: ProductRow[];
  if (topCategory) {
    rows = await executeReadMaster<ProductRow[]>(
      `SELECT ${PRODUCT_COLUMNS} FROM product WHERE status = 1
       ORDER BY CASE WHEN category = ? THEN 0 ELSE 1 END, like_count DESC, sales DESC, id ASC
       LIMIT ${safeLimit}`,
      [topCategory]
    );
  } else {
    rows = await executeReadMaster<ProductRow[]>(
      `SELECT ${PRODUCT_COLUMNS} FROM product WHERE status = 1
       ORDER BY like_count DESC, sales DESC, id ASC LIMIT ${safeLimit}`
    );
  }
  return rows.map(toProduct);
}

/** 上架商品总数（首页统计用） */
export async function countProducts(): Promise<number> {
  await ensureAuthSchema();
  const rows = await executeReadMaster<RowDataPacket[]>(
    'SELECT COUNT(*) AS c FROM product WHERE status = 1'
  );
  return Number(rows[0]?.c ?? 0);
}

/** 点赞/收藏的 user_id 列长度上限（VARCHAR(100)），超长截断避免写入失败 */
function normalizeUserId(userId: string): string {
  const value = String(userId ?? '').trim();
  return (value || 'anonymous').slice(0, 100);
}

/**
 * 商品点赞/收藏切换（同一用户同一动作幂等，返回切换后的状态与计数）
 * 记录与计数在同一事务里改，避免并发下计数漂移。
 */
export async function toggleProductReaction(
  productId: number,
  userId: string,
  action: 'like' | 'favorite',
  guestUserId?: string
): Promise<{ active: boolean; count: number }> {
  await ensureAuthSchema();
  const column = action === 'like' ? 'like_count' : 'favorite_count';
  const uid = normalizeUserId(userId);
  // 登录用户额外合并同浏览器的游客记录：已以游客身份点过，登录后再点应是取消而不是重复新增
  const keys = [uid];
  if (guestUserId) {
    const gid = normalizeUserId(guestUserId);
    if (gid !== 'anonymous' && gid !== uid) keys.push(gid);
  }
  const placeholders = keys.map(() => '?').join(',');
  const conn = await getMasterPool().getConnection();
  try {
    await conn.beginTransaction();
    const [existingRows] = await conn.execute<RowDataPacket[]>(
      `SELECT id FROM product_like WHERE product_id = ? AND action = ? AND user_id IN (${placeholders})`,
      [productId, action, ...keys]
    );

    if (existingRows.length > 0) {
      const ids = existingRows.map((row) => Number(row.id));
      const idMarks = ids.map(() => '?').join(',');
      await conn.execute(`DELETE FROM product_like WHERE id IN (${idMarks})`, ids);
      // like_count / favorite_count 是 UNSIGNED，直接减在 0 时会报越界，这里先判零
      await conn.execute(
        `UPDATE product SET ${column} = IF(${column} >= ?, ${column} - ?, 0) WHERE id = ?`,
        [ids.length, ids.length, productId]
      );
    } else {
      await conn.execute(
        'INSERT IGNORE INTO product_like (product_id, user_id, action) VALUES (?, ?, ?)',
        [productId, uid, action]
      );
      await conn.execute(`UPDATE product SET ${column} = ${column} + 1 WHERE id = ?`, [productId]);
    }

    const [countRows] = await conn.execute<RowDataPacket[]>(
      `SELECT ${column} AS c FROM product WHERE id = ?`,
      [productId]
    );
    await conn.commit();
    return { active: existingRows.length === 0, count: Number(countRows[0]?.c ?? 0) };
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}

/** 这些 user_id 列表下收藏的上架商品（去重，按收藏先后倒序，供「我的收藏」页） */
export async function listFavoriteProducts(userId: string | string[]): Promise<Product[]> {
  await ensureAuthSchema();
  const ids = Array.from(new Set((Array.isArray(userId) ? userId : [userId]).map(normalizeUserId)));
  const placeholders = ids.map(() => '?').join(',');
  const rows = await executeReadMaster<ProductRow[]>(
    `SELECT ${PRODUCT_COLUMNS.split(', ').map((col) => `p.${col}`).join(', ')}
       FROM product p
       JOIN product_like pl ON pl.product_id = p.id
      WHERE pl.user_id IN (${placeholders}) AND pl.action = 'favorite' AND p.status = 1
      GROUP BY p.id
      ORDER BY MAX(pl.id) DESC`,
    ids
  );
  return rows.map(toProduct);
}

/** 某用户（可含同浏览器游客身份）对某商品的点赞/收藏状态（详情页回显用） */
export async function getProductReactionState(
  productId: number,
  userId: string | string[]
): Promise<{ liked: boolean; favorited: boolean }> {
  await ensureAuthSchema();
  const ids = Array.from(new Set((Array.isArray(userId) ? userId : [userId]).map(normalizeUserId)));
  const placeholders = ids.map(() => '?').join(',');
  const rows = await executeReadMaster<RowDataPacket[]>(
    `SELECT action FROM product_like WHERE product_id = ? AND user_id IN (${placeholders})`,
    [productId, ...ids]
  );
  return {
    liked: rows.some((row) => row.action === 'like'),
    favorited: rows.some((row) => row.action === 'favorite')
  };
}
