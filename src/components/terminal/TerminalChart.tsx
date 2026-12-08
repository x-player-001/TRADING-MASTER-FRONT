import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import {
  dispose,
  init,
  type CandleType,
  type Chart,
  type KLineData,
  type Overlay,
  type OverlayMode,
  type Period,
} from 'klinecharts';
import {
  fetchRelayKlines,
  INTERVAL_MS,
  marketRelaySocket,
  type RelayInterval,
  type RelayKline,
} from '../../services/marketRelayAPI';
import { cacheGet, cacheKeyOf, cacheSet, PAGE_SIZE } from '../live/klineCache';
import type { WatchEntry } from '../live/watchEntryMarkers';
import type { AiChartHighlight } from './aiPriceParser';
import type { ChatCandleTarget } from './AiChartDrawer';
import {
  DRAWING_COLORS,
  ensureTerminalChartExtensions,
  TERMINAL_THEME_NAME,
} from './chartExtensions';
import {
  clearDrawingsStorage,
  colorToFill,
  loadDrawings,
  saveDrawings,
  type SavedDrawing,
} from './drawingStore';
import styles from './TerminalChart.module.scss';

export type MainIndicatorKey = 'MA' | 'EMA' | 'BOLL';
export type SubIndicatorKey = 'VOL' | 'MACD' | 'RSI' | 'KDJ';
export type IndicatorKey = MainIndicatorKey | SubIndicatorKey;

export type IndicatorParamsMap = Record<IndicatorKey, number[]>;

export const DEFAULT_INDICATOR_PARAMS: IndicatorParamsMap = {
  MA: [20, 60],
  EMA: [20, 50, 200],
  BOLL: [20, 2],
  VOL: [5, 10, 20],
  MACD: [12, 26, 9],
  RSI: [6, 12, 24],
  KDJ: [9, 3, 3],
};

export interface TerminalChartHandle {
  startDrawing: (toolName: string) => void;
  cancelDrawing: () => void;
  clearDrawings: () => void;
  setDrawingsVisible: (visible: boolean) => void;
  takeScreenshot: () => void;
  captureSnapshot: () => Promise<string | null>;
  scrollToLatest: () => void;
}

export interface TerminalChartProps {
  symbol: string;
  interval: RelayInterval;
  mainIndicators: MainIndicatorKey[];
  subIndicators: SubIndicatorKey[];
  indicatorParams: IndicatorParamsMap;
  logScale: boolean;
  candleType: CandleType;
  magnetMode: OverlayMode;
  drawingsVisible: boolean;
  activeTool: string | null;
  onToolFinish?: () => void;
  isActive?: boolean;
  showPaneBorder?: boolean;
  onActivate?: () => void;
  onLastBar?: (bar: RelayKline | null) => void;
  watchEntries?: WatchEntry[];
  showWatchMarks?: boolean;
  onToggleWatchMarks?: () => void;
  aiHighlights?: AiChartHighlight[];
  messageCandle?: ChatCandleTarget | null;
}

const CANDLE_PANE_ID = 'candle_pane';
const USER_DRAWING_GROUP = 'user_drawings';
const TEMP_MEASURE_GROUP = 'temp_measure';
const WATCH_MARK_GROUP = 'watch_entries';
const AI_HIGHLIGHT_GROUP = 'ai_highlights';
const EMPTY_WATCH_ENTRIES: WatchEntry[] = [];
const EMPTY_BARS: RelayKline[] = [];
const EMPTY_AI_HIGHLIGHTS: AiChartHighlight[] = [];

const toPeriod = (interval: RelayInterval): Period => {
  const unit = interval.slice(-1);
  const span = Number(interval.slice(0, -1)) || 1;
  switch (unit) {
    case 'm':
      return { span, type: 'minute' };
    case 'h':
      return { span, type: 'hour' };
    case 'd':
      return { span, type: 'day' };
    case 'w':
      return { span, type: 'week' };
    case 'M':
      return { span, type: 'month' };
    default:
      return { span: 15, type: 'minute' };
  }
};

const toKLineData = (k: RelayKline): KLineData => ({
  timestamp: k.open_time,
  open: k.open,
  high: k.high,
  low: k.low,
  close: k.close,
  volume: k.volume,
});

const inferPrecision = (bars: RelayKline[]): number => {
  let p = 0;
  for (const k of bars.slice(-200)) {
    for (const v of [k.open, k.high, k.low, k.close]) {
      const s = String(v);
      const i = s.indexOf('.');
      if (i >= 0) p = Math.max(p, s.length - i - 1);
    }
  }
  return Math.min(Math.max(p, 2), 8);
};

function barIndexAt(bars: RelayKline[], timestamp: number) {
  let lo = 0;
  let hi = bars.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const bar = bars[mid];
    if (timestamp < bar.open_time) hi = mid - 1;
    else if (timestamp > bar.close_time) lo = mid + 1;
    else return mid;
  }
  return -1;
}

function markMessageCandle(chart: Chart, openTime: number) {
  chart.createOverlay({
    id: 'chat-message-time', name: 'verticalStraightLine', paneId: CANDLE_PANE_ID,
    lock: true, points: [{ timestamp: openTime }],
    styles: { line: { color: '#38bdf8', size: 2, style: 'dashed', dashedValue: [5, 3] } },
  });
}

