export interface AiChartHighlight {
  id: string;
  low: number;
  high: number;
  label: string;
  color: string;
  pinned?: boolean;
}

export interface PriceTokenSegment {
  type: 'text' | 'price';
  text: string;
  highlight?: AiChartHighlight;
}

const SUPPORT_RE = /(支撑|买点|买入|做多|多单|低点|回踩|承接|吸筹|入场|接多|下沿|底)/;
const STOP_RE = /(止损|失效|防守|破位|跌破|爆仓)/;
const TARGET_RE = /(止盈|目标|上看|下看|预期)/;
const RESIST_RE = /(阻力|压力|卖点|卖出|做空|空单|高点|抛压|压制|上沿|顶|突破)/;

const inferSemantic = (contextText: string): { label: string; color: string } => {
  if (STOP_RE.test(contextText)) return { label: '止损', color: '#f97316' };
  if (TARGET_RE.test(contextText)) return { label: '目标', color: '#a78bfa' };
  if (SUPPORT_RE.test(contextText)) return { label: '支撑', color: '#16c784' };
  if (RESIST_RE.test(contextText)) return { label: '阻力', color: '#ea3943' };
  return { label: 'AI', color: '#38bdf8' };
};

const parseNum = (raw: string): number => Number(raw.replace(/[$,，\s]/g, ''));

const isReasonablePrice = (val: number, refPrice?: number | null): boolean => {
  if (!Number.isFinite(val) || val <= 0) return false;
  if (!refPrice || !Number.isFinite(refPrice) || refPrice <= 0) {
    // 无参考价时至少排除极小整数（常见序号、指标参数）
    return val >= 10 || String(val).includes('.');
  }
  return val >= refPrice * 0.25 && val <= refPrice * 3.5;
};

const NON_PRICE_PREFIX_RE = /(?:MA|EMA|SMA|BOLL|MACD|RSI|KDJ|VOL|UTC[+-]?|x|×|第)\s*$/i;
const NON_PRICE_SUFFIX_RE = /^\s*(?:%|％|[mhdwM]\b|min|hr|hrs|day|days|K\b|M\b|B\b|T\b|倍|根|分|分钟|小时|时|天|周|月|年|日|点位?数|个|次|:)/i;

// 匹配价格区间（如 97,200 - 97,800 / 94500~95200 / 0.42 至 0.45）或单个价格（如 $96,500 / 93800 / 0.415）
const NUM_PATTERN = String.raw`\$?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?`;
const PRICE_OR_RANGE_RE = new RegExp(
  `(${NUM_PATTERN})(?:\\s*(?:[-~–—～]|至|到)\\s*(${NUM_PATTERN}))?`,
  'g',
);

const isLikelyDateOrTime = (fullText: string, start: number, end: number, matched: string): boolean => {
  // 排除 2026-12-03 / 2026/12/03 / 12:30 等日期时间片段
  const before = fullText.slice(Math.max(0, start - 5), start);
  const after = fullText.slice(end, Math.min(fullText.length, end + 5));
  if (/^\d{4}-\d{1,2}$/.test(matched) && (/^-\d{1,2}/.test(after) || Number(matched.slice(0, 4)) >= 2020)) {
    return true;
  }
  if (/^\d{1,2}-\d{1,2}$/.test(matched) && (/20\d{2}-$/.test(before) || /^-\d{1,2}/.test(after))) {
    return true;
  }
  if (/:$/.test(before) || /^:\d{2}/.test(after)) return true;
  if (/\/$/.test(before) || /^\/\d/.test(after)) return true;
  return false;
};

/**
 * 从单行 AI 回复文本中提取可交互的价格区间与单个关键价位。
 * 结合当前币种参考价过滤掉指标周期、百分比、时间周期和序号。
 */
export const segmentPricesInText = (
  text: string,
  refPrice?: number | null,
  fullLineForContext?: string,
): PriceTokenSegment[] => {
  const segments: PriceTokenSegment[] = [];
  const ctxSource = fullLineForContext ?? text;
  let lastIndex = 0;

  PRICE_OR_RANGE_RE.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = PRICE_OR_RANGE_RE.exec(text)) !== null) {
    const raw = match[0];
    const start = match.index;
    const end = start + raw.length;
    const rawA = match[1];
    const rawB = match[2];

    const before = text.slice(Math.max(0, start - 14), start);
    const after = text.slice(end, Math.min(text.length, end + 12));

    // 排除列表序号如 "1. "、小数点中间、或明显非价格前后缀
    const isListNumber = !rawB && /^\.\s/.test(after) && start <= 2;
    const prefixBlocked = NON_PRICE_PREFIX_RE.test(before);
    const suffixBlocked = NON_PRICE_SUFFIX_RE.test(after);
    const dateBlocked = isLikelyDateOrTime(text, start, end, raw);

    if (isListNumber || prefixBlocked || suffixBlocked || dateBlocked) {
      // 例如 "EMA80 至 0.0415"：左侧 80 属于 EMA80，回退游标让右侧 0.0415 单独参与匹配
      if (rawB && (prefixBlocked || dateBlocked)) {
        PRICE_OR_RANGE_RE.lastIndex = start + rawA.length;
      }
      continue;
    }

    const numA = parseNum(rawA);
    const numB = rawB ? parseNum(rawB) : null;

    let low = numA;
    let high = numA;
    let valid = false;

    if (numB !== null) {
      low = Math.min(numA, numB);
      high = Math.max(numA, numB);
      // 区间上下限都必须在合理价格范围内，且跨度不超过 2.5 倍
      valid =
        isReasonablePrice(low, refPrice) &&
        isReasonablePrice(high, refPrice) &&
        high / low <= 2.5;
      if (!valid) {
        // 区间不合法时（如左侧不是价格、右侧是价格），回退游标尝试单独匹配右侧数字
        PRICE_OR_RANGE_RE.lastIndex = start + rawA.length;
        continue;
      }
    } else {
      valid = isReasonablePrice(numA, refPrice);
    }

    if (!valid) continue;

    // 优先在当前分句内取上下文判断语义颜色，避免跨逗号误吸前一句的“止损/阻力”
    const linePos = ctxSource.indexOf(raw);
    let nearby = `${before} ${after}`;
    if (linePos >= 0) {
      const winStart = Math.max(0, linePos - 20);
      const winEnd = Math.min(ctxSource.length, linePos + raw.length + 14);
      const leftSlice = ctxSource.slice(winStart, linePos).split(/[，。；;！？!?\n]/).pop() ?? '';
      const rightSlice = ctxSource.slice(linePos + raw.length, winEnd).split(/[，。；;！？!?\n]/)[0] ?? '';
      nearby = `${leftSlice} ${rightSlice}`;
    }
    const { label, color } = inferSemantic(nearby);

    if (start > lastIndex) {
      segments.push({ type: 'text', text: text.slice(lastIndex, start) });
    }

    const id = numB !== null ? `band:${low}-${high}` : `level:${low}`;
    segments.push({
      type: 'price',
      text: raw,
      highlight: {
        id,
        low,
        high,
        label: numB !== null ? `${label} ${raw.replace(/\s+/g, '')}` : `${label} ${raw}`,
        color,
      },
    });
    lastIndex = end;
  }

  if (lastIndex < text.length) {
    segments.push({ type: 'text', text: text.slice(lastIndex) });
  }
  return segments;
};
