/**
 * @file 订单存储（mock 支付链路 · 成员D）
 * @author 第八组（成员D）
 * @date 2026-12-01
 * @description 订单表建在 auth.db（与 product 同库），保证「支付回调 → 改单状态 + 扣库存 + 加销量」
 *              在同一 SQLite 事务里完成。状态机：pending → paid | closed，
 *              所有状态迁移都用条件 UPDATE（WHERE status='pending'），重复回调/并发天然幂等。
 *              金额一律由服务端按商品现价重算，不接受前端传入金额。
 */
import { getAuthDb, findProductById } from './authDb.js';

export type OrderStatus = 'pending' | 'paid' | 'closed';

export interface Order {
  id: number;
  order_no: string;
  owner_key: string;
  product_id: number;
  product_name: string;
  product_image: string | null;
  unit_price: number;
  quantity: number;
  amount: number;
  status: OrderStatus;
  provider: string;
  provider_order_id: string | null;
  created_at: string;
  paid_at: string | null;
  closed_at: string | null;
}

export type OrderErrorCode = 'NOT_FOUND' | 'OUT_OF_STOCK' | 'CLOSED' | 'STATUS_CONFLICT';

export class OrderError extends Error {
  constructor(readonly code: OrderErrorCode, message: string) {
    super(message);
    this.name = 'OrderError';
  }
}

let tableReady = false;

/** 惰性建单表（幂等；沿用 getAuthDb 的单例连接） */
function db() {
  const database = getAuthDb();
  if (!tableReady) {
    database.exec(`
      CREATE TABLE IF NOT EXISTS orders (
        id                INTEGER PRIMARY KEY AUTOINCREMENT,
        order_no          TEXT    NOT NULL UNIQUE,
        owner_key         TEXT    NOT NULL,
        product_id        INTEGER NOT NULL,
        product_name      TEXT    NOT NULL,
        product_image     TEXT,
        unit_price        REAL    NOT NULL,
        quantity          INTEGER NOT NULL DEFAULT 1,
        amount            REAL    NOT NULL,
        status            TEXT    NOT NULL DEFAULT 'pending',
        provider          TEXT    NOT NULL DEFAULT 'mock',
        provider_order_id TEXT,
        created_at        DATETIME DEFAULT CURRENT_TIMESTAMP,
        paid_at           DATETIME,
        closed_at         DATETIME
      );
      CREATE INDEX IF NOT EXISTS idx_orders_owner  ON orders(owner_key);
      CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
    `);
    tableReady = true;
  }
  return database;
}

/** 订单号：WS + 时间戳 + 6 位随机数（演示环境够用；生产建议雪花/发号器） */
function genOrderNo(): string {
  const d = new Date();
  const pad = (n: number, len = 2) => String(n).padStart(len, '0');
  const ts = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  return `WS${ts}${pad(Math.floor(Math.random() * 1_000_000), 6)}`;
}

export function findOrderByNo(orderNo: string): Order | null {
  return db().prepare('SELECT * FROM orders WHERE order_no = ?').get(orderNo) as Order | null;
}

function findOrderById(id: number): Order | null {
  return db().prepare('SELECT * FROM orders WHERE id = ?').get(id) as Order | null;
}

export interface CreateOrderInput {
  ownerKey: string;
  productId: number;
  quantity: number;
  provider: string;
}

/** 创建订单（校验商品/库存，快照商品名与单价；库存暂不扣，支付成功时再扣） */
export function createOrder(input: CreateOrderInput): Order {
  const product = findProductById(input.productId);
  if (!product || product.status === 0) throw new OrderError('NOT_FOUND', '商品不存在或已下架');
  if (product.stock < input.quantity) throw new OrderError('OUT_OF_STOCK', '库存不足');

  const amount = Math.round(product.price * input.quantity * 100) / 100;
  const info = db()
    .prepare(
      `INSERT INTO orders (order_no, owner_key, product_id, product_name, product_image, unit_price, quantity, amount, provider)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      genOrderNo(),
      input.ownerKey,
      product.id,
      product.name,
      product.image_url,
      product.price,
      input.quantity,
      amount,
      input.provider
    );
  return findOrderById(Number(info.lastInsertRowid))!;
}

/** 我的订单（最近 50 条） */
export function listOrdersByOwner(ownerKey: string): Order[] {
  return db()
    .prepare('SELECT * FROM orders WHERE owner_key = ? ORDER BY id DESC LIMIT 50')
    .all(ownerKey) as Order[];
}

/** 发起支付时记录渠道单号 */
export function attachProviderOrderId(orderNo: string, providerOrderId: string): void {
  db()
    .prepare(`UPDATE orders SET provider_order_id = ? WHERE order_no = ? AND status = 'pending'`)
    .run(providerOrderId, orderNo);
}

export type MarkPaidResult =
  | { ok: true; changed: boolean; order: Order }
  | { ok: false; reason: 'NOT_FOUND' | 'CLOSED' | 'OUT_OF_STOCK'; order?: Order };

/**
 * 支付成功入账（幂等）：
 * - 已 paid 的订单重复回调 → changed=false 直接返回成功，不重复扣库存
 * - 支付到达时库存已被其他订单耗尽 → 自动关单（真实场景此处应触发退款）
 */
export function markOrderPaid(orderNo: string, providerOrderId: string | null): MarkPaidResult {
  const database = db();
  const run = database.transaction((): MarkPaidResult => {
    const order = findOrderByNo(orderNo);
    if (!order) return { ok: false, reason: 'NOT_FOUND' };
    if (order.status === 'paid') return { ok: true, changed: false, order };
    if (order.status === 'closed') return { ok: false, reason: 'CLOSED', order };

    const stockChanged = database
      .prepare(
        `UPDATE product SET stock = stock - ?, sales = sales + ?
         WHERE id = ? AND status = 1 AND stock >= ?`
      )
      .run(order.quantity, order.quantity, order.product_id, order.quantity);

    if (stockChanged.changes === 0) {
      database
        .prepare(`UPDATE orders SET status = 'closed', closed_at = CURRENT_TIMESTAMP WHERE order_no = ? AND status = 'pending'`)
        .run(orderNo);
      return { ok: false, reason: 'OUT_OF_STOCK', order: findOrderByNo(orderNo) ?? undefined };
    }

    database
      .prepare(
        `UPDATE orders SET status = 'paid', paid_at = CURRENT_TIMESTAMP, provider_order_id = COALESCE(?, provider_order_id)
         WHERE order_no = ? AND status = 'pending'`
      )
      .run(providerOrderId, orderNo);

    return { ok: true, changed: true, order: findOrderByNo(orderNo)! };
  });
  return run();
}

/** 取消/关闭待支付订单 */
export function closeOrder(orderNo: string): Order {
  const order = findOrderByNo(orderNo);
  if (!order) throw new OrderError('NOT_FOUND', '订单不存在');
  if (order.status !== 'pending') throw new OrderError('STATUS_CONFLICT', '只有待支付订单可以取消');
  db()
    .prepare(`UPDATE orders SET status = 'closed', closed_at = CURRENT_TIMESTAMP WHERE order_no = ? AND status = 'pending'`)
    .run(orderNo);
  return findOrderByNo(orderNo)!;
}
