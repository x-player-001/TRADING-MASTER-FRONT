import { Alert, Collapse, Descriptions, Image, Modal, Space, Tabs, Tag } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { actions, geminiPaperAPI, reviewStatuses } from '../../services/geminiPaperAPI';
import { fmtPrice } from '../paper/paperFormat';
import { count, time, wakeReason } from './geminiFormat';
import { NoData, QueryView } from './GeminiPaperView';
import styles from '../../pages/GeminiPaper.module.scss';

function raw(value: unknown) {
  return <pre className={styles.raw}>{typeof value === 'string' ? value : JSON.stringify(value, null, 2) ?? '—'}</pre>;
}

export default function GeminiReviewDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const query = useQuery({ queryKey: ['review', id], queryFn: ({ signal }) => geminiPaperAPI.review(id, signal) });
  return <Modal open title={'调用详情 · ' + id} onCancel={onClose} footer={null} width={920}>
    <QueryView query={query}>{review => {
      const { decision, usage, charts } = review;
      return <>
        <Space wrap className={styles.summary}>
          <Tag>{reviewStatuses[review.status]}</Tag>{review.model_version || review.model}
          <span>{review.input_mode === 'chart' ? '图像输入' : 'OHLCV 输入'}</span>
        </Space>
        {review.error && <Alert type="error" message={review.error} showIcon />}
        <Descriptions size="small" column={{ xs: 1, sm: 2 }} items={[
          { key: 'sent', label: '发起时间', children: time(review.requested_at) },
          { key: 'received', label: '接收时间', children: time(review.received_at) },
          { key: 'wake', label: '唤醒原因', children: wakeReason(review) },
          { key: 'usage', label: '总 tokens', children: count(usage?.totalTokenCount) },
          { key: 'tokens', label: '输入 / 输出 / 思考 tokens', span: 2,
            children: [usage?.promptTokenCount, usage?.candidatesTokenCount, usage?.thoughtsTokenCount].map(count).join(' / ') },
        ]} />
        <Tabs items={[
          { key: 'decision', label: '模型判断', children: decision ? <>
            <Descriptions column={1} size="small" items={[
              { key: 'action', label: '交易动作', children: actions[decision.action] },
              { key: 'thesis', label: '判断依据', children: decision.thesis },
              { key: 'invalidation', label: '失效条件', children: decision.invalidation },
            ]} />
            <Descriptions column={{ xs: 1, sm: 2 }} size="small" items={[
              { key: 'entry', label: '委托价', children: fmtPrice(decision.entry) },
              { key: 'valid', label: '委托有效期', children: decision.valid_minutes == null ? '—' : decision.valid_minutes + ' 分钟' },
              { key: 'stop', label: '止损', children: fmtPrice(decision.stop) },
              { key: 'target', label: '止盈', children: fmtPrice(decision.target) },
              { key: 'above', label: '上方唤醒价', children: fmtPrice(decision.wake_above) },
              { key: 'below', label: '下方唤醒价', children: fmtPrice(decision.wake_below) },
              { key: 'after', label: '最晚复看间隔', children: decision.review_after_minutes == null ? '—' : decision.review_after_minutes + ' 分钟' },
            ]} />
          </> : <NoData>{review.status === 'reserved' ? '正在等待模型回复' : '本次调用没有已采纳的决策'}</NoData> },
          { key: 'input', label: '实际输入', children: <>
            {charts.length > 0 ? <div className={styles.charts}>
              {charts.map(chart => <figure key={chart.timeframe}>
                <figcaption>{chart.timeframe} K 线</figcaption>
                <Image width="100%" src={geminiPaperAPI.chartUrl(chart.url)} alt={chart.timeframe + ' 模型输入 K 线图'} />
              </figure>)}
            </div> : <NoData>本次调用无图像输入</NoData>}
            <Collapse size="small" items={[
              { key: 'context', label: '盘面与账户上下文', children: raw(review.context) },
              { key: 'prompt', label: '系统提示词', children: raw(review.system_instruction?.parts.map(p => p.text).join('\n')) },
              { key: 'config', label: '生成参数', children: raw(review.generation_config) },
            ]} />
          </> },
          { key: 'response', label: '模型回复', children: review.response
            ? <>{review.response.finish && <Tag>{review.response.finish}</Tag>}{raw(review.response.text || review.response)}</>
            : <NoData>暂无模型回复</NoData> },
        ]} />
      </>;
    }}</QueryView>
  </Modal>;
}
