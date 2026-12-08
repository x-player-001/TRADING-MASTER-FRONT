import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Card, Collapse, Empty, Input, Select, Space, Spin, Table, Tabs, Tag } from 'antd';
import { Bar, BarChart, CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import PageHeader from '../components/ui/PageHeader';
import { factorResearchAPI as api, ResearchAPIError } from '../services/factorResearchAPI';
import type { Catalog, Dataset, FactorRow, Run } from '../services/factorResearchAPI';
import styles from './FactorResearch.module.scss';

const num = (value: unknown, digits = 4) => typeof value === 'number' && Number.isFinite(value) ? value.toFixed(digits) : '—';
const pct = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? `${(value * 100).toFixed(3)}%` : '—';
const date = (day?: string) => day?.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3') || '—';
const utc = (value: number) => new Date(value).toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
const json = (value: unknown) => <pre className={styles.json}>{JSON.stringify(value, null, 2)}</pre>;

function useResource<T>(key: string, load: (signal: AbortSignal) => Promise<T>, enabled = true) {
  const loader = useRef(load);
  loader.current = load;
  const [version, setVersion] = useState(0);
  const [state, setState] = useState<{ key: string; data?: T; error?: unknown; loading: boolean }>({ key, loading: enabled });
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    setState({ key, loading: true });
    loader.current(controller.signal).then(data => {
      if (!controller.signal.aborted) setState({ key, data, loading: false });
    }).catch(error => {
      if (!controller.signal.aborted) setState({ key, error, loading: false });
    });
    return () => controller.abort();
  }, [key, enabled, version]);
  const current = enabled && state.key === key ? state : { loading: enabled, data: undefined, error: undefined };
  return { ...current, retry: () => setVersion(v => v + 1) };
}
function RequestState({ resource }: { resource: { loading: boolean; error?: unknown; retry: () => void } }) {
  if (resource.loading) return <div className={styles.loading}><Spin /> <span>正在读取研究数据…</span></div>;
  if (!resource.error) return null;
  const error = resource.error;
  const status = error instanceof ResearchAPIError ? error.status : undefined;
  const labels: Record<number, string> = { 400: '参数错误', 404: '无可用数据／尚未计算', 409: '数据集尚未发布', 413: '请求对应文件过大', 429: '同时读取截面过多', 503: '读取超时', 500: '读取研究文件失败' };
  return <Alert type={status === 404 ? 'info' : 'error'} showIcon message={`${status ? `HTTP ${status} · ${labels[status] || '请求失败'}` : '网络请求失败'}`} description={error instanceof Error ? error.message : String(error)} action={<Button onClick={resource.retry}>重试</Button>} />;
}
function ICChart({ data }: { data: { day: string; mean_ic: number | null; n: number }[] }) {
  if (!data.length) return <Empty description="暂无每日 IC 数据" />;
  const points = data.flatMap((point, index) => {
    const previous = data[index - 1];
    const nextDay = previous ? Date.parse(date(previous.day) + 'T00:00:00Z') + 86400000 : NaN;
    return nextDay < Date.parse(date(point.day) + 'T00:00:00Z')
      ? [{ day: new Date(nextDay).toISOString().slice(0, 10).replaceAll('-', ''), mean_ic: null, n: 0 }, point] : [point];
  });
  return <div className={styles.chart}><ResponsiveContainer width="100%" height="100%"><LineChart data={points}>
    <CartesianGrid strokeDasharray="3 3" opacity={0.2} /><XAxis dataKey="day" tickFormatter={date} minTickGap={35} /><YAxis width={65} tickFormatter={v => num(v, 2)} />
    <Tooltip labelFormatter={v => `${date(String(v))}（北京时间）`} /><ReferenceLine y={0} stroke="#94a3b8" />
    <Line dataKey="mean_ic" name="每日平均 IC" stroke="#6366f1" dot={false} connectNulls={false} />
  </LineChart></ResponsiveContainer></div>;
}

