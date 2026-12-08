import type { Review } from '../../services/geminiPaperAPI';

const clock = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Hong_Kong', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
});
export const time = (ms?: number | null) => ms == null ? '—' : clock.format(ms);
export const count = (n?: number | null) => n == null ? '—' : n.toLocaleString('zh-CN');

export function wakeReason(review: Review) {
  const reasons = { above: '触及上沿', below: '触及下沿', deadline: '到时复看' };
  return review.wake?.reasons.map(reason => reasons[reason]).join('、') ||
    { startup: '首次看盘', alarm: '条件唤醒', fixed: '定时看盘', followup: '复看' }[review.kind];
}
