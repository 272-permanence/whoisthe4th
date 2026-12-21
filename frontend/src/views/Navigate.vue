<script setup lang="ts">
/**
 * @file 路线导航页
 * @author 第八组（成员B）
 * @date 2026-11-03
 * @description 景点选择 + 步行/驾车模式切换 + 后端代理高德路径规划 + 地图绘制。
 *              地图使用高德 JS API（Web端 Key），路径规划使用后端 Web服务 Key，Key 不下发。
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { listPois, getPoiDetail, planNavigation, planFullRoute, type Poi, type NavigationResult, type TravelMode } from '../api/poi';
import { loadAmap, type AmapMap, type AmapMarker, type AmapNamespace, type AmapOverlay } from '../utils/amapLoader';
import TtsAudioPlayer from '../components/common/TtsAudioPlayer.vue';

/** 西湖默认中心点 */
const WEST_LAKE_CENTER: [number, number] = [120.1455, 30.245];

/** 超过该里程视为跨城长路线：不能再按整条折线自适应视野，否则地图会缩到全国视角 */
const FAR_ROUTE_THRESHOLD_METERS = 30_000;
/** 跨城长路线聚焦终点（西湖景点）时的缩放级别 */
const FAR_ROUTE_FOCUS_ZOOM = 13;

/** 起点下拉中“我的位置”的固定值 */
const MY_LOCATION_KEY = '__my_location__';

/** 高斯投影参数，用于 WGS-84 转 GCJ-02 */
const GCJ_A = 6378245.0;
const GCJ_EE = 0.00669342162296594323;

/** 纬度偏移量 */
function transformLat(x: number, y: number): number {
  let ret = -100 + 2 * x + 3 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
  ret += ((20 * Math.sin(6 * x * Math.PI) + 20 * Math.sin(2 * x * Math.PI)) * 2) / 3;
  ret += ((20 * Math.sin(y * Math.PI) + 40 * Math.sin((y / 3) * Math.PI)) * 2) / 3;
  ret += ((160 * Math.sin((y / 12) * Math.PI) + 320 * Math.sin((y * Math.PI) / 30)) * 2) / 3;
  return ret;
}

/** 经度偏移量 */
function transformLng(x: number, y: number): number {
  let ret = 300 + x + 2 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
  ret += ((20 * Math.sin(6 * x * Math.PI) + 20 * Math.sin(2 * x * Math.PI)) * 2) / 3;
  ret += ((20 * Math.sin(x * Math.PI) + 40 * Math.sin((x / 3) * Math.PI)) * 2) / 3;
  ret += ((150 * Math.sin((x / 12) * Math.PI) + 300 * Math.sin((x / 30) * Math.PI)) * 2) / 3;
  return ret;
}

/**
 * 浏览器定位返回 WGS-84，高德使用 GCJ-02，这里做一次纠偏
 * @param lng 经度
 * @param lat 纬度
 * @returns 纠偏后的经纬度
 */
function wgs84ToGcj02(lng: number, lat: number): [number, number] {
  if (lng < 72.004 || lng > 137.8347 || lat < 0.8293 || lat > 55.8271) {
    return [lng, lat];
  }
  const dLat = transformLat(lng - 105, lat - 35);
  const dLng = transformLng(lng - 105, lat - 35);
  const radLat = (lat / 180) * Math.PI;
  const magic = 1 - GCJ_EE * Math.sin(radLat) ** 2;
  const sqrtMagic = Math.sqrt(magic);
  const newLat = lat + (dLat * 180) / (((GCJ_A * (1 - GCJ_EE)) / (magic * sqrtMagic)) * Math.PI);
  const newLng = lng + (dLng * 180) / ((GCJ_A / sqrtMagic) * Math.cos(radLat) * Math.PI);
  return [newLng, newLat];
}

/**
 * 计算两点之间的方位角
 * @param from 起点
 * @param to 终点
 * @returns 0-360 度，正北为 0
 */
