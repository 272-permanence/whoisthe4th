/**
 * @file 商品秒杀前端 API
 * @author 第八组（成员A）
 * @date 2026-12-20
 * @description 公开接口给首页「特色商品」用；后台增删改查给商品管理后台用。
 */
import { apiFetch } from '../common/apiClient';

const PREFIX = '/api/v1/seckill';

export type SeckillState = 'ongoing' | 'upcoming' | 'ended' | 'disabled';

export interface Seckill {
  id: number;
  productId: number;
  productName: string;
  description: string | null;
  imageUrl: string | null;
  originalPrice: number;
  seckillPrice: number;
  discountText: string;
  startTime: string;
  endTime: string;
  limitPerUser: number;
  quota: number;
  sold: number;
  remaining: number | null;
  state: SeckillState;
}

export interface SeckillInput {
  productId: number;
  seckillPrice: number;
  startTime: string;
  endTime: string;
  limitPerUser: number;
  quota: number;
}

/** 公开：当前展示中的秒杀（无活动返回 null） */
export function fetchCurrentSeckill(): Promise<Seckill | null> {
  return apiFetch<Seckill | null>(PREFIX, { apiPrefix: '' });
}

/** 后台：全部秒杀活动 */
export function listSeckillsApi(): Promise<Seckill[]> {
  return apiFetch<Seckill[]>(`${PREFIX}/admin`, { apiPrefix: '' });
}

/** 后台：新增秒杀 */
export function createSeckillApi(input: SeckillInput): Promise<Seckill> {
  return apiFetch<Seckill>(PREFIX, {
    apiPrefix: '',
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input)
  });
}

/** 后台：修改秒杀（部分字段） */
export function updateSeckillApi(id: number, input: Partial<SeckillInput> & { status?: number }): Promise<Seckill> {
  return apiFetch<Seckill>(`${PREFIX}/${id}`, {
    apiPrefix: '',
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input)
  });
}

/** 后台：删除秒杀 */
export function deleteSeckillApi(id: number): Promise<null> {
  return apiFetch<null>(`${PREFIX}/${id}`, { apiPrefix: '', method: 'DELETE' });
}
