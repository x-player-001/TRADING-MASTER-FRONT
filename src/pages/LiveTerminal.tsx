import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AutoComplete, Popconfirm, Popover, Tooltip } from 'antd';
import type { CandleType, OverlayMode } from 'klinecharts';
import MarketSidebar from '../components/live/MarketSidebar';
import { setPrefetchTargets, stopPrefetch } from '../components/live/klineCache';
import { useWatchHistory } from '../components/live/useWatchHistory';
import { mergeWatchEntries } from '../components/live/watchEntryMarkers';
import AiChartDrawer, { type ChatCandleTarget } from '../components/terminal/AiChartDrawer';
import type { AiChartHighlight } from '../components/terminal/aiPriceParser';
import TerminalChart, {
  DEFAULT_INDICATOR_PARAMS,
  type IndicatorKey,
  type IndicatorParamsMap,
  type MainIndicatorKey,
  type SubIndicatorKey,
  type TerminalChartHandle,
} from '../components/terminal/TerminalChart';
import {
  isRelayInterval,
  marketRelaySocket,
  RELAY_INTERVALS,
  type RelayInterval,
  type RelayKline,
  type RelayStatus,
} from '../services/marketRelayAPI';
import { replayAPI } from '../services/replayAPI';
import type { WatchlistItem } from '../services/trendFollowAPI';
import styles from './LiveTerminal.module.scss';

type LayoutMode = '1' | '2h' | '2v' | '4';

interface ChartPaneConfig {
  id: string;
  symbol: string;
  interval: RelayInterval;
}

