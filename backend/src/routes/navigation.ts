/**
 * @file 高德路径规划代理接口
 * @author 第八组（成员B）
 * @date 2026-11-03
 * @description GET /api/v1/navigation/route：后端代理高德 Web服务 步行/驾车路径规划。
 *              前端只传起止点坐标，Web服务 Key 不出现在浏览器中。
 */
import { Router, type NextFunction, type Request, type Response } from 'express';
import type { RowDataPacket } from 'mysql2/promise';
import { config } from '../config.js';
import { createLogger } from '../common/logger.js';
import { HttpError } from '../utils/httpError.js';
import { ErrorCodeEnum } from '../constants/errorCodes.js';
import { executeRead } from '../analytics/db.js';

const log = createLogger('navigation');

/** 支持的出行方式，对应高德 direction 接口路径 */
type TravelMode = 'walking' | 'driving';

/** 高德返回的单个导航步骤 */
interface AmapStep {
  instruction?: string;
  distance?: string;
  duration?: string;
  polyline?: string;
}

/** 高德返回的单条路径 */
interface AmapPath {
  distance?: string;
  duration?: string;
  steps?: AmapStep[];
}

/** 高德 Web服务 路径规划响应（仅声明用到的字段） */
interface AmapDirectionResponse {
  status?: string;
  info?: string;
  infocode?: string;
  route?: { paths?: AmapPath[] };
}

/** 对外返回的路径点 */
export interface NavigationPoint {
  lng: number;
  lat: number;
}

const AMAP_DIRECTION_BASE = 'https://restapi.amap.com/v3/direction';
/** 高德免费 Key 的 QPS 很低，整条路线逐段规划时遇到限流要等一等再重试 */
const AMAP_QPS_RETRY_TIMES = 3;
const AMAP_QPS_RETRY_DELAY_MS = 600;
/** 相邻两段规划之间的间隔，尽量避免触发 QPS 限流 */
const AMAP_LEG_INTERVAL_MS = 250;

/** 等待指定毫秒 */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const router = Router();

/**
 * 解析 "lng,lat" 形式的坐标参数
 * @param value 原始查询参数
 * @param field 参数名，用于错误提示
 * @returns [经度, 纬度]
 */
function parseCoordinate(value: string | undefined, field: string): [number, number] {
  if (!value) {
    throw new HttpError(400, ErrorCodeEnum.INVALID_PARAM, `缺少参数 ${field}，格式为 lng,lat`);
  }
  const [lngText, latText] = value.split(',');
  const lng = Number(lngText);
  const lat = Number(latText);
  if (!Number.isFinite(lng) || !Number.isFinite(lat) || lng < -180 || lng > 180 || lat < -90 || lat > 90) {
    throw new HttpError(400, ErrorCodeEnum.INVALID_PARAM, `参数 ${field} 不合法，格式为 lng,lat`);
  }
  return [lng, lat];
}

/**
 * 把高德折线串 "lng,lat;lng,lat;..." 解析成点数组，并去掉相邻重复点
 * @param polyline 高德返回的 polyline
 * @returns 路径点数组
 */
function parsePolyline(polyline: string | undefined): NavigationPoint[] {
  if (!polyline) return [];
  const points: NavigationPoint[] = [];
  for (const pair of polyline.split(';')) {
    const [lngText, latText] = pair.split(',');
    const lng = Number(lngText);
    const lat = Number(latText);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
    const last = points[points.length - 1];
    if (last && last.lng === lng && last.lat === lat) continue;
    points.push({ lng, lat });
  }
  return points;
}

/** 单段路径规划结果 */
interface LegPlan {
  distance: number;
  duration: number;
  polyline: NavigationPoint[];
  steps: { instruction: string; distance: number; duration: number }[];
}

/**
 * 解析出行方式参数
 * @param value 原始查询参数
 * @returns 合法的出行方式
 */
function parseMode(value: unknown): TravelMode {
  const modeParam = typeof value === 'string' ? value : 'walking';
  if (modeParam !== 'walking' && modeParam !== 'driving') {
    throw new HttpError(400, ErrorCodeEnum.INVALID_PARAM, 'mode 仅支持 walking 或 driving');
  }
  return modeParam;
}

/**
 * 调用高德 Web服务 做单段路径规划
 * @param mode 出行方式
 * @param origin 起点坐标 [lng, lat]
 * @param destination 终点坐标 [lng, lat]
 * @returns 单段规划结果
 */
