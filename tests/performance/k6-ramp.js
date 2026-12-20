/**
 * @file 阶梯加压与拐点探测（k6）
 * @author 第八组
 * @date 2026-12-17
 * @description
 *   k6-api-smoke.js 是「固定 20 VU 的通过性测试」，回答不了「撑到多少人开始变慢」。
 *   本脚本用 ramping-arrival-rate（按请求速率阶梯上升，而不是按 VU），逐级加压：
 *     50 → 100 → 200 → 300 rps，每级保持一段时间，
 *   在结果里观察 p95 拐点、失败率抬头、以及 MySQL 连接池是否打满。
 *
 *   运行：
 *     k6 run tests/performance/k6-ramp.js                       # 默认阶梯（约 4 分钟）
 *     k6 run -e QUICK=true tests/performance/k6-ramp.js         # 快速验证（约 40 秒）
 *     k6 run -e MAX_RPS=500 tests/performance/k6-ramp.js
 *
 *   环境变量：
 *     BASE_URL  后端地址，默认 http://127.0.0.1:8000
 *     MAX_RPS   最高请求速率，默认 300
 *     QUICK     true 时用缩短的阶梯，仅验证脚本可用
 */

import http from 'k6/http';
import { check } from 'k6';
import { Rate, Trend } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL || 'http://127.0.0.1:8000';
const MAX_RPS = Number(__ENV.MAX_RPS || 300);
const QUICK = String(__ENV.QUICK || 'false') === 'true';

const failRate = new Rate('ramp_business_fail');
const p95ByEndpoint = new Trend('ramp_endpoint_duration', true);

/** 四级阶梯：每级速率 = MAX_RPS × 比例 */
const LEVELS = QUICK
  ? [
      { duration: '8s', target: Math.round(MAX_RPS * 0.2) },
      { duration: '8s', target: Math.round(MAX_RPS * 0.5) },
      { duration: '8s', target: MAX_RPS },
      { duration: '5s', target: 0 },
    ]
  : [
      { duration: '30s', target: Math.round(MAX_RPS * 0.17) },
      { duration: '45s', target: Math.round(MAX_RPS * 0.33) },
      { duration: '60s', target: Math.round(MAX_RPS * 0.67) },
      { duration: '60s', target: MAX_RPS },
      { duration: '20s', target: 0 },
    ];

export const options = {
  scenarios: {
    ramp_read: {
      executor: 'ramping-arrival-rate',
      startRate: 5,
      timeUnit: '1s',
      preAllocatedVUs: Math.max(20, Math.round(MAX_RPS / 2)),
      maxVUs: Math.max(50, MAX_RPS * 2),
      stages: LEVELS,
    },
  },
  thresholds: QUICK
    ? {
        // QUICK 只用来验证脚本能跑通（8s 内直接冲到最高速率，必然出现延迟抬头），
        // 因此只留「不能有大量报错」这一条，性能结论请跑完整模式
        ramp_business_fail: ['rate<0.05'],
        'http_req_failed{scenario:ramp_read}': ['rate<0.05'],
      }
    : {
        // 到 300rps 时仍要求 95 分位 < 600ms、失败率 < 2%，否则说明该级已过拐点
        'http_req_duration{scenario:ramp_read}': ['p(95)<600'],
        'http_req_failed{scenario:ramp_read}': ['rate<0.02'],
        ramp_business_fail: ['rate<0.02'],
      },
};

/** 混合读接口（按首页 → 景点 → 商品 → 攻略的真实浏览顺序轮转） */
const PATHS = [
  { url: '/api/v1/home', name: 'GET /home' },
  { url: '/api/v1/poi/list', name: 'GET /poi/list' },
  { url: '/api/v1/products', name: 'GET /products' },
  { url: '/api/v1/routes', name: 'GET /routes' },
  { url: '/api/v1/lost-found?size=10', name: 'GET /lost-found' },
];

export default function () {
  const target = PATHS[__ITER % PATHS.length];
  const res = http.get(`${BASE_URL}${target.url}`, { tags: { name: target.name } });

  p95ByEndpoint.add(res.timings.duration, { endpoint: target.name });

  let code = null;
  try {
    code = res.json('code');
  } catch (_) {
    /* 忽略非 JSON，交给 http_req_failed */
  }

  const passed = check(res, {
    [`${target.name} 2xx`]: (r) => r.status === 200,
    [`${target.name} code=0`]: () => code === 0,
  });
  failRate.add(!passed);
}