function FactorDetails({ run, factor, horizon }: { run: string; factor: string; horizon: number }) {
  const detail = useResource(`detail:${run}:${factor}:${horizon}`, signal => api.factor(run, factor, horizon, signal));
  const daily = useResource(`daily:${run}:${factor}:${horizon}`, signal => api.daily(run, factor, horizon, signal));
  const [inputTime, setInputTime] = useState('');
  const [time, setTime] = useState<number>();
  const [offset, setOffset] = useState(0);
  const [validation, setValidation] = useState('');
  const snapshot = useResource(`snapshot:${run}:${factor}:${time}:${offset}`, signal => api.snapshot(run, factor, time!, offset, signal), time !== undefined);
  const stats = detail.data?.stats;
  return <div className={styles.stack}>
    <Card title={<Space>{factor}<Tag color="blue">{horizon * 5} 分钟</Tag></Space>}>
      <RequestState resource={detail} />
      {detail.data && <>
        <div className={styles.metrics}>
          <div><span>平均 IC</span><strong>{num(stats?.mean_ic)}</strong></div>
          <div><span>IC 波动</span><strong>{num(stats?.ic_std)}</strong></div>
          <div><span>正 IC 比例</span><strong>{pct(stats?.ic_positive_fraction)}</strong></div>
          <div><span>组间差（4 − 0）</span><strong>{pct(stats?.spread_mean)}</strong></div>
        </div>
        <p className={styles.note}>日均 IC 的近似 95% 区间：{stats?.daily_ci95_approx?.map(v => num(v)).join(' ～ ') || '—'}；基于独立日假设，未校正多重检验。</p>
        <div className={styles.chart}><ResponsiveContainer width="100%" height="100%"><BarChart data={Array.from({ length: 5 }, (_, group) => ({ group: `组 ${group}`, value: stats?.group_mean?.[group] ?? null }))}>
          <CartesianGrid strokeDasharray="3 3" opacity={0.2} /><XAxis dataKey="group" /><YAxis width={85} tickFormatter={pct} /><Tooltip formatter={v => pct(v)} /><ReferenceLine y={0} stroke="#94a3b8" /><Bar dataKey="value" name="平均收益" fill="#6366f1" />
        </BarChart></ResponsiveContainer></div>
        <p className={styles.note}>组 0 → 4 按因子值从小到大排列，组号在信号时冻结。收益从下一根 K 线开盘计算。</p>
        <Table size="small" rowKey="month" pagination={false} scroll={{ x: 650 }} dataSource={detail.data.months} columns={[
          { title: '月份', dataIndex: 'month' }, { title: '截面数', dataIndex: 'n' }, { title: '平均 IC', dataIndex: 'mean_ic', render: v => num(v) },
          { title: 'IC 波动', dataIndex: 'ic_std', render: v => num(v) }, { title: '正 IC 比例', dataIndex: 'ic_positive_fraction', render: pct }, { title: '组间差', dataIndex: 'spread_mean', render: pct },
        ]} />
        <Collapse className={styles.section} items={[
          { key: 'coverage', label: '分层标签覆盖率', children: <Table size="small" pagination={false} rowKey="group" dataSource={Array.from({ length: 5 }, (_, group) => ({ group, coverage: stats?.group_coverage?.[group] }))} columns={[{ title: '组号', dataIndex: 'group' }, { title: '覆盖率', dataIndex: 'coverage', render: pct }]} /> },
          { key: 'contribution', label: '绝对贡献最大的 20 个币种', children: <Table rowKey="symbol" size="small" pagination={false} dataSource={detail.data.contributions} columns={[{ title: '币种', dataIndex: 'symbol' }, { title: '组间差贡献（接口原值）', dataIndex: 'value', render: v => num(v, 8) }]} /> },
          { key: 'conventions', label: '统计约定', children: json(detail.data.conventions) },
        ]} />
      </>}
    </Card>
    <Card title="每日 IC · 北京时间"><RequestState resource={daily} />{daily.data && <><ICChart data={daily.data} /><Table rowKey="day" size="small" dataSource={daily.data} pagination={{ pageSize: 7 }} columns={[{ title: '日期（北京时间）', dataIndex: 'day', render: date }, { title: '平均 IC', dataIndex: 'mean_ic', render: v => num(v) }, { title: '截面数', dataIndex: 'n' }]} /></>}</Card>
    <Card title="历史截面">
      <form className={styles.filters} onSubmit={event => {
        event.preventDefault();
        const value = Date.parse(inputTime + 'Z');
        if (!Number.isFinite(value) || value % 300000 !== 0) { setValidation('请选择有效的 5 分钟 K 线开盘时间（UTC）'); return; }
        setValidation(''); setOffset(0); setTime(value); if (value === time) snapshot.retry();
      }}>
        <label>K 线开盘时间（UTC）<input aria-label="历史截面 UTC 时间" type="datetime-local" required step={300} value={inputTime} onChange={e => setInputTime(e.target.value)} /></label>
        <Button htmlType="submit" type="primary" loading={snapshot.loading}>查看截面</Button>
      </form>
      {validation && <Alert type="warning" message={validation} />}
      <RequestState resource={snapshot} />
      {snapshot.data && <><p className={styles.note}>开盘：{utc(snapshot.data.signal_time)} · 信号可知：{utc(snapshot.data.known_at)}。此截面不含未来收益。</p>
        <Table rowKey="symbol" size="small" dataSource={snapshot.data.items} pagination={{ current: offset / 100 + 1, pageSize: 100, total: snapshot.data.total, showSizeChanger: false, onChange: page => setOffset((page - 1) * 100) }} columns={[{ title: '币种', dataIndex: 'symbol' }, { title: '因子值', dataIndex: 'value', render: v => num(v, 8) }, { title: '冻结组号', dataIndex: 'group', render: v => v ?? '—' }]} /></>}
    </Card>
  </div>;
}