function bearingBetween(from: { lng: number; lat: number }, to: { lng: number; lat: number }): number {
  const lat1 = (from.lat * Math.PI) / 180;
  const lat2 = (to.lat * Math.PI) / 180;
  const dLng = ((to.lng - from.lng) * Math.PI) / 180;
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/**
 * 生成带方向的定位标记，箭头指向行进方向
 * @param heading 方位角
 * @returns 标记 HTML
 */
function myMarkerHtml(heading: number): string {
  return `<div style="width:36px;height:36px;transform:rotate(${heading}deg);">
    <div style="width:0;height:0;margin:0 auto 2px;border-left:8px solid transparent;border-right:8px solid transparent;border-bottom:16px solid #3b82f6;filter:drop-shadow(0 1px 2px rgba(0,0,0,0.4));"></div>
    <div style="width:14px;height:14px;margin:0 auto;border-radius:50%;background:#3b82f6;border:3px solid #fff;box-shadow:0 0 0 5px rgba(59,130,246,0.25);"></div>
  </div>`;
}

const route = useRoute();
const router = useRouter();

const mapEl = ref<HTMLDivElement | null>(null);
const pois = ref<Poi[]>([]);
const originId = ref('');
const destId = ref('');
const mode = ref<TravelMode>('walking');
const planning = ref(false);
const errorMsg = ref('');
/** 定位相关提示单独存放，避免定位失败覆盖终点无效/规划失败等路线错误 */
const locateErrorMsg = ref('');
const mapError = ref('');
const result = ref<NavigationResult | null>(null);
const locating = ref(false);
const myLocation = ref<{ lng: number; lat: number } | null>(null);
const noticeMsg = ref('');
const voiceOn = ref(true);
const ttsSpeaking = ref(false);
const ttsRef = ref<InstanceType<typeof TtsAudioPlayer> | null>(null);
/** 页面阶段：idle 选择起终点 → preview 路线预览 → navigating 导航中 */
const navPhase = ref<'idle' | 'preview' | 'navigating'>('idle');
/** 当前生效的整条路线 ID（为 null 时是普通的单段起终点导航） */
const activeRouteId = ref<number | null>(null);
/** 最近一次进入过的整条路线 ID，手动改起终点退出后可一键恢复 */
const fullRouteId = ref<number | null>(null);
/** URL 带入的路线 ID，等景点列表和地图初始化完后自动规划 */
let pendingRouteId: number | null = null;
/** 是否处于模拟步行中 */
const simulating = ref(false);
let simTimer: ReturnType<typeof setInterval> | null = null;

/** 到达判定半径（米） */
const ARRIVE_RADIUS_METERS = 80;
/** 到达后需停留时间，避免定位漂移误触发 */
const ARRIVE_HOLD_MS = 3000;
/** 已讲解过的景点，避免反复播报 */
const arrivedPois = new Set<number>();
let pendingArrivalId: number | null = null;
let pendingArrivalTimer: ReturnType<typeof setTimeout> | null = null;
/** 当前已播报到的步骤下标，避免重复播报 */
let announcedStepIndex = 0;

let amap: AmapNamespace | null = null;
let map: AmapMap | null = null;
let markers: AmapMarker[] = [];
let routeLine: AmapOverlay | null = null;
let myMarker: AmapMarker | null = null;
let locationWatchId: number | null = null;
let centeredOnMe = false;
let lastFix: { lng: number; lat: number } | null = null;
let lastHeading = 0;
let renderedHeading = 0;

/**
 * 判断景点是否具备可用于导航的合法坐标
 * @param poi 景点
 * @returns 坐标是否有效
 */
function hasValidCoordinate(poi: Poi): boolean {
  if (poi.longitude === null || poi.latitude === null || poi.longitude === undefined || poi.latitude === undefined) {
    return false;
  }
  const lng = Number(poi.longitude);
  const lat = Number(poi.latitude);
  return Number.isFinite(lng) && Number.isFinite(lat) && !(lng === 0 && lat === 0);
}

/** 只有带合法坐标的景点才能参与导航 */
const selectablePois = computed(() => pois.value.filter(hasValidCoordinate));

/**
 * 拉取景点列表并设置默认起止点
 * @returns Promise<void>
 */
async function loadPois(): Promise<void> {
  try {
    pois.value = await listPois({ limit: 100 });
  } catch (error) {
    errorMsg.value = error instanceof Error ? error.message : '景点加载失败';
    return;
  }

  const routeIdFromQuery = Number(route.query.routeId);
  if (Number.isFinite(routeIdFromQuery) && routeIdFromQuery > 0) {
    pendingRouteId = routeIdFromQuery;
  }
  const destFromQuery = typeof route.query.dest === 'string' ? route.query.dest.trim() : '';
  let matched =
    destFromQuery !== ''
      ? selectablePois.value.find((poi) => String(poi.id) === destFromQuery)
      : undefined;

  // dest 指定的景点不在列表里（如超过列表条数上限、刚新增等）时，按 ID 单独补查，保证跳转后能选中
  if (destFromQuery !== '' && !matched) {
    const destPoiId = Number(destFromQuery);
    if (Number.isFinite(destPoiId) && destPoiId > 0) {
      try {
        const detail = await getPoiDetail(destPoiId);
        if (detail && hasValidCoordinate(detail)) {
          pois.value = [...pois.value.filter((poi) => poi.id !== detail.id), detail];
          matched = detail;
        } else {
          errorMsg.value = '该景点暂无可用坐标，暂不支持导航，请手动选择目的地';
        }
      } catch {
        errorMsg.value = '该景点已下架或不存在，无法设为导航终点，请手动选择目的地';
      }
    } else {
      errorMsg.value = '导航目的地参数不合法，请手动选择目的地';
    }
  }

  const options = selectablePois.value;
  if (matched) {
    destId.value = String(matched.id);
  }
  if (options.length > 0 && options[0].id !== matched?.id) {
    originId.value = String(options[0].id);
  } else if (options.length > 1) {
    originId.value = String(options[1].id);
  }
}

/**
 * 初始化地图与景点打点
 * @returns Promise<void>
 */
async function initMap(): Promise<void> {
  if (!mapEl.value) return;
  try {
    amap = await loadAmap();
    map = new amap.Map(mapEl.value, {
      zoom: 14,
      center: WEST_LAKE_CENTER,
      viewMode: '2D'
    });
    renderMarkers();
    // 缩放后按当前级别决定是否显示景点名称，避免低级别时文字重叠
    map.on('zoomend', renderMarkers);
  } catch (error) {
    mapError.value = error instanceof Error ? error.message : '地图加载失败';
  }
}

/**
 * 在地图上渲染全部景点标记，点击标记可直接导航
 */
function renderMarkers(): void {
  if (!map || !amap) return;
  if (markers.length > 0) {
    map.remove(markers);
    markers = [];
  }
  const showLabels = map.getZoom() >= 14;
  markers = selectablePois.value.map((poi) => {
    const marker = new amap!.Marker({
      position: [poi.longitude, poi.latitude],
      title: poi.name,
      anchor: 'bottom-center',
      ...(showLabels
        ? {
            label: {
              content: `<span style="display:inline-block;color:#303A35;font-size:12px;font-weight:500;background:rgba(255,255,255,0.88);padding:1px 6px;border-radius:4px;white-space:nowrap;">${poi.name}</span>`,
              direction: 'top'
            }
          }
        : {})
    });
    marker.on('click', () => {
      destId.value = String(poi.id);
      noticeMsg.value = `终点已设为「${poi.name}」`;
      if (originId.value) void planRoute();
    });
    return marker;
  });
  map.add(markers);
}

/**
 * 更新当前定位标记，首次定位在景区附近时把地图移到当前位置
 * @param lng 经度
 * @param lat 纬度
 * @param heading 行进方向（正北为 0 度）
 */
function updateMyMarker(lng: number, lat: number, heading: number): void {
  if (!map || !amap) return;
  if (!myMarker) {
    myMarker = new amap.Marker({
      position: [lng, lat],
      anchor: 'center',
      zIndex: 200,
      content: myMarkerHtml(heading)
    });
    renderedHeading = heading;
    map.add(myMarker);
  } else {
    myMarker.setPosition([lng, lat]);
    const diff = Math.abs(((heading - renderedHeading + 540) % 360) - 180);
    if (diff >= 3) {
      myMarker.setContent(myMarkerHtml(heading));
      renderedHeading = heading;
    }
  }
  if (!centeredOnMe) {
    centeredOnMe = true;
    const nearWestLake = Math.abs(lng - WEST_LAKE_CENTER[0]) < 1 && Math.abs(lat - WEST_LAKE_CENTER[1]) < 1;
    if (nearWestLake) {
      map.setZoomAndCenter(15, [lng, lat]);
    } else {
      noticeMsg.value = '当前位置距西湖较远，地图保持景区视图';
    }
  }
}

/**
 * 绘制规划结果折线并自适应视野
 * @param nav 规划结果
 */
function drawRoute(nav: NavigationResult): void {
  if (!map || !amap) return;
  if (routeLine) {
    map.remove(routeLine);
    routeLine = null;
  }
  if (nav.polyline.length === 0) return;
  routeLine = new amap.Polyline({
    path: nav.polyline.map((point) => [point.lng, point.lat]),
    strokeColor: '#4fc3f7',
    strokeWeight: 6,
    strokeOpacity: 0.9,
    lineJoin: 'round',
    showDir: true
  });
  map.add(routeLine);
  // 跨城长路线（如成都 → 西湖）：整条折线 fitView 会把地图缩到全国视角，
  // 改为聚焦终点（西湖景点）附近，折线仍保留在地图上可手动缩小查看全程
  if (nav.distance > FAR_ROUTE_THRESHOLD_METERS) {
    map.setZoomAndCenter(FAR_ROUTE_FOCUS_ZOOM, [nav.destination.lng, nav.destination.lat]);
    noticeMsg.value = `当前位置距西湖较远（全程约 ${formatDistance(nav.distance)}），已聚焦目的地，可手动缩放查看全程路线`;
    return;
  }
  map.setFitView([routeLine], false, false, true);
  // 近距离路线主动放大到合适级别，避免全览时看不清走向
  if (nav.polyline.length > 0) {
    const middle = nav.polyline[Math.floor(nav.polyline.length / 2)];
    const zoom =
      nav.distance <= 300 ? 18
        : nav.distance <= 800 ? 17
          : nav.distance <= 2000 ? 16
            : nav.distance <= 5000 ? 15
              : 14;
    map.setZoomAndCenter(zoom, [middle.lng, middle.lat]);
  }
}

/**
 * 持续监听浏览器当前位置，实时更新地图上的定位标记
 * @returns Promise<void>
 */
async function locateMe(): Promise<void> {
  locateErrorMsg.value = '';
  if (!('geolocation' in navigator)) {
    locateErrorMsg.value = '当前浏览器不支持定位';
    return;
  }
  if (!window.isSecureContext) {
    locateErrorMsg.value = '定位需要 HTTPS 或 localhost 访问，当前地址不安全';
    return;
  }
  if (locationWatchId !== null) {
    locating.value = myLocation.value === null;
    return;
  }
  locating.value = true;
  locationWatchId = navigator.geolocation.watchPosition(
    (position) => {
      const [lng, lat] = wgs84ToGcj02(position.coords.longitude, position.coords.latitude);
      let heading = lastHeading;
      const deviceHeading = position.coords.heading;
      if (deviceHeading !== null && Number.isFinite(deviceHeading) && deviceHeading >= 0) {
        heading = deviceHeading;
      } else if (lastFix) {
        const moved = Math.hypot(
          (lng - lastFix.lng) * Math.cos((lat * Math.PI) / 180) * 111320,
          (lat - lastFix.lat) * 110540
        );
        if (moved >= 2) {
          heading = bearingBetween(lastFix, { lng, lat });
        }
      }
      lastFix = { lng, lat };
      lastHeading = heading;
      myLocation.value = { lng, lat };
      locating.value = false;
      locateErrorMsg.value = '';
      // 模拟步行时由模拟点接管标记，避免两个来源互相覆盖
      if (simulating.value) return;
      updateMyMarker(lng, lat, heading);
      // 只有导航中且起点是“我的位置”时，才按真实定位推进播报与到达判定
      if (navPhase.value !== 'navigating' || originId.value !== MY_LOCATION_KEY) return;
      checkProgress(lng, lat);
      checkArrival(lng, lat);
    },
    (error) => {
      locating.value = false;
      locateErrorMsg.value =
        error.code === error.PERMISSION_DENIED
          ? '定位权限被拒绝，请在浏览器设置中允许后重试'
          : '定位失败，请检查系统定位服务或稍后重试';
      if (error.code === error.PERMISSION_DENIED && locationWatchId !== null) {
        navigator.geolocation.clearWatch(locationWatchId);
        locationWatchId = null;
      }
    },
    { enableHighAccuracy: true, timeout: 15000, maximumAge: 5000 }
  );
}

/**
 * 计算两点之间的球面距离（米）
 * @param from 起点
 * @param to 终点
 * @returns 距离（米）
 */
function distanceMeters(from: { lng: number; lat: number }, to: { lng: number; lat: number }): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(to.lat - from.lat);
  const dLng = toRad(to.lng - from.lng);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(from.lat)) * Math.cos(toRad(to.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/**
 * 安全播报：语音关闭或未就绪时静默跳过，文本截断到后端上限内
 * @param text 播报文本
 */
function speakSafe(text: string): void {
  if (!voiceOn.value || !text) return;
  ttsRef.value?.speak(text.slice(0, 200));
}

/**
 * 播报路线概况与第一条指令
 * @param nav 规划结果
 * @param destination 终点景点
 */
function announceRoute(nav: NavigationResult, destination: Poi): void {
  announcedStepIndex = 0;
  clearPendingArrival();
  const modeText = nav.mode === 'walking' ? '步行' : '驾车';
  const first = nav.steps[0]?.instruction ?? '';
  const routeSummary =
    nav.stops && nav.stops.length > 1
      ? `已为你规划整条${modeText}路线，途经${nav.stops.length}个景点，全程${formatDistance(nav.distance)}，预计${formatDuration(nav.duration)}。`
      : `已为你规划前往${destination.name}的${modeText}路线，全程${formatDistance(nav.distance)}，预计${formatDuration(nav.duration)}。`;
  speakSafe(`${routeSummary}${first}`);
}

/**
 * 计算当前坐标在路线折线上的大致已行进距离
 * 单段与整条路线通用，避免多段合并后按直线距离估算失真
 * @param nav 规划结果
 * @param lng 当前经度
 * @param lat 当前纬度
 * @returns 已行进距离（米）
 */
function progressAlongPolyline(nav: NavigationResult, lng: number, lat: number): number {
  const points = nav.polyline;
  if (points.length < 2) return 0;
  const kx = Math.cos((lat * Math.PI) / 180) * 111320;
  const ky = 110540;
  let acc = 0;
  let bestSq = Number.POSITIVE_INFINITY;
  let bestTraveled = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const ax = (a.lng - lng) * kx;
    const ay = (a.lat - lat) * ky;
    const dx = (b.lng - a.lng) * kx;
    const dy = (b.lat - a.lat) * ky;
    const lenSq = dx * dx + dy * dy;
    const t = lenSq > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lenSq)) : 0;
    const px = ax + dx * t;
    const py = ay + dy * t;
    const distSq = px * px + py * py;
    const segLen = distanceMeters(a, b);
    if (distSq < bestSq) {
      bestSq = distSq;
      bestTraveled = acc + segLen * t;
    }
    acc += segLen;
  }
  return bestTraveled;
}

