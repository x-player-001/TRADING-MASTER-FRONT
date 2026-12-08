import { Alert, Descriptions, Tag } from 'antd';
import DataSection from '../ui/DataSection';
import { useQuery } from '@tanstack/react-query';
import { actions, geminiPaperAPI } from '../../services/geminiPaperAPI';
import type { AccountSnapshot, Runtime } from '../../services/geminiPaperAPI';
import { fmtPrice, fmtU, pnlClass } from '../paper/paperFormat';
import { fmtQty } from '../replay/format';
import { count, time } from './geminiFormat';
import { NoData, QueryView, ReviewLink } from './GeminiPaperView';
import styles from '../../pages/GeminiPaper.module.scss';
import paper from '../paper/Paper.module.scss';

const phase = { running: '运行中', reviewing: '模型看盘中', error: '异常', offline: '离线' };
const phaseColor = { running: 'green', reviewing: 'processing', error: 'red', offline: 'default' };

function RuntimeView({ data }: { data: Runtime }) {
  const usage = data.today_usage;
  return <>
    <div className={styles.summary}><Tag color={phaseColor[data.phase]}>{phase[data.phase]}</Tag>{data.model}</div>
    <Descriptions size="small" column={{ xs: 1, sm: 2 }} items={[
      { key: 'heartbeat', label: '最近心跳', children: time(data.heartbeat_at) },
      { key: 'lag', label: '行情延迟', children: data.data_lag_ms == null ? '—' : count(Math.round(data.data_lag_ms / 1000)) + ' 秒' },
      { key: 'above', label: '上方唤醒价', children: fmtPrice(data.alarm?.above) },
      { key: 'below', label: '下方唤醒价', children: fmtPrice(data.alarm?.below) },
      { key: 'deadline', label: '最晚复看', children: time(data.alarm?.deadline), span: 2 },
    ]} />
    <h3 className={styles.subheading}>今日用量</h3>
    <Descriptions size="small" column={{ xs: 1, sm: 2 }} items={[
      { key: 'attempts', label: '调用次数', children: count(usage?.attempts) },
      { key: 'reported', label: '已报告用量', children: count(usage?.reported_calls) + ' 次' },
      { key: 'input', label: '输入 tokens', children: count(usage?.input_tokens) },
      { key: 'output', label: '输出 tokens', children: count(usage?.output_tokens) },
      { key: 'thinking', label: '思考 tokens', children: count(usage?.thinking_tokens) },
      { key: 'total', label: '总 tokens', children: count(usage?.total_tokens) },
    ]} />
    {data.last_error && <Alert type="warning" showIcon message="最近错误" description={data.last_error} />}
  </>;
}

function AccountView({ data: { account, mark } }: { data: AccountSnapshot }) {
  if (!account) return <NoData>模拟账户尚未初始化</NoData>;
  const { position, orders, staged } = account;
  return <>
    <div className={styles.metrics}>
      <div><span>余额</span><strong>{fmtU(account.balance)}</strong></div>
      <div><span>权益</span><strong>{fmtU(account.equity)}</strong></div>
      <div><span>浮动盈亏</span><strong className={paper[pnlClass(account.unrealized_pnl)]}>{fmtU(account.unrealized_pnl, true)}</strong></div>
    </div>
    <Descriptions size="small" column={{ xs: 1, sm: 2 }} items={[
      { key: 'mark', label: '估值价格', children: fmtPrice(mark?.price) },
      { key: 'at', label: '估值时间', children: time(mark?.at) },
    ]} />
    <h3 className={styles.subheading}>当前持仓 <Tag>{position ? (position.direction === 'long' ? '多仓' : '空仓（做空）') : '无持仓'}</Tag></h3>
    {position && <Descriptions size="small" column={2} items={[
      { key: 'qty', label: '数量（BTC）', children: fmtQty(position.qty) },
      { key: 'entry', label: '持仓均价', children: fmtPrice(position.avg_entry_price) },
      { key: 'stop', label: '止损', children: fmtPrice(position.stop_loss) },
      { key: 'target', label: '止盈', children: fmtPrice(position.take_profit) },
    ]} />}
    <h3 className={styles.subheading}>当前挂单 <Tag>{orders.length} 笔</Tag></h3>
    {orders.map(order => <Descriptions key={order.client_id} size="small" column={2} items={[
      { key: 'qty', label: order.side === 'buy' ? '买入数量' : '卖出数量', children: fmtQty(order.qty) + ' BTC' },
      { key: 'price', label: '委托价', children: fmtPrice(order.price) },
      { key: 'stop', label: '止损', children: fmtPrice(order.stop_loss) },
      { key: 'target', label: '止盈', children: fmtPrice(order.take_profit) },
      { key: 'until', label: '到期时间', children: time(account.order_expires_at) },
      { key: 'review', label: '来源调用', children: <ReviewLink id={order.client_id} /> },
    ]} />)}
    <h3 className={styles.subheading}>待执行决策 <Tag>{staged ? actions[staged.decision.action] : '无'}</Tag></h3>
    {staged && <Descriptions size="small" column={2} items={[
      { key: 'start', label: '生效时间', children: time(staged.effective_at) },
      { key: 'end', label: '到期时间', children: time(staged.expires_at) },
      { key: 'review', label: '来源调用', children: <ReviewLink id={staged.review_id} /> },
    ]} />}
  </>;
}

export default function GeminiPaperOverview() {
  const status = useQuery({ queryKey: ['status'], queryFn: ({ signal }) => geminiPaperAPI.status(signal), refetchInterval: 30_000 });
  const account = useQuery({ queryKey: ['account'], queryFn: ({ signal }) => geminiPaperAPI.account(signal), refetchInterval: 30_000 });
  return <div className={styles.overview}>
    <DataSection compact title="运行状态"><QueryView query={status}>{data => <RuntimeView data={data} />}</QueryView></DataSection>
    <DataSection compact title="模拟账户（USDT）"><QueryView query={account}>{data => <AccountView data={data} />}</QueryView></DataSection>
  </div>;
}
