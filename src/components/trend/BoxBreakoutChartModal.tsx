import React, { useEffect, useRef, useState } from 'react';
import { createChart, createSeriesMarkers, CandlestickSeries, LineSeries, HistogramSeries, LineStyle } from 'lightweight-charts';
import type { IChartApi, SeriesMarker, Time, UTCTimestamp } from 'lightweight-charts';
import { fetchRelayKlines, INTERVAL_MS, RelayInterval, RelayKline } from '../../services/marketRelayAPI';
import {
  BoxBreakoutSignal,
  BOX_RESULT_LABELS,
  BOX_STATUS_LABELS,
} from '../../services/boxBreakoutAPI';
import styles from './KlineModal.module.scss';

interface BoxBreakoutChartModalProps {
  signal: BoxBreakoutSignal;
  onClose: () => void;
  isDark?: boolean;
  sidebarCollapsed?: boolean;
}

// 冷门币本地库里多半没有，走行情中转（直连币安），什么周期都有
const INTERVALS: RelayInterval[] = ['15m', '1h', '4h', '1d'];
const MAX_BARS = 1500;
const DAY = 86_400_000;

const C_BOX = '#3b82f6';
const C_ENTRY = '#f59e0b';
const C_STOP = '#ef4444';
const C_TP = '#22c55e';
const C_SIGNAL = '#a855f7';

// 毫秒 UTC → 图表秒（+8 小时显示北京时间，与项目其他图表一致）
const toChartTime = (ms: number) => (Math.floor(ms / 1000) + 8 * 3600) as UTCTimestamp;

const stripUsdt = (s: string) => (s.toUpperCase().endsWith('USDT') ? s.slice(0, -4) : s);

const fmtPrice = (p: number | null | undefined) => {
  if (p === null || p === undefined) return '—';
  return p >= 1 ? p.toFixed(4) : p.toPrecision(4);
};

/** 价格精度：保留 4 位有效数字左右，低价币不至于全显示成 0.02 */
const priceFormatOf = (p: number) => {
  const precision = Math.min(8, Math.max(2, 3 - Math.floor(Math.log10(Math.max(p, 1e-8)))));
  return { type: 'price' as const, precision, minMove: 10 ** -precision };
};

/** 各周期的取数起点：15m 只看信号前后，大周期带上整个箱体 */
const rangeStart = (s: BoxBreakoutSignal, iv: RelayInterval, end: number) => {
  const want = iv === '15m' ? s.signal_time - 3 * DAY : s.box_start_time - (iv === '1d' ? 30 : 5) * DAY;
  return Math.max(want, end - (MAX_BARS - 10) * INTERVAL_MS[iv]);
};

