import {
  registerOverlay,
  registerStyles,
  type DeepPartial,
  type OverlayTemplate,
  type Styles,
} from 'klinecharts';
import { colorToFill } from './drawingStore';
import type { AiChartHighlight } from './aiPriceParser';

export const TERMINAL_THEME_NAME = 'openmarket_dark';

export const UP_COLOR = '#16c784';
export const DOWN_COLOR = '#ea3943';
export const WATCH_MARK_COLOR = '#a78bfa';

export const DRAWING_COLORS = [
  '#38bdf8', // sky
  '#f59e0b', // amber
  '#a78bfa', // violet
  '#16c784', // green
  '#ea3943', // red
  '#e2e8f0', // white-slate
] as const;

const FONT_MONO = "'JetBrains Mono', 'SFMono-Regular', ui-monospace, Consolas, monospace";
const FONT_SANS = "-apple-system, BlinkMacSystemFont, 'Inter', 'Segoe UI', sans-serif";

const formatDuration = (ms: number): string => {
  const abs = Math.abs(ms);
  const mins = Math.round(abs / 60_000);
  if (mins < 60) return `${mins}分`;
  const days = Math.floor(mins / 1440);
  const hours = Math.floor((mins % 1440) / 60);
  const remMin = mins % 60;
  if (days > 0) return hours > 0 ? `${days}天${hours}时` : `${days}天`;
  return remMin > 0 ? `${hours}时${remMin}分` : `${hours}小时`;
};