/**
 * 按已行进距离推算当前步骤，进入新步骤时播报一次指令
 * @param lng 当前经度
 * @param lat 当前纬度
 */
function checkProgress(lng: number, lat: number): void {
  const nav = result.value;
  if (!nav || nav.steps.length === 0) return;
  const traveled = progressAlongPolyline(nav, lng, lat);
  let acc = 0;
  let index = 0;
  for (let i = 0; i < nav.steps.length; i++) {
    acc += nav.steps[i].distance;
    index = i;
    if (traveled <= acc) break;
  }
  if (index > announcedStepIndex) {
    announcedStepIndex = index;
    const instruction = nav.steps[index]?.instruction;
    if (instruction) speakSafe(instruction);
  }
}

/**
 * 把途经站点转成讲解用的景点对象（优先取景点列表里的完整信息）
 * @param stop 途经站点
 * @returns 景点对象
 */
function poiFromStop(stop: { poiId: number; name: string; lng: number; lat: number }): Poi {
  const matched = selectablePois.value.find((poi) => poi.id === stop.poiId);
  if (matched) return matched;
  return {
    id: stop.poiId,
    name: stop.name,
    category: 'landmark',
    description: null,
    location: null,
    longitude: stop.lng,
    latitude: stop.lat
  };
}

/**
 * 判断是否进入站点范围，停留一段时间后触发讲解
 * 整条路线规划时逐站判断，单段导航时只判断终点
 * @param lng 当前经度
 * @param lat 当前纬度
 */
