import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { Table, Tag, Tooltip, Empty, Select, Input, message } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { DataSection } from '../ui';
import BoxBreakoutChartModal from './BoxBreakoutChartModal';
import styles from './BoxBreakoutPanel.module.scss';
import {
  boxBreakoutAPI,
  BoxBreakoutSignal,
  BoxBreakoutStats,
  BoxSignalStatus,
  BoxSignalResult,
  BOX_STATUS_LABELS,
  BOX_RESULT_LABELS,
} from '../../services/boxBreakoutAPI';

interface BoxBreakoutPanelProps {
  refreshKey: number;
  isSidebarCollapsed?: boolean;
}

const STATUS_COLORS: Record<BoxSignalStatus, string> = {
  waiting: 'gold',
  holding: 'blue',
  closed: 'default',
};

const RESULT_COLORS: Record<BoxSignalResult, string> = {
  missed: 'default',
  stop: 'red',
  tp1_stop: 'orange',
  tp2: 'green',
  timeout: 'default',
  tp1_timeout: 'cyan',
};

const DAYS_OPTIONS = [7, 14, 30, 60, 90].map(d => ({ label: `近 ${d} 天`, value: d }));

const stripUsdt = (s: string) => (s.toUpperCase().endsWith('USDT') ? s.slice(0, -4) : s);

// 接口给的是小数，显示乘 100
const fmtPct = (v: number | null | undefined, withSign = false, digits = 1): string => {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  const p = v * 100;
  const sign = withSign && p > 0 ? '+' : '';
  return `${sign}${p.toFixed(digits)}%`;
};

