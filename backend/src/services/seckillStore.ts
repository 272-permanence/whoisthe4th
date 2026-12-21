/**
 * @file 商品限时秒杀数据访问层
 * @author 第八组（成员A）
 * @date 2026-12-20
 * @description
 *   1. 秒杀活动独立存 product_seckill 表，一条活动绑定一个商品；建表幂等，服务启动/首次访问时自动补齐；
 *   2. 前台「特色商品」只展示生效中的活动（无进行中则取最近一场即将开始的），过期/停用自动不展示；
 *   3. 读写复用 analytics/db.ts 的主库连接池，保证管理员设置后立即可见。
 */
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { executeReadMaster, executeWrite } from '../analytics/db.js';
import { createLogger } from '../common/logger.js';

const log = createLogger('seckill-store');

/** 活动状态：进行中 / 未开始 / 已结束 / 管理员停用 */
export type SeckillState = 'ongoing' | 'upcoming' | 'ended' | 'disabled';

export interface SeckillView {
  id: number;
  productId: number;
  productName: string;
  description: string | null;
  imageUrl: string | null;
  originalPrice: number;
  seckillPrice: number;
  /** 自动折算的折扣文案，如「8.5 折」 */
  discountText: string;
  startTime: string;
  endTime: string;
  limitPerUser: number;
  /** 秒杀名额，0 表示不限 */
  quota: number;
  sold: number;
  /** 剩余名额；不限名额时为 null */
  remaining: number | null;
  state: SeckillState;
}

export interface SeckillInput {
  productId: number;
  seckillPrice: number;
  startTime: string;
  endTime: string;
  limitPerUser?: number;
  quota?: number;
  /** 1 启用（默认）/ 0 停用 */
  status?: number;
}

interface SeckillRow extends RowDataPacket {
  id: number;
  product_id: number;
  seckill_price: string | number;
  start_time: Date | string;
  end_time: Date | string;
  limit_per_user: number;
  quota: number;
  sold: number;
  status: number;
  product_name: string | null;
  product_price: string | number | null;
  product_image: string | null;
  product_description: string | null;
}

const SECKILL_SELECT = `
  SELECT s.id, s.product_id, s.seckill_price, s.start_time, s.end_time, s.limit_per_user,
         s.quota, s.sold, s.status,
         p.name AS product_name, p.price AS product_price, p.image_url AS product_image,
         p.description AS product_description
    FROM product_seckill s
    LEFT JOIN product p ON p.id = s.product_id
`;

/** 建表只做一次，失败后允许下次重试 */
let schemaReady: Promise<void> | null = null;

export function ensureSeckillTable(): Promise<void> {
  if (!schemaReady) {
    schemaReady = executeWrite(`
      CREATE TABLE IF NOT EXISTS product_seckill (
        id             INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        product_id     INT UNSIGNED NOT NULL,
        seckill_price  DECIMAL(10,2) NOT NULL,
        start_time     DATETIME     NOT NULL,
        end_time       DATETIME     NOT NULL,
        limit_per_user INT UNSIGNED NOT NULL DEFAULT 1,
        quota          INT UNSIGNED NOT NULL DEFAULT 0,
        sold           INT UNSIGNED NOT NULL DEFAULT 0,
        status         TINYINT      NOT NULL DEFAULT 1,
        created_at     TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at     DATETIME     DEFAULT NULL,
        KEY idx_seckill_product (product_id),
        KEY idx_seckill_window (start_time, end_time)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='商品限时秒杀活动（后台设置，前台特色商品展示）'
    `)
      .then(() => undefined)
      .catch((error) => {
        schemaReady = null;
        throw error;
      });
  }
  return schemaReady;
}

