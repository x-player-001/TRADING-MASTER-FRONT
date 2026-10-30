import { apiGet } from './apiClient';

// ===== 箱体突破信号 /api/box-breakout =====
// 时间全是毫秒（UTC）；百分比 / 比率字段是小数（0.2 = 20%），显示时乘 100。

export type BoxSignalStatus = 'waiting' | 'holding' | 'closed';
export type BoxSignalResult = 'missed' | 'stop' | 'tp1_stop' | 'tp2' | 'timeout' | 'tp1_timeout';

export const BOX_STATUS_LABELS: Record<BoxSignalStatus, string> = {
  waiting: '等回踩',
  holding: '持仓中',
  closed: '已结束',
};

export const BOX_RESULT_LABELS: Record<BoxSignalResult, string> = {
  missed: '未回踩',
  stop: '止损',
  tp1_stop: 'TP1后止损',
  tp2: 'TP2',
  timeout: '超时',
  tp1_timeout: 'TP1后超时',
};

export interface BoxBreakoutSignal {
  id: number;
  symbol: string;
  signal_time: number;            // 触发 15m 的收盘时间
  price: number;                  // 触发收盘价
  breakout_pct: number;           // price ÷ 箱顶 − 1
  box_top: number;
  box_bottom: number;
  box_days: number;
  box_start_time: number;
  box_width: number;              // 箱宽（最高 ÷ 最低 − 1）
  vol_ratio: number;              // 滚动 24h 成交额 ÷ 前 7 日日均
  rolling_qv_24h: number;
  avg_daily_qv: number;
  resistance: number | null;      // 90 日前高（高于箱顶才有）
  upside_pct: number | null;
  trend30: number | null;
  entry_low: number;
  entry_high: number;
  stop_price: number;
  tp1: number;
  tp2: number;
  tags: string[];                 // 共振标签：龙头榜24h / 龙头榜4h / 观察列表 15m/1h
  status: BoxSignalStatus;
  result: BoxSignalResult | null;
  fill_price: number | null;
  fill_time: number | null;
  tp1_time: number | null;
  exit_price: number | null;
  exit_time: number | null;
  r_multiple: number | null;
  max_high: number;
  min_low: number;
  last_price: number;
  last_time: number;
  notified_at: number | null;
  // 接口附加（相对触发价）
  change_since_signal: number;
  max_gain_pct: number;
  max_drawdown_pct: number;
}

export interface BoxBreakoutStats {
  total: number;
  waiting: number;
  holding: number;
  closed: number;
  by_result: Partial<Record<BoxSignalResult, number>>;
  fill_rate: number | null;       // 已结束中回踩成交的比例
  win_rate: number | null;        // 只统计成交的
  avg_r: number | null;
}

export interface BoxBreakoutQuery {
  status?: BoxSignalStatus[];
  result?: BoxSignalResult[];
  symbol?: string;
  days?: number;
  limit?: number;
}

class BoxBreakoutAPIService {
  private baseUrl = '/api/box-breakout';

  /** 信号列表，按触发时间倒序（apiClient 已解包，直接是数组） */
  async getSignals(q: BoxBreakoutQuery = {}): Promise<BoxBreakoutSignal[]> {
    const params: Record<string, unknown> = { ...q };
    if (q.status?.length) params.status = q.status.join(',');
    else delete params.status;
    if (q.result?.length) params.result = q.result.join(',');
    else delete params.result;
    return apiGet<BoxBreakoutSignal[]>(`${this.baseUrl}/signals`, { params });
  }

  async getStats(days?: number): Promise<BoxBreakoutStats> {
    return apiGet<BoxBreakoutStats>(`${this.baseUrl}/stats`, { params: { days } });
  }
}

export const boxBreakoutAPI = new BoxBreakoutAPIService();