interface TerminalSettings {
  layout: LayoutMode;
  activePane: number;
  panes: ChartPaneConfig[];
  visibleIntervals: RelayInterval[];
  mainIndicators: MainIndicatorKey[];
  subIndicators: SubIndicatorKey[];
  indicatorParams: IndicatorParamsMap;
  logScale: boolean;
  candleType: CandleType;
  magnetMode: OverlayMode;
  showWatchMarks: boolean;
  sidebarOpen: boolean;
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const TERMINAL_STATE_KEY = 'liveTerminal.v1.state';
const WATCHLIST_KEY = 'liveMarket.watchlist';
const MAX_WATCHLIST = 25;
const DEFAULT_WATCH_COUNT = 12;
const FALLBACK_SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT'];

const DEFAULT_VISIBLE_INTERVALS: RelayInterval[] = ['1m', '5m', '15m', '1h', '4h', '1d', '1w'];

const INTERVAL_GROUPS: Array<{ title: string; items: RelayInterval[] }> = [
  { title: '分钟', items: ['1m', '3m', '5m', '15m', '30m'] },
  { title: '小时', items: ['1h', '2h', '4h', '6h', '8h', '12h'] },
  { title: '日 / 周 / 月', items: ['1d', '3d', '1w', '1M'] },
];

const sortIntervals = (list: RelayInterval[]): RelayInterval[] => {
  const uniq = new Set(list);
  return RELAY_INTERVALS.filter((iv) => uniq.has(iv));
};

const isTerminalInterval = (v: string): v is RelayInterval => isRelayInterval(v);

const DEFAULT_PANES: ChartPaneConfig[] = [
  { id: 'pane-1', symbol: 'BTCUSDT', interval: '15m' },
  { id: 'pane-2', symbol: 'BTCUSDT', interval: '1h' },
  { id: 'pane-3', symbol: 'ETHUSDT', interval: '15m' },
  { id: 'pane-4', symbol: 'SOLUSDT', interval: '15m' },
];

const DEFAULT_STATE: TerminalSettings = {
  layout: '1',
  activePane: 0,
  panes: DEFAULT_PANES,
  visibleIntervals: DEFAULT_VISIBLE_INTERVALS,
  mainIndicators: ['MA'],
  subIndicators: ['VOL', 'MACD'],
  indicatorParams: DEFAULT_INDICATOR_PARAMS,
  logScale: true,
  candleType: 'candle_solid',
  magnetMode: 'weak_magnet',
  showWatchMarks: false,
  sidebarOpen: true,
};

const INDICATOR_PARAM_META: Array<{ key: IndicatorKey; hint: string; fixedCount?: number; allowFloat?: boolean }> = [
  { key: 'MA', hint: '均线周期，逗号分隔（如 5, 10, 20, 60）' },
  { key: 'EMA', hint: '指数均线周期，逗号分隔（如 20, 50, 200）' },
  { key: 'BOLL', hint: '周期, 标准差倍数（如 20, 2）', fixedCount: 2, allowFloat: true },
  { key: 'VOL', hint: '均量线周期，逗号分隔（如 5, 10, 20）' },
  { key: 'MACD', hint: '快线, 慢线, 信号线（如 12, 26, 9）', fixedCount: 3 },
  { key: 'RSI', hint: 'RSI 周期，逗号分隔（如 6, 12, 24）' },
  { key: 'KDJ', hint: 'N, M1, M2（如 9, 3, 3）', fixedCount: 3 },
];

const parseParamList = (raw: string, fallback: number[], allowFloat = false, fixedCount?: number): number[] => {
  const nums = raw
    .split(/[,，\s]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => (allowFloat ? Number(s) : Math.round(Number(s))))
    .filter((n) => Number.isFinite(n) && n > 0 && n <= 1000);
  if (nums.length === 0) return fallback;
  if (fixedCount && nums.length !== fixedCount) return fallback;
  return nums.slice(0, 6);
};

const normalizeIndicatorParams = (saved?: Partial<IndicatorParamsMap>): IndicatorParamsMap => {
  const merged: IndicatorParamsMap = { ...DEFAULT_INDICATOR_PARAMS };
  if (!saved) return merged;
  for (const { key, fixedCount } of INDICATOR_PARAM_META) {
    const arr = saved[key];
    if (
      Array.isArray(arr) &&
      arr.length > 0 &&
      (!fixedCount || arr.length === fixedCount) &&
      arr.every((n) => typeof n === 'number' && Number.isFinite(n) && n > 0)
    ) {
      merged[key] = arr;
    }
  }
  return merged;
};

const readWatchlist = (): string[] | null => {
  try {
    const v = JSON.parse(localStorage.getItem(WATCHLIST_KEY) || 'null');
    return Array.isArray(v) ? v.filter((s) => typeof s === 'string').slice(0, MAX_WATCHLIST) : null;
  } catch {
    return null;
  }
};

const readInitialState = (): TerminalSettings => {
  let saved: Partial<TerminalSettings> = {};
  try {
    saved = JSON.parse(localStorage.getItem(TERMINAL_STATE_KEY) || '{}');
  } catch {
    // ignore
  }

  const searchQuery = new URLSearchParams(window.location.search);
  const hashQuery = new URLSearchParams(window.location.hash.split('?')[1] || '');
  const querySymbol = (searchQuery.get('symbol') || hashQuery.get('symbol') || '').toUpperCase();
  const queryInterval = searchQuery.get('interval') || hashQuery.get('interval') || '';

  const panes: ChartPaneConfig[] = DEFAULT_PANES.map((def, idx) => {
    const p = saved.panes?.[idx];
    const sym = typeof p?.symbol === 'string' && p.symbol ? p.symbol.toUpperCase() : def.symbol;
    const iv = typeof p?.interval === 'string' && isTerminalInterval(p.interval) ? p.interval : def.interval;
    return { id: def.id, symbol: sym, interval: iv };
  });

  if (querySymbol && /^[A-Z0-9]{2,30}$/.test(querySymbol)) {
    panes[0] = { ...panes[0], symbol: querySymbol };
  }
  if (queryInterval && isTerminalInterval(queryInterval)) {
    panes[0] = { ...panes[0], interval: queryInterval };
  }

  const layout: LayoutMode =
    saved.layout === '1' || saved.layout === '2h' || saved.layout === '2v' || saved.layout === '4'
      ? saved.layout
      : DEFAULT_STATE.layout;

  const savedVisibleIntervals = Array.isArray(saved.visibleIntervals)
    ? sortIntervals(saved.visibleIntervals.filter((v): v is RelayInterval => typeof v === 'string' && isRelayInterval(v)))
    : [];

  return {
    layout,
    activePane: typeof saved.activePane === 'number' ? saved.activePane : 0,
    panes,
    visibleIntervals: savedVisibleIntervals.length > 0 ? savedVisibleIntervals : DEFAULT_VISIBLE_INTERVALS,
    mainIndicators: Array.isArray(saved.mainIndicators)
      ? (saved.mainIndicators as MainIndicatorKey[])
      : DEFAULT_STATE.mainIndicators,
    subIndicators: Array.isArray(saved.subIndicators)
      ? (saved.subIndicators as SubIndicatorKey[])
      : DEFAULT_STATE.subIndicators,
    indicatorParams: normalizeIndicatorParams(saved.indicatorParams),
    logScale: saved.logScale ?? DEFAULT_STATE.logScale,
    candleType: saved.candleType ?? DEFAULT_STATE.candleType,
    magnetMode: saved.magnetMode ?? DEFAULT_STATE.magnetMode,
    showWatchMarks: saved.showWatchMarks ?? DEFAULT_STATE.showWatchMarks,
    sidebarOpen: saved.sidebarOpen ?? DEFAULT_STATE.sidebarOpen,
  };
};

interface DrawingToolDef {
  id: string;
  label: string;
  shortcut?: string;
  icon: React.ReactNode;
}

const DRAWING_TOOLS: DrawingToolDef[] = [
  {
    id: 'segment',
    label: '趋势线段',
    shortcut: 'Alt+T',
    icon: (
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
        <path d="M2.5 13L13.5 3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        <circle cx="2.5" cy="13" r="1.5" fill="currentColor" />
        <circle cx="13.5" cy="3" r="1.5" fill="currentColor" />
      </svg>
    ),
  },
  {
    id: 'rayLine',
    label: '射线',
    icon: (
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
        <path d="M3 13L14 2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        <circle cx="3" cy="13" r="1.5" fill="currentColor" />
        <path d="M10.5 2H14V5.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    ),
  },
  {
    id: 'straightLine',
    label: '延伸直线',
    icon: (
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
        <path d="M1.5 14.5L14.5 1.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        <circle cx="5.5" cy="10.5" r="1.4" fill="currentColor" />
        <circle cx="10.5" cy="5.5" r="1.4" fill="currentColor" />
      </svg>
    ),
  },
  {
    id: 'horizontalStraightLine',
    label: '水平支撑/阻力线',
    shortcut: 'Alt+H',
    icon: (
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
        <path d="M1.5 8H14.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        <circle cx="8" cy="8" r="1.6" fill="currentColor" />
      </svg>
    ),
  },
  {
    id: 'horizontalRayLine',
    label: '水平射线',
    icon: (
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
        <path d="M3 8H14.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        <circle cx="3" cy="8" r="1.6" fill="currentColor" />
      </svg>
    ),
  },
  {
    id: 'priceLine',
    label: '价格线',
    icon: (
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
        <path d="M2 8H10.5" stroke="currentColor" strokeWidth="1.4" strokeDasharray="2.2 2" />
        <rect x="10.5" y="5.5" width="4.5" height="5" rx="1" stroke="currentColor" strokeWidth="1.2" />
      </svg>
    ),
  },
  {
    id: 'verticalStraightLine',
    label: '垂直时间线',
    shortcut: 'Alt+V',
    icon: (
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
        <path d="M8 1.5V14.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        <circle cx="8" cy="8" r="1.6" fill="currentColor" />
      </svg>
    ),
  },
  {
    id: 'parallelStraightLine',
    label: '平行通道',
    icon: (
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
        <path d="M2 10.5L11.5 2.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
        <path d="M4.5 13.5L14 5.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
      </svg>
    ),
  },
  {
    id: 'rectZone',
    label: '矩形箱体 / 供需区',
    shortcut: 'Alt+R',
    icon: (
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
        <rect x="2.5" y="3.5" width="11" height="9" rx="1" stroke="currentColor" strokeWidth="1.4" fill="currentColor" fillOpacity="0.16" />
      </svg>
    ),
  },
  {
    id: 'fibonacciLine',
    label: '斐波那契回撤',
    shortcut: 'Alt+F',
    icon: (
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
        <path d="M2 3H14M2 6.5H14M2 10H14M2 13H14" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
      </svg>
    ),
  },
  {
    id: 'priceMeasure',
    label: '涨跌测距',
    shortcut: 'Alt+M',
    icon: (
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
        <rect x="2.5" y="2.5" width="11" height="11" rx="1.2" stroke="currentColor" strokeWidth="1.2" strokeDasharray="2.2 1.8" />
        <path d="M5 11L11 5M8.5 5H11V7.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    ),
  },
  {
    id: 'brush',
    label: '自由画笔',
    icon: (
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
        <path d="M2.5 12.5C4.5 9.5 6 5.5 8 7.5C10 9.5 11.5 4 13.5 3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
    ),
  },
  {
    id: 'simpleAnnotation',
    label: '文字标注',
    icon: (
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
        <path d="M3 4H13M8 4V13" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    ),
  },
];

const CANDLE_CYCLE: Array<{ type: CandleType; label: string }> = [
  { type: 'candle_solid', label: '实心蜡烛' },
  { type: 'candle_stroke', label: '空心蜡烛' },
  { type: 'ohlc', label: '美国线' },
  { type: 'area', label: '面积图' },
];

const MAGNET_LABELS: Record<OverlayMode, string> = {
  normal: '磁铁：关闭',
  weak_magnet: '磁铁：弱吸附（吸附高低开收）',
  strong_magnet: '磁铁：强吸附（强制贴合 K 线）',
};

const STATUS_TEXT: Record<RelayStatus, string> = {
  open: '实时',
  connecting: '连接中',
  closed: '未连接',
};

const LiveTerminal: React.FC = () => {
  const [state, setState] = useState<TerminalSettings>(readInitialState);
  const {
    layout,
    activePane,
    panes,
    visibleIntervals,
    mainIndicators,
    subIndicators,
    indicatorParams,
    logScale,
    candleType,
    magnetMode,
    showWatchMarks,
    sidebarOpen,
  } = state;

  const visiblePaneCount = layout === '1' ? 1 : layout === '4' ? 4 : 2;
  const safeActiveIdx = activePane < visiblePaneCount ? activePane : 0;
  const activeConfig = panes[safeActiveIdx];

  const [symbolInput, setSymbolInput] = useState(activeConfig.symbol);
  const [symbolOptions, setSymbolOptions] = useState<{ value: string }[]>([]);
  const [status, setStatus] = useState<RelayStatus>(marketRelaySocket.getStatus());
  const [watchlist, setWatchlist] = useState<string[] | null>(readWatchlist);
  const [sidebarSymbols, setSidebarSymbols] = useState<string[]>([]);
  const [watchItems, setWatchItems] = useState<WatchlistItem[]>([]);
  const [activeTool, setActiveTool] = useState<string | null>(null);
  const [drawingsVisible, setDrawingsVisible] = useState(true);
  const [aiOpen, setAiOpen] = useState(false);
  const [hoveredCandle, setHoveredCandle] = useState<ChatCandleTarget | null>(null);
  const matchesMessage = (pane: ChartPaneConfig) =>
    pane.symbol === hoveredCandle?.symbol && pane.interval === hoveredCandle?.interval;
  const matchingPane = panes.slice(0, visiblePaneCount).findIndex(matchesMessage);
  const messagePane = matchesMessage(activeConfig) || matchingPane < 0 ? safeActiveIdx : matchingPane;
  const [hoverHighlight, setHoverHighlight] = useState<AiChartHighlight | null>(null);
  const [pinnedHighlights, setPinnedHighlights] = useState<AiChartHighlight[]>([]);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [paramPopoverOpen, setParamPopoverOpen] = useState(false);
  const [intervalPopoverOpen, setIntervalPopoverOpen] = useState(false);
  const [paramDrafts, setParamDrafts] = useState<Record<IndicatorKey, string>>(() =>
    Object.fromEntries(
      INDICATOR_PARAM_META.map(({ key }) => [key, state.indicatorParams[key].join(', ')]),
    ) as Record<IndicatorKey, string>,
  );

  const chartRefs = useRef<Array<TerminalChartHandle | null>>([]);
  const activeLastBarRef = useRef<RelayKline | null>(null);
  const { entries: watchHistory } = useWatchHistory(activeConfig.symbol);

  const activeWatchEntries = useMemo(
    () =>
      mergeWatchEntries(
        watchHistory,
        watchItems.find((item) => item.symbol === activeConfig.symbol)?.details ?? [],
      ),
    [watchHistory, watchItems, activeConfig.symbol],
  );

  // Ensure document dark class for MarketSidebar & AntD consistency
  useEffect(() => {
    document.documentElement.classList.add('dark');
  }, []);

  // Capture PWA install prompt if browser fires it
  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    return () => window.removeEventListener('beforeinstallprompt', onPrompt);
  }, []);

  // Persist terminal settings
  const patchState = useCallback((updater: (prev: TerminalSettings) => TerminalSettings) => {
    setState((prev) => {
      const next = updater(prev);
      try {
        localStorage.setItem(TERMINAL_STATE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  // Keep symbol input synced with active pane & clear AI highlights on symbol switch
  useEffect(() => {
    setSymbolInput(activeConfig.symbol);
    setHoverHighlight(null);
    setPinnedHighlights([]);
  }, [activeConfig.symbol]);

  // Sync URL query silently on active symbol / interval change
  useEffect(() => {
    try {
      if (window.location.pathname.endsWith('terminal.html')) {
        const params = new URLSearchParams(window.location.search);
        params.set('symbol', activeConfig.symbol);
        params.set('interval', activeConfig.interval);
        window.history.replaceState(null, '', `${window.location.pathname}?${params.toString()}`);
      }
    } catch {
      // ignore
    }
  }, [activeConfig.symbol, activeConfig.interval]);

  // WS status listener
  useEffect(() => marketRelaySocket.addListener({ onStatus: setStatus }), []);

  // Background prefetch with visibility pause optimization
  useEffect(() => {
    const updatePrefetch = () => {
      if (document.hidden) {
        stopPrefetch();
      } else {
        setPrefetchTargets(sidebarSymbols, {
          symbol: activeConfig.symbol,
          interval: activeConfig.interval,
        });
      }
    };
    updatePrefetch();
    document.addEventListener('visibilitychange', updatePrefetch);
    return () => {
      document.removeEventListener('visibilitychange', updatePrefetch);
    };
  }, [sidebarSymbols, activeConfig.symbol, activeConfig.interval]);

  useEffect(() => stopPrefetch, []);

  // Load ranked Binance Futures symbols
  useEffect(() => {
    replayAPI
      .getSymbols()
      .then((res) => {
        const ranked = [...res.crypto].sort((a, b) => b.avg_quote_volume_30d - a.avg_quote_volume_30d);
        setSymbolOptions(ranked.map((c) => ({ value: c.symbol })));
        setWatchlist((prev) => prev ?? ranked.slice(0, DEFAULT_WATCH_COUNT).map((c) => c.symbol));
      })
      .catch(() => {
        setSymbolOptions(FALLBACK_SYMBOLS.map((value) => ({ value })));
        setWatchlist((prev) => prev ?? FALLBACK_SYMBOLS);
      });
  }, []);

  const saveWatchlist = useCallback((updater: (prev: string[]) => string[]) => {
    setWatchlist((prev) => {
      const next = updater(prev ?? []).slice(0, MAX_WATCHLIST);
      try {
        localStorage.setItem(WATCHLIST_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const updateActivePane = useCallback(
    (patch: Partial<ChartPaneConfig>) => {
      patchState((prev) => {
        const idx = prev.activePane < (prev.layout === '1' ? 1 : prev.layout === '4' ? 4 : 2) ? prev.activePane : 0;
        const nextPanes = prev.panes.map((p, i) => (i === idx ? { ...p, ...patch } : p));
        return { ...prev, panes: nextPanes };
      });
    },
    [patchState],
  );

  const selectTool = useCallback(
    (toolId: string | null) => {
      const target = chartRefs.current[safeActiveIdx];
      if (!toolId) {
        target?.cancelDrawing();
        setActiveTool(null);
        return;
      }
      setActiveTool(toolId);
      target?.startDrawing(toolId);
    },
    [safeActiveIdx],
  );

  // Global keyboard shortcuts (Alt+T/H/R/F/M/V for drawings, Esc cancel, Up/Down step symbols)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      if (e.key === 'Escape') {
        selectTool(null);
        return;
      }

      if (e.altKey) {
        const k = e.key.toLowerCase();
        if (k === 'a') {
          e.preventDefault();
          setAiOpen((v) => !v);
          return;
        }
        const shortcutMap: Record<string, string> = {
          t: 'segment',
          h: 'horizontalStraightLine',
          v: 'verticalStraightLine',
          r: 'rectZone',
          f: 'fibonacciLine',
          m: 'priceMeasure',
        };
        if (shortcutMap[k]) {
          e.preventDefault();
          selectTool(shortcutMap[k]);
        }
        return;
      }

      if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && sidebarSymbols.length > 1) {
        e.preventDefault();
        const idx = sidebarSymbols.indexOf(activeConfig.symbol);
        const step = e.key === 'ArrowDown' ? 1 : -1;
        const nextIdx =
          idx === -1
            ? 0
            : (idx + step + sidebarSymbols.length) % sidebarSymbols.length;
        updateActivePane({ symbol: sidebarSymbols[nextIdx] });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectTool, sidebarSymbols, activeConfig.symbol, updateActivePane]);

  // Tab title shows active pane live price
  const onActiveLastBar = useCallback((k: RelayKline | null) => {
    activeLastBarRef.current = k;
    if (k) document.title = `${k.close} ${k.symbol} · 看盘终端`;
  }, []);

  const aiContext = useMemo(() => {
    const activeIndicators: Record<string, number[]> = {};
    for (const key of [...mainIndicators, ...subIndicators]) {
      activeIndicators[key] = indicatorParams[key];
    }
    return {
      symbol: activeConfig.symbol,
      interval: activeConfig.interval,
      indicators: activeIndicators,
    };
  }, [activeConfig.symbol, activeConfig.interval, mainIndicators, subIndicators, indicatorParams]);

  const captureActiveSnapshot = useCallback(async () => {
    return (await chartRefs.current[safeActiveIdx]?.captureSnapshot()) ?? null;
  }, [safeActiveIdx]);

  const getActiveLastPrice = useCallback(() => activeLastBarRef.current?.close ?? null, []);

  const togglePinHighlight = useCallback((item: AiChartHighlight) => {
    setPinnedHighlights((prev) => {
      const exists = prev.some((x) => x.id === item.id);
      if (exists) return prev.filter((x) => x.id !== item.id);
      return [...prev, { ...item, pinned: true }];
    });
  }, []);

  const clearPinnedHighlights = useCallback(() => {
    setPinnedHighlights([]);
  }, []);

  const activeAiHighlights = useMemo(() => {
    if (!hoverHighlight) return pinnedHighlights;
    if (pinnedHighlights.some((h) => h.id === hoverHighlight.id)) return pinnedHighlights;
    return [...pinnedHighlights, { ...hoverHighlight, pinned: false }];
  }, [pinnedHighlights, hoverHighlight]);

  useEffect(() => {
    const original = document.title;
    return () => {
      document.title = original;
    };
  }, []);

  const commitSymbol = (value: string) => {
    const s = value.trim().toUpperCase();
    if (!/^[A-Z0-9]{2,30}$/.test(s)) {
      setSymbolInput(activeConfig.symbol);
      return;
    }
    setSymbolInput(s);
    if (s !== activeConfig.symbol) updateActivePane({ symbol: s });
  };

  const toggleMainInd = (key: MainIndicatorKey) => {
    patchState((prev) => ({
      ...prev,
      mainIndicators: prev.mainIndicators.includes(key)
        ? prev.mainIndicators.filter((x) => x !== key)
        : [...prev.mainIndicators, key],
    }));
  };

  const toggleSubInd = (key: SubIndicatorKey) => {
    patchState((prev) => ({
      ...prev,
      subIndicators: prev.subIndicators.includes(key)
        ? prev.subIndicators.filter((x) => x !== key)
        : [...prev.subIndicators, key],
    }));
  };

  const openParamEditor = () => {
    setParamDrafts(
      Object.fromEntries(
        INDICATOR_PARAM_META.map(({ key }) => [key, indicatorParams[key].join(', ')]),
      ) as Record<IndicatorKey, string>,
    );
    setParamPopoverOpen(true);
  };

  const applyIndicatorParams = () => {
    const next: IndicatorParamsMap = { ...indicatorParams };
    const normalizedDrafts: Record<IndicatorKey, string> = { ...paramDrafts };
    for (const { key, allowFloat, fixedCount } of INDICATOR_PARAM_META) {
      const parsed = parseParamList(paramDrafts[key] ?? '', indicatorParams[key], allowFloat, fixedCount);
      next[key] = parsed;
      normalizedDrafts[key] = parsed.join(', ');
    }
    setParamDrafts(normalizedDrafts);
    patchState((prev) => ({ ...prev, indicatorParams: next }));
    setParamPopoverOpen(false);
  };

  const resetIndicatorParams = () => {
    setParamDrafts(
      Object.fromEntries(
        INDICATOR_PARAM_META.map(({ key }) => [key, DEFAULT_INDICATOR_PARAMS[key].join(', ')]),
      ) as Record<IndicatorKey, string>,
    );
    patchState((prev) => ({ ...prev, indicatorParams: { ...DEFAULT_INDICATOR_PARAMS } }));
  };

  const togglePinnedInterval = (iv: RelayInterval) => {
    patchState((prev) => {
      const has = prev.visibleIntervals.includes(iv);
      if (has && prev.visibleIntervals.length <= 1) return prev;
      const next = has
        ? prev.visibleIntervals.filter((x) => x !== iv)
        : sortIntervals([...prev.visibleIntervals, iv]);
      return { ...prev, visibleIntervals: next };
    });
  };

  const resetVisibleIntervals = () => {
    patchState((prev) => ({ ...prev, visibleIntervals: DEFAULT_VISIBLE_INTERVALS }));
  };

  const topbarIntervals = useMemo(() => {
    if (visibleIntervals.includes(activeConfig.interval)) return visibleIntervals;
    return sortIntervals([...visibleIntervals, activeConfig.interval]);
  }, [visibleIntervals, activeConfig.interval]);

  const cycleCandleType = () => {
    const idx = CANDLE_CYCLE.findIndex((c) => c.type === candleType);
    const next = CANDLE_CYCLE[(idx + 1) % CANDLE_CYCLE.length].type;
    patchState((prev) => ({ ...prev, candleType: next }));
  };

  const cycleMagnetMode = () => {
    const order: OverlayMode[] = ['normal', 'weak_magnet', 'strong_magnet'];
    const next = order[(order.indexOf(magnetMode) + 1) % order.length];
    patchState((prev) => ({ ...prev, magnetMode: next }));
  };

  const handleInstallDesktop = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    await installPrompt.userChoice;
    setInstallPrompt(null);
  };

  const watched = watchlist ?? [];
  const isWatched = watched.includes(activeConfig.symbol);
  const toggleWatch = () =>
    saveWatchlist((prev) =>
      prev.includes(activeConfig.symbol)
        ? prev.filter((s) => s !== activeConfig.symbol)
        : [...prev, activeConfig.symbol],
    );

  const filteredOptions = symbolOptions
    .filter((o) => o.value.includes(symbolInput.trim().toUpperCase()))
    .slice(0, 50);

  const currentCandleLabel =
    CANDLE_CYCLE.find((c) => c.type === candleType)?.label ?? '实心蜡烛';

  const layoutClass =
    layout === '1'
      ? styles.layout1
      : layout === '2h'
        ? styles.layout2h
        : layout === '2v'
          ? styles.layout2v
          : styles.layout4;

  const installGuideContent = (
    <div className={styles.installGuide}>
      <p>把这个看盘页做成桌面双击图标（无地址栏独立窗口）：</p>
      <ol>
        <li>
          用 Chrome 或 Edge 打开 <code>/terminal.html</code>
        </li>
        <li>
          点地址栏右侧的 <b>「安装应用」</b> 图标（或在菜单里选 <b>保存和分享 → 安装页面为应用 / 创建快捷方式并勾选“在窗口中打开”</b>）
        </li>
        <li>桌面会自动生成图标，双击即可像独立看盘软件一样打开。</li>
      </ol>
    </div>
  );

  const intervalEditorContent = (
    <div className={styles.intervalPanel}>
      {INTERVAL_GROUPS.map((group) => (
        <div key={group.title} className={styles.intervalSection}>
          <span className={styles.intervalSectionTitle}>{group.title}</span>
          <div className={styles.intervalGrid}>
            {group.items.map((iv) => {
              const pinned = visibleIntervals.includes(iv);
              const isCur = activeConfig.interval === iv;
              return (
                <div
                  key={iv}
                  className={`${styles.intervalItem} ${isCur ? styles.intervalItemCurrent : ''}`}
                >
                  <button
                    type="button"
                    className={styles.intervalPickBtn}
                    onClick={() => {
                      updateActivePane({ interval: iv });
                      setIntervalPopoverOpen(false);
                    }}
                  >
                    {iv}
                  </button>
                  <button
                    type="button"
                    className={`${styles.intervalStarBtn} ${pinned ? styles.intervalStarred : ''}`}
                    title={pinned ? '取消固定到顶栏' : '固定到顶栏快捷周期'}
                    onClick={() => togglePinnedInterval(iv)}
                  >
                    {pinned ? '★' : '☆'}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      ))}
      <div className={styles.paramFooter}>
        <span className={styles.paramHint}>点 ★ 自定义顶栏默认显示周期</span>
        <button type="button" className={styles.pill} onClick={resetVisibleIntervals}>
          恢复默认
        </button>
      </div>
    </div>
  );

  const paramEditorContent = (
    <div className={styles.paramPanel}>
      {INDICATOR_PARAM_META.map(({ key, hint }) => (
        <div key={key} className={styles.paramRow}>
          <span className={styles.paramLabel}>{key}</span>
          <div className={styles.paramField}>
            <input
              type="text"
              className={styles.paramInput}
              value={paramDrafts[key] ?? ''}
              onChange={(e) => setParamDrafts((prev) => ({ ...prev, [key]: e.target.value }))}
              onKeyDown={(e) => {
                if (e.key === 'Enter') applyIndicatorParams();
              }}
            />
            <span className={styles.paramHint}>{hint}</span>
          </div>
        </div>
      ))}
      <div className={styles.paramFooter}>
        <button type="button" className={styles.pill} onClick={resetIndicatorParams}>
          恢复默认
        </button>
        <button type="button" className={`${styles.pill} ${styles.pillActive}`} onClick={applyIndicatorParams}>
          应用参数
        </button>
      </div>
    </div>
  );

  return (
    <div className={styles.terminal}>
      {/* Top Bar */}
      <header className={styles.topbar}>
        <div className={styles.brand}>
          <span className={styles.brandMark}>TM</span>
          <span className={`${styles.statusBadge} ${styles[status]}`}>
            <i className={styles.statusDot} />
            {STATUS_TEXT[status]}
          </span>
        </div>

        <AutoComplete
          className={styles.symbolBox}
          value={symbolInput}
          options={filteredOptions}
          onChange={(v) => setSymbolInput(String(v).toUpperCase())}
          onSelect={(v) => commitSymbol(String(v))}
          onBlur={() => commitSymbol(symbolInput)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commitSymbol((e.target as HTMLInputElement).value);
          }}
          placeholder="搜索币种..."
        />

        <Tooltip
          title={
            isWatched
              ? '移出自选'
              : watched.length >= MAX_WATCHLIST
                ? `自选最多 ${MAX_WATCHLIST} 个`
                : '加入自选'
          }
        >
          <button
            type="button"
            className={`${styles.pill} ${isWatched ? styles.pillAmber : ''}`}
            disabled={!isWatched && watched.length >= MAX_WATCHLIST}
            onClick={toggleWatch}
          >
            {isWatched ? '★' : '☆'}
          </button>
        </Tooltip>

        <span className={styles.divider} />

        {/* Intervals */}
        <div className={styles.group}>
          {topbarIntervals.map((iv) => (
            <button
              key={iv}
              type="button"
              className={`${styles.pill} ${activeConfig.interval === iv ? styles.pillActive : ''}`}
              onClick={() => updateActivePane({ interval: iv })}
            >
              {iv}
            </button>
          ))}
          <Popover
            content={intervalEditorContent}
            title="时间周期管理"
            trigger="click"
            placement="bottom"
            open={intervalPopoverOpen}
            onOpenChange={setIntervalPopoverOpen}
          >
            <Tooltip title="选择更多周期 / 自定义默认显示的周期">
              <button
                type="button"
                className={`${styles.pill} ${intervalPopoverOpen ? styles.pillActive : ''}`}
              >
                ▾
              </button>
            </Tooltip>
          </Popover>
        </div>

        <span className={styles.divider} />

        {/* Main & Sub Indicators */}
        <div className={styles.group}>
          {(['MA', 'EMA', 'BOLL'] as MainIndicatorKey[]).map((key) => (
            <Tooltip key={key} title={`左键开关 · 右键改参数（当前 ${indicatorParams[key].join(', ')}）`}>
              <button
                type="button"
                className={`${styles.pill} ${mainIndicators.includes(key) ? styles.pillActive : ''}`}
                onClick={() => toggleMainInd(key)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  openParamEditor();
                }}
              >
                {key}
              </button>
            </Tooltip>
          ))}
        </div>

        <span className={styles.divider} />

        <div className={styles.group}>
          {(['VOL', 'MACD', 'RSI', 'KDJ'] as SubIndicatorKey[]).map((key) => (
            <Tooltip key={key} title={`左键开关 · 右键改参数（当前 ${indicatorParams[key].join(', ')}）`}>
              <button
                type="button"
                className={`${styles.pill} ${subIndicators.includes(key) ? styles.pillGreen : ''}`}
                onClick={() => toggleSubInd(key)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  openParamEditor();
                }}
              >
                {key}
              </button>
            </Tooltip>
          ))}
          <Popover
            content={paramEditorContent}
            title="指标参数设置"
            trigger="click"
            placement="bottom"
            open={paramPopoverOpen}
            onOpenChange={(open) => {
              if (open) openParamEditor();
              else setParamPopoverOpen(false);
            }}
          >
            <Tooltip title="修改指标参数">
              <button type="button" className={`${styles.pill} ${paramPopoverOpen ? styles.pillActive : ''}`}>
                参数
              </button>
            </Tooltip>
          </Popover>
        </div>

        <span className={styles.divider} />

        <Tooltip title="主图价格轴切换对数/线性坐标">
          <button
            type="button"
            className={`${styles.pill} ${logScale ? styles.pillActive : ''}`}
            onClick={() => patchState((prev) => ({ ...prev, logScale: !prev.logScale }))}
          >
            对数
          </button>
        </Tooltip>

        <Tooltip title="点击切换 K 线形态（实心/空心/美国线/面积）">
          <button type="button" className={styles.pill} onClick={cycleCandleType}>
            {currentCandleLabel}
          </button>
        </Tooltip>

        <div className={styles.spacer} />

        {/* Multi-chart layout switcher */}
        <div className={styles.group}>
          {(
            [
              { id: '1', label: '单图' },
              { id: '2h', label: '双图' },
              { id: '2v', label: '上下' },
              { id: '4', label: '四图' },
            ] as Array<{ id: LayoutMode; label: string }>
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              className={`${styles.pill} ${layout === item.id ? styles.pillActive : ''}`}
              onClick={() => patchState((prev) => ({ ...prev, layout: item.id }))}
            >
              {item.label}
            </button>
          ))}
        </div>

        <span className={styles.divider} />

        <Tooltip title="打开 AI 看盘助手，自动截当前 K 线图分析 (Alt+A)">
          <button
            type="button"
            className={`${styles.pill} ${aiOpen ? styles.pillActive : styles.pillGreen}`}
            onClick={() => setAiOpen((v) => !v)}
          >
            ✦ 问 AI
          </button>
        </Tooltip>

        <Tooltip title="导出当前图表高清截图 PNG">
          <button
            type="button"
            className={styles.pill}
            onClick={() => chartRefs.current[safeActiveIdx]?.takeScreenshot()}
          >
            截图
          </button>
        </Tooltip>

        {installPrompt ? (
          <button type="button" className={`${styles.pill} ${styles.pillGreen}`} onClick={handleInstallDesktop}>
            安装桌面图标
          </button>
        ) : (
          <Popover content={installGuideContent} title="添加到桌面图标" trigger="click" placement="bottomRight">
            <button type="button" className={styles.pill}>
              桌面图标
            </button>
          </Popover>
        )}

        <Tooltip title={sidebarOpen ? '收起右侧行情列表' : '展开右侧行情列表'}>
          <button
            type="button"
            className={`${styles.pill} ${sidebarOpen ? styles.pillActive : ''}`}
            onClick={() => patchState((prev) => ({ ...prev, sidebarOpen: !prev.sidebarOpen }))}
          >
            列表
          </button>
        </Tooltip>
      </header>

      {/* Main Workspace */}
      <div className={styles.workspace}>
        {/* Left Drawing Rail */}
        <aside className={styles.rail}>
          <Tooltip title="十字光标 (Esc)" placement="right">
            <button
              type="button"
              className={`${styles.railBtn} ${activeTool === null ? styles.railActive : ''}`}
              onClick={() => selectTool(null)}
            >
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                <path d="M8 2V14M2 8H14" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
              </svg>
            </button>
          </Tooltip>

          <span className={styles.railSep} />

          {DRAWING_TOOLS.map((tool) => (
            <Tooltip
              key={tool.id}
              title={tool.shortcut ? `${tool.label} (${tool.shortcut})` : tool.label}
              placement="right"
            >
              <button
                type="button"
                className={`${styles.railBtn} ${activeTool === tool.id ? styles.railActive : ''}`}
                onClick={() => selectTool(activeTool === tool.id ? null : tool.id)}
              >
                {tool.icon}
              </button>
            </Tooltip>
          ))}

          <span className={styles.railSep} />

          <Tooltip title={MAGNET_LABELS[magnetMode]} placement="right">
            <button
              type="button"
              className={`${styles.railBtn} ${magnetMode !== 'normal' ? styles.railMagnet : ''}`}
              onClick={cycleMagnetMode}
            >
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                <path
                  d="M4 3V8.5C4 10.7 5.8 12.5 8 12.5C10.2 12.5 12 10.7 12 8.5V3"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                />
                <path d="M3.2 5H5M11 5H12.8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
            </button>
          </Tooltip>

          <Tooltip title={drawingsVisible ? '隐藏所有画线' : '显示所有画线'} placement="right">
            <button
              type="button"
              className={`${styles.railBtn} ${!drawingsVisible ? styles.railActive : ''}`}
              onClick={() => setDrawingsVisible((v) => !v)}
            >
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                <path
                  d="M1.5 8C3 4.8 5.2 3.5 8 3.5C10.8 3.5 13 4.8 14.5 8C13 11.2 10.8 12.5 8 12.5C5.2 12.5 3 11.2 1.5 8Z"
                  stroke="currentColor"
                  strokeWidth="1.3"
                />
                <circle cx="8" cy="8" r="2" stroke="currentColor" strokeWidth="1.3" />
                {!drawingsVisible && (
                  <path d="M2.5 13.5L13.5 2.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                )}
              </svg>
            </button>
          </Tooltip>

          <Popconfirm
            title={`清空 ${activeConfig.symbol} 的全部画线？`}
            okText="清空"
            cancelText="取消"
            placement="right"
            onConfirm={() => chartRefs.current[safeActiveIdx]?.clearDrawings()}
          >
            <Tooltip title="清空当前币种全部画线" placement="right">
              <button type="button" className={`${styles.railBtn} ${styles.railDanger}`}>
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                  <path d="M3 4.5H13M6 4.5V3H10V4.5M4.5 4.5L5.2 13H10.8L11.5 4.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
            </Tooltip>
          </Popconfirm>
        </aside>

        {/* Chart Grid */}
        <section className={`${styles.canvasArea} ${layoutClass}`}>
          {panes.slice(0, visiblePaneCount).map((pane, idx) => (
            <TerminalChart
              key={pane.id}
              ref={(el) => {
                chartRefs.current[idx] = el;
              }}
              symbol={pane.symbol}
              interval={pane.interval}
              mainIndicators={mainIndicators}
              subIndicators={subIndicators}
              indicatorParams={indicatorParams}
              logScale={logScale}
              candleType={candleType}
              magnetMode={magnetMode}
              drawingsVisible={drawingsVisible}
              activeTool={idx === safeActiveIdx ? activeTool : null}
              onToolFinish={() => setActiveTool(null)}
              isActive={idx === safeActiveIdx}
              showPaneBorder={visiblePaneCount > 1}
              onActivate={() => patchState((prev) => ({ ...prev, activePane: idx }))}
              onLastBar={idx === safeActiveIdx ? onActiveLastBar : undefined}
              watchEntries={pane.symbol === activeConfig.symbol ? activeWatchEntries : undefined}
              showWatchMarks={showWatchMarks}
              onToggleWatchMarks={() =>
                patchState((prev) => ({ ...prev, showWatchMarks: !prev.showWatchMarks }))
              }
              aiHighlights={pane.symbol === activeConfig.symbol ? activeAiHighlights : undefined}
              messageCandle={aiOpen && idx === messagePane ? hoveredCandle : null}
            />
          ))}
        </section>

        {/* AI Chart Analysis Drawer */}
        <AiChartDrawer
          open={aiOpen}
          onClose={() => {
            setAiOpen(false);
            setHoverHighlight(null);
          }}
          context={aiContext}
          getLastPrice={getActiveLastPrice}
          captureSnapshot={captureActiveSnapshot}
          pinnedHighlights={pinnedHighlights}
          onHoverHighlight={setHoverHighlight}
          onHoverCandle={setHoveredCandle}
          onTogglePinHighlight={togglePinHighlight}
          onClearPinnedHighlights={clearPinnedHighlights}
          onNavigateChart={(sym, iv) => {
            const s = sym.trim().toUpperCase();
            if (!s) return;
            setSymbolInput(s);
            updateActivePane({
              symbol: s,
              ...(iv && isRelayInterval(iv) ? { interval: iv } : {}),
            });
          }}
        />

        {/* Right Market Sidebar */}
        {sidebarOpen && (
          <aside className={styles.sidebarWrap}>
            <MarketSidebar
              favorites={watched}
              current={activeConfig.symbol}
              maxRows={MAX_WATCHLIST}
              onSymbolsChange={setSidebarSymbols}
              onWatchlistChange={setWatchItems}
              onSelect={(s) => {
                setSymbolInput(s);
                if (s !== activeConfig.symbol) updateActivePane({ symbol: s });
              }}
              onRemoveFavorite={(s) => saveWatchlist((prev) => prev.filter((x) => x !== s))}
            />
          </aside>
        )}
      </div>
    </div>
  );
};

export default LiveTerminal;