function checkArrival(lng: number, lat: number): void {
  const nav = result.value;
  const candidates: { id: number; lng: number; lat: number; name: string; poiId: number }[] = [];
  if (nav?.stops && nav.stops.length > 1) {
    for (const stop of nav.stops) {
      candidates.push({ id: stop.poiId, poiId: stop.poiId, name: stop.name, lng: stop.lng, lat: stop.lat });
    }
  } else {
    const dest = selectablePois.value.find((poi) => String(poi.id) === destId.value);
    if (!dest || dest.longitude === null || dest.latitude === null) return;
    candidates.push({
      id: dest.id,
      poiId: dest.id,
      name: dest.name,
      lng: Number(dest.longitude),
      lat: Number(dest.latitude)
    });
  }

  let hit: (typeof candidates)[number] | null = null;
  let hitDistance = Number.POSITIVE_INFINITY;
  for (const candidate of candidates) {
    if (arrivedPois.has(candidate.id)) continue;
    const distance = distanceMeters({ lng, lat }, { lng: candidate.lng, lat: candidate.lat });
    if (distance <= ARRIVE_RADIUS_METERS && distance < hitDistance) {
      hit = candidate;
      hitDistance = distance;
    }
  }

  if (!hit) {
    // 当前不在任何未到达站点附近，取消待触发的到达判定
    if (pendingArrivalId === null) return;
    const pendingStillNear = candidates.some(
      (candidate) =>
        candidate.id === pendingArrivalId &&
        distanceMeters({ lng, lat }, { lng: candidate.lng, lat: candidate.lat }) <= ARRIVE_RADIUS_METERS
    );
    if (!pendingStillNear) clearPendingArrival();
    return;
  }
  if (pendingArrivalId === hit.id) return;
  clearPendingArrival();
  pendingArrivalId = hit.id;
  pendingArrivalTimer = setTimeout(() => {
    pendingArrivalId = null;
    pendingArrivalTimer = null;
    narrateArrival(poiFromStop(hit!));
  }, ARRIVE_HOLD_MS);
}

/**
 * 清除待触发的到达判定
 */
function clearPendingArrival(): void {
  pendingArrivalId = null;
  if (pendingArrivalTimer !== null) {
    clearTimeout(pendingArrivalTimer);
    pendingArrivalTimer = null;
  }
}

/**
 * 查找终点附近 2 公里内未到访的景点，用于顺路推荐
 * @param poi 当前景点
 * @returns 最近的可推荐景点
 */