function ResearchPanel({ runs, catalog }: { runs: Run[]; catalog?: Catalog }) {
  const [runId, setRunId] = useState(runs.find(r => r.state === 'complete')?.id || runs[0]?.id || '');
  const [horizon, setHorizon] = useState(12);
  const [selected, setSelected] = useState('');
  const [search, setSearch] = useState('');
  const run = runs.find(r => r.id === runId);
  const factors = useResource(`factors:${runId}:${horizon}`, signal => api.factors(runId, horizon, signal), !!runId);
  const metadata = useResource(`run:${runId}`, signal => api.run(runId, signal), !!runId);
  const factor = factors.data?.some(row => row.factor === selected) ? selected : factors.data?.[0]?.factor;
  const columns = [
    { title: '因子', dataIndex: 'factor', fixed: 'left' as const, width: 240, render: (value: string) => <Button type="link" onClick={() => setSelected(value)}>{value}</Button> },
    { title: '截面数', dataIndex: 'n' },
    { title: '平均 IC', dataIndex: 'mean_ic', render: (v: unknown) => num(v), sorter: (a: FactorRow, b: FactorRow) => (a.mean_ic ?? -Infinity) - (b.mean_ic ?? -Infinity) },
    { title: 'IC 波动', dataIndex: 'ic_std', render: (v: unknown) => num(v) },
    { title: '正 IC 比例', dataIndex: 'ic_positive_fraction', render: pct },
    ...Array.from({ length: 5 }, (_, i) => ({ title: `组 ${i} 收益`, key: `g${i}`, render: (_: unknown, row: FactorRow) => pct(row.group_mean?.[i]) })),
    { title: '组间差 4−0', dataIndex: 'spread_mean', render: pct, sorter: (a: FactorRow, b: FactorRow) => (a.spread_mean ?? -Infinity) - (b.spread_mean ?? -Infinity) },
  ];
  if (!runs.length) return <Empty description="暂无已发布研究批次，请先在后端生成并部署研究产物" />;
  return <div className={styles.stack}>
    <Card>
      <div className={styles.filters}>
        <label>研究批次<Select value={runId} onChange={value => { setRunId(value); setSelected(''); }} options={runs.map(r => ({ value: r.id, label: `${r.id}${r.state === 'complete' ? '' : '（进行中）'}` }))} /></label>
        <label>预测周期<Select value={horizon} onChange={setHorizon} options={[{ value: 3, label: '3 根 · 15 分钟' }, { value: 12, label: '12 根 · 1 小时' }, { value: 48, label: '48 根 · 4 小时' }]} /></label>
        <Button onClick={() => { factors.retry(); metadata.retry(); }}>刷新</Button>
      </div>
      <p className={styles.note}>信号区间：{date(run?.from)} ～ {date(run?.to)}（北京时间） · {run?.factor_version} · <Tag>{run?.state === 'complete' ? '已完成' : '进行中'}</Tag></p>
      <Collapse items={[{ key: 'protocol', label: '研究协议与数据质量', children: <><RequestState resource={metadata} />{metadata.data && <>{json(metadata.data.protocol)}{json({ quality: metadata.data.summary.quality, conventions: metadata.data.summary.conventions })}</>}</> }]} />
    </Card>
    <Card title="因子对比" extra={<Input aria-label="搜索因子" placeholder="搜索因子名称" value={search} onChange={e => setSearch(e.target.value)} allowClear />}>
      <RequestState resource={factors} />
      {factors.data && <Table<FactorRow> rowKey="factor" size="small" columns={columns} dataSource={factors.data.filter(row => row.factor.toLowerCase().includes(search.toLowerCase()))} pagination={false} scroll={{ x: 1350 }} rowClassName={row => row.factor === factor ? styles.selected : ''} />}
    </Card>
    {factor && <>
      <div className={styles.filters}><label>查看因子<Select showSearch value={factor} onChange={setSelected} options={factors.data?.map(row => ({ value: row.factor, label: row.factor }))} /></label></div>
      {catalog?.factors.find(f => f.id === factor) && <Alert type="info" message={catalog.factors.find(f => f.id === factor)?.formula} />}
      <FactorDetails key={`${runId}:${factor}:${horizon}`} run={runId} factor={factor} horizon={horizon} />
    </>}
  </div>;
}