const formatVolume = (v: number): string => {
  if (v >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
  if (v >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
  if (v >= 1e3) return `${(v / 1e3).toFixed(2)}K`;
  return v.toFixed(2);
};

const rectZoneOverlay: OverlayTemplate = {
  name: 'rectZone',
  totalStep: 3,
  needDefaultPointFigure: true,
  needDefaultXAxisFigure: true,
  needDefaultYAxisFigure: true,
  createPointFigures: ({ coordinates, overlay }) => {
    if (coordinates.length < 2) return [];
    const [p1, p2] = coordinates;
    const x = Math.min(p1.x, p2.x);
    const y = Math.min(p1.y, p2.y);
    const width = Math.abs(p2.x - p1.x);
    const height = Math.abs(p2.y - p1.y);
    const strokeColor = overlay.styles?.line?.color || '#38bdf8';
    const fillColor = (overlay.styles?.rect?.color as string) || 'rgba(56, 189, 248, 0.12)';

    const figures: Array<{ type: string; attrs: unknown; styles?: unknown; ignoreEvent?: boolean }> = [
      {
        type: 'rect',
        attrs: { x, y, width, height },
        styles: {
          style: 'stroke_fill',
          color: fillColor,
          borderColor: strokeColor,
          borderSize: overlay.styles?.line?.size ?? 1.5,
          borderStyle: overlay.styles?.line?.style ?? 'solid',
        },
      },
    ];

    const v1 = overlay.points[0]?.value;
    const v2 = overlay.points[1]?.value;
    if (typeof v1 === 'number' && typeof v2 === 'number' && v1 !== 0 && width > 42) {
      const pct = ((Math.max(v1, v2) - Math.min(v1, v2)) / Math.min(v1, v2)) * 100;
      figures.push({
        type: 'text',
        ignoreEvent: true,
        attrs: {
          x: x + width - 4,
          y: y + 4,
          text: `${pct.toFixed(2)}%`,
          align: 'right',
          baseline: 'top',
        },
        styles: {
          color: strokeColor,
          backgroundColor: 'rgba(11, 14, 20, 0.72)',
          size: 11,
          family: FONT_MONO,
          paddingLeft: 4,
          paddingRight: 4,
          paddingTop: 2,
          paddingBottom: 2,
          borderRadius: 3,
        },
      });
    }

    return figures;
  },
};

const priceMeasureOverlay: OverlayTemplate = {
  name: 'priceMeasure',
  totalStep: 3,
  needDefaultPointFigure: true,
  needDefaultXAxisFigure: true,
  needDefaultYAxisFigure: true,
  createPointFigures: ({ coordinates, overlay, chart }) => {
    if (coordinates.length < 2) return [];
    const [p1, p2] = coordinates;
    const pt1 = overlay.points[0];
    const pt2 = overlay.points[1];
    const v1 = pt1?.value ?? 0;
    const v2 = pt2?.value ?? 0;
    const diff = v2 - v1;
    const pct = v1 !== 0 ? (diff / v1) * 100 : 0;
    const up = diff >= 0;

    const accent = up ? '#2962ff' : '#ea3943';
    const fill = up ? 'rgba(41, 98, 255, 0.16)' : 'rgba(234, 57, 67, 0.16)';

    const left = Math.min(p1.x, p2.x);
    const top = Math.min(p1.y, p2.y);
    const width = Math.abs(p2.x - p1.x);
    const height = Math.abs(p2.y - p1.y);
    const midX = left + width / 2;
    const midY = top + height / 2;

    const precision = chart.getSymbol()?.pricePrecision ?? 2;
    const sign = diff >= 0 ? '+' : '';
    const barCount =
      typeof pt1?.dataIndex === 'number' && typeof pt2?.dataIndex === 'number'
        ? Math.abs(pt2.dataIndex - pt1.dataIndex)
        : 0;
    const timeDelta =
      typeof pt1?.timestamp === 'number' && typeof pt2?.timestamp === 'number'
        ? pt2.timestamp - pt1.timestamp
        : 0;

    let volText = '';
    if (typeof pt1?.dataIndex === 'number' && typeof pt2?.dataIndex === 'number') {
      const list = chart.getDataList();
      if (list.length > 0) {
        const lo = Math.max(0, Math.min(pt1.dataIndex, pt2.dataIndex));
        const hi = Math.min(list.length - 1, Math.max(pt1.dataIndex, pt2.dataIndex));
        let vol = 0;
        for (let i = lo; i <= hi; i++) vol += list[i]?.volume ?? 0;
        volText = ` · 量 ${formatVolume(vol)}`;
      }
    }

    const line1 = `${sign}${diff.toFixed(precision)} (${sign}${pct.toFixed(2)}%)`;
    const line2 = `${barCount} 根 · ${formatDuration(timeDelta)}${volText}`;
    const labelY = up ? top - 8 : top + height + 8;

    return [
      {
        type: 'rect',
        attrs: { x: left, y: top, width, height },
        styles: {
          style: 'stroke_fill',
          color: fill,
          borderColor: accent,
          borderSize: 1,
        },
      },
      {
        type: 'line',
        ignoreEvent: true,
        attrs: {
          coordinates: [
            { x: midX, y: p1.y },
            { x: midX, y: p2.y },
          ],
        },
        styles: { color: accent, size: 1, style: 'dashed', dashedValue: [3, 3] },
      },
      {
        type: 'line',
        ignoreEvent: true,
        attrs: {
          coordinates: [
            { x: p1.x, y: midY },
            { x: p2.x, y: midY },
          ],
        },
        styles: { color: accent, size: 1, style: 'dashed', dashedValue: [3, 3] },
      },
      {
        type: 'text',
        ignoreEvent: true,
        attrs: {
          x: midX,
          y: labelY,
          text: `${line1}  |  ${line2}`,
          align: 'center',
          baseline: up ? 'bottom' : 'top',
        },
        styles: {
          color: '#ffffff',
          backgroundColor: accent,
          size: 11,
          family: FONT_MONO,
          weight: 500,
          paddingLeft: 8,
          paddingRight: 8,
          paddingTop: 4,
          paddingBottom: 4,
          borderRadius: 4,
        },
      },
    ];
  },
};

const watchEntryMarkOverlay: OverlayTemplate<string> = {
  name: 'watchEntryMark',
  totalStep: 2,
  lock: true,
  needDefaultPointFigure: false,
  needDefaultXAxisFigure: false,
  needDefaultYAxisFigure: false,
  createPointFigures: ({ coordinates, overlay }) => {
    const pt = coordinates[0];
    if (!pt) return [];
    const label = typeof overlay.extendData === 'string' ? overlay.extendData : '入观察';
    return [
      {
        type: 'text',
        ignoreEvent: true,
        attrs: {
          x: pt.x,
          y: pt.y - 10,
          text: `▼ ${label}`,
          align: 'center',
          baseline: 'bottom',
        },
        styles: {
          color: '#ffffff',
          backgroundColor: 'rgba(139, 92, 246, 0.9)',
          size: 10,
          family: FONT_SANS,
          weight: 500,
          paddingLeft: 5,
          paddingRight: 5,
          paddingTop: 2,
          paddingBottom: 2,
          borderRadius: 3,
        },
      },
    ];
  },
};

const openMarketDarkStyles: DeepPartial<Styles> = {
  grid: {
    show: true,
    horizontal: {
      show: true,
      size: 1,
      color: 'rgba(148, 163, 184, 0.06)',
      style: 'solid',
    },
    vertical: {
      show: true,
      size: 1,
      color: 'rgba(148, 163, 184, 0.06)',
      style: 'solid',
    },
  },
  candle: {
    type: 'candle_solid',
    bar: {
      compareRule: 'current_open',
      upColor: UP_COLOR,
      downColor: DOWN_COLOR,
      noChangeColor: '#64748b',
      upBorderColor: UP_COLOR,
      downBorderColor: DOWN_COLOR,
      noChangeBorderColor: '#64748b',
      upWickColor: UP_COLOR,
      downWickColor: DOWN_COLOR,
      noChangeWickColor: '#64748b',
    },
    area: {
      lineSize: 1.5,
      lineColor: '#38bdf8',
      value: 'close',
      smooth: false,
      backgroundColor: [
        { offset: 0, color: 'rgba(56, 189, 248, 0.01)' },
        { offset: 1, color: 'rgba(56, 189, 248, 0.22)' },
      ],
      point: {
        show: true,
        color: '#38bdf8',
        radius: 3.5,
        rippleColor: 'rgba(56, 189, 248, 0.3)',
        rippleRadius: 7,
        animation: true,
        animationDuration: 1000,
      },
    },
    priceMark: {
      show: true,
      high: {
        show: true,
        color: '#94a3b8',
        textOffset: 4,
        textSize: 10,
        textFamily: FONT_MONO,
        textWeight: '500',
      },
      low: {
        show: true,
        color: '#94a3b8',
        textOffset: 4,
        textSize: 10,
        textFamily: FONT_MONO,
        textWeight: '500',
      },
      last: {
        show: true,
        compareRule: 'current_open',
        upColor: UP_COLOR,
        downColor: DOWN_COLOR,
        noChangeColor: '#64748b',
        line: {
          show: true,
          style: 'dashed',
          dashedValue: [3, 3],
          size: 1,
        },
        text: {
          show: true,
          style: 'fill',
          size: 11,
          paddingLeft: 6,
          paddingTop: 3,
          paddingRight: 6,
          paddingBottom: 3,
          color: '#ffffff',
          family: FONT_MONO,
          weight: '600',
          borderRadius: 3,
        },
        extendTexts: [
          {
            show: true,
            position: 'below_price',
            updateInterval: 1000,
            style: 'fill',
            color: '#e2e8f0',
            backgroundColor: '#1e293b',
            size: 10,
            family: FONT_MONO,
            weight: '500',
            paddingLeft: 6,
            paddingRight: 6,
            paddingTop: 2,
            paddingBottom: 2,
            borderRadius: 3,
          },
        ],
      },
    },
    tooltip: {
      showRule: 'always',
      showType: 'standard',
      offsetLeft: 8,
      offsetTop: 6,
      title: {
        show: false,
      },
      legend: {
        size: 11,
        family: FONT_MONO,
        weight: '500',
        color: '#cbd5e1',
        marginLeft: 8,
        marginTop: 2,
        marginRight: 4,
        marginBottom: 4,
        defaultValue: '—',
      },
    },
  },
  indicator: {
    ohlc: {
      compareRule: 'current_open',
      upColor: 'rgba(22, 199, 132, 0.48)',
      downColor: 'rgba(234, 57, 67, 0.48)',
      noChangeColor: 'rgba(100, 116, 139, 0.48)',
    },
    bars: [
      {
        style: 'fill',
        borderStyle: 'solid',
        borderSize: 1,
        borderDashedValue: [2, 2],
        upColor: 'rgba(22, 199, 132, 0.55)',
        downColor: 'rgba(234, 57, 67, 0.55)',
        noChangeColor: 'rgba(100, 116, 139, 0.55)',
      },
    ],
    lines: [
      { style: 'solid', smooth: false, size: 1.25, dashedValue: [2, 2], color: '#f59e0b' },
      { style: 'solid', smooth: false, size: 1.25, dashedValue: [2, 2], color: '#a78bfa' },
      { style: 'solid', smooth: false, size: 1.25, dashedValue: [2, 2], color: '#38bdf8' },
      { style: 'solid', smooth: false, size: 1.25, dashedValue: [2, 2], color: '#f472b6' },
      { style: 'solid', smooth: false, size: 1.25, dashedValue: [2, 2], color: '#22d3ee' },
    ],
    lastValueMark: {
      show: false,
    },
    tooltip: {
      showRule: 'always',
      showType: 'standard',
      offsetLeft: 8,
      offsetTop: 4,
      title: {
        show: true,
        showName: true,
        showParams: true,
        size: 11,
        family: FONT_MONO,
        weight: '500',
        color: '#64748b',
        marginLeft: 0,
        marginRight: 6,
      },
      legend: {
        size: 11,
        family: FONT_MONO,
        weight: '500',
        color: '#94a3b8',
        marginLeft: 0,
        marginRight: 8,
      },
    },
  },
  xAxis: {
    show: true,
    size: 'auto',
    axisLine: {
      show: true,
      color: '#1b2230',
      size: 1,
    },
    tickLine: {
      show: true,
      size: 1,
      length: 3,
      color: '#263043',
    },
    tickText: {
      show: true,
      color: '#64748b',
      family: FONT_MONO,
      weight: '400',
      size: 11,
      marginStart: 4,
      marginEnd: 4,
    },
  },
  yAxis: {
    show: true,
    size: 'auto',
    axisLine: {
      show: true,
      color: '#1b2230',
      size: 1,
    },
    tickLine: {
      show: true,
      size: 1,
      length: 3,
      color: '#263043',
    },
    tickText: {
      show: true,
      color: '#64748b',
      family: FONT_MONO,
      weight: '400',
      size: 11,
      marginStart: 6,
      marginEnd: 6,
    },
  },
  separator: {
    size: 1,
    color: '#1b2230',
    fill: true,
    activeBackgroundColor: 'rgba(56, 189, 248, 0.25)',
  },
  crosshair: {
    show: true,
    horizontal: {
      show: true,
      line: {
        show: true,
        style: 'dashed',
        dashedValue: [4, 4],
        size: 1,
        color: 'rgba(148, 163, 184, 0.45)',
      },
      text: {
        show: true,
        style: 'fill',
        color: '#f8fafc',
        size: 11,
        family: FONT_MONO,
        weight: '500',
        borderStyle: 'solid',
        borderSize: 1,
        borderColor: '#334155',
        borderRadius: 3,
        paddingLeft: 6,
        paddingRight: 6,
        paddingTop: 3,
        paddingBottom: 3,
        backgroundColor: '#1e293b',
      },
    },
    vertical: {
      show: true,
      line: {
        show: true,
        style: 'dashed',
        dashedValue: [4, 4],
        size: 1,
        color: 'rgba(148, 163, 184, 0.45)',
      },
      text: {
        show: true,
        style: 'fill',
        color: '#f8fafc',
        size: 11,
        family: FONT_MONO,
        weight: '500',
        borderStyle: 'solid',
        borderSize: 1,
        borderColor: '#334155',
        borderRadius: 3,
        paddingLeft: 6,
        paddingRight: 6,
        paddingTop: 3,
        paddingBottom: 3,
        backgroundColor: '#1e293b',
      },
    },
  },
  overlay: {
    point: {
      color: '#38bdf8',
      borderColor: 'rgba(56, 189, 248, 0.35)',
      borderSize: 3,
      radius: 4,
      activeColor: '#ffffff',
      activeBorderColor: '#38bdf8',
      activeBorderSize: 2,
      activeRadius: 5,
    },
    line: {
      style: 'solid',
      smooth: false,
      color: '#38bdf8',
      size: 1.5,
      dashedValue: [4, 4],
    },
    rect: {
      style: 'stroke_fill',
      color: 'rgba(56, 189, 248, 0.12)',
      borderColor: '#38bdf8',
      borderSize: 1.5,
      borderRadius: 2,
      borderStyle: 'solid',
      borderDashedValue: [4, 4],
    },
    polygon: {
      style: 'stroke_fill',
      color: 'rgba(56, 189, 248, 0.12)',
      borderColor: '#38bdf8',
      borderSize: 1.5,
      borderStyle: 'solid',
      borderDashedValue: [4, 4],
    },
    text: {
      style: 'fill',
      color: '#f8fafc',
      size: 11,
      family: FONT_MONO,
      weight: '500',
      borderStyle: 'solid',
      borderSize: 0,
      borderColor: '#38bdf8',
      borderRadius: 3,
      paddingLeft: 5,
      paddingRight: 5,
      paddingTop: 2,
      paddingBottom: 2,
      backgroundColor: 'rgba(15, 23, 42, 0.88)',
    },
  },
};

const aiPriceZoneOverlay: OverlayTemplate<AiChartHighlight> = {
  name: 'aiPriceZone',
  totalStep: 2,
  lock: true,
  needDefaultPointFigure: false,
  needDefaultXAxisFigure: false,
  needDefaultYAxisFigure: false,
  createPointFigures: ({ overlay, bounding, yAxis }) => {
    const info = overlay.extendData;
    if (!info || !yAxis) return [];
    const yHigh = yAxis.convertToPixel(info.high);
    const yLow = yAxis.convertToPixel(info.low);
    if (!Number.isFinite(yHigh) || !Number.isFinite(yLow)) return [];

    const color = info.color || '#38bdf8';
    const isRange = Math.abs(info.high - info.low) > 1e-12;
    const width = bounding.width;
    const badgeText = `${info.pinned ? '📌 ' : ''}${info.label}`;

    if (!isRange) {
      return [
        {
          type: 'line',
          ignoreEvent: true,
          attrs: {
            coordinates: [
              { x: 0, y: yHigh },
              { x: width, y: yHigh },
            ],
          },
          styles: {
            color,
            size: info.pinned ? 1.5 : 1.8,
            style: 'dashed',
            dashedValue: info.pinned ? [6, 4] : [4, 3],
          },
        },
        {
          type: 'text',
          ignoreEvent: true,
          attrs: {
            x: width - 8,
            y: yHigh - 4,
            text: badgeText,
            align: 'right',
            baseline: 'bottom',
          },
          styles: {
            color: '#ffffff',
            backgroundColor: color,
            size: 11,
            family: FONT_MONO,
            weight: 600,
            paddingLeft: 6,
            paddingRight: 6,
            paddingTop: 2,
            paddingBottom: 2,
            borderRadius: 3,
          },
        },
      ];
    }

    const top = Math.min(yHigh, yLow);
    const height = Math.max(2, Math.abs(yLow - yHigh));
    const fillAlpha = info.pinned ? 0.14 : 0.22;

    return [
      {
        type: 'rect',
        ignoreEvent: true,
        attrs: {
          x: 0,
          y: top,
          width,
          height,
        },
        styles: {
          style: 'fill',
          color: colorToFill(color, fillAlpha),
        },
      },
      {
        type: 'line',
        ignoreEvent: true,
        attrs: {
          coordinates: [
            { x: 0, y: top },
            { x: width, y: top },
          ],
        },
        styles: { color, size: 1.25, style: 'dashed', dashedValue: [5, 4] },
      },
      {
        type: 'line',
        ignoreEvent: true,
        attrs: {
          coordinates: [
            { x: 0, y: top + height },
            { x: width, y: top + height },
          ],
        },
        styles: { color, size: 1.25, style: 'dashed', dashedValue: [5, 4] },
      },
      {
        type: 'text',
        ignoreEvent: true,
        attrs: {
          x: width - 8,
          y: top + 4,
          text: badgeText,
          align: 'right',
          baseline: 'top',
        },
        styles: {
          color: '#ffffff',
          backgroundColor: color,
          size: 11,
          family: FONT_MONO,
          weight: 600,
          paddingLeft: 6,
          paddingRight: 6,
          paddingTop: 2,
          paddingBottom: 2,
          borderRadius: 3,
        },
      },
    ];
  },
  createYAxisFigures: ({ overlay, yAxis, chart }) => {
    const info = overlay.extendData;
    if (!info || !yAxis) return [];
    const precision = chart.getSymbol()?.pricePrecision ?? 2;
    const color = info.color || '#38bdf8';
    const isRange = Math.abs(info.high - info.low) > 1e-12;
    const values = isRange ? [info.high, info.low] : [info.high];

    return values.map((v) => ({
      type: 'text',
      ignoreEvent: true,
      attrs: {
        x: 0,
        y: yAxis.convertToPixel(v),
        text: v.toFixed(precision),
        align: 'left',
        baseline: 'middle',
      },
      styles: {
        color: '#ffffff',
        backgroundColor: color,
        size: 10,
        family: FONT_MONO,
        weight: 600,
        paddingLeft: 5,
        paddingRight: 5,
        paddingTop: 2,
        paddingBottom: 2,
        borderRadius: 3,
      },
    }));
  },
};

let initialized = false;

export const ensureTerminalChartExtensions = (): void => {
  if (initialized) return;
  initialized = true;
  registerStyles(TERMINAL_THEME_NAME, openMarketDarkStyles);
  registerOverlay(rectZoneOverlay);
  registerOverlay(priceMeasureOverlay);
  registerOverlay(watchEntryMarkOverlay);
  registerOverlay(aiPriceZoneOverlay);
};