function recommendNearby(poi: Poi): { name: string; distance: number } | null {
  if (poi.longitude === null || poi.latitude === null) return null;
  let best: { name: string; distance: number } | null = null;
  for (const item of selectablePois.value) {
    if (item.id === poi.id || arrivedPois.has(item.id)) continue;
    if (item.longitude === null || item.latitude === null) continue;
    const distance = distanceMeters(
      { lng: Number(poi.longitude), lat: Number(poi.latitude) },
      { lng: Number(item.longitude), lat: Number(item.latitude) }
    );
    if (distance > 2000) continue;
    if (!best || distance < best.distance) best = { name: item.name, distance };
  }
  return best;
}

/**
 * 到达景点后的自动讲解：简介 + 顺路推荐
 * @param poi 到达的景点
 */
function narrateArrival(poi: Poi): void {
  if (arrivedPois.has(poi.id)) return;
  arrivedPois.add(poi.id);
  noticeMsg.value = `已到达「${poi.name}」`;
  const intro = (poi.description ?? '').replace(/\s+/g, '').slice(0, 150);
  const nearby = recommendNearby(poi);
  const extra = nearby
    ? `附近还有${nearby.name}，距离约${formatDistance(nearby.distance)}，可以顺路去看看。`
    : '';
  speakSafe(`你已到达${poi.name}。${intro}${extra}`);
}

/**
 * 计算折线上按距离推进后的坐标与朝向
 * @param points 折线点
 * @param cumulative 每个点到起点的累计距离
 * @param distance 已行进距离
 * @returns 插值坐标与朝向
 */
function pointAtDistance(
  points: { lng: number; lat: number }[],
  cumulative: number[],
  distance: number
): { lng: number; lat: number; heading: number } {
  for (let i = 1; i < points.length; i++) {
    if (distance <= cumulative[i]) {
      const segLength = cumulative[i] - cumulative[i - 1] || 1;
      const ratio = (distance - cumulative[i - 1]) / segLength;
      const lng = points[i - 1].lng + (points[i].lng - points[i - 1].lng) * ratio;
      const lat = points[i - 1].lat + (points[i].lat - points[i - 1].lat) * ratio;
      return { lng, lat, heading: bearingBetween(points[i - 1], points[i]) };
    }
  }
  const last = points[points.length - 1];
  const prev = points[points.length - 2] ?? last;
  return { lng: last.lng, lat: last.lat, heading: bearingBetween(prev, last) };
}

/**
 * 停止模拟步行
 */
function stopSimulation(): void {
  if (simTimer !== null) {
    clearInterval(simTimer);
    simTimer = null;
  }
  simulating.value = false;
}

/**
 * 模拟步行：按 20 倍速沿路线折线推进定位点，无需现场真实移动
 */
function startSimulation(): void {
  const nav = result.value;
  if (!nav || nav.polyline.length < 2) return;
  stopSimulation();
  const points = nav.polyline.map((point) => ({ lng: Number(point.lng), lat: Number(point.lat) }));
  const cumulative: number[] = [0];
  for (let i = 1; i < points.length; i++) {
    cumulative.push(cumulative[i - 1] + distanceMeters(points[i - 1], points[i]));
  }
  const total = cumulative[cumulative.length - 1] || nav.distance;
  simulating.value = true;
  let traveled = 0;
  // 步行约 1.4m/s，按 20 倍速演示，每 100ms 前进 2.8m
  const stepPerTick = 1.4 * 20 * 0.1;
  simTimer = setInterval(() => {
    traveled = Math.min(total, traveled + stepPerTick);
    const point = pointAtDistance(points, cumulative, traveled);
    myLocation.value = { lng: point.lng, lat: point.lat };
    updateMyMarker(point.lng, point.lat, point.heading);
    map?.setCenter([point.lng, point.lat]);
    checkProgress(point.lng, point.lat);
    checkArrival(point.lng, point.lat);
    if (traveled >= total) stopSimulation();
  }, 100);
}

/**
 * 把地图视图移到导航起点并放大
 * @param nav 规划结果
 */
function focusStart(nav: NavigationResult): void {
  if (!map) return;
  const originPoi = selectablePois.value.find((poi) => String(poi.id) === originId.value);
  // 起点选了景点就聚焦景点，只有起点是“我的位置”时才用真实定位
  const start =
    originPoi && originPoi.longitude !== null && originPoi.latitude !== null
      ? { lng: Number(originPoi.longitude), lat: Number(originPoi.latitude) }
      : myLocation.value ??
        (nav.polyline.length > 0
          ? { lng: Number(nav.polyline[0].lng), lat: Number(nav.polyline[0].lat) }
          : null);
  if (start) map.setZoomAndCenter(17, [start.lng, start.lat]);
}

/**
 * 进入导航态：播报路线概况，正式导航跟真实定位
 */
function startNavigation(): void {
  const nav = result.value;
  const destination = selectablePois.value.find((poi) => String(poi.id) === destId.value);
  if (!nav || !destination) return;
  navPhase.value = 'navigating';
  announcedStepIndex = 0;
  clearPendingArrival();
  stopSpeak();
  stopSimulation();
  // 立即把视图移到起点，而不是等模拟开始
  focusStart(nav);
  // 在点击事件中触发播报，完成浏览器音频解锁
  announceRoute(nav, destination);
}

/**
 * 切换模拟行走：仅用于现场演示，实际导航使用真实定位
 */
function toggleSimulation(): void {
  if (simulating.value) {
    stopSimulation();
    return;
  }
  startSimulation();
}

/**
 * 结束导航：回到路线预览态，保留路线便于连续演示
 */
function endNavigation(): void {
  navPhase.value = 'preview';
  stopSimulation();
  stopSpeak();
  clearPendingArrival();
  announcedStepIndex = 0;
}

/**
 * 返回上一页，直接打开或刷新时回首页兜底
 */
function goBack(): void {
  if (window.history.length > 1) {
    router.back();
  } else {
    void router.push('/home');
  }
}

/**
 * 切换语音开关
 */