async function planLeg(mode: TravelMode, origin: [number, number], destination: [number, number]): Promise<LegPlan> {
  const key = config.amap.webServiceKey;
  if (!key) {
    throw new HttpError(
      500,
      ErrorCodeEnum.INTERNAL_ERROR,
      '未配置 AMAP_WEB_SERVICE_KEY：请在高德控制台创建「Web服务」平台类型的 Key 并填入 backend/.env'
    );
  }

  const url = new URL(`${AMAP_DIRECTION_BASE}/${mode}`);
  url.searchParams.set('origin', `${origin[0]},${origin[1]}`);
  url.searchParams.set('destination', `${destination[0]},${destination[1]}`);
  url.searchParams.set('key', key);
  url.searchParams.set('extensions', 'base');

  let lastError: HttpError | null = null;
  let payload: AmapDirectionResponse = {};
  for (let attempt = 0; attempt <= AMAP_QPS_RETRY_TIMES; attempt++) {
    if (attempt > 0) await sleep(AMAP_QPS_RETRY_DELAY_MS * attempt);

    const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!response.ok) {
      throw new HttpError(502, ErrorCodeEnum.INTERNAL_ERROR, `高德路径规划请求失败：HTTP ${response.status}`);
    }
    payload = (await response.json()) as AmapDirectionResponse;
    if (payload.status === '1') break;

    // 高德免费 Key QPS 很低，逐段规划时可能被限流，退避重试
    const isQpsLimited =
      payload.info === 'CUQPS_HAS_EXCEEDED_THE_LIMIT' ||
      payload.infocode === '10019' ||
      payload.infocode === '10021';
    if (isQpsLimited) {
      log.WARN(`高德 QPS 限流，第 ${attempt + 1} 次重试`);
      lastError = new HttpError(502, ErrorCodeEnum.EXTERNAL_ERROR, '高德路径规划请求过于频繁，请稍后重试');
      continue;
    }
    break;
  }

  if (payload.status !== '1') {
    if (lastError && (payload.info === 'CUQPS_HAS_EXCEEDED_THE_LIMIT' || payload.infocode === '10019' || payload.infocode === '10021')) {
      throw lastError;
    }
    log.WARN(`高德返回异常: ${payload.info ?? 'unknown'} (${payload.infocode ?? '-'})`);
    // JS API / iOS / Android 类型的 Key 不能用于 Web服务 REST 接口，报错会非常含糊，这里直接点明
    if (payload.info === 'USERKEY_PLAT_NOMATCH' || payload.infocode === '10009') {
      throw new HttpError(
        502,
        ErrorCodeEnum.EXTERNAL_ERROR,
        'AMAP_WEB_SERVICE_KEY 平台类型不匹配：当前 Key 不是「Web服务」类型，请到高德控制台创建服务平台为「Web服务」的 Key'
      );
    }
    if (payload.info === 'INVALID_USER_KEY' || payload.infocode === '10001') {
      throw new HttpError(502, ErrorCodeEnum.EXTERNAL_ERROR, 'AMAP_WEB_SERVICE_KEY 无效，请检查 backend/.env 中的 Key');
    }
    if (payload.info === 'OVER_DIRECTION_RANGE') {
      throw new HttpError(
        400,
        ErrorCodeEnum.INVALID_PARAM,
        mode === 'walking'
          ? '起终点距离超出步行范围（约 100 公里），请改用驾车或更换起点'
          : '起终点距离超出驾车规划范围，请更换起点'
      );
    }
    throw new HttpError(502, ErrorCodeEnum.INTERNAL_ERROR, `高德路径规划失败：${payload.info ?? '未知错误'}`);
  }

  const path = payload.route?.paths?.[0];
  if (!path) {
    throw new HttpError(502, ErrorCodeEnum.INTERNAL_ERROR, '未查询到可用路径，请更换起止点');
  }

  return {
    distance: Number(path.distance ?? 0),
    duration: Number(path.duration ?? 0),
    polyline: parsePolyline(path.steps?.map((step) => step.polyline ?? '').join(';')),
    steps: (path.steps ?? []).map((step) => ({
      instruction: step.instruction ?? '',
      distance: Number(step.distance ?? 0),
      duration: Number(step.duration ?? 0)
    }))
  };
}

/**
 * 合并两条折线，去掉衔接处的重复点
 * @param target 已有折线（原地追加）
 * @param next 新折线
 */
function appendPolyline(target: NavigationPoint[], next: NavigationPoint[]): void {
  for (const point of next) {
    const last = target[target.length - 1];
    if (last && last.lng === point.lng && last.lat === point.lat) continue;
    target.push(point);
  }
}

/** 路线途经站点（含坐标，供前端做逐站到达判定） */
export interface RouteStop {
  poiId: number;
  seq: number;
  name: string;
  lng: number;
  lat: number;
}