const fields = [{ value: 'oi', label: '未平仓数量 OI' }, { value: 'oi_value', label: '名义持仓价值' }, { value: 'top_account_ratio', label: '大户账户多空比' }, { value: 'top_position_ratio', label: '大户持仓多空比' }, { value: 'global_account_ratio', label: '全体账户多空比' }, { value: 'taker_ratio', label: '主动买卖成交量比' }];
function DatasetDetail({ dataset }: { dataset: string }) {
  const manifest = useResource(`manifest:${dataset}`, signal => api.manifest(dataset, signal));
  const quality = useResource(`quality:${dataset}`, signal => api.quality(dataset, signal));
  const [symbol, setSymbol] = useState('BTCUSDT');
  const [kind, setKind] = useState('metrics');
  const [period, setPeriod] = useState('');
  const [offset, setOffset] = useState(0);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [field, setField] = useState('oi');
  const [validation, setValidation] = useState('');
  const [range, setRange] = useState<{ from: number; to: number }>();
  const coverage = useResource(`coverage:${dataset}:${symbol}:${kind}:${period}:${offset}`, signal => api.coverage(dataset, symbol, kind, period, offset, signal));
  const series = useResource(`series:${dataset}:${symbol}:${kind}:${range?.from}:${range?.to}`, signal => api.series(dataset, symbol, kind, range!.from, range!.to, signal), !!range && !!symbol);
  const observations = series.data?.map(point => ({ ...point, value: kind === 'funding' ? point.rate ?? null : point.values?.[field] ?? null }));
  const chartData = observations?.flatMap((point, index) => {
    const previous = observations[index - 1];
    // The artifact omits missing source rows; insert a null to avoid bridging those gaps.
    return kind === 'metrics' && previous && point.source_time - previous.source_time > 300000
      ? [{ source_time: previous.source_time + 300000, available_at: previous.source_time + 600000, value: null }, point] : [point];
  });
  return <div className={styles.stack}>
    <Card title="数据集质量与发布信息">
      <RequestState resource={manifest} />
      {manifest.data && <><p className={styles.note}>覆盖 {date(manifest.data.from)} ～ {date(manifest.data.to)}（UTC） · {manifest.data.symbols.length} 个币种</p><Collapse items={[{ key: 'manifest', label: '来源、哈希、发布时间假设与缺失策略', children: json(manifest.data) }]} /></>}
      <RequestState resource={quality} />
      {quality.data && <Table size="small" className={styles.section} rowKey={row => `${row.kind}:${row.month}`} scroll={{ x: 1000 }} dataSource={quality.data.periods} pagination={false} columns={[
        { title: '月份（UTC）', dataIndex: 'month' }, { title: '类型', dataIndex: 'kind' }, { title: '币种数', dataIndex: 'symbols' }, { title: '可用归档', render: (_, row) => `${row.available_archives} / ${row.tasks}` }, { title: '观测数', dataIndex: 'rows' }, { title: '预期点数', dataIndex: 'expected', render: v => v ?? '未知' }, { title: '缺失点数', dataIndex: 'missing', render: v => v ?? '—' }, { title: '覆盖率', dataIndex: 'coverage_ratio', render: pct }, { title: '无效行', dataIndex: 'invalid_rows' },
      ]} />}
      <p className={styles.note}>资金费率预期结算数未知，覆盖率为空；归档缺失不能推断币种当时尚未上线。</p>
    </Card>
    <Card title="逐币覆盖">
      <div className={styles.filters}>
        <label>币种<Select aria-label="数据币种" showSearch value={symbol} onChange={value => { setSymbol(value); setOffset(0); setRange(undefined); }} options={(manifest.data?.symbols || [symbol]).map(value => ({ value, label: value }))} /></label>
        <label>数据类型<Select value={kind} onChange={value => { setKind(value); setOffset(0); setRange(undefined); }} options={[{ value: 'metrics', label: 'OI 与多空比' }, { value: 'funding', label: '已结算资金费率' }]} /></label>
        <label>月份（UTC，可选）<input type="month" value={period} onChange={e => { setPeriod(e.target.value); setOffset(0); }} /></label>
      </div>
      <RequestState resource={coverage} />
      {coverage.data && <Table size="small" rowKey={row => `${row.symbol}:${row.kind}:${row.period}`} scroll={{ x: 950 }} dataSource={coverage.data.items} pagination={{ current: offset / 100 + 1, pageSize: 100, total: coverage.data.total, showSizeChanger: false, onChange: page => setOffset((page - 1) * 100) }} columns={[
        { title: '币种', dataIndex: 'symbol' }, { title: '日期／月份（UTC）', dataIndex: 'period' }, { title: '归档状态', dataIndex: 'status' }, { title: '观测数', dataIndex: 'rows' }, { title: '预期', dataIndex: 'expected', render: v => v ?? '未知' }, { title: '缺失', dataIndex: 'missing', render: v => v ?? '—' }, { title: '无效行', dataIndex: 'invalid' }, { title: '字段非空数', dataIndex: 'nonnull', render: v => <span className={styles.small}>{Object.entries(v || {}).map(([k, n]) => `${k}: ${n}`).join(' · ')}</span> },
      ]} />}
    </Card>
    <Card title="单币历史曲线 · UTC">
      <form className={styles.filters} onSubmit={event => {
        event.preventDefault();
        const start = Date.parse(from + 'Z'), end = Date.parse(to + 'Z');
        if (!Number.isFinite(start) || !Number.isFinite(end) || end < start || end - start > 7 * 86400000) { setValidation('请选择有效的 UTC 起止时间，结束不得早于开始，跨度最长 7 天'); return; }
        setValidation(''); setRange({ from: start, to: end }); if (range?.from === start && range.to === end) series.retry();
      }}>
        <label>开始（UTC）<input aria-label="曲线开始 UTC 时间" type="datetime-local" required value={from} onChange={e => setFrom(e.target.value)} /></label>
        <label>结束（UTC）<input aria-label="曲线结束 UTC 时间" type="datetime-local" required value={to} onChange={e => setTo(e.target.value)} /></label>
        <Button type="primary" htmlType="submit" loading={series.loading}>查询曲线</Button>
        {kind === 'metrics' && <label>指标<Select value={field} onChange={setField} options={fields} /></label>}
      </form>
      {validation && <Alert type="warning" message={validation} />}
      <p className={styles.note}>{kind === 'funding' ? '费率为已结算值，不是下一期预测；结算间隔逐行显示，不假定 8 小时。' : 'OI 原始数量不能跨币种直接比较；缺失值断线，OI／比值最多保留 10 分钟。'} available_at 采用历史发布时间延后 5 分钟的假设，并非真实到达时刻。</p>
      <RequestState resource={series} />
      {!range && <Empty description="选择 UTC 时间范围后查询，最长 7 天" />}
      {chartData && (chartData.length ? <>
        <div className={styles.chart}><ResponsiveContainer width="100%" height="100%"><LineChart data={chartData}>
          <CartesianGrid strokeDasharray="3 3" opacity={0.2} /><XAxis dataKey="source_time" tickFormatter={v => utc(v).slice(5, 16)} minTickGap={45} /><YAxis width={90} tickFormatter={v => kind === 'funding' ? pct(v) : num(v, 2)} /><Tooltip labelFormatter={v => utc(Number(v))} formatter={v => kind === 'funding' ? pct(v) : num(v)} /><Line dataKey="value" name={kind === 'funding' ? '已结算费率' : fields.find(f => f.value === field)?.label} stroke="#6366f1" connectNulls={false} dot={false} />
        </LineChart></ResponsiveContainer></div>
        <Table size="small" rowKey="source_time" scroll={{ x: 750 }} dataSource={observations} pagination={{ pageSize: 20, showSizeChanger: false }} columns={[
          { title: '源时间（UTC）', dataIndex: 'source_time', render: utc }, { title: '假设可用时间（UTC）', dataIndex: 'available_at', render: utc }, { title: '数值', dataIndex: 'value', render: v => kind === 'funding' ? pct(v) : num(v, 6) }, ...(kind === 'funding' ? [{ title: '结算间隔（小时）', dataIndex: 'interval_hours', render: (v: unknown) => num(v, 2) }] : []),
        ]} />
      </> : <Empty description="所选范围没有可用观测" />)}
    </Card>
  </div>;
}
function DataPanel({ datasets }: { datasets: Dataset[] }) {
  const [dataset, setDataset] = useState(datasets[0]?.id || '');
  if (!datasets.length) return <Empty description="暂无已发布数据集，请在后端发布并部署数据产物" />;
  return <div className={styles.stack}><div className={styles.filters}><label>数据集<Select value={dataset} onChange={setDataset} options={datasets.map(d => ({ value: d.id, label: d.id }))} /></label></div><DatasetDetail key={dataset} dataset={dataset} /></div>;
}

