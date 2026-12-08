import { useState, useSyncExternalStore } from 'react';
import { Button, Select, Space, Table, Tabs, Tag } from 'antd';
import { QueryClient, QueryClientProvider, useIsFetching, useQuery, useQueryClient } from '@tanstack/react-query';
import PageHeader from '../components/ui/PageHeader';
import DataSection from '../components/ui/DataSection';
import GeminiPaperOverview from '../components/gemini/GeminiPaperOverview';
import GeminiReviewDetail from '../components/gemini/GeminiReviewDetail';
import { NoData, QueryView, ReviewLink } from '../components/gemini/GeminiPaperView';
import { count, time, wakeReason } from '../components/gemini/geminiFormat';
import { fmtPrice } from '../components/paper/paperFormat';
import { fmtQty } from '../components/replay/format';
import { actions, eventTypes, geminiPaperAPI, reviewStatuses } from '../services/geminiPaperAPI';
import type { AccountEvent, EventType, Review, ReviewFilters } from '../services/geminiPaperAPI';
import styles from './GeminiPaper.module.scss';
import paperStyles from '../components/paper/Paper.module.scss';

const options = (labels: Record<string, string>) => Object.entries(labels).map(([value, label]) => ({ value, label }));

function useCursor() {
  const [history, setHistory] = useState<number[]>([]);
  return {
    before: history.at(-1), page: history.length + 1, reset: () => setHistory([]),
    next: (before: number) => setHistory(prev => [...prev, before]),
    previous: () => setHistory(prev => prev.slice(0, -1)),
  };
}

function Pager({ cursor, next }: { cursor: ReturnType<typeof useCursor>; next: number | null }) {
  return <Space className={styles.pager}>
    <Button disabled={cursor.page === 1} onClick={cursor.previous}>上一页</Button>
    <span>第 {cursor.page} 页</span>
    <Button disabled={next == null} onClick={() => next != null && cursor.next(next)}>下一页</Button>
  </Space>;
}

function Reviews() {
  const [filters, setFilters] = useState<ReviewFilters>({});
  const cursor = useCursor();
  const query = useQuery({ queryKey: ['reviews', filters, cursor.before],
    queryFn: ({ signal }) => geminiPaperAPI.reviews(filters, cursor.before, signal) });
  function filter(patch: ReviewFilters) {
    cursor.reset();
    setFilters(prev => ({ ...prev, ...patch }));
  }
  return <>
    <Space wrap className={styles.filters}>
      <Select aria-label="调用状态" placeholder="全部状态" allowClear value={filters.status}
        options={options(reviewStatuses)} onChange={status => filter({ status })} />
      <Select aria-label="交易动作" placeholder="全部交易动作" allowClear value={filters.action}
        options={options(actions)} onChange={action => filter({ action })} />
    </Space>
    <QueryView query={query}>{data => <>
      <Table<Review> rowKey="id" size="small" pagination={false} scroll={{ x: 780 }} dataSource={data.items}
        locale={{ emptyText: <NoData>暂无符合条件的调用记录</NoData> }} columns={[
          { title: '看盘时间', render: (_, record) => <ReviewLink id={record.id}>{time(record.at)}</ReviewLink> },
          { title: '状态', render: (_, record) => <Tag color={{ reserved: 'processing', failed: 'red', accepted: 'green' }[record.status]}>{reviewStatuses[record.status]}</Tag> },
          { title: '唤醒原因', render: (_, record) => wakeReason(record) },
          { title: '交易动作', render: (_, record) => record.decision ? actions[record.decision.action] : '—' },
          { title: '模型', dataIndex: 'model' },
          { title: '总 tokens', align: 'right', render: (_, record) => count(record.usage?.totalTokenCount) },
          { title: '详情', render: (_, record) => <ReviewLink id={record.id}>查看</ReviewLink> },
        ]} />
      <Pager cursor={cursor} next={data.next_before} />
    </>}</QueryView>
  </>;
}

function eventSummary({ details }: AccountEvent) {
  if ('review_id' in details) return <Space>{details.result}<ReviewLink id={details.review_id}>查看决策</ReviewLink></Space>;
  switch (details.type) {
    case 'fill':
      return (details.fill.side === 'buy' ? '买入 ' : '卖出 ') + fmtQty(details.fill.qty) + ' BTC @ ' + fmtPrice(details.fill.price);
    case 'position_opened':
    case 'position_closed':
      return (details.position.direction === 'long' ? '多仓' : '空头仓位') + ' · ' + (details.type === 'position_opened'
        ? '开仓均价 ' + fmtPrice(details.position.avg_entry_price) : '平仓均价 ' + fmtPrice(details.position.avg_exit_price));
    case 'order_cancelled':
    case 'order_rejected':
      return details.reason;
    case 'gap':
      return time(details.from_time) + ' 至 ' + time(details.to_time);
  }
}

function Events() {
  const [event, setEvent] = useState<EventType>();
  const cursor = useCursor();
  const query = useQuery({ queryKey: ['events', event, cursor.before],
    queryFn: ({ signal }) => geminiPaperAPI.events(event, cursor.before, signal) });
  return <>
    <Select className={styles.filters} aria-label="事件类型" placeholder="全部事件" allowClear value={event}
      options={options(eventTypes)} onChange={value => { cursor.reset(); setEvent(value); }} />
    <QueryView query={query}>{data => <>
      <Table<AccountEvent> rowKey="seq" size="small" pagination={false} scroll={{ x: 640 }} dataSource={data.items}
        locale={{ emptyText: <NoData>暂无交易事件</NoData> }}
        expandable={{ expandedRowRender: row => <pre className={styles.raw}>{JSON.stringify(row.details, null, 2)}</pre> }}
        columns={[
          { title: '时间', dataIndex: 'at', render: time },
          { title: '币种', dataIndex: 'symbol' },
          { title: '事件', render: (_, row) => eventTypes[row.event] ?? row.event },
          { title: '执行结果', render: (_, row) => eventSummary(row) },
        ]} />
      <Pager cursor={cursor} next={data.next_before} />
    </>}</QueryView>
  </>;
}

function subscribeHash(onChange: () => void) {
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
}
function selectedReview() {
  return new URLSearchParams(window.location.hash.split('?')[1]).get('review');
}

function Dashboard() {
  const id = useSyncExternalStore(subscribeHash, selectedReview);
  const client = useQueryClient();
  const fetching = useIsFetching();
  return <div className={`${paperStyles.page} ${styles.page}`}>
    <PageHeader icon="✨" title="Gemini 模拟盘" subtitle="BTCUSDT 永续合约 · 15 分钟看盘 · 4 小时趋势 · 香港时间">
      <Button className={styles.refresh} loading={fetching > 0} onClick={() => client.invalidateQueries()}>刷新</Button>
    </PageHeader>
    <GeminiPaperOverview />
    <DataSection compact><Tabs destroyOnHidden items={[
      { key: 'reviews', label: '模型调用记录', children: <Reviews /> },
      { key: 'events', label: '交易事件', children: <Events /> },
    ]} /></DataSection>
    {id && <GeminiReviewDetail key={id} id={id} onClose={() => window.location.replace('#gemini-paper')} />}
  </div>;
}

export default function GeminiPaper() {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }));
  return <QueryClientProvider client={client}><Dashboard /></QueryClientProvider>;
}
