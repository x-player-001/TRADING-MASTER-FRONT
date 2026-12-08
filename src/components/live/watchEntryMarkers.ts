import type { SeriesMarker, UTCTimestamp } from 'lightweight-charts';
import type { RelayKline } from '../../services/marketRelayAPI';
import type { WatchlistDetail } from '../../services/trendFollowAPI';

export type WatchEntry = Pick<WatchlistDetail, 'id' | 'timeframe' | 'watch_start_time'>;

export const WATCH_ENTRY_COLOR = '#8b5cf6';

/** 当前观察列表优先于历史快照；同一记录只保留一份。 */
export const mergeWatchEntries = (...groups: WatchEntry[][]): WatchEntry[] => {
  const entries = new Map<number, WatchEntry>();
  for (const group of groups) {
    for (const entry of group) {
      if (Number.isFinite(entry.watch_start_time) && entry.watch_start_time > 0) entries.set(entry.id, entry);
    }
  }
  return [...entries.values()].sort((a, b) => a.watch_start_time - b.watch_start_time);
};

/** 悬停标记所在 K 线时显示该根所有记录，平时只显示各周期最近一次，避免历史盖住主图。 */
export const watchEntriesForLegend = (
  entries: WatchEntry[],
  bar: Pick<RelayKline, 'open_time' | 'close_time'> | null,
): WatchEntry[] => {
  if (bar) {
    const matches = entries.filter((entry) => entry.watch_start_time >= bar.open_time && entry.watch_start_time <= bar.close_time);
    if (matches.length) return matches;
  }
  const latest = new Map<string, WatchEntry>();
  for (const entry of entries) {
    const previous = latest.get(entry.timeframe);
    if (!previous || previous.watch_start_time < entry.watch_start_time) latest.set(entry.timeframe, entry);
  }
  return [...latest.values()].sort((a, b) => a.watch_start_time - b.watch_start_time);
};

/** 与实时图表时间轴一致，固定显示 UTC+8，不受浏览器时区影响。 */
export const formatWatchEntryTime = (ms: number) =>
  new Date(ms + 8 * 3_600_000).toISOString().slice(0, 19).replace('T', ' ');

/** 将入观察时间放到实际包含它的 K 线上；未加载或缺失的 K 线不做近似标注。 */
export const buildWatchEntryMarkers = (
  bars: Pick<RelayKline, 'open_time' | 'close_time'>[],
  entries: WatchEntry[],
): SeriesMarker<UTCTimestamp>[] => {
  const groups = new Map<number, Set<string>>();
  for (const entry of entries) {
    const time = entry.watch_start_time;
    if (!Number.isFinite(time) || time <= 0) continue;
    let lo = 0;
    let hi = bars.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (bars[mid].open_time <= time) lo = mid + 1;
      else hi = mid - 1;
    }
    const bar = bars[hi];
    if (!bar || time > bar.close_time) continue;
    const timeframes = groups.get(bar.open_time) ?? new Set<string>();
    timeframes.add(entry.timeframe);
    groups.set(bar.open_time, timeframes);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => a - b)
    .map(([time, timeframes]) => ({
      time: (Math.floor(time / 1000) + 8 * 3600) as UTCTimestamp,
      position: 'aboveBar',
      shape: 'arrowDown',
      color: WATCH_ENTRY_COLOR,
      text: `${[...timeframes].join('/')} 入观察`,
    }));
};