export default function FactorResearch() {
  const catalog = useResource('catalog', api.catalog);
  const runs = useResource('runs', api.runs);
  const datasets = useResource('datasets', api.datasets);
  return <div className={styles.page}>
    <PageHeader title="因子研究" subtitle="历史截面研究、衍生品数据覆盖与可复现的因子定义" icon="🔬"><Button onClick={() => { catalog.retry(); runs.retry(); datasets.retry(); }}>刷新目录</Button></PageHeader>
    <Tabs destroyOnHidden items={[
      { key: 'research', label: '因子研究', children: <><RequestState resource={runs} />{runs.data && <ResearchPanel key={runs.data.map(r => r.id).join(',')} runs={runs.data} catalog={catalog.data} />}</> },
      { key: 'data', label: '数据覆盖', children: <><RequestState resource={datasets} />{datasets.data && <DataPanel key={datasets.data.map(d => d.id).join(',')} datasets={datasets.data} />}</> },
      { key: 'catalog', label: `因子目录${catalog.data ? ` · ${catalog.data.factors.length}` : ''}`, children: <Card title="探索性定义"><RequestState resource={catalog} />{catalog.data && <><p className={styles.note}>定义存在不代表已有研究结果或已验证有效；研究页仅查询批次中实际计算的因子。</p><Table rowKey="id" size="small" scroll={{ x: 950 }} pagination={false} dataSource={catalog.data.factors} columns={[{ title: '因子', dataIndex: 'id' }, { title: '来源', dataIndex: 'source' }, { title: '公式', dataIndex: 'formula' }, { title: '版本', dataIndex: 'version' }, { title: '状态', render: () => <Tag>探索性定义</Tag> }]} /><Collapse className={styles.section} items={[{ key: 'timing', label: '延迟约定', children: json({ availability_mode: catalog.data.availability_mode, timing: catalog.data.timing }) }]} /></>}</Card> },
    ]} />
  </div>;
}
