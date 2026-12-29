/**
 * @file 订单存储（mock 支付链路 · 成员D）
 * @author 第八组（成员D）
 * @date 2026-12-01
 * @change 2026-12-08 随后台账号/商品一起迁到 MySQL（scenic_ai.orders），接口改为异步
 * @description 订单表与 product 同库，保证「支付回调 → 改单状态 + 扣库存 + 加销量」
 *              在同一 MySQL 事务里完成。状态机：pending → paid | closed，
 *              所有状态迁移都用条件 UPDATE（WHERE status='pending'），重复回调/并发天然幂等。
 *              金额一律由服务端按商品现价重算，不接受前端传入金额。
 *
 * ============================== 答辩速记（关键函数分工） ==============================
 * ensureOrderTable()：惰性 CREATE TABLE IF NOT EXISTS orders（与 product 同库，主库执行）。
 * createOrder(input: CreateOrderInput)（入参 ownerKey/productId/quantity/provider）：
 *   - ownerKey 来自 routes/order.ts 的归属解析（登录 uid / 游客 c:<clientId>）
 *   - 调成员C findProductById 查商品（不存在/下架/库存不足直接抛 OrderError；此时不扣库存）
 *   - 调成员A getSeckillForProduct：活动进行中改用秒杀价，并查本活动累计销量校验名额、
 *     查当前 ownerKey 在该活动的已购数量校验每人限购
 *   - 服务端计算 unitPrice、amount（Math.round(unitPrice*qty*100)/100），
 *     genOrderNo() 生成 WS+时间+6位随机 → executeWrite INSERT orders（主库）→ findOrderById 回读。
 * findOrderByNo / findOrderById / listOrdersByOwner：都走 executeReadMaster（强制主库），
 *   保证刚下单/刚回调入账后立刻能读到最新状态；listOrdersByOwner 支持 uid 与游客 key 数组，
 *   按 id DESC 取最近 50 条。
 * attachProviderOrderId：UPDATE orders SET provider_order_id=? WHERE order_no=? AND status='pending'
 *   （发起支付后记录渠道单号）。
 * markOrderPaid(orderNo, providerOrderId)（幂等，整段一个事务）：
 *   - getMasterPool().getConnection() → beginTransaction()
 *   - queryOrder(orderNo, conn) 查单：不存在回滚返回 NOT_FOUND；已 paid 直接 commit 返回 changed:false；
 *     已 closed 返回 CLOSED
 *   - UPDATE product SET stock=stock-?, sales=sales+? WHERE id=? AND status=1 AND stock>=?
 *     受影响行数 0（库存不足）→ 把订单改成 closed 并 commit，返回 OUT_OF_STOCK
 *   - UPDATE orders SET status='paid', paid_at=CURRENT_TIMESTAMP, provider_order_id=COALESCE(...)
 *     WHERE order_no=? AND status='pending' → 回读 paid → commit
 *   - 提交后才 void addSeckillSold(产品,数量) 回写秒杀销量（失败不影响入账，只吞掉）
 *   - catch 里 rollback 并重新抛错；finally release 连接。
 * closeOrder：先查单确认 status==='pending'，再条件 UPDATE status='closed'（仅 pending 可关）；
 *   非 pending 抛 STATUS_CONFLICT，保证状态机 pending → paid | closed 不可逆。
 * 【易错点】
 *   - 下单只创建 pending 订单、不扣库存；库存与销量在 markOrderPaid 事务内才扣减。
 *   - 事务只包住 markOrderPaid 内的“查单+扣库存+改订单”；addSeckillSold 在事务提交后异步执行。
 *   - 金额、状态全部在服务端计算/修改，前端请求体里没有金额和状态字段。
 */
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { executeReadMaster, executeWrite, getMasterPool } from '../analytics/db.js';
import { findProductById } from './authDb.js';
import { addSeckillSold, getSeckillForProduct } from './seckillStore.js';
import { createLogger } from '../common/logger.js';

const log = createLogger('order-store');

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

let tableReady: Promise<void> | null = null;

/** 惰性建单表（幂等，进程内只跑一次） */
function ensureOrderTable(): Promise<void> {
  if (!tableReady) {
    tableReady = (async () => {
      await executeWrite(`
        CREATE TABLE IF NOT EXISTS orders (
          id                BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
          order_no          VARCHAR(40)   NOT NULL,
          owner_key         VARCHAR(80)   NOT NULL,
          product_id        INT UNSIGNED  NOT NULL,
          product_name      VARCHAR(200)  NOT NULL,
          product_image     VARCHAR(500)  NULL,
          unit_price        DECIMAL(10,2) NOT NULL DEFAULT 0,
          quantity          INT           NOT NULL DEFAULT 1,
          amount            DECIMAL(10,2) NOT NULL DEFAULT 0,
          status            VARCHAR(16)   NOT NULL DEFAULT 'pending',
          provider          VARCHAR(32)   NOT NULL DEFAULT 'mock',
          provider_order_id VARCHAR(128)  NULL,
          created_at        DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
          paid_at           DATETIME      NULL,
          closed_at         DATETIME      NULL,
          UNIQUE KEY uk_orders_order_no (order_no),
          INDEX idx_orders_owner (owner_key),
          INDEX idx_orders_status (status)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='商品订单（成员D · mock 支付链路）'
      `);
      log.INFO('orders 表已就绪（MySQL）');
    })().catch((error: unknown) => {
      tableReady = null; // 失败允许下次重试
      throw error;
    });
  }
  return tableReady;
}

