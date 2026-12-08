import apiClient, { apiGet } from './apiClient';
import type { ReplayEvent, ReplayOrder, ReplayPosition } from './kline_replay/replay_types';

export const actions = {
  wait: '观望', limit_long: '限价开多', limit_short: '限价开空', market_long: '市价开多',
  market_short: '市价开空', cancel: '撤单', close: '平仓', tighten_stop: '收紧止损',
};
export const reviewStatuses = { reserved: '等待回复', accepted: '已采纳', failed: '失败' };
export const eventTypes = {
  fill: '成交', order_cancelled: '撤单', order_rejected: '拒单', position_opened: '开仓',
  position_closed: '平仓', action: '执行决策', gap: '行情缺口',
};
export type Action = keyof typeof actions;
export type ReviewStatus = keyof typeof reviewStatuses;
export type EventType = keyof typeof eventTypes;
interface Decision {
  action: Action;
  thesis: string;
  invalidation: string;
  entry?: number;
  stop?: number;
  target?: number;
  valid_minutes?: number;
  wake_above?: number;
  wake_below?: number;
  review_after_minutes?: number;
}
export interface Review {
  id: string;
  at: number;
  kind: 'startup' | 'alarm' | 'fixed' | 'followup';
  wake?: { reasons: ('above' | 'below' | 'deadline')[] };
  status: ReviewStatus;
  decision?: Decision;
  model: string;
  model_version?: string;
  input_mode: 'chart' | 'ohlcv';
  requested_at?: number;
  received_at?: number;
  error?: string;
  usage?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    thoughtsTokenCount?: number;
    totalTokenCount?: number;
  };
}
export interface ReviewDetail extends Review {
  context: unknown;
  system_instruction: { parts: { text: string }[] } | null;
  generation_config: unknown;
  charts: { timeframe: string; url: string }[];
  response: { text?: string; error?: string; finish?: string } | null;
}
export interface Runtime {
  phase: 'running' | 'reviewing' | 'error' | 'offline';
  heartbeat_at: number | null;
  data_lag_ms?: number;
  last_error?: string | null;
  model?: string;
  alarm?: { above?: number; below?: number; deadline: number } | null;
  today_usage?: {
    attempts: number; reported_calls: number; input_tokens: number;
    output_tokens: number; thinking_tokens: number; total_tokens: number;
  };
}
export interface AccountSnapshot {
  account: {
    balance: number;
    equity: number | null;
    unrealized_pnl: number | null;
    position: ReplayPosition | null;
    orders: ReplayOrder[];
    order_expires_at: number | null;
    staged: { review_id: string; decision: Decision; effective_at: number; expires_at: number } | null;
  } | null;
  mark: { at: number; price: number } | null;
}
type ActionEvent = { review_id: string; result: string };
export interface AccountEvent {
  seq: number;
  at: number;
  symbol: string;
  event: EventType;
  details: ReplayEvent | ActionEvent;
}
interface CursorPage<T> { items: T[]; next_before: number | null }
export interface ReviewFilters { status?: ReviewStatus; action?: Action }

const base = '/api/gemini-paper';
export const geminiPaperAPI = {
  status: (signal: AbortSignal) => apiGet<Runtime>(base + '/status', { signal }),
  account: (signal: AbortSignal) => apiGet<AccountSnapshot>(base + '/account', { signal }),
  reviews: (filters: ReviewFilters, before: number | undefined, signal: AbortSignal) =>
    apiGet<CursorPage<Review>>(base + '/reviews', { params: { ...filters, before, limit: 25 }, signal }),
  review: (id: string, signal: AbortSignal) =>
    apiGet<ReviewDetail>(base + '/reviews/' + encodeURIComponent(id), { signal }),
  events: (event: EventType | undefined, before: number | undefined, signal: AbortSignal) =>
    apiGet<CursorPage<AccountEvent>>(base + '/events', { params: { event, before, limit: 25 }, signal }),
  chartUrl: (url: string) => apiClient.getUri({ url }),
};