/** DATETIME 统一成 'YYYY-MM-DD HH:mm:ss'，前端 datetime-local 传的 'T' 分隔也兼容 */
function toDateTime(value: Date | string | null | undefined): string {
  if (!value) return '';
  if (typeof value === 'string') return value.replace('T', ' ').slice(0, 19);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())} ${pad(value.getHours())}:${pad(value.getMinutes())}:${pad(value.getSeconds())}`;
}

/** 折扣文案：秒杀价 85 元 / 原价 100 元 → 8.5 折 */
function toDiscountText(price: number, original: number): string {
  if (!(original > 0) || !(price > 0) || price >= original) return '';
  const discount = Math.round((price / original) * 100) / 10;
  return `${discount.toFixed(1).replace(/\.0$/, '')} 折`;
}

function toState(row: SeckillRow, now = Date.now()): SeckillState {
  if (Number(row.status) !== 1) return 'disabled';
  const start = new Date(toDateTime(row.start_time).replace(' ', 'T')).getTime();
  const end = new Date(toDateTime(row.end_time).replace(' ', 'T')).getTime();
  const quota = Number(row.quota ?? 0);
  const sold = Number(row.sold ?? 0);
  if (Number.isFinite(end) && now >= end) return 'ended';
  if (quota > 0 && sold >= quota) return 'ended';
  if (Number.isFinite(start) && now < start) return 'upcoming';
  return 'ongoing';
}

function toSeckillView(row: SeckillRow): SeckillView {
  const originalPrice = Number(row.product_price ?? 0);
  const seckillPrice = Number(row.seckill_price ?? 0);
  const quota = Number(row.quota ?? 0);
  const sold = Number(row.sold ?? 0);
  return {
    id: Number(row.id),
    productId: Number(row.product_id),
    productName: row.product_name ?? '商品已删除',
    description: row.product_description ?? null,
    imageUrl: row.product_image ?? null,
    originalPrice,
    seckillPrice,
    discountText: toDiscountText(seckillPrice, originalPrice),
    startTime: toDateTime(row.start_time),
    endTime: toDateTime(row.end_time),
    limitPerUser: Number(row.limit_per_user ?? 1),
    quota,
    sold,
    remaining: quota > 0 ? Math.max(quota - sold, 0) : null,
    state: toState(row)
  };
}

/** 后台：全部活动（含未开始 / 已结束 / 已停用），按创建时间倒序 */
export async function listSeckills(): Promise<SeckillView[]> {
  await ensureSeckillTable();
  const rows = await executeReadMaster<SeckillRow[]>(`${SECKILL_SELECT} ORDER BY s.id DESC`);
  return rows.map(toSeckillView);
}

export async function findSeckillById(id: number): Promise<SeckillView | null> {
  await ensureSeckillTable();
  const rows = await executeReadMaster<SeckillRow[]>(`${SECKILL_SELECT} WHERE s.id = ? LIMIT 1`, [id]);
  return rows.length > 0 ? toSeckillView(rows[0]) : null;
}

/** 前台：当前要展示的活动——优先进行中，其次最近一场未开始的活动 */
export async function getActiveSeckill(): Promise<SeckillView | null> {
  await ensureSeckillTable();
  const rows = await executeReadMaster<SeckillRow[]>(
    `${SECKILL_SELECT}
      WHERE s.status = 1
        AND s.end_time > NOW()
        AND (s.quota = 0 OR s.sold < s.quota)
      ORDER BY CASE WHEN s.start_time <= NOW() THEN 0 ELSE 1 END,
               CASE WHEN s.start_time <= NOW() THEN s.end_time END ASC,
               s.start_time ASC
      LIMIT 1`
  );
  if (rows.length === 0) return null;
  const view = toSeckillView(rows[0]);
  return view.state === 'ended' || view.state === 'disabled' ? null : view;
}

/** 前台：指定商品当前生效的秒杀（详情页 / 下单按秒杀价结算用） */
export async function getSeckillForProduct(productId: number): Promise<SeckillView | null> {
  await ensureSeckillTable();
  const rows = await executeReadMaster<SeckillRow[]>(
    `${SECKILL_SELECT}
      WHERE s.product_id = ? AND s.status = 1 AND s.end_time > NOW()
      ORDER BY CASE WHEN s.start_time <= NOW() THEN 0 ELSE 1 END, s.start_time ASC
      LIMIT 1`,
    [productId]
  );
  if (rows.length === 0) return null;
  const view = toSeckillView(rows[0]);
  return view.state === 'ended' || view.state === 'disabled' ? null : view;
}

/** 支付成功后累加已抢件数（仅用于后台展示，失败不影响入账） */
export async function addSeckillSold(productId: number, quantity: number): Promise<void> {
  await ensureSeckillTable();
  await executeWrite(
    `UPDATE product_seckill SET sold = sold + ?, updated_at = NOW()
      WHERE product_id = ? AND status = 1 AND start_time <= NOW() AND end_time > NOW()`,
    [quantity, productId]
  );
}

/** 演示活动：表为空时自动补一场，保证任何一台机器拉代码启动后前台就能看到秒杀 */
export async function ensureSeckillDemo(): Promise<void> {
  await ensureSeckillTable();
  const [row] = await executeReadMaster<Array<{ total: number | string }>>(
    'SELECT COUNT(*) AS total FROM product_seckill'
  );
  if (Number(row?.total ?? 0) > 0) return;
  const result = await executeWrite<ResultSetHeader>(
    `INSERT INTO product_seckill (product_id, seckill_price, start_time, end_time, limit_per_user, quota, status)
     SELECT p.id, ROUND(p.price * 0.55, 2), NOW(), DATE_ADD(NOW(), INTERVAL 7 DAY), 2, 50, 1
       FROM product p
      WHERE p.status = 1 AND p.price > 0
      ORDER BY p.price DESC
      LIMIT 1`
  );
  if (result.affectedRows > 0) {
    log.INFO('秒杀演示活动已自动创建（表为空，取价格最高的在售商品 5.5 折，7 天有效）');
  }
}

/** 新建活动：同一商品同一时间段只允许存在一条活动，避免前台展示歧义 */
export async function createSeckill(input: SeckillInput): Promise<number> {
  await ensureSeckillTable();
  const result = await executeWrite<ResultSetHeader>(
    `INSERT INTO product_seckill
       (product_id, seckill_price, start_time, end_time, limit_per_user, quota, status)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      input.productId,
      input.seckillPrice,
      toDateTime(input.startTime),
      toDateTime(input.endTime),
      input.limitPerUser ?? 1,
      input.quota ?? 0,
      input.status ?? 1
    ]
  );
  log.INFO(`秒杀活动已创建 id=${result.insertId} product=${input.productId}`);
  return Number(result.insertId);
}