function toggleVoice(): void {
  voiceOn.value = !voiceOn.value;
  if (!voiceOn.value) stopSpeak();
}

/**
 * 停止当前播报
 */
function stopSpeak(): void {
  ttsRef.value?.stop();
  ttsSpeaking.value = false;
}

/**
 * 播报开始：清掉之前遗留的语音错误提示
 */
function onTtsStarted(): void {
  ttsSpeaking.value = true;
  if (noticeMsg.value.startsWith('语音播报不可用')) noticeMsg.value = '';
}

/**
 * 语音播报失败时的提示
 * @param msg 错误信息
 */
function onTtsError(msg: string): void {
  ttsSpeaking.value = false;
  // 自动播放被拦截属于临时状态，播放器会在用户点击后自行恢复，不作为错误展示
  if (msg.includes('阻止了语音播放')) return;
  noticeMsg.value = `语音播报不可用：${msg}`;
}

/**
 * 规划整条攻略路线：后端按途经站点顺序逐段规划并合并为一条完整路径
 * @param routeId 路线 ID
 * @returns Promise<void>
 */
async function planFullRouteById(routeId: number): Promise<void> {
  errorMsg.value = '';
  noticeMsg.value = '';
  planning.value = true;
  fullRouteId.value = routeId;
  try {
    const nav = await planFullRoute(routeId, mode.value);
    const stops = nav.stops ?? [];
    result.value = nav;
    activeRouteId.value = routeId;
    if (stops.length > 0) {
      originId.value = String(stops[0].poiId);
      destId.value = String(stops[stops.length - 1].poiId);
    }
    stopSimulation();
    stopSpeak();
    clearPendingArrival();
    announcedStepIndex = 0;
    navPhase.value = 'preview';
    drawRoute(nav);
  } catch (error) {
    // 规划失败不保留整条路线模式，避免下一次「查看路线」误用旧状态
    activeRouteId.value = null;
    errorMsg.value = error instanceof Error ? error.message : '整条路线规划失败';
  } finally {
    planning.value = false;
  }
}

/**
 * 退出整条路线模式并清理旧路线折线、结果与导航状态
 * 用于用户在整条路线预览/导航中手动修改起点或终点时，避免残留旧路线误导
 */
function clearFullRouteState(): void {
  if (routeLine && map) {
    map.remove(routeLine);
  }
  routeLine = null;
  result.value = null;
  activeRouteId.value = null;
  stopSimulation();
  stopSpeak();
  clearPendingArrival();
  announcedStepIndex = 0;
  navPhase.value = 'idle';
}

/**
 * 恢复整条路线规划：手动改过起终点后可一键切回原攻略路线
 */
function restoreFullRoute(): void {
  if (fullRouteId.value !== null) void planFullRouteById(fullRouteId.value);
}

/**
 * 发起路径规划：整条路线模式下重新规划整条路线，否则走普通单段规划
 * @returns Promise<void>
 */
async function planRoute(): Promise<void> {
  if (activeRouteId.value !== null) {
    await planFullRouteById(activeRouteId.value);
    return;
  }
  errorMsg.value = '';
  let originPoint: { lng: number; lat: number } | null = null;
  let originPoiId: string | null = null;
  if (originId.value === MY_LOCATION_KEY) {
    originPoint = myLocation.value;
  } else {
    const origin = selectablePois.value.find((poi) => String(poi.id) === originId.value);
    if (origin) {
      originPoiId = String(origin.id);
      if (origin.longitude !== null && origin.latitude !== null) {
        originPoint = { lng: origin.longitude, lat: origin.latitude };
      }
    }
  }
  const destination = selectablePois.value.find((poi) => String(poi.id) === destId.value);

  if (!originId.value || !destination) {
    errorMsg.value = '请选择起点和终点';
    return;
  }
  if (!originPoint) {
    errorMsg.value = originId.value === MY_LOCATION_KEY ? '尚未获取当前位置，请重新定位' : '该景点缺少坐标，无法规划';
    return;
  }
  if (originPoiId !== null && originPoiId === String(destination.id)) {
    errorMsg.value = '起点和终点不能相同';
    return;
  }
  if (destination.longitude === null || destination.latitude === null) {
    errorMsg.value = '该景点缺少坐标，无法规划';
    return;
  }

  planning.value = true;
  try {
    const nav = await planNavigation(
      originPoint,
      { lng: destination.longitude, lat: destination.latitude },
      mode.value
    );
    result.value = nav;
    stopSimulation();
    stopSpeak();
    clearPendingArrival();
    announcedStepIndex = 0;
    navPhase.value = 'preview';
    drawRoute(nav);
  } catch (error) {
    errorMsg.value = error instanceof Error ? error.message : '路径规划失败';
  } finally {
    planning.value = false;
  }
}

/**
 * 距离格式化
 * @param meters 米
 * @returns 展示文本
 */
function formatDistance(meters: number): string {
  if (meters < 1000) return `${Math.round(meters)} 米`;
  return `${(meters / 1000).toFixed(1)} 公里`;
}

/**
 * 时长格式化
 * @param seconds 秒
 * @returns 展示文本
 */
function formatDuration(seconds: number): string {
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `约 ${minutes} 分钟`;
  const hours = Math.floor(minutes / 60);
  return `约 ${hours} 小时 ${minutes % 60} 分钟`;
}

/** 出行方式切换后若处于预览态，自动重算 */
watch(mode, () => {
  if (navPhase.value === 'preview') void planRoute();
});

/**
 * 起终点变更时的健壮性处理：
 *  - 普通单段导航中改起终点：退出导航态
 *  - 整条路线预览/导航中手动改起终点：退出整条路线模式，清掉旧折线/旧结果/模拟与播报，
 *    提示用户重新规划；原整条路线 ID 保留，可用「恢复整条路线」一键切回
 */
