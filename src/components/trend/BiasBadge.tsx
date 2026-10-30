import React from 'react';
import { Tooltip } from 'antd';
import { WatchlistItem, WATCH_BIAS_LABELS } from '../../services/trendFollowAPI';
import styles from './BiasBadge.module.scss';

const TF_ORDER = ['5m', '15m', '1h', '4h'];

// OI 变化、资金费率后端是小数（0.21 = 21%）
const fmtSigned = (ratio: number | null | undefined, digits: number) =>
  typeof ratio === 'number' && Number.isFinite(ratio) ? `${ratio >= 0 ? '+' : ''}${(ratio * 100).toFixed(digits)}%` : '—';

/** 币种名旁的多空偏向标签（与龙头标签同款）；理由标签和各周期原始读数在悬停提示里 */
const BiasBadge: React.FC<{ item?: Pick<WatchlistItem, 'bias' | 'bias_tags' | 'details'> }> = ({ item }) => {
  if (!item?.bias) return null;
  const cls = item.bias === 'BULLISH' ? styles.bull : item.bias === 'BEARISH' ? styles.bear : styles.neutral;
  const details = [...item.details]
    .filter((d) => d.bias_inputs)
    .sort((a, b) => TF_ORDER.indexOf(a.timeframe) - TF_ORDER.indexOf(b.timeframe));
  return (
    <Tooltip
      title={
        <div className={styles.tip}>
          {(item.bias_tags ?? []).length > 0 ? (
            item.bias_tags!.map((t) => (
              <div key={t.text} className={t.direction === 'bull' ? styles.tipBull : styles.tipBear}>
                {t.direction === 'bull' ? '▲' : '▼'} {t.text}
              </div>
            ))
          ) : (
            <div>无明显多空信号</div>
          )}
          {details.map((d) => {
            const i = d.bias_inputs!;
            return (
              <div key={d.id} className={styles.tipInputs}>
                {d.timeframe}：相对量 {typeof i.rvol === 'number' ? `×${i.rvol.toFixed(1)}` : '—'} · 拉升OI {fmtSigned(i.oi_wave_change, 1)} ·
                回调OI {fmtSigned(i.oi_after_peak_change, 1)} · 费率 {fmtSigned(i.funding_rate, 4)}
              </div>
            );
          })}
        </div>
      }
    >
      <span className={`${styles.badge} ${cls}`}>{WATCH_BIAS_LABELS[item.bias] ?? item.bias}</span>
    </Tooltip>
  );
};

export default BiasBadge;
