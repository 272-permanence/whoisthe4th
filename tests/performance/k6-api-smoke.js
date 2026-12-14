/**
 * @file 核心只读接口性能测试（k6）
 * @author 第八组
 * @date 2026-12-12
 * @description
 *   对景区导览后端的公开只读接口做混合负载压测，验证在 20 VU 并发下的
 *   可用性与响应时间。只压 GET、不碰写接口，避免污染演示数据。
 *
 *   运行：
 *     k6 run tests/performance/k6-api-smoke.js
 *     k6 run -e BASE_URL=http://127.0.0.1:8000 -e PEAK_VUS=50 tests/performance/k6-api-smoke.js
 *
 *   环境变量：
 *     BASE_URL  后端地址，默认 http://127.0.0.1:8000
 *     PEAK_VUS  峰值虚拟用户数，默认 20
 */

import http from 'k6/http';
import { check, sleep } from 'k6';
import { Rate, Trend } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL || 'http://127.0.0.1:8000';
const PEAK_VUS = Number(__ENV.PEAK_VUS || 20);

/** 业务失败率：HTTP 非 200 或 code !== 0 都算失败 */
const businessFail = new Rate('api_business_fail');
/** 核心接口单独统计耗时，便于定位是哪个接口拖慢整体 */
const poiListDuration = new Trend('poi_list_duration', true);
const poiDetailDuration = new Trend('poi_detail_duration', true);
const homeDuration = new Trend('home_duration', true);

export const options = {
  scenarios: {
    read_mix: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: '10s', target: Math.max(1, Math.round(PEAK_VUS / 2)) },
        { duration: '30s', target: PEAK_VUS },
        { duration: '10s', target: 0 },
      ],
      gracefulRampDown: '5s',
    },
  },
  thresholds: {
    // 错误率 < 1%
    http_req_failed: ['rate<0.01'],
    api_business_fail: ['rate<0.01'],
    // 95% 请求 < 500ms，99% < 1000ms
    http_req_duration: ['p(95)<500', 'p(99)<1000'],
    // 断言通过率 > 99%
    checks: ['rate>0.99'],
  },
};

/**
 * 从数组中随机取一个元素
 * @param items 候选数组
 * @returns 随机元素
 */
function pick(items) {
  return items[Math.floor(Math.random() * items.length)];
}

/** 只读接口清单：权重高的放多次，模拟真实浏览偏好看列表和首页 */
const endpoints = [
  { name: 'health', path: '/health', metric: null },
  { name: 'poi_list', path: '/api/v1/poi/list', metric: poiListDuration },
  { name: 'poi_list', path: '/api/v1/poi/list', metric: poiListDuration },
  { name: 'poi_detail', path: '/api/v1/poi/2', metric: poiDetailDuration },
  { name: 'route_list', path: '/api/v1/routes', metric: null },
  { name: 'route_detail', path: '/api/v1/routes/1', metric: null },
  { name: 'product_list', path: '/api/v1/products', metric: null },
  { name: 'product_detail', path: '/api/v1/products/5', metric: null },
  { name: 'home', path: '/api/v1/home', metric: homeDuration },
  { name: 'home', path: '/api/v1/home', metric: homeDuration },
  { name: 'content', path: '/api/v1/content/announcement', metric: null },
  { name: 'lost_found', path: '/api/v1/lost-found', metric: null },
];

export default function () {
  const target = pick(endpoints);
  const res = http.get(`${BASE_URL}${target.path}`, {
    tags: { endpoint: target.name },
    timeout: '10s',
  });

  let body = null;
  try {
    body = res.json();
  } catch (error) {
    body = null;
  }

  const ok = check(res, {
    'HTTP 200': (r) => r.status === 200,
    // /health 用 status 字段，业务接口统一用 code=0
    '业务码正确': () => {
      if (body === null) return false;
      return target.name === 'health' ? body.status === 'ok' : body.code === 0;
    },
    '响应体非空': (r) => r.body !== null && r.body.length > 0,
  });

  businessFail.add(!ok);

  if (target.metric !== null) {
    target.metric.add(res.timings.duration);
  }

  // 模拟用户阅读间隔，避免把本机压成纯 CPU 打点
  sleep(0.2 + Math.random() * 0.6);
}