watch([originId, destId], () => {
  if (activeRouteId.value !== null) {
    const stops = result.value?.stops;
    const firstId = stops && stops.length > 0 ? String(stops[0].poiId) : '';
    const lastId = stops && stops.length > 0 ? String(stops[stops.length - 1].poiId) : '';
    if (originId.value !== firstId || destId.value !== lastId) {
      const wasNavigating = navPhase.value === 'navigating';
      clearFullRouteState();
      noticeMsg.value = wasNavigating
        ? '起终点已变更，已退出整条路线导航，请按新起终点重新规划'
        : '起终点已变更，已退出整条路线模式，请按新起终点重新规划';
      return;
    }
  }
  if (navPhase.value === 'navigating') endNavigation();
});

/** 选择“我的位置”时自动请求定位授权 */
watch(originId, (value) => {
  if (value === MY_LOCATION_KEY && !myLocation.value) {
    void locateMe();
  }
});

onMounted(async () => {
  await loadPois();
  await initMap();
  renderMarkers();
  void locateMe();
  // 从攻略详情页「开始整条路线导航」进入时自动规划整条路线
  if (pendingRouteId !== null) {
    const routeId = pendingRouteId;
    pendingRouteId = null;
    await planFullRouteById(routeId);
  }
});

onBeforeUnmount(() => {
  stopSimulation();
  clearPendingArrival();
  ttsRef.value?.stop();
  if (locationWatchId !== null) {
    navigator.geolocation.clearWatch(locationWatchId);
    locationWatchId = null;
  }
  map?.destroy();
  map = null;
  amap = null;
  routeLine = null;
  markers = [];
  myMarker = null;
});
</script>

<template>
  <div class="nav-page">
    <header class="page-header">
      <div class="header-main">
        <button class="back-btn" type="button" aria-label="返回" @click="goBack">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M15 18l-6-6 6-6" />
          </svg>
        </button>
        <div>
          <h1>AI 导航</h1>
          <p>实时显示当前位置，点击地图上的景点标记可直接导航</p>
        </div>
      </div>
      <button class="ghost-btn" @click="router.push('/pois')">景点列表</button>
    </header>

    <section class="control-panel">
      <label class="field">
        <span>起点</span>
        <select v-model="originId">
          <option value="" disabled>请选择起点</option>
          <option :value="MY_LOCATION_KEY">
            {{ locating ? '定位中…' : myLocation ? '我的位置（已定位）' : '我的位置（需授权）' }}
          </option>
          <option v-for="poi in selectablePois" :key="poi.id" :value="String(poi.id)">
            {{ poi.name }}
          </option>
        </select>
        <small v-if="originId === MY_LOCATION_KEY" class="hint">
          {{ locating ? '正在获取当前位置…' : myLocation ? '已获取当前位置，可直接规划' : '选择后请在浏览器中允许定位' }}
        </small>
      </label>

      <label class="field">
        <span>终点</span>
        <select v-model="destId">
          <option value="" disabled>请选择终点</option>
          <option v-for="poi in selectablePois" :key="poi.id" :value="String(poi.id)">
            {{ poi.name }}
          </option>
        </select>
      </label>

      <div class="field">
        <span>出行方式</span>
        <div class="mode-switch">
          <button :class="{ active: mode === 'walking' }" @click="mode = 'walking'">步行</button>
          <button :class="{ active: mode === 'driving' }" @click="mode = 'driving'">驾车</button>
        </div>
      </div>

      <div v-if="navPhase === 'navigating'" class="field">
        <span>语音讲解</span>
        <div class="voice-actions">
          <button class="voice-btn" :class="{ active: voiceOn }" type="button" @click="toggleVoice">
            {{ voiceOn ? '语音已开' : '语音已关' }}
          </button>
          <button v-if="ttsSpeaking" class="voice-btn" type="button" @click="stopSpeak">停止讲解</button>
        </div>
      </div>

      <div class="plan-actions">
        <template v-if="navPhase === 'preview'">
          <button class="primary-btn" type="button" @click="startNavigation">开始导航</button>
          <button class="text-action" type="button" @click="planRoute">重新规划</button>
        </template>
        <template v-else>
          <button class="primary-btn" :disabled="planning" type="button" @click="planRoute">
            {{ planning ? '规划中…' : '查看路线' }}
          </button>
          <button
            v-if="fullRouteId !== null && activeRouteId === null"
            class="text-action"
            type="button"
            :disabled="planning"
            @click="restoreFullRoute"
          >
            恢复整条路线
          </button>
        </template>
      </div>
    </section>

    <div v-if="navPhase === 'navigating'" class="nav-status">
      <span class="live-dot" />
      <span class="nav-status__text">{{ simulating ? '模拟导航中（20 倍速）' : '导航中' }}</span>
      <button class="text-action" type="button" @click="toggleSimulation">
        {{ simulating ? '退出模拟' : '模拟行走' }}
      </button>
      <button class="text-action" type="button" @click="endNavigation">结束导航</button>
    </div>

    <p v-if="errorMsg" class="state error">{{ errorMsg }}</p>
    <p v-if="locateErrorMsg" class="state notice">{{ locateErrorMsg }}</p>
    <p v-if="noticeMsg" class="state notice">{{ noticeMsg }}</p>
    <p v-if="mapError" class="state error">地图不可用：{{ mapError }}（仍可正常规划路线）</p>

    <div ref="mapEl" class="map" :class="{ hidden: !!mapError }"></div>

    <section v-if="result" class="result">
      <div class="summary">
        <span class="mode-tag">{{ result.mode === 'walking' ? '步行' : '驾车' }}</span>
        <strong>{{ formatDistance(result.distance) }}</strong>
        <strong>{{ formatDuration(result.duration) }}</strong>
      </div>
      <p v-if="result.routeName" class="route-line">
        整条路线：{{ result.routeName }}
        <template v-if="result.stops && result.stops.length > 0">
          （{{ result.stops.map((stop) => stop.name).join(' → ') }}）
        </template>
      </p>
      <ol class="steps">
        <li v-for="(step, index) in result.steps" :key="index">
          <span class="step-text">{{ step.instruction }}</span>
          <span class="step-meta">{{ formatDistance(step.distance) }}</span>
        </li>
      </ol>
    </section>

    <!-- 隐藏的 TTS 播放器：仅用于语音播报，不展示界面 -->
    <div class="tts-holder">
      <TtsAudioPlayer
        ref="ttsRef"
        @started="onTtsStarted"
        @ended="ttsSpeaking = false"
        @error="onTtsError"
      />
    </div>
  </div>