/** GET /api/v1/navigation/route?origin=lng,lat&destination=lng,lat&mode=walking|driving */
router.get('/route', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const mode = parseMode(req.query.mode);
    const origin = parseCoordinate(typeof req.query.origin === 'string' ? req.query.origin : undefined, 'origin');
    const destination = parseCoordinate(
      typeof req.query.destination === 'string' ? req.query.destination : undefined,
      'destination'
    );

    const leg = await planLeg(mode, origin, destination);

    res.json({
      code: 0,
      message: '规划成功',
      data: {
        mode,
        origin: { lng: origin[0], lat: origin[1] },
        destination: { lng: destination[0], lat: destination[1] },
        distance: leg.distance,
        duration: leg.duration,
        polyline: leg.polyline,
        steps: leg.steps
      }
    });
  } catch (error) {
    if (error instanceof HttpError) {
      next(error);
      return;
    }
    log.ERROR(`路径规划异常: ${error instanceof Error ? error.message : error}`);
    next(new HttpError(502, ErrorCodeEnum.INTERNAL_ERROR, '路径规划服务暂时不可用'));
  }
});

/**
 * GET /api/v1/navigation/route/full?routeId=1&mode=walking
 * 整条攻略路线导航：按 route_poi 顺序逐段规划并合并为一条完整路径。
 * 高德步行接口不支持一次传多个途经点，因此这里在服务端按站串行调用后拼接。
 */
router.get('/route/full', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const mode = parseMode(req.query.mode);
    const routeId = Number(req.query.routeId);
    if (!Number.isFinite(routeId) || routeId <= 0) {
      throw new HttpError(400, ErrorCodeEnum.INVALID_PARAM, 'routeId 参数不合法');
    }

    const [routeRow] = await executeRead<(RowDataPacket & { name: string })[]>(
      'SELECT name FROM route WHERE id = ? LIMIT 1',
      [routeId]
    );
    if (!routeRow) {
      throw new HttpError(404, ErrorCodeEnum.NOT_FOUND, '路线不存在');
    }

    const rows = await executeRead<(RowDataPacket & {
      poi_id: number;
      seq: number;
      name: string;
      longitude: string | number | null;
      latitude: string | number | null;
    })[]>(
      `SELECT rp.poi_id, rp.seq, p.name, p.longitude, p.latitude
       FROM route_poi rp JOIN poi p ON p.id = rp.poi_id
       WHERE rp.route_id = ? ORDER BY rp.seq ASC`,
      [routeId]
    );

    const stops: RouteStop[] = [];
    for (const row of rows) {
      const lng = Number(row.longitude);
      const lat = Number(row.latitude);
      if (row.longitude === null || row.latitude === null || !Number.isFinite(lng) || !Number.isFinite(lat)) continue;
      stops.push({ poiId: Number(row.poi_id), seq: Number(row.seq), name: String(row.name), lng, lat });
    }
    if (stops.length < 2) {
      throw new HttpError(400, ErrorCodeEnum.INVALID_PARAM, '该路线至少需要两个带坐标的景点才能规划整条路线');
    }

    const polyline: NavigationPoint[] = [];
    const steps: { instruction: string; distance: number; duration: number }[] = [];
    let distance = 0;
    let duration = 0;
    for (let i = 1; i < stops.length; i++) {
      const from = stops[i - 1];
      const to = stops[i];
      // 相邻站点坐标完全一致时无需请求高德
      if (from.lng === to.lng && from.lat === to.lat) continue;
      const leg = await planLeg(mode, [from.lng, from.lat], [to.lng, to.lat]);
      appendPolyline(polyline, leg.polyline);
      steps.push(...leg.steps);
      distance += leg.distance;
      duration += leg.duration;
      // 最后一段结束不用再等
      if (i < stops.length - 1) await sleep(AMAP_LEG_INTERVAL_MS);
    }

    res.json({
      code: 0,
      message: '规划成功',
      data: {
        mode,
        routeId,
        routeName: String(routeRow.name),
        origin: { lng: stops[0].lng, lat: stops[0].lat },
        destination: { lng: stops[stops.length - 1].lng, lat: stops[stops.length - 1].lat },
        distance,
        duration,
        polyline,
        steps,
        stops
      }
    });
  } catch (error) {
    if (error instanceof HttpError) {
      next(error);
      return;
    }
    log.ERROR(`整条路线规划异常: ${error instanceof Error ? error.message : error}`);
    next(new HttpError(502, ErrorCodeEnum.INTERNAL_ERROR, '整条路线规划服务暂时不可用'));
  }
});

export default router;
