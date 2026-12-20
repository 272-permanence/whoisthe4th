/**
 * @file 秒杀倒计时组合式函数
 * @author 第八组（成员A）
 * @date 2026-12-20
 * @description 首页「特色商品」与商品列表页共用：
 *              未开始显示距开抢倒计时，进行中显示距结束倒计时，归零后自动停止计时器。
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

export function useSeckillCountdown(seckill: Ref<CountdownTarget | null>) {
  const nowTs = ref(Date.now());
  let timer: number | undefined;

  const countdown = computed(() => {
    const s = seckill.value;
    if (!s) return '';
    const target = parseServerTime(s.state === 'upcoming' ? s.startTime : s.endTime);
    const diff = target - nowTs.value;
    if (!Number.isFinite(diff) || diff <= 0) return '';
    const total = Math.floor(diff / 1000);
    const days = Math.floor(total / 86400);
    const pad = (n: number): string => String(n).padStart(2, '0');
    const clock = `${pad(Math.floor((total % 86400) / 3600))}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`;
    return days > 0 ? `${days} 天 ${clock}` : clock;
  });

  function stop() {
    if (timer !== undefined) {
      window.clearInterval(timer);
      timer = undefined;
    }
  }

  function start() {
    stop();
    timer = window.setInterval(() => {
      nowTs.value = Date.now();
      if (!countdown.value) stop();
    }, 1000);
  }

  onUnmounted(stop);

  return { countdown, start, stop };
}