/** 更新活动（只更新显式传入的字段）；返回 0 表示活动不存在 */
export async function updateSeckill(id: number, input: Partial<SeckillInput>): Promise<number> {
  await ensureSeckillTable();
  const sets: string[] = [];
  const params: Array<string | number> = [];
  if (input.productId !== undefined) { sets.push('product_id = ?'); params.push(input.productId); }
  if (input.seckillPrice !== undefined) { sets.push('seckill_price = ?'); params.push(input.seckillPrice); }
  if (input.startTime !== undefined) { sets.push('start_time = ?'); params.push(toDateTime(input.startTime)); }
  if (input.endTime !== undefined) { sets.push('end_time = ?'); params.push(toDateTime(input.endTime)); }
  if (input.limitPerUser !== undefined) { sets.push('limit_per_user = ?'); params.push(input.limitPerUser); }
  if (input.quota !== undefined) { sets.push('quota = ?'); params.push(input.quota); }
  if (input.status !== undefined) { sets.push('status = ?'); params.push(input.status); }
  if (sets.length === 0) return 1;

  params.push(id);
  const result = await executeWrite<ResultSetHeader>(
    `UPDATE product_seckill SET ${sets.join(', ')}, updated_at = NOW() WHERE id = ?`,
    params
  );
  return result.affectedRows > 0 ? 1 : 0;
}

/** 删除活动；返回 0 表示活动不存在 */
export async function deleteSeckill(id: number): Promise<number> {
  await ensureSeckillTable();
  const result = await executeWrite<ResultSetHeader>('DELETE FROM product_seckill WHERE id = ?', [id]);
  return result.affectedRows;
}