/** mysql2 默认把 DATETIME 映射成 Date，这里统一转成 YYYY-MM-DD HH:mm:ss */
function toDateTime(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  if (typeof value === 'string') return value;
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())} ${pad(value.getHours())}:${pad(value.getMinutes())}:${pad(value.getSeconds())}`;
}

interface OrderRow extends RowDataPacket {
  id: number;
  order_no: string;
  owner_key: string;
  product_id: number;
  product_name: string;
  product_image: string | null;
  unit_price: string | number;
  quantity: number;
  amount: string | number;
  status: string;
  provider: string;
  provider_order_id: string | null;
  created_at: Date | string | null;
  paid_at: Date | string | null;
  closed_at: Date | string | null;
}

function toOrder(row: OrderRow): Order {
  return {
    id: Number(row.id),
    order_no: row.order_no,
    owner_key: row.owner_key,
    product_id: Number(row.product_id),
    product_name: row.product_name,
    product_image: row.product_image ?? null,
    unit_price: Number(row.unit_price ?? 0),
    quantity: Number(row.quantity ?? 0),
    amount: Number(row.amount ?? 0),
    status: row.status as OrderStatus,
    provider: row.provider,
    provider_order_id: row.provider_order_id ?? null,
    created_at: toDateTime(row.created_at) ?? '',
    paid_at: toDateTime(row.paid_at),
    closed_at: toDateTime(row.closed_at)
  };
}

/** 订单号：WS + 时间戳 + 6 位随机数（演示环境够用；生产建议雪花/发号器） */
function genOrderNo(): string {
  const d = new Date();
  const pad = (n: number, len = 2) => String(n).padStart(len, '0');
  const ts = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  return `WS${ts}${pad(Math.floor(Math.random() * 1_000_000), 6)}`;
}

/** 查询订单（可复用事务连接） */
async function queryOrder(orderNo: string, conn?: PoolConnection): Promise<Order | null> {
  const sql = 'SELECT * FROM orders WHERE order_no = ? LIMIT 1';
  const rows = conn
    ? (await conn.execute<OrderRow[]>(sql, [orderNo]))[0]
    : await executeReadMaster<OrderRow[]>(sql, [orderNo]);
  return rows.length > 0 ? toOrder(rows[0]) : null;
}

export async function findOrderByNo(orderNo: string): Promise<Order | null> {
  await ensureOrderTable();
  return queryOrder(orderNo);
}

async function findOrderById(id: number): Promise<Order | null> {
  await ensureOrderTable();
  const rows = await executeReadMaster<OrderRow[]>('SELECT * FROM orders WHERE id = ? LIMIT 1', [id]);
  return rows.length > 0 ? toOrder(rows[0]) : null;
}

export interface CreateOrderInput {
  ownerKey: string;
  productId: number;
  quantity: number;
  provider: string;
}

/** 创建订单（校验商品/库存，快照商品名与单价；库存暂不扣，支付成功时再扣） */
export async function createOrder(input: CreateOrderInput): Promise<Order> {
  await ensureOrderTable();
  const product = await findProductById(input.productId);
  if (!product || product.status === 0) throw new OrderError('NOT_FOUND', '商品不存在或已下架');
  if (product.stock < input.quantity) throw new OrderError('OUT_OF_STOCK', '库存不足');

  // 限时秒杀：活动进行中按秒杀价结算，并校验每人限购与剩余名额（金额永远由服务端决定）
  let unitPrice = product.price;
  const seckill = await getSeckillForProduct(product.id);
  if (seckill && seckill.state === 'ongoing') {
    unitPrice = seckill.seckillPrice;
    if (seckill.quota > 0) {
      const [soldRow] = await executeReadMaster<Array<{ total: number | string | null }>>(
        `SELECT COALESCE(SUM(quantity), 0) AS total FROM orders
          WHERE product_id = ? AND status IN ('pending', 'paid') AND created_at >= ?`,
        [product.id, seckill.startTime]
      );
      if (Number(soldRow?.total ?? 0) + input.quantity > seckill.quota) {
        throw new OrderError('OUT_OF_STOCK', '秒杀名额已抢完');
      }
    }
    const [mineRow] = await executeReadMaster<Array<{ total: number | string | null }>>(
      `SELECT COALESCE(SUM(quantity), 0) AS total FROM orders
        WHERE owner_key = ? AND product_id = ? AND status IN ('pending', 'paid') AND created_at >= ?`,
      [input.ownerKey, product.id, seckill.startTime]
    );
    if (Number(mineRow?.total ?? 0) + input.quantity > seckill.limitPerUser) {
      throw new OrderError('STATUS_CONFLICT', `秒杀商品每人限购 ${seckill.limitPerUser} 件`);
    }
  }

  const amount = Math.round(unitPrice * input.quantity * 100) / 100;
  const result = await executeWrite<ResultSetHeader>(
    `INSERT INTO orders (order_no, owner_key, product_id, product_name, product_image, unit_price, quantity, amount, provider)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      genOrderNo(),
      input.ownerKey,
      product.id,
      product.name,
      product.image_url,
      unitPrice,
      input.quantity,
      amount,
      input.provider
    ]
  );
  const created = await findOrderById(Number(result.insertId));
  if (!created) throw new OrderError('NOT_FOUND', '订单创建失败');
  return created;
}