const BoxBreakoutChartModal: React.FC<BoxBreakoutChartModalProps> = ({ signal, onClose, isDark = false, sidebarCollapsed = false }) => {
  const chartContainerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTf, setActiveTf] = useState<RelayInterval>('15m');

  useEffect(() => {
    const container = chartContainerRef.current;
    if (!container) return;
    setLoading(true);
    setError(null);

    const bg = isDark ? '#1e1e1e' : '#ffffff';
    const textColor = isDark ? '#d1d4dc' : '#191919';
    const gridColor = isDark ? '#2b2b43' : '#e1e3eb';

    const chart = createChart(container, {
      width: container.clientWidth || 900,
      height: 500,
      layout: { background: { color: bg }, textColor },
      grid: { vertLines: { color: gridColor }, horzLines: { color: gridColor } },
      timeScale: { timeVisible: activeTf !== '1d', secondsVisible: false, borderColor: gridColor, rightOffset: 8 },
      crosshair: { mode: 0 },
      rightPriceScale: { borderColor: gridColor },
    });
    chartRef.current = chart;

    const priceFormat = priceFormatOf(signal.box_top);
    const candleSeries = chart.addSeries(CandlestickSeries, {
      priceFormat,
      upColor: '#26a69a',
      downColor: '#ef5350',
      borderUpColor: '#26a69a',
      borderDownColor: '#ef5350',
      wickUpColor: '#26a69a',
      wickDownColor: '#ef5350',
    });

    const volumeSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: '',
    });
    volumeSeries.priceScale().applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });

    const ivMs = INTERVAL_MS[activeTf];
    const now = Date.now();
    // 已结束的看到离场后一段，没结束的看到最新
    const end = signal.exit_time ? Math.min(now, signal.exit_time + 60 * ivMs) : now;
    const start = rangeStart(signal, activeTf, end);

    let disposed = false;
    fetchRelayKlines({ symbol: signal.symbol, interval: activeTf, start_time: start, end_time: end, limit: MAX_BARS })
      .then((raw: RelayKline[]) => {
        if (disposed) return;
        const klines = raw.slice().sort((a, b) => a.open_time - b.open_time);
        if (!klines.length) {
          setError('无K线数据');
          setLoading(false);
          return;
        }

        candleSeries.setData(klines.map(k => ({
          time: toChartTime(k.open_time),
          open: k.open, high: k.high, low: k.low, close: k.close,
        })));
        volumeSeries.setData(klines.map(k => ({
          time: toChartTime(k.open_time),
          value: k.volume,
          color: k.close >= k.open ? 'rgba(38,166,154,0.45)' : 'rgba(239,83,80,0.45)',
        })));

        const first = klines[0].open_time;
        const last = klines[klines.length - 1].open_time;
        // 时间 → 所在K线的开盘时间，超出范围夹到两端（线段端点必须落在已有K线上）
        const snap = (ms: number) => {
          // 币安各周期都按 UTC 对齐，直接取整
          return Math.min(last, Math.max(first, Math.floor(ms / ivMs) * ivMs));
        };
        // 接口给的 signal_time / fill_time 等是 15m 收盘时间，减 1ms 落回那根K线
        const barOf = (closeMs: number) => snap(closeMs - 1);
        const inRange = (closeMs: number | null) => closeMs != null && closeMs - 1 >= first && closeMs - 1 < last + ivMs;

        const segment = (from: number, to: number, value: number, color: string, style: LineStyle, title: string, width: 1 | 2 = 1) => {
          if (to <= from) return;
          const s = chart.addSeries(LineSeries, {
            color,
            lineWidth: width,
            lineStyle: style,
            priceFormat,
            priceLineVisible: false,
            lastValueVisible: !!title,
            title,
            crosshairMarkerVisible: false,
          });
          s.setData([{ time: toChartTime(from), value }, { time: toChartTime(to), value }]);
        };

        const signalBar = barOf(signal.signal_time);
        const levelEnd = signal.exit_time ? barOf(signal.exit_time) : last;

        // 吸筹箱体：箱体起点 → 触发K线
        const boxFrom = snap(signal.box_start_time);
        segment(boxFrom, signalBar, signal.box_top, C_BOX, LineStyle.Solid, '箱顶', 2);
        segment(boxFrom, signalBar, signal.box_bottom, C_BOX, LineStyle.Solid, '箱底', 2);

        // 参考价位：触发K线 → 离场 / 最新
        segment(signalBar, levelEnd, signal.entry_high, C_ENTRY, LineStyle.Dashed, '入场上沿');
        segment(signalBar, levelEnd, signal.entry_low, C_ENTRY, LineStyle.Dashed, '');
        segment(signalBar, levelEnd, signal.stop_price, C_STOP, LineStyle.Dashed, '止损');
        segment(signalBar, levelEnd, signal.tp1, C_TP, LineStyle.Dashed, 'TP1');
        segment(signalBar, levelEnd, signal.tp2, C_TP, LineStyle.Dotted, 'TP2');

        const markers: SeriesMarker<Time>[] = [];
        if (inRange(signal.signal_time)) {
          markers.push({ time: toChartTime(signalBar), position: 'aboveBar', shape: 'arrowDown', color: C_SIGNAL, text: `突破 ${fmtPrice(signal.price)}` });
        }
        if (inRange(signal.fill_time)) {
          markers.push({ time: toChartTime(barOf(signal.fill_time!)), position: 'belowBar', shape: 'arrowUp', color: C_ENTRY, text: `成交 ${fmtPrice(signal.fill_price)}` });
        }
        if (inRange(signal.tp1_time)) {
          markers.push({ time: toChartTime(barOf(signal.tp1_time!)), position: 'aboveBar', shape: 'circle', color: C_TP, text: 'TP1' });
        }
        if (inRange(signal.exit_time)) {
          const win = (signal.r_multiple ?? 0) > 0;
          const label = signal.result ? BOX_RESULT_LABELS[signal.result] : '离场';
          markers.push({ time: toChartTime(barOf(signal.exit_time!)), position: 'aboveBar', shape: 'square', color: win ? C_TP : C_STOP, text: `${label} ${fmtPrice(signal.exit_price)}` });
        }
        markers.sort((a, b) => (a.time as number) - (b.time as number));
        if (markers.length) createSeriesMarkers(candleSeries, markers);

        // 15m 聚焦信号前后，其余周期整体展示
        if (activeTf === '15m') {
          const toBar = (ms: number) => klines.findIndex(k => k.open_time >= ms);
          const from = Math.max(0, toBar(signalBar) - 120);
          chart.timeScale().setVisibleLogicalRange({ from, to: Math.min(klines.length + 8, from + 300) });
        } else {
          chart.timeScale().fitContent();
        }
        setLoading(false);
      })
      .catch((err) => {
        if (disposed) return;
        setError(err instanceof Error ? err.message : '加载K线失败');
        setLoading(false);
      });

    const observer = new ResizeObserver(() => {
      const w = container.clientWidth;
      if (w > 0) chart.applyOptions({ width: w });
    });
    observer.observe(container);

    return () => {
      disposed = true;
      observer.disconnect();
      chart.remove();
      chartRef.current = null;
    };
  }, [signal, activeTf, isDark]);

  const handleOverlayClick = (e: React.MouseEvent) => {
    if (e.target === e.currentTarget) onClose();
  };

  const statusText = signal.status === 'closed' && signal.result
    ? BOX_RESULT_LABELS[signal.result]
    : BOX_STATUS_LABELS[signal.status];

  return (
    <div
      className={styles.overlay}
      style={{ paddingLeft: sidebarCollapsed ? '4rem' : '15rem' }}
      onClick={handleOverlayClick}
    >
      <div className={styles.modal}>
        <div className={styles.header}>
          <div className={styles.title}>
            <span className={styles.symbol}>{stripUsdt(signal.symbol)}</span>
            <span className={styles.timeframe}>箱体突破</span>
            <div className={styles.intervalTabs}>
              {INTERVALS.map(iv => (
                <button
                  key={iv}
                  className={`${styles.intervalTab} ${iv === activeTf ? styles.intervalTabActive : ''}`}
                  onClick={() => setActiveTf(iv)}
                >
                  {iv}
                </button>
              ))}
            </div>
            <span className={styles.subtitle}>
              {statusText} · 吸筹 {signal.box_days} 天
              {' · '}<span style={{ color: C_BOX }}>━ 箱体</span>
              {' '}<span style={{ color: C_ENTRY }}>┅ 入场</span>
              {' '}<span style={{ color: C_STOP }}>┅ 止损</span>
              {' '}<span style={{ color: C_TP }}>┅ 止盈</span>
            </span>
          </div>
          <button className={styles.closeBtn} onClick={onClose}>✕</button>
        </div>

        <div className={styles.chartWrap} ref={chartContainerRef}>
          {loading && <div className={styles.loading}>加载中...</div>}
          {error && <div className={styles.errorMsg}>{error}</div>}
        </div>
      </div>
    </div>
  );
};

export default BoxBreakoutChartModal;