function MessageCandleMarker({ target, liveChart, bars, candleType }: {
  target: ChatCandleTarget;
  liveChart: Chart | null;
  bars: RelayKline[];
  candleType: CandleType;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState('');
  const index = barIndexAt(bars, target.timestamp);
  const [point] = liveChart && index >= 0
    ? liveChart.convertToPixel([{ dataIndex: index }]) as { x?: number }[] : [];
  const width = liveChart?.getSize(CANDLE_PANE_ID, 'main')?.width ?? 0;
  const visibleTime = point?.x !== undefined && point.x >= 0 && point.x < width ? bars[index].open_time : undefined;

  useEffect(() => {
    if (liveChart && visibleTime !== undefined) {
      markMessageCandle(liveChart, visibleTime);
      return () => { liveChart.removeOverlay({ id: 'chat-message-time' }); };
    }
    const container = host.current;
    if (!container) return;
    const preview = init(container, { locale: 'zh-CN', timezone: 'Asia/Hong_Kong', styles: TERMINAL_THEME_NAME });
    if (!preview) return;
    preview.setStyles({ candle: { type: candleType } });
    preview.setOffsetRightDistance(24);
    const controller = new AbortController();
    const show = (page: RelayKline[]) => {
      if (controller.signal.aborted) return;
      const match = barIndexAt(page, target.timestamp);
      if (match < 0) { setStatus('该时段没有 K 线'); return; }
      setStatus('');
      preview.setSymbol({ ticker: target.symbol, pricePrecision: inferPrecision(page), volumePrecision: 2 });
      preview.setPeriod(toPeriod(target.interval));
      preview.setDataLoader({ getBars: ({ callback }) => callback(page.map(toKLineData), false) });
      markMessageCandle(preview, page[match].open_time);
    };
    // Keep the live chart's viewport and drawings in place while inspecting older messages.
    const pageSize = 200;
    let timer: number | undefined;
    if (index >= 0) {
      show(bars.slice(Math.max(0, index + 1 - pageSize), index + 1));
    } else {
      setStatus('正在定位 K 线…');
      timer = window.setTimeout(() => {
        fetchRelayKlines({ symbol: target.symbol, interval: target.interval, end_time: target.timestamp, limit: pageSize }, 0, controller.signal)
          .then(show).catch(() => { if (!controller.signal.aborted) setStatus('无法读取该时段的 K 线'); });
      }, 150);
    }
    return () => {
      window.clearTimeout(timer);
      controller.abort();
      dispose(container);
    };
  }, [liveChart, visibleTime, bars, index, target, candleType]);

  if (visibleTime !== undefined) return null;
  return (
    <div className={styles.messagePreview}>
      <div className={styles.paneHeader}>
        <span className={styles.symbolBadge}>{target.symbol} · {target.interval} · 对话时行情</span>
      </div>
      <div className={styles.chartBody}>
        <div className={styles.chartHost} ref={host} />
        {status && <div className={styles.overlayMask} role="status">{status}</div>}
      </div>
    </div>
  );
}

const formatCountdown = (ms: number): string => {
  if (ms <= 0) return '00:00';
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const pad = (n: number) => String(n).padStart(2, '0');
  if (d > 0) return `${d}d ${pad(h)}:${pad(m)}`;
  if (h > 0) return `${pad(h)}:${pad(m)}:${pad(s % 60)}`;
  return `${pad(m)}:${pad(s % 60)}`;
};

const buildOverlayStyles = (color: string, lineSize: number, lineStyle: 'solid' | 'dashed') => ({
  line: { color, size: lineSize, style: lineStyle, dashedValue: [5, 4] },
  rect: {
    color: colorToFill(color, 0.13),
    borderColor: color,
    borderSize: lineSize,
    borderStyle: lineStyle,
    borderDashedValue: [5, 4],
  },
  polygon: {
    color: colorToFill(color, 0.13),
    borderColor: color,
    borderSize: lineSize,
    borderStyle: lineStyle,
    borderDashedValue: [5, 4],
  },
  point: {
    color,
    borderColor: colorToFill(color, 0.35),
    activeBorderColor: color,
  },
});

const serializeOverlay = (ov: Overlay): SavedDrawing | null => {
  if (!ov.points || ov.points.length === 0) return null;
  const points = ov.points
    .filter((pt) => typeof pt.timestamp === 'number' || typeof pt.value === 'number')
    .map((pt) => ({ timestamp: pt.timestamp, value: pt.value }));
  if (points.length === 0) return null;
  const line = ov.styles?.line;
  return {
    id: ov.id,
    name: ov.name,
    points,
    mode: ov.mode,
    lock: ov.lock,
    color: typeof line?.color === 'string' ? line.color : DRAWING_COLORS[0],
    lineSize: typeof line?.size === 'number' ? line.size : 1.5,
    lineStyle: line?.style === 'dashed' ? 'dashed' : 'solid',
    extendData: ov.extendData,
  };
};

interface SelectedDrawingInfo {
  id: string;
  color: string;
  lineSize: number;
  lineStyle: 'solid' | 'dashed';
  lock: boolean;
}

const TerminalChart = forwardRef<TerminalChartHandle, TerminalChartProps>(({
  symbol,
  interval,
  mainIndicators,
  subIndicators,
  indicatorParams,
  logScale,
  candleType,
  magnetMode,
  drawingsVisible,
  activeTool,
  onToolFinish,
  isActive = false,
  showPaneBorder = false,
  onActivate,
  onLastBar,
  watchEntries = EMPTY_WATCH_ENTRIES,
  showWatchMarks = false,
  onToggleWatchMarks,
  aiHighlights = EMPTY_AI_HIGHLIGHTS,
  messageCandle,
}, ref) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<Chart | null>(null);
  const barsRef = useRef<RelayKline[]>([]);
  const symbolRef = useRef(symbol);
  symbolRef.current = symbol;
  const intervalRef = useRef(interval);
  intervalRef.current = interval;
  const magnetModeRef = useRef(magnetMode);
  magnetModeRef.current = magnetMode;
  const drawingsVisibleRef = useRef(drawingsVisible);
  drawingsVisibleRef.current = drawingsVisible;
  const onLastBarRef = useRef(onLastBar);
  onLastBarRef.current = onLastBar;
  const onToolFinishRef = useRef(onToolFinish);
  onToolFinishRef.current = onToolFinish;
  const subPaneIdsRef = useRef<Partial<Record<SubIndicatorKey, string>>>({});
  const activeDrawingIdRef = useRef<string | null>(null);
  const restoringDrawingsRef = useRef(false);

  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastBar, setLastBar] = useState<RelayKline | null>(null);
  const [precision, setPrecision] = useState(2);
  const [selectedDrawing, setSelectedDrawing] = useState<SelectedDrawingInfo | null>(null);

  const validWatchEntries = useMemo(
    () =>
      watchEntries
        .filter((entry) => Number.isFinite(entry.watch_start_time) && entry.watch_start_time > 0)
        .slice()
        .sort((a, b) => a.watch_start_time - b.watch_start_time),
    [watchEntries],
  );
  const watchEntriesRef = useRef(validWatchEntries);
  watchEntriesRef.current = validWatchEntries;
  const showWatchMarksRef = useRef(showWatchMarks);
  showWatchMarksRef.current = showWatchMarks;
  const aiHighlightsRef = useRef(aiHighlights);
  aiHighlightsRef.current = aiHighlights;

  const persistCurrentDrawings = useCallback(() => {
    if (restoringDrawingsRef.current) return;
    const chart = chartRef.current;
    if (!chart) return;
    const overlays = chart.getOverlays({ groupId: USER_DRAWING_GROUP });
    const serialized = overlays
      .filter((ov) => ov.currentStep === -1 || ov.points.length >= Math.max(1, ov.totalStep - 1))
      .map(serializeOverlay)
      .filter((item): item is SavedDrawing => item !== null);
    saveDrawings(symbolRef.current, serialized);
  }, []);

  const syncSelectedFromChart = useCallback((id: string | null) => {
    const chart = chartRef.current;
    if (!chart || !id) {
      setSelectedDrawing(null);
      return;
    }
    const found = chart.getOverlays({ id })[0];
    if (!found) {
      setSelectedDrawing(null);
      return;
    }
    const line = found.styles?.line;
    setSelectedDrawing({
      id: found.id,
      color: typeof line?.color === 'string' ? line.color : DRAWING_COLORS[0],
      lineSize: typeof line?.size === 'number' ? line.size : 1.5,
      lineStyle: line?.style === 'dashed' ? 'dashed' : 'solid',
      lock: Boolean(found.lock),
    });
  }, []);

  const attachOverlayCallbacks = useCallback(() => ({
    onDrawEnd: (event: { overlay: Overlay }) => {
      if (activeDrawingIdRef.current === event.overlay.id) {
        activeDrawingIdRef.current = null;
      }
      persistCurrentDrawings();
      onToolFinishRef.current?.();
    },
    onPressedMoveEnd: () => {
      persistCurrentDrawings();
    },
    onSelected: (event: { overlay: Overlay }) => {
      syncSelectedFromChart(event.overlay.id);
    },
    onDeselected: () => {
      setSelectedDrawing(null);
    },
    onRightClick: (event: { overlay: Overlay; preventDefault?: () => void }) => {
      event.preventDefault?.();
      const chart = chartRef.current;
      if (!chart) return;
      chart.removeOverlay({ id: event.overlay.id });
      setSelectedDrawing((prev) => (prev?.id === event.overlay.id ? null : prev));
      persistCurrentDrawings();
    },
    onRemoved: (event: { overlay: Overlay }) => {
      if (activeDrawingIdRef.current === event.overlay.id) {
        activeDrawingIdRef.current = null;
      }
      setSelectedDrawing((prev) => (prev?.id === event.overlay.id ? null : prev));
      persistCurrentDrawings();
    },
  }), [persistCurrentDrawings, syncSelectedFromChart]);

  const restoreDrawingsForSymbol = useCallback((targetSymbol: string) => {
    const chart = chartRef.current;
    if (!chart) return;
    restoringDrawingsRef.current = true;
    try {
      chart.removeOverlay({ groupId: USER_DRAWING_GROUP });
      setSelectedDrawing(null);
      const saved = loadDrawings(targetSymbol);
      if (saved.length === 0) return;
      const callbacks = attachOverlayCallbacks();
      saved.forEach((item) => {
        const color = item.color || DRAWING_COLORS[0];
        const lineSize = item.lineSize ?? 1.5;
        const lineStyle = item.lineStyle ?? 'solid';
        chart.createOverlay({
          id: item.id,
          name: item.name,
          paneId: CANDLE_PANE_ID,
          groupId: USER_DRAWING_GROUP,
          points: item.points,
          mode: item.mode ?? 'normal',
          lock: Boolean(item.lock),
          visible: drawingsVisibleRef.current,
          extendData: item.extendData,
          styles: buildOverlayStyles(color, lineSize, lineStyle),
          ...callbacks,
        });
      });
    } finally {
      restoringDrawingsRef.current = false;
    }
  }, [attachOverlayCallbacks]);

  const renderWatchEntryMarks = useCallback(() => {
    const chart = chartRef.current;
    if (!chart) return;
    chart.removeOverlay({ groupId: WATCH_MARK_GROUP });
    if (!showWatchMarksRef.current) return;
    const bars = barsRef.current;
    const entries = watchEntriesRef.current;
    if (bars.length === 0 || entries.length === 0) return;

    const grouped = new Map<number, { high: number; timeframes: Set<string> }>();
    for (const entry of entries) {
      const t = entry.watch_start_time;
      const bar = bars[barIndexAt(bars, t)];
      if (!bar) continue;
      const existing = grouped.get(bar.open_time);
      if (existing) {
        existing.timeframes.add(entry.timeframe);
      } else {
        grouped.set(bar.open_time, { high: bar.high, timeframes: new Set([entry.timeframe]) });
      }
    }

    grouped.forEach(({ high, timeframes }, openTime) => {
      chart.createOverlay({
        name: 'watchEntryMark',
        paneId: CANDLE_PANE_ID,
        groupId: WATCH_MARK_GROUP,
        lock: true,
        points: [{ timestamp: openTime, value: high }],
        extendData: `${[...timeframes].join('/')} 入观察`,
      });
    });
  }, []);

  const renderAiHighlights = useCallback(() => {
    const chart = chartRef.current;
    if (!chart) return;
    chart.removeOverlay({ groupId: AI_HIGHLIGHT_GROUP });
    const list = aiHighlightsRef.current;
    if (list.length === 0) return;
    const anchorTs = barsRef.current[barsRef.current.length - 1]?.open_time ?? Date.now();
    list.forEach((item) => {
      chart.createOverlay({
        name: 'aiPriceZone',
        paneId: CANDLE_PANE_ID,
        groupId: AI_HIGHLIGHT_GROUP,
        lock: true,
        points: [{ timestamp: anchorTs, value: (item.low + item.high) / 2 }],
        extendData: item,
      });
    });
  }, []);

  // Init chart once
  useEffect(() => {
    ensureTerminalChartExtensions();
    const container = containerRef.current;
    if (!container) return;

    const chart = init(container, {
      locale: 'zh-CN',
      timezone: 'Asia/Shanghai',
      styles: TERMINAL_THEME_NAME,
      formatter: {
        formatExtendText: ({ type, data }) => {
          if (type !== 'last_price' || !data) return '';
          const closeTime = data.timestamp + INTERVAL_MS[intervalRef.current];
          return formatCountdown(closeTime - Date.now());
        },
      },
      layout: {
        pane: {
          minHeight: 72,
          dragEnabled: true,
        },
      },
    });
    if (!chart) return;

    chart.setOffsetRightDistance(68);
    chart.setBarSpace(9);
    chartRef.current = chart;

    // Shift 测量（同 TradingView / 原 LiveChart）：
    // Shift + 按住拖动、松开固定；或 Shift + 点一下开始、再点一下固定；普通点击或 Esc 清除
    let measureId: string | null = null;
    let measureFrom: { dataIndex?: number; timestamp?: number; value?: number } | null = null;
    let following = false;
    let downAt: { x: number; y: number } | null = null;
    let swallowMouseDown = false;

    const getMainPaneBox = () => {
      const size = chart.getSize(CANDLE_PANE_ID, 'main');
      if (!size || size.width <= 0 || size.height <= 0) return null;
      return size;
    };

    const inMainPane = (e: MouseEvent) => {
      const box = getMainPaneBox();
      if (!box) return false;
      const rect = container.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      return x >= box.left && x <= box.left + box.width && y >= box.top && y <= box.top + box.height;
    };

    const pointAt = (e: MouseEvent) => {
      const box = getMainPaneBox();
      if (!box) return null;
      const rect = container.getBoundingClientRect();
      const x = Math.min(Math.max(e.clientX - rect.left - box.left, 0), box.width);
      const y = Math.min(Math.max(e.clientY - rect.top - box.top, 0), box.height);
      const res = chart.convertFromPixel([{ x, y }], { paneId: CANDLE_PANE_ID });
      const pt = Array.isArray(res) ? res[0] : res;
      if (!pt || typeof pt.value !== 'number') return null;
      return {
        dataIndex: typeof pt.dataIndex === 'number' ? Math.round(pt.dataIndex) : undefined,
        timestamp: typeof pt.timestamp === 'number' ? pt.timestamp : undefined,
        value: pt.value,
      };
    };

    const clearTempMeasure = () => {
      following = false;
      downAt = null;
      measureFrom = null;
      if (measureId) {
        chart.removeOverlay({ id: measureId });
        measureId = null;
      } else {
        chart.removeOverlay({ groupId: TEMP_MEASURE_GROUP });
      }
    };

    const updateTempMeasure = (toPt: { dataIndex?: number; timestamp?: number; value?: number }) => {
      if (!measureFrom) return;
      if (!measureId) {
        const created = chart.createOverlay({
          name: 'priceMeasure',
          paneId: CANDLE_PANE_ID,
          groupId: TEMP_MEASURE_GROUP,
          lock: true,
          needDefaultPointFigure: false,
          points: [measureFrom, toPt],
        });
        if (typeof created === 'string') measureId = created;
      } else {
        chart.overrideOverlay({
          id: measureId,
          points: [measureFrom, toPt],
        });
      }
    };

    const swallow = (e: Event) => {
      e.stopPropagation();
      e.preventDefault();
    };

    const onMouseDownCapture = (e: MouseEvent) => {
      if (!swallowMouseDown) return;
      swallowMouseDown = false;
      swallow(e);
    };

    const onPointerDownCapture = (e: PointerEvent) => {
      swallowMouseDown = false;
      if (e.button !== 0) return;
      if (measureId && chart.getOverlays({ id: measureId }).length === 0) {
        measureId = null;
        measureFrom = null;
        following = false;
      }
      if (following) {
        if (!inMainPane(e)) return;
        swallow(e);
        swallowMouseDown = true;
        const pt = pointAt(e);
        if (pt) updateTempMeasure(pt);
        following = false;
        downAt = null;
        return;
      }
      if (!e.shiftKey) {
        if (measureId) clearTempMeasure();
        return;
      }
      if (!inMainPane(e)) return;
      swallow(e);
      swallowMouseDown = true;
      const pt = pointAt(e);
      if (!pt) return;
      clearTempMeasure();
      measureFrom = pt;
      following = true;
      downAt = { x: e.clientX, y: e.clientY };
      updateTempMeasure(pt);
    };

    const onPointerMoveWindow = (e: PointerEvent) => {
      if (!following || !measureFrom) return;
      const pt = pointAt(e);
      if (pt) updateTempMeasure(pt);
    };

    const onPointerUpWindow = (e: PointerEvent) => {
      if (!downAt) return;
      if (Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 4) {
        following = false;
      }
      downAt = null;
    };

    const onKeyDownMeasure = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && (measureId || following)) {
        clearTempMeasure();
      }
    };

    container.addEventListener('pointerdown', onPointerDownCapture, true);
    container.addEventListener('mousedown', onMouseDownCapture, true);
    window.addEventListener('pointermove', onPointerMoveWindow);
    window.addEventListener('pointerup', onPointerUpWindow);
    window.addEventListener('keydown', onKeyDownMeasure);

    const observer = new ResizeObserver(() => {
      chart.resize();
    });
    observer.observe(container);

    return () => {
      container.removeEventListener('pointerdown', onPointerDownCapture, true);
      container.removeEventListener('mousedown', onMouseDownCapture, true);
      window.removeEventListener('pointermove', onPointerMoveWindow);
      window.removeEventListener('pointerup', onPointerUpWindow);
      window.removeEventListener('keydown', onKeyDownMeasure);
      observer.disconnect();
      dispose(container);
      chartRef.current = null;
      subPaneIdsRef.current = {};
    };
  }, []);

  // Keyboard delete selected drawing
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!isActive) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedDrawing) {
        e.preventDefault();
        chartRef.current?.removeOverlay({ id: selectedDrawing.id });
        setSelectedDrawing(null);
        persistCurrentDrawings();
      } else if (e.key === 'Escape' && activeDrawingIdRef.current) {
        chartRef.current?.removeOverlay({ id: activeDrawingIdRef.current });
        activeDrawingIdRef.current = null;
        onToolFinishRef.current?.();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isActive, selectedDrawing, persistCurrentDrawings]);

  // Sync main pane indicators (MA / EMA / BOLL) & parameters
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const allMain: MainIndicatorKey[] = ['MA', 'EMA', 'BOLL'];
    const existing = chart.getIndicators({ paneId: CANDLE_PANE_ID });
    allMain.forEach((name) => {
      const has = existing.some((ind) => ind.name === name);
      const want = mainIndicators.includes(name);
      const calcParams = indicatorParams[name] ?? DEFAULT_INDICATOR_PARAMS[name];
      if (want && !has) {
        chart.createIndicator(
          {
            name,
            paneId: CANDLE_PANE_ID,
            calcParams,
          },
          true,
        );
      } else if (want && has) {
        chart.overrideIndicator({
          name,
          paneId: CANDLE_PANE_ID,
          calcParams,
        });
      } else if (!want && has) {
        chart.removeIndicator({ paneId: CANDLE_PANE_ID, name });
      }
    });
  }, [mainIndicators, indicatorParams]);

  // Sync sub-pane indicators (VOL / MACD / RSI / KDJ) & parameters
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const allSub: SubIndicatorKey[] = ['VOL', 'MACD', 'RSI', 'KDJ'];
    allSub.forEach((name) => {
      const paneId = subPaneIdsRef.current[name];
      const want = subIndicators.includes(name);
      const calcParams = indicatorParams[name] ?? DEFAULT_INDICATOR_PARAMS[name];
      if (want && !paneId) {
        const newPaneId = `sub_pane_${name}`;
        const id = chart.createIndicator({ name, paneId: newPaneId, calcParams }, false);
        if (id) {
          subPaneIdsRef.current[name] = newPaneId;
          chart.setPaneOptions({ id: newPaneId, height: name === 'VOL' ? 92 : 118, minHeight: 64 });
        }
      } else if (want && paneId) {
        chart.overrideIndicator({ name, paneId, calcParams });
      } else if (!want && paneId) {
        chart.removeIndicator({ paneId, name });
        delete subPaneIdsRef.current[name];
      }
    });
  }, [subIndicators, indicatorParams]);

  // Sync log / normal Y-axis
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    chart.overrideYAxis({
      paneId: CANDLE_PANE_ID,
      name: logScale ? 'logarithm' : 'normal',
    });
  }, [logScale]);

  // Sync candle style
  useEffect(() => {
    chartRef.current?.setStyles({
      candle: { type: candleType },
    });
  }, [candleType]);

  // Sync magnet mode onto active unfinished drawing
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !activeDrawingIdRef.current) return;
    chart.overrideOverlay({
      id: activeDrawingIdRef.current,
      mode: magnetMode,
    });
  }, [magnetMode]);

  // Sync drawings visibility
  useEffect(() => {
    chartRef.current?.overrideOverlay({
      groupId: USER_DRAWING_GROUP,
      visible: drawingsVisible,
    });
  }, [drawingsVisible]);

  // Sync watch entry marks when watchEntries or visibility toggle updates
  useEffect(() => {
    renderWatchEntryMarks();
  }, [validWatchEntries, showWatchMarks, renderWatchEntryMarks]);

  // Sync AI price range / level highlights on chart
  useEffect(() => {
    renderAiHighlights();
  }, [aiHighlights, renderAiHighlights]);

  // Main data lifecycle: WS subscribe + cache hit / REST init + gap backfill + infinite scroll
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;

    let disposed = false;
    let ready = false;
    let exhausted = false;
    let backfilling = false;
    let buffer: RelayKline[] = [];
    let pushUpdate: ((data: KLineData) => void) | null = null;

    // Detach previous loader so setSymbol / setPeriod don't trigger redundant loads
    chart.setDataLoader({ getBars: () => {} });
    chart.removeOverlay({ groupId: TEMP_MEASURE_GROUP });
    barsRef.current = [];
    setLastBar(null);
    setError(null);
    setLoading(false);
    setLoadingMore(false);
    onLastBarRef.current?.(null);

    const publishLast = () => {
      const last = barsRef.current[barsRef.current.length - 1] ?? null;
      setLastBar(last);
      onLastBarRef.current?.(last);
    };

    const applyBar = (k: RelayKline): boolean => {
      const bars = barsRef.current;
      const last = bars[bars.length - 1];
      if (last && k.open_time < last.open_time) return false;
      const isNewBar = !last || last.open_time !== k.open_time;
      if (last && k.open_time === last.open_time) bars[bars.length - 1] = k;
      else bars.push(k);
      pushUpdate?.(toKLineData(k));
      if (isNewBar) renderWatchEntryMarks();
      return true;
    };

    const flushBuffer = () => {
      const pending = buffer;
      buffer = [];
      pending.sort((a, b) => a.open_time - b.open_time).forEach(applyBar);
      ready = true;
      publishLast();
    };

    const backfill = async () => {
      const last = barsRef.current[barsRef.current.length - 1];
      if (!last || backfilling) return;
      backfilling = true;
      ready = false;
      try {
        const gap = Math.ceil((Date.now() - last.open_time) / INTERVAL_MS[interval]) + 2;
        const page = await fetchRelayKlines({
          symbol,
          interval,
          start_time: last.open_time,
          limit: Math.min(1500, gap),
        });
        if (disposed) return;
        page.forEach(applyBar);
      } catch (err) {
        console.warn('[TerminalChart] 补拉失败', err);
      } finally {
        backfilling = false;
        if (!disposed) flushBuffer();
      }
    };

    const removeListener = marketRelaySocket.addListener({
      onKline: (k) => {
        if (k.symbol !== symbol || k.interval !== interval) return;
        if (!ready) {
          buffer.push(k);
          return;
        }
        const last = barsRef.current[barsRef.current.length - 1];
        if (last && k.open_time - last.open_time > INTERVAL_MS[interval] * 1.5 && interval !== '1M') {
          buffer.push(k);
          void backfill();
          return;
        }
        if (applyBar(k)) publishLast();
      },
      onResync: (streams) => {
        if (streams.some((s) => s.symbol === symbol && s.interval === interval)) {
          void backfill();
        }
      },
    });
    const unsubscribe = marketRelaySocket.subscribe(symbol, interval);

    const mountDataIntoChart = (initialBars: RelayKline[], isFromCache: boolean) => {
      if (disposed) return;
      barsRef.current = initialBars.slice();
      const p = inferPrecision(initialBars);
      setPrecision(p);

      // Update symbol & period while no-op loader is active, then attach real loader once
      chart.setSymbol({ ticker: symbol, pricePrecision: p, volumePrecision: 2 });
      chart.setPeriod(toPeriod(interval));

      chart.setDataLoader({
        getBars: async ({ type, timestamp, callback }) => {
          if (disposed) return;
          if (type === 'init') {
            callback(barsRef.current.map(toKLineData), { forward: !exhausted, backward: false });
            restoreDrawingsForSymbol(symbol);
            renderWatchEntryMarks();
            renderAiHighlights();
            publishLast();
            return;
          }
          if (type === 'forward' && timestamp !== null && !exhausted) {
            setLoadingMore(true);
            try {
              const page = await fetchRelayKlines({
                symbol,
                interval,
                limit: PAGE_SIZE,
                end_time: timestamp - 1,
              });
              if (disposed) return;
              const firstOpen = barsRef.current[0]?.open_time ?? timestamp;
              const older = page.filter((k) => k.open_time < firstOpen);
              if (page.length < PAGE_SIZE) exhausted = true;
              if (older.length > 0) {
                barsRef.current = [...older, ...barsRef.current];
              }
              callback(older.map(toKLineData), { forward: !exhausted, backward: false });
              renderWatchEntryMarks();
            } catch (err) {
              console.warn('[TerminalChart] 加载更早数据失败', err);
              callback([], { forward: false, backward: false });
            } finally {
              if (!disposed) setLoadingMore(false);
            }
          }
        },
        subscribeBar: ({ callback }) => {
          pushUpdate = callback;
          if (isFromCache) {
            void backfill();
          } else {
            flushBuffer();
          }
        },
        unsubscribeBar: () => {
          pushUpdate = null;
        },
      });
    };

    const cacheKey = cacheKeyOf(symbol, interval);
    const cached = cacheGet(cacheKey, interval);
    if (cached) {
      exhausted = cached.exhausted;
      mountDataIntoChart(cached.bars, true);
    } else {
      setLoading(true);
      fetchRelayKlines({ symbol, interval, limit: PAGE_SIZE })
        .then((page) => {
          if (disposed) return;
          exhausted = page.length < PAGE_SIZE;
          mountDataIntoChart(page, false);
        })
        .catch((err: Error) => {
          if (!disposed) setError(err.message || '行情加载失败');
        })
        .finally(() => {
          if (!disposed) setLoading(false);
        });
    }

    return () => {
      disposed = true;
      pushUpdate = null;
      cacheSet(cacheKey, barsRef.current, exhausted);
      removeListener();
      unsubscribe();
    };
  }, [symbol, interval, restoreDrawingsForSymbol, renderWatchEntryMarks, renderAiHighlights]);

  useImperativeHandle(ref, () => ({
    startDrawing: (toolName: string) => {
      const chart = chartRef.current;
      if (!chart) return;
      if (activeDrawingIdRef.current) {
        chart.removeOverlay({ id: activeDrawingIdRef.current });
        activeDrawingIdRef.current = null;
      }
      const callbacks = attachOverlayCallbacks();
      const extra: Record<string, unknown> = {};
      if (toolName === 'simpleAnnotation') {
        const text = window.prompt('输入标注文字：', '关键位');
        if (!text) {
          onToolFinishRef.current?.();
          return;
        }
        extra.extendData = text;
      }
      const id = chart.createOverlay({
        name: toolName,
        paneId: CANDLE_PANE_ID,
        groupId: USER_DRAWING_GROUP,
        mode: magnetModeRef.current,
        visible: true,
        styles: buildOverlayStyles(DRAWING_COLORS[0], 1.5, 'solid'),
        ...extra,
        ...callbacks,
      });
      if (typeof id === 'string') {
        activeDrawingIdRef.current = id;
      }
    },
    cancelDrawing: () => {
      const chart = chartRef.current;
      if (chart && activeDrawingIdRef.current) {
        chart.removeOverlay({ id: activeDrawingIdRef.current });
        activeDrawingIdRef.current = null;
      }
    },
    clearDrawings: () => {
      const chart = chartRef.current;
      if (!chart) return;
      activeDrawingIdRef.current = null;
      chart.removeOverlay({ groupId: USER_DRAWING_GROUP });
      clearDrawingsStorage(symbolRef.current);
      setSelectedDrawing(null);
    },
    setDrawingsVisible: (visible: boolean) => {
      chartRef.current?.overrideOverlay({ groupId: USER_DRAWING_GROUP, visible });
    },
    takeScreenshot: () => {
      const chart = chartRef.current;
      if (!chart) return;
      const url = chart.getConvertPictureUrl(true, 'png', '#0b0e14');
      const a = document.createElement('a');
      a.href = url;
      a.download = `${symbolRef.current}_${intervalRef.current}_${Date.now()}.png`;
      a.click();
    },
    captureSnapshot: async () => {
      const chart = chartRef.current;
      if (!chart) return null;
      const rawUrl = chart.getConvertPictureUrl(true, 'png', '#0b0e14');
      if (!rawUrl) return null;
      try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = reject;
          el.src = rawUrl;
        });
        const maxWidth = 1600;
        const scale = img.width > maxWidth ? maxWidth / img.width : 1;
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) return chart.getConvertPictureUrl(true, 'jpeg', '#0b0e14');
        ctx.fillStyle = '#0b0e14';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        return canvas.toDataURL('image/jpeg', 0.84);
      } catch {
        return chart.getConvertPictureUrl(true, 'jpeg', '#0b0e14');
      }
    },
    scrollToLatest: () => {
      chartRef.current?.scrollToRealTime(200);
    },
  }), [attachOverlayCallbacks]);

  const updateSelectedStyle = (patch: Partial<SelectedDrawingInfo>) => {
    const chart = chartRef.current;
    if (!chart || !selectedDrawing) return;
    const next: SelectedDrawingInfo = { ...selectedDrawing, ...patch };
    chart.overrideOverlay({
      id: next.id,
      lock: next.lock,
      styles: buildOverlayStyles(next.color, next.lineSize, next.lineStyle),
    });
    setSelectedDrawing(next);
    persistCurrentDrawings();
  };

  const deleteSelected = () => {
    if (!selectedDrawing || !chartRef.current) return;
    chartRef.current.removeOverlay({ id: selectedDrawing.id });
    setSelectedDrawing(null);
    persistCurrentDrawings();
  };

  const change = lastBar ? lastBar.close - lastBar.open : 0;
  const changePct = lastBar && lastBar.open ? (change / lastBar.open) * 100 : 0;
  const sameMessageChart = messageCandle?.symbol === symbol && messageCandle.interval === interval;

  return (
    <div
      className={`${styles.wrap} ${showPaneBorder && isActive ? styles.active : ''}`}
      onMouseDown={() => onActivate?.()}
    >
      <div className={styles.paneHeader}>
        <div className={styles.paneHeaderLeft}>
          <span className={styles.symbolBadge}>
            <span>{symbol}</span>
            <span className={styles.intervalTag}>{interval}</span>
            <span className={styles.exchangeTag}>PERP</span>
          </span>
          {lastBar && (
            <span className={`${styles.priceMeta} ${change >= 0 ? styles.up : styles.down}`}>
              <span>{lastBar.close.toFixed(precision)}</span>
              <span>
                {change >= 0 ? '+' : ''}
                {changePct.toFixed(2)}%
              </span>
            </span>
          )}
        </div>
        <div className={styles.paneHeaderRight}>
          {validWatchEntries.length > 0 && (
            <button
              type="button"
              className={`${styles.watchPill} ${showWatchMarks ? styles.watchPillActive : ''}`}
              title={showWatchMarks ? '点击隐藏图上的入观察标记' : '入观察标记已隐藏，点击在图上显示'}
              onClick={(e) => {
                e.stopPropagation();
                onToggleWatchMarks?.();
              }}
            >
              ▼ 入观察 {validWatchEntries.length}
            </button>
          )}
        </div>
      </div>

      <div className={styles.chartBody}>
        <div ref={containerRef} className={styles.chartHost} />

        {selectedDrawing && (
          <div
            className={styles.drawingBar}
            onMouseDown={(e) => e.stopPropagation()}
          >
            {DRAWING_COLORS.map((color) => (
              <button
                key={color}
                type="button"
                className={`${styles.colorDot} ${selectedDrawing.color === color ? styles.selectedColor : ''}`}
                style={{ backgroundColor: color }}
                title="切换颜色"
                onClick={() => updateSelectedStyle({ color })}
              />
            ))}
            <span className={styles.barDivider} />
            {[1, 1.5, 2.5].map((w) => (
              <button
                key={w}
                type="button"
                className={`${styles.barBtn} ${selectedDrawing.lineSize === w ? styles.barBtnActive : ''}`}
                title={`线宽 ${w}px`}
                onClick={() => updateSelectedStyle({ lineSize: w })}
              >
                {w === 1 ? '细' : w === 1.5 ? '中' : '粗'}
              </button>
            ))}
            <button
              type="button"
              className={`${styles.barBtn} ${selectedDrawing.lineStyle === 'dashed' ? styles.barBtnActive : ''}`}
              title="虚线/实线"
              onClick={() =>
                updateSelectedStyle({
                  lineStyle: selectedDrawing.lineStyle === 'dashed' ? 'solid' : 'dashed',
                })
              }
            >
              {selectedDrawing.lineStyle === 'dashed' ? '虚线' : '实线'}
            </button>
            <span className={styles.barDivider} />
            <button
              type="button"
              className={`${styles.barBtn} ${selectedDrawing.lock ? styles.barBtnActive : ''}`}
              title={selectedDrawing.lock ? '解锁画线' : '锁定画线'}
              onClick={() => updateSelectedStyle({ lock: !selectedDrawing.lock })}
            >
              {selectedDrawing.lock ? '已锁' : '锁定'}
            </button>
            <button
              type="button"
              className={`${styles.barBtn} ${styles.barBtnDanger}`}
              title="删除选中画线 (Delete / 右键画线)"
              onClick={deleteSelected}
            >
              删除
            </button>
          </div>
        )}

        {activeTool && isActive && (
          <div className={styles.drawingHint}>
            正在画线 · 在图上点击落点 · 按 Esc 取消 · 右键画线可快速删除
          </div>
        )}

        <button
          type="button"
          className={styles.quickJump}
          title="回到最新 K 线"
          onClick={(e) => {
            e.stopPropagation();
            chartRef.current?.scrollToRealTime(200);
          }}
        >
          ⇥
        </button>

        {loadingMore && <div className={styles.loadingMore}>加载更早 K 线…</div>}
        {loading && <div className={styles.overlayMask}>加载行情中…</div>}
        {error && !loading && <div className={`${styles.overlayMask} ${styles.errorMask}`}>{error}</div>}
      </div>
      {messageCandle && <MessageCandleMarker
        target={messageCandle}
        liveChart={sameMessageChart ? chartRef.current : null}
        bars={sameMessageChart ? barsRef.current : EMPTY_BARS}
        candleType={candleType}
      />}
    </div>
  );
});

TerminalChart.displayName = 'TerminalChart';

export default TerminalChart;
