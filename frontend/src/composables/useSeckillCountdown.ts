/**
 * @file 秒杀倒计时组合式函数
 * @author 第八组（成员A）
 * @date 2026-12-20
 * @description 首页「特色商品」、商品列表页、商品详情页共用：
 *              未开始显示距开抢倒计时，进行中显示距结束倒计时，归零后自动停止计时器。
 *              多场秒杀用 useSeckillTicker + formatSeckillCountdown（共享一个秒级定时器），
 *              单个活动用 useSeckillCountdown。
 */
import { computed, onUnmounted, ref, type Ref } from 'vue';

/** 倒计时只关心这几个字段，避免与接口类型强耦合 */
export interface CountdownTarget {
  state: 'ongoing' | 'upcoming' | 'ended' | 'disabled';
  startTime: string;
  endTime: string;
}

/** 后端返回 'YYYY-MM-DD HH:mm:ss'，转成本地时间戳 */
function parseServerTime(value: string): number {
  return new Date(value.replace(' ', 'T')).getTime();
}

/** 把活动剩余时间格式化成「3 天 12:00:01」/「12:00:01」，已结束返回空串 */
export function formatSeckillCountdown(target: CountdownTarget, now: number): string {
  const end = parseServerTime(target.state === 'upcoming' ? target.startTime : target.endTime);
  const diff = end - now;
  if (!Number.isFinite(diff) || diff <= 0) return '';
  const total = Math.floor(diff / 1000);
  const days = Math.floor(total / 86400);
  const pad = (n: number): string => String(n).padStart(2, '0');
  const clock = `${pad(Math.floor((total % 86400) / 3600))}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`;
  return days > 0 ? `${days} 天 ${clock}` : clock;
}

/** 秒级共享时钟：多场活动共用一个定时器，避免每个卡片各起一个 interval */
export function useSeckillTicker() {
  const now = ref(Date.now());
  let timer: number | undefined;

  function stop() {
    if (timer !== undefined) {
      window.clearInterval(timer);
      timer = undefined;
    }
  }

  function start() {
    stop();
    timer = window.setInterval(() => {
      now.value = Date.now();
    }, 1000);
  }

  onUnmounted(stop);

  return { now, start, stop };
}

/** 单个活动的倒计时（详情页用） */
export function useSeckillCountdown(seckill: Ref<CountdownTarget | null>) {
  const { now, start, stop } = useSeckillTicker();
  const countdown = computed(() => {
    const s = seckill.value;
    return s ? formatSeckillCountdown(s, now.value) : '';
  });
  return { countdown, start, stop };
}