/** 我的订单（支持同时查询登录账号与同浏览器游客归属，最近 50 条） */
export async function listOrdersByOwner(ownerKey: string | string[]): Promise<Order[]> {
  await ensureOrderTable();
  const keys = Array.from(new Set(Array.isArray(ownerKey) ? ownerKey : [ownerKey]));
  const placeholders = keys.map(() => '?').join(',');
  const rows = await executeReadMaster<OrderRow[]>(
    `SELECT * FROM orders WHERE owner_key IN (${placeholders}) ORDER BY id DESC LIMIT 50`,
    keys
  );
  return rows.map(toOrder);
}

/** 发起支付时记录渠道单号 */
export async function attachProviderOrderId(orderNo: string, providerOrderId: string): Promise<void> {
  await ensureOrderTable();
  await executeWrite(
    `UPDATE orders SET provider_order_id = ? WHERE order_no = ? AND status = 'pending'`,
    [providerOrderId, orderNo]
  );
}

export type MarkPaidResult =
  | { ok: true; changed: boolean; order: Order }
  | { ok: false; reason: 'NOT_FOUND' | 'CLOSED' | 'OUT_OF_STOCK'; order?: Order };

/**
 * 支付成功入账（幂等，整段在一个事务里）：
 * - 已 paid 的订单重复回调 → changed=false 直接返回成功，不重复扣库存
 * - 支付到达时库存已被其他订单耗尽 → 自动关单（真实场景此处应触发退款）
 */
export async function markOrderPaid(orderNo: string, providerOrderId: string | null): Promise<MarkPaidResult> {
  await ensureOrderTable();
  const conn = await getMasterPool().getConnection();
  try {
    await conn.beginTransaction();
    const order = await queryOrder(orderNo, conn);
    if (!order) {
      await conn.rollback();
      return { ok: false, reason: 'NOT_FOUND' };
    }
    if (order.status === 'paid') {
      await conn.commit();
      return { ok: true, changed: false, order };
    }
    if (order.status === 'closed') {
      await conn.commit();
      return { ok: false, reason: 'CLOSED', order };
    }

    const [stockRes] = await conn.execute<ResultSetHeader>(
      `UPDATE product SET stock = stock - ?, sales = sales + ?
        WHERE id = ? AND status = 1 AND stock >= ?`,
      [order.quantity, order.quantity, order.product_id, order.quantity]
    );

    if (stockRes.affectedRows === 0) {
      await conn.execute(
        `UPDATE orders SET status = 'closed', closed_at = CURRENT_TIMESTAMP WHERE order_no = ? AND status = 'pending'`,
        [orderNo]
      );
      const closed = await queryOrder(orderNo, conn);
      await conn.commit();
      return { ok: false, reason: 'OUT_OF_STOCK', order: closed ?? undefined };
    }

    await conn.execute(
      `UPDATE orders SET status = 'paid', paid_at = CURRENT_TIMESTAMP, provider_order_id = COALESCE(?, provider_order_id)
        WHERE order_no = ? AND status = 'pending'`,
      [providerOrderId, orderNo]
    );

    const paid = await queryOrder(orderNo, conn);
    await conn.commit();
    if (!paid) return { ok: false, reason: 'NOT_FOUND' };
    // 秒杀活动累加「已抢件数」仅用于后台展示，失败不影响支付入账
    void addSeckillSold(paid.product_id, paid.quantity).catch(() => {});
    return { ok: true, changed: true, order: paid };
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}

/** 取消/关闭待支付订单 */
export async function closeOrder(orderNo: string): Promise<Order> {
  await ensureOrderTable();
  const order = await findOrderByNo(orderNo);
  if (!order) throw new OrderError('NOT_FOUND', '订单不存在');
  if (order.status !== 'pending') throw new OrderError('STATUS_CONFLICT', '只有待支付订单可以取消');
  await executeWrite(
    `UPDATE orders SET status = 'closed', closed_at = CURRENT_TIMESTAMP WHERE order_no = ? AND status = 'pending'`,
    [orderNo]
  );
  const closed = await findOrderByNo(orderNo);
  if (!closed) throw new OrderError('NOT_FOUND', '订单不存在');
  return closed;
}