</template>

<style scoped>
.nav-page {
  max-width: 1080px;
  margin: 0 auto;
  padding: 20px 12px 48px;
  color: var(--color-text);
  font-family: var(--font-sans);
}

.page-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 20px;
}

.header-main {
  display: flex;
  align-items: flex-start;
  gap: 10px;
}

.back-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  margin-top: 2px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  color: var(--color-text);
  cursor: pointer;
  flex-shrink: 0;
}

.back-btn:hover {
  border-color: var(--color-primary);
  color: var(--color-primary);
}

.page-header h1 {
  margin: 0 0 6px;
  font-family: var(--font-serif);
  font-size: 26px;
  font-weight: 600;
  color: var(--color-text);
}

.page-header p {
  margin: 0;
  color: var(--color-text-2);
  font-size: 13px;
}

.ghost-btn {
  flex-shrink: 0;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-full);
  padding: 7px 16px;
  background: var(--color-surface);
  color: var(--color-primary);
  font-size: 13px;
  cursor: pointer;
  transition: border-color 0.15s;
}
.ghost-btn:hover {
  border-color: var(--color-primary);
}

.control-panel {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
  gap: 14px;
  align-items: end;
  padding: 18px;
  margin-bottom: 18px;
  border-radius: var(--radius-md);
  background: var(--color-surface);
  border: 1px solid var(--color-border);
}

.field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 13px;
  color: var(--color-text-2);
}

.field select {
  padding: 9px 10px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--color-border);
  background: var(--color-surface);
  color: var(--color-text);
  font-size: 14px;
  outline: none;
  transition: border-color 0.15s;
}
.field select:focus {
  border-color: var(--color-primary);
}

.hint {
  color: var(--color-text-3);
  font-size: 12px;
  line-height: 1.4;
}

.mode-switch {
  display: flex;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  overflow: hidden;
  background: var(--color-surface);
}

.mode-switch button {
  flex: 1;
  padding: 9px 0;
  border: none;
  background: transparent;
  color: var(--color-text-2);
  font-size: 13px;
  cursor: pointer;
  transition: background 0.15s, color 0.15s;
}

.mode-switch button.active {
  background: var(--color-primary-soft);
  color: var(--color-primary);
  font-weight: 600;
}

.primary-btn {
  height: 42px;
  border: none;
  border-radius: var(--radius-sm);
  background: var(--color-primary);
  color: #fff;
  font-weight: 600;
  font-size: 14px;
  cursor: pointer;
  transition: background 0.15s;
}

.primary-btn:hover:not(:disabled) {
  background: var(--color-primary-hover);
}

.primary-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.voice-actions {
  display: flex;
  gap: 8px;
}

.plan-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.plan-actions .primary-btn {
  flex: 1;
}

.text-action {
  border: none;
  background: transparent;
  color: var(--color-text-2);
  font-size: 13px;
  cursor: pointer;
  padding: 4px 6px;
}

.text-action:hover {
  color: var(--color-primary);
}

.nav-status {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
  padding: 10px 14px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--color-border);
  background: var(--color-primary-soft);
  color: var(--color-primary);
  font-size: 13px;
}

.nav-status__text {
  flex: 1;
  font-weight: 600;
}

.live-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--color-primary);
  animation: live-pulse 1.4s ease-in-out infinite;
}

@keyframes live-pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.3; }
}

.voice-btn {
  flex: 1;
  padding: 9px 0;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  color: var(--color-text-2);
  font-size: 13px;
  cursor: pointer;
  transition: border-color 0.15s, background 0.15s, color 0.15s;
}

.voice-btn.active {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
  color: var(--color-primary);
  font-weight: 600;
}

.tts-holder {
  display: none;
}

.map {
  width: 100%;
  height: 52vh;
  min-height: 340px;
  border-radius: var(--radius-md);
  overflow: hidden;
  border: 1px solid var(--color-border);
  background: #EEF1ED;
}

.map.hidden {
  display: none;
}

.state {
  padding: 10px 0;
  color: var(--color-text-2);
  font-size: 13px;
}

.state.error {
  color: var(--color-danger);
}

.state.notice {
  color: var(--color-success);
}

.result {
  margin-top: 18px;
  padding: 18px;
  border-radius: var(--radius-md);
  background: var(--color-surface);
  border: 1px solid var(--color-border);
}

.summary {
  display: flex;
  align-items: center;
  gap: 16px;
  margin-bottom: 14px;
  font-size: 16px;
  color: var(--color-text);
}

.mode-tag {
  padding: 2px 10px;
  border-radius: 999px;
  font-size: 12px;
  color: var(--color-primary);
  background: var(--color-primary-soft);
}

.route-line {
  margin: 0 0 12px;
  font-size: 13px;
  line-height: 1.6;
  color: var(--color-text-2);
}

.steps {
  margin: 0;
  padding-left: 20px;
  color: var(--color-text-2);
  font-size: 13px;
  line-height: 1.8;
}

.steps li {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  padding: 4px 0;
  border-bottom: 1px dashed var(--color-border);
}

.step-meta {
  color: var(--color-text-3);
  white-space: nowrap;
}

@media (max-width: 640px) {
  .nav-page {
    padding: 16px 12px 48px;
  }
  .page-header h1 {
    font-size: 22px;
  }
  .control-panel {
    grid-template-columns: 1fr;
  }
  .map {
    height: 42vh;
  }
}

@media (min-width: 960px) {
  .nav-page {
    max-width: none;
    padding: 0 0 32px;
  }
}
</style>