const fmtTime = (ms: number | null | undefined) => {
  if (!ms) return '—';
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

const fmtDate = (ms: number | null | undefined) => (ms ? fmtTime(ms).slice(0, 5) : '—');

const fmtPrice = (p: number | null | undefined) => {
  if (p === null || p === undefined) return '—';
  return p >= 1 ? p.toFixed(4) : p.toPrecision(4);
};

const fmtQv = (v: number) => (v >= 1e9 ? `${(v / 1e9).toFixed(2)}B` : v >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : `${(v / 1e3).toFixed(0)}K`);

const fmtR = (r: number | null | undefined) => (r === null || r === undefined ? '—' : `${r > 0 ? '+' : ''}${r.toFixed(2)}R`);

const signClass = (v: number | null | undefined) =>
  v == null ? '' : v > 0 ? styles.up : v < 0 ? styles.down : '';

// 状态 / 结果的悬浮说明：成交、TP1、离场
const statusTip = (s: BoxBreakoutSignal) => {
  const lines: string[] = [];
  if (s.fill_time) lines.push(`${fmtTime(s.fill_time)} 成交 ${fmtPrice(s.fill_price)}`);
  else if (s.status === 'waiting') lines.push(`等回踩到 ${fmtPrice(s.entry_high)} 以下`);
  if (s.tp1_time) lines.push(`${fmtTime(s.tp1_time)} 到 TP1`);
  if (s.exit_time) lines.push(`${fmtTime(s.exit_time)} 离场 ${fmtPrice(s.exit_price)}`);
  lines.push(`评估到 ${fmtTime(s.last_time)}`);
  return lines.map(l => <div key={l}>{l}</div>);
};

const BoxBreakoutPanel: React.FC<BoxBreakoutPanelProps> = ({ refreshKey, isSidebarCollapsed = false }) => {
  // ── 筛选 ────────────────────────────────────────────
  const [status, setStatus] = useState<BoxSignalStatus[]>([]);
  const [result, setResult] = useState<BoxSignalResult[]>([]);
  const [days, setDays] = useState(30);
  const [keyword, setKeyword] = useState('');

  // ── 数据 ────────────────────────────────────────────
  const [list, setList] = useState<BoxBreakoutSignal[]>([]);
  const [stats, setStats] = useState<BoxBreakoutStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [chartSignal, setChartSignal] = useState<BoxBreakoutSignal | null>(null);
  // 筛选连续变化时请求可能乱序返回，只认最后一次
  const reqSeq = useRef(0);

  const load = useCallback(async () => {
    const seq = ++reqSeq.current;
    setLoading(true);
    try {
      const [data, st] = await Promise.all([
        boxBreakoutAPI.getSignals({ status, result, days, limit: 1000 }),
        boxBreakoutAPI.getStats(days),
      ]);
      if (seq !== reqSeq.current) return;
      setList(data ?? []);
      setStats(st ?? null);
    } catch (err) {
      if (seq !== reqSeq.current) return;
      message.error(err instanceof Error ? err.message : '加载箱体突破失败');
      setList([]);
    } finally {
      if (seq === reqSeq.current) setLoading(false);
    }
  }, [status, result, days]);

  useEffect(() => { load(); }, [load, refreshKey]);

  const filtered = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    return kw ? list.filter(s => s.symbol.toLowerCase().includes(kw)) : list;
  }, [list, keyword]);

  const columns: ColumnsType<BoxBreakoutSignal> = [
    {
      title: '币种',
      dataIndex: 'symbol',
      key: 'symbol',
      width: 140,
      fixed: 'left',
      render: (s: string, row) => (
        <div>
          <a className={styles.symbol} onClick={() => setChartSignal(row)}>{stripUsdt(s)}</a>
          {row.tags?.length > 0 && (
            <div className={styles.tags}>
              {row.tags.map(t => <Tag key={t} color="purple" className={styles.tag}>{t}</Tag>)}
            </div>
          )}
        </div>
      ),
    },
    {
      title: '触发时间',
      dataIndex: 'signal_time',
      key: 'signal_time',
      width: 104,
      sorter: (a, b) => a.signal_time - b.signal_time,
      render: (v: number, row) => (
        <Tooltip title={row.notified_at ? `${fmtTime(row.notified_at)} 已推送` : '未推送'}>
          <span className={styles.muted}>{fmtTime(v)}</span>
        </Tooltip>
      ),
    },
    {
      title: '状态',
      key: 'status',
      width: 104,
      align: 'center',
      render: (_, row) => (
        <Tooltip title={statusTip(row)}>
          {row.status === 'closed' && row.result
            ? <Tag color={RESULT_COLORS[row.result]}>{BOX_RESULT_LABELS[row.result] ?? row.result}</Tag>
            : <Tag color={STATUS_COLORS[row.status]}>{BOX_STATUS_LABELS[row.status] ?? row.status}</Tag>}
        </Tooltip>
      ),
    },
    {
      title: 'R',
      dataIndex: 'r_multiple',
      key: 'r_multiple',
      width: 76,
      align: 'right',
      sorter: (a, b) => (a.r_multiple ?? -99) - (b.r_multiple ?? -99),
      render: (v: number | null) => <span className={signClass(v)}>{fmtR(v)}</span>,
    },
    {
      title: '突破',
      dataIndex: 'breakout_pct',
      key: 'breakout_pct',
      width: 84,
      align: 'right',
      sorter: (a, b) => a.breakout_pct - b.breakout_pct,
      render: (v: number, row) => (
        <Tooltip title={`触发收盘 ${fmtPrice(row.price)}，箱顶 ${fmtPrice(row.box_top)}`}>
          <span className={signClass(v)}>{fmtPct(v, true)}</span>
        </Tooltip>
      ),
    },
    {
      title: '箱体',
      dataIndex: 'box_days',
      key: 'box_days',
      width: 112,
      align: 'right',
      sorter: (a, b) => a.box_days - b.box_days,
      render: (v: number, row) => (
        <Tooltip title={`${fmtDate(row.box_start_time)} 起，区间 ${fmtPrice(row.box_bottom)} ~ ${fmtPrice(row.box_top)}`}>
          <span>{v}天</span>
          <span className={styles.muted}> · 宽{fmtPct(row.box_width, false, 0)}</span>
        </Tooltip>
      ),
    },
    {
      title: '量比',
      dataIndex: 'vol_ratio',
      key: 'vol_ratio',
      width: 80,
      align: 'right',
      sorter: (a, b) => a.vol_ratio - b.vol_ratio,
      render: (v: number, row) => (
        <Tooltip title={`24h 额 ${fmtQv(row.rolling_qv_24h)} ÷ 前7日均 ${fmtQv(row.avg_daily_qv)}`}>
          <span className={v >= 30 ? styles.hot : ''}>{v.toFixed(1)}x</span>
        </Tooltip>
      ),
    },
    {
      title: '上方空间',
      dataIndex: 'upside_pct',
      key: 'upside_pct',
      width: 92,
      align: 'right',
      sorter: (a, b) => (a.upside_pct ?? Infinity) - (b.upside_pct ?? Infinity),
      render: (v: number | null, row) => (
        <Tooltip title={row.resistance != null ? `90 日前高 ${fmtPrice(row.resistance)}` : '无高于箱顶的前高'}>
          <span>{v == null ? '无前高' : fmtPct(v, true, 0)}</span>
        </Tooltip>
      ),
    },
    {
      title: '前30日',
      dataIndex: 'trend30',
      key: 'trend30',
      width: 84,
      align: 'right',
      sorter: (a, b) => (a.trend30 ?? 0) - (b.trend30 ?? 0),
      render: (v: number | null) => <span className={signClass(v)}>{fmtPct(v, true, 0)}</span>,
    },
    {
      title: '参考入场',
      key: 'entry',
      width: 150,
      align: 'right',
      render: (_, row) => <span className={styles.mono}>{fmtPrice(row.entry_low)} ~ {fmtPrice(row.entry_high)}</span>,
    },
    {
      title: '止损 / TP1 / TP2',
      key: 'levels',
      width: 196,
      align: 'right',
      render: (_, row) => (
        <span className={styles.mono}>
          <span className={styles.down}>{fmtPrice(row.stop_price)}</span>
          {' / '}
          <span className={styles.up}>{fmtPrice(row.tp1)}</span>
          {' / '}
          <span className={styles.up}>{fmtPrice(row.tp2)}</span>
        </span>
      ),
    },
    {
      title: '最新',
      dataIndex: 'change_since_signal',
      key: 'change_since_signal',
      width: 84,
      align: 'right',
      sorter: (a, b) => a.change_since_signal - b.change_since_signal,
      render: (v: number, row) => (
        <Tooltip title={`最新价 ${fmtPrice(row.last_price)}（相对触发价）`}>
          <span className={signClass(v)}>{fmtPct(v, true)}</span>
        </Tooltip>
      ),
    },
    {
      title: '最大涨 / 回撤',
      key: 'extreme',
      width: 132,
      align: 'right',
      sorter: (a, b) => a.max_gain_pct - b.max_gain_pct,
      render: (_, row) => (
        <Tooltip title={`信号后最高 ${fmtPrice(row.max_high)}，最低 ${fmtPrice(row.min_low)}`}>
          <span className={styles.up}>{fmtPct(row.max_gain_pct, true)}</span>
          {' / '}
          <span className={styles.down}>{fmtPct(row.max_drawdown_pct, true)}</span>
        </Tooltip>
      ),
    },
  ];

  const statItems: { label: string; value: React.ReactNode; tip?: string }[] = stats ? [
    { label: '信号', value: stats.total },
    { label: '等回踩', value: stats.waiting },
    { label: '持仓中', value: stats.holding },
    { label: '已结束', value: stats.closed },
    { label: '回踩成交率', value: fmtPct(stats.fill_rate, false, 0), tip: '已结束信号中回踩成交的比例' },
    { label: '胜率', value: fmtPct(stats.win_rate, false, 0), tip: '只统计已成交的' },
    { label: '平均R', value: <span className={signClass(stats.avg_r)}>{fmtR(stats.avg_r)}</span>, tip: '只统计已成交的，1R = 成交价 − 止损价' },
  ] : [];
  const byResult = stats
    ? (Object.keys(BOX_RESULT_LABELS) as BoxSignalResult[]).filter(k => stats.by_result?.[k])
    : [];

  return (
    <>
    <DataSection
      title="箱体突破"
      subtitle={keyword.trim() ? `${filtered.length} / ${list.length} 个` : `${list.length} 个`}
      compact
      headerActions={
        <div className={styles.filters}>
          <Input.Search
            value={keyword}
            onChange={e => setKeyword(e.target.value)}
            placeholder="搜索币种"
            allowClear
            size="small"
            style={{ width: 140 }}
          />
          <Select
            mode="multiple"
            size="small"
            value={status}
            onChange={v => setStatus(v)}
            options={(Object.keys(BOX_STATUS_LABELS) as BoxSignalStatus[]).map(k => ({ label: BOX_STATUS_LABELS[k], value: k }))}
            placeholder="全部状态"
            style={{ minWidth: 150 }}
          />
          <Select
            mode="multiple"
            size="small"
            value={result}
            onChange={v => setResult(v)}
            options={(Object.keys(BOX_RESULT_LABELS) as BoxSignalResult[]).map(k => ({ label: BOX_RESULT_LABELS[k], value: k }))}
            placeholder="全部结果"
            style={{ minWidth: 150 }}
          />
          <Select size="small" value={days} onChange={setDays} options={DAYS_OPTIONS} style={{ width: 96 }} />
        </div>
      }
    >
      {stats && (
        <div className={styles.stats}>
          {statItems.map(it => (
            <Tooltip key={it.label} title={it.tip}>
              <div className={styles.statItem}>
                <span className={styles.statLabel}>{it.label}</span>
                <span className={styles.statValue}>{it.value}</span>
              </div>
            </Tooltip>
          ))}
          {byResult.length > 0 && (
            <div className={styles.byResult}>
              {byResult.map(k => (
                <Tag key={k} color={RESULT_COLORS[k]}>{BOX_RESULT_LABELS[k]} {stats.by_result[k]}</Tag>
              ))}
            </div>
          )}
        </div>
      )}

      <Table
        rowKey="id"
        columns={columns}
        dataSource={filtered}
        loading={loading}
        size="small"
        onRow={row => ({ onDoubleClick: () => setChartSignal(row) })}
        pagination={{ pageSize: 30, showSizeChanger: false, showTotal: t => `共 ${t} 个` }}
        scroll={{ x: 1538 }}
        locale={{ emptyText: <Empty description={keyword.trim() ? `未匹配到「${keyword.trim()}」` : '当前条件下无信号'} /> }}
      />
    </DataSection>

    {chartSignal && (
      <BoxBreakoutChartModal
        signal={chartSignal}
        onClose={() => setChartSignal(null)}
        isDark={document.documentElement.classList.contains('dark')}
        sidebarCollapsed={isSidebarCollapsed}
      />
    )}
    </>
  );
};

export default BoxBreakoutPanel;
