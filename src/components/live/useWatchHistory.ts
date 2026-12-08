import { useEffect, useState } from 'react';
import { trendFollowAPI } from '../../services/trendFollowAPI';
import { mergeWatchEntries, WatchEntry } from './watchEntryMarkers';

const POLL_MS = 30_000;
const EMPTY_ENTRIES: WatchEntry[] = [];

interface Snapshot {
  symbol: string;
  entries: WatchEntry[];
  error: string | null;
}

/** 按当前图表币种加载，与从哪个侧栏列表打开无关。切币时隔离旧请求的结果。 */
export const useWatchHistory = (symbol: string) => {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);

  useEffect(() => {
    let disposed = false;
    let loading = false;
    const load = async () => {
      if (loading) return;
      loading = true;
      try {
        const rows = await trendFollowAPI.getWatchHistory(symbol);
        if (!disposed) setSnapshot({ symbol, entries: mergeWatchEntries(rows), error: null });
      } catch {
        if (!disposed) setSnapshot((previous) => ({
          symbol,
          entries: previous?.symbol === symbol ? previous.entries : EMPTY_ENTRIES,
          error: '历史观察记录加载失败，稍后自动重试',
        }));
      } finally {
        loading = false;
      }
    };
    void load();
    const timer = window.setInterval(() => { void load(); }, POLL_MS);
    return () => {
      disposed = true;
      window.clearInterval(timer);
    };
  }, [symbol]);

  return {
    entries: snapshot?.symbol === symbol ? snapshot.entries : EMPTY_ENTRIES,
    error: snapshot?.symbol === symbol ? snapshot.error : null,
  };
};
