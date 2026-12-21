/**
 * @file 数据分析接口封装
 * @author 第八组
 * @date 2026-10-15
 * @description 埋点上报、统计查询、SSE 实时推送
 */

import { API_BASE_URL } from '../constants/apiConstants';

const BASE_URL = `${API_BASE_URL}/api/v1/analytics`;

/** 读取登录 token（大屏统计接口已收紧为管理员专属） */
function getToken(): string {
  return localStorage.getItem('whoisthe4th_token') || localStorage.getItem('token') || '';
}

export interface SentimentDist {
  positive: number;
  neutral: number;
  negative: number;
}

export interface HotQuestion {
  message: string;
  count: number;
}

export interface HourlyPoint {
  hour: string;
  count: number;
}

export interface LostFoundStatusDist {
  open: number;
  resolved: number;
  expired: number;
}

export interface LostFoundTypeDist {
  lost: number;
  found: number;
}

export interface LostFoundCategory {
  category: string;
  count: number;
}

export interface LostFoundStats {
  total: number;
  todayCount: number;
  statusDist: LostFoundStatusDist;
  typeDist: LostFoundTypeDist;
  topCategories: LostFoundCategory[];
}

export interface AnalyticsStats {
  totalVisits: number;
  todayVisits: number;
  sentimentDist: SentimentDist;
  hotQuestions: HotQuestion[];
  hourlyTrend: HourlyPoint[];
  lostFound: LostFoundStats;
  lfTrend: HourlyPoint[];
  updatedAt: string;
}

/**
 * 上报交互日志（埋点）
 */
export async function reportInteraction(params: {
  userId: string;
  message: string;
  response?: string;
  scenicSpot?: string;
}): Promise<{ id: number; sentimentScore: number; sentimentLabel: string }> {
  const res = await fetch(`${BASE_URL}/log`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params)
  });
  const json = await res.json();
  return json.data;
}

/**
 * 获取统计数据（初次加载）
 */
export async function getStats(): Promise<AnalyticsStats> {
  const token = getToken();
  const res = await fetch(`${BASE_URL}/stats`, {
    headers: token === '' ? {} : { Authorization: `Bearer ${token}` },
  });
  const json = await res.json();
  return json.data;
}

/**
 * 建立 SSE 连接，实时接收统计数据推送
 * @param onStats 收到统计数据时的回调
 * @returns 关闭连接的函数
 */
export function connectStatsStream(onStats: (stats: AnalyticsStats) => void): () => void {
  // EventSource 不能自定义请求头，后端支持用 ?token= 传递登录态
  const token = getToken();
  const url = token === '' ? `${BASE_URL}/stream` : `${BASE_URL}/stream?token=${encodeURIComponent(token)}`;
  const eventSource = new EventSource(url);

  eventSource.addEventListener('stats', (event: MessageEvent) => {
    const stats = JSON.parse(event.data) as AnalyticsStats;
    onStats(stats);
  });

  eventSource.addEventListener('connected', () => {
    console.log('[Analytics] SSE 连接已建立');
  });

  eventSource.onerror = () => {
    console.warn('[Analytics] SSE 连接异常，将自动重连...');
  };

  return () => {
    eventSource.close();
  };
}
