import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  sendChartChat,
  listChartConversations, openChartConversation, getChartHistoryImage,
  type ChartConversation,
  type ChartChatContext,
  type ChartChatMessage,
} from '../../services/chartAiAPI';
import { segmentPricesInText, type AiChartHighlight } from './aiPriceParser';
import { colorToFill } from './drawingStore';
import { isRelayInterval, type RelayInterval } from '../../services/marketRelayAPI';
import styles from './AiChartDrawer.module.scss';

export interface ChatCandleTarget {
  symbol: string;
  interval: RelayInterval;
  timestamp: number;
}

export interface AiChartDrawerProps {
  open: boolean;
  onClose: () => void;
  context: ChartChatContext;
  getLastPrice?: () => number | null;
  captureSnapshot: () => Promise<string | null>;
  pinnedHighlights?: AiChartHighlight[];
  onHoverHighlight?: (item: AiChartHighlight | null) => void;
  onHoverCandle: (target: ChatCandleTarget | null) => void;
  onTogglePinHighlight?: (item: AiChartHighlight) => void;
  onClearPinnedHighlights?: () => void;
  onNavigateChart?: (symbol: string, interval?: string) => void;
}

interface UiMessage extends ChartChatMessage {
  id: string;
  createdAt?: number | string;
  error?: boolean;
  snapshotLabel?: string;
  model?: string;
  provider?: string;
  storedImage?: { id: string; seq: number };
  context?: ChartChatContext;
}

const chatTimeFormat = new Intl.DateTimeFormat('zh-HK', {
  timeZone: 'Asia/Hong_Kong',
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

function ChatTime({ timestamp, label, context, onHover }: {
  timestamp?: number | string;
  label?: string;
  context?: ChartChatContext;
  onHover?: AiChartDrawerProps['onHoverCandle'];
}) {
  const millis = Number(timestamp);
  const date = new Date(Number.isNaN(millis) && typeof timestamp === 'string' ? Date.parse(timestamp) : millis);
  if (!(date.getTime() > 0)) return <span>时间未记录</span>;
  const symbol = context?.symbol?.trim().toUpperCase();
  const target = symbol && context?.interval && isRelayInterval(context.interval)
    ? { symbol, interval: context.interval, timestamp: date.getTime() } : null;
  const interactive = !!(target && onHover);
  return (
    <time dateTime={date.toISOString()}
      className={interactive ? styles.candleTime : undefined}
      title={interactive ? `香港时间 · 定位 ${target.symbol} ${target.interval} K 线` : '香港时间'}
      tabIndex={interactive ? 0 : undefined}
      onMouseEnter={interactive ? () => onHover(target) : undefined}
      onMouseLeave={interactive ? () => onHover(null) : undefined}
      onFocus={interactive ? () => onHover(target) : undefined}
      onBlur={interactive ? () => onHover(null) : undefined}>
      {label && `${label} `}{chatTimeFormat.format(date)}
    </time>
  );
}

const formatAiLabel = (provider?: string, model?: string): string | null => {
  if (provider && model) {
    if (model.toLowerCase().includes(provider.toLowerCase())) return model;
    return `${provider} / ${model}`;
  }
  return model || provider || null;
};

const parseSnapshotTarget = (
  msg: UiMessage,
): { symbol: string; interval?: string } | null => {
  const ctxSym = msg.context?.symbol?.trim().toUpperCase();
  if (ctxSym) {
    return { symbol: ctxSym, interval: msg.context?.interval };
  }
  if (!msg.snapshotLabel) return null;
  const parts = msg.snapshotLabel.split('·').map((s) => s.trim()).filter(Boolean);
  if (!parts[0]) return null;
  return { symbol: parts[0].toUpperCase(), interval: parts[1] };
};

const QUICK_PROMPTS = [
  '帮我看看这个K线图，分析当前趋势和结构',
  '标出图上的关键支撑位、阻力位和观察重点',
  '现在适合入场还是等回调？给一个盈亏比思路',
];

interface PriceInteractProps {
  refPrice?: number | null;
  pinnedIds: Set<string>;
  onHover?: (item: AiChartHighlight | null) => void;
  onTogglePin?: (item: AiChartHighlight) => void;
}

const renderTextWithPrices = (
  text: string,
  fullLine: string,
  interact: PriceInteractProps,
  keyPrefix: string,
): React.ReactNode[] => {
  const segments = segmentPricesInText(text, interact.refPrice, fullLine);
  return segments.map((seg, i) => {
    if (seg.type !== 'price' || !seg.highlight) {
      return <React.Fragment key={`${keyPrefix}-${i}`}>{seg.text}</React.Fragment>;
    }
    const item = seg.highlight;
    const isPinned = interact.pinnedIds.has(item.id);
    return (
      <button
        key={`${keyPrefix}-${i}`}
        type="button"
        className={`${styles.priceChip} ${isPinned ? styles.priceChipPinned : ''}`}
        style={{
          color: item.color,
          borderColor: colorToFill(item.color, isPinned ? 0.85 : 0.42),
          background: colorToFill(item.color, isPinned ? 0.22 : 0.12),
        }}
        title={isPinned ? '点击取消固定在图表上' : '悬停在图表高亮 · 点击固定在图表上'}
        onMouseEnter={() => interact.onHover?.(item)}
        onMouseLeave={() => interact.onHover?.(null)}
        onClick={() => interact.onTogglePin?.(item)}
      >
        {isPinned && <span>📌</span>}
        {seg.text}
      </button>
    );
  });
};

/** 轻量 Markdown 渲染（标题、粗体、行内代码、列表、交互式价格胶囊） */
const renderInline = (
  text: string,
  fullLine: string,
  interact: PriceInteractProps,
): React.ReactNode[] => {
  const parts: React.ReactNode[] = [];
  const regex = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  let key = 0;
  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIdx) {
      parts.push(
        ...renderTextWithPrices(text.slice(lastIdx, match.index), fullLine, interact, `t${key++}`),
      );
    }
    const token = match[0];
    if (token.startsWith('**')) {
      const inner = token.slice(2, -2);
      parts.push(
        <strong key={`b${key++}`}>
          {renderTextWithPrices(inner, fullLine, interact, `bi${key}`)}
        </strong>,
      );
    } else if (token.startsWith('`')) {
      const inner = token.slice(1, -1);
      const segs = segmentPricesInText(inner, interact.refPrice, fullLine);
      if (segs.length === 1 && segs[0].type === 'price') {
        parts.push(...renderTextWithPrices(inner, fullLine, interact, `ci${key++}`));
      } else {
        parts.push(<code key={`c${key++}`}>{inner}</code>);
      }
    }
    lastIdx = match.index + token.length;
  }
  if (lastIdx < text.length) {
    parts.push(...renderTextWithPrices(text.slice(lastIdx), fullLine, interact, `e${key++}`));
  }
  return parts;
};

const MarkdownLite: React.FC<{
  content: string;
  streaming?: boolean;
  interact: PriceInteractProps;
}> = ({ content, streaming, interact }) => {
  const lines = content.split(/\r?\n/);
  const blocks: React.ReactNode[] = [];
  let listItems: string[] = [];
  let listType: 'ul' | 'ol' | null = null;
  let blockKey = 0;

  const flushList = () => {
    if (!listType || listItems.length === 0) return;
    const Tag = listType;
    blocks.push(
      <Tag key={blockKey++}>
        {listItems.map((item, idx) => (
          <li key={idx}>{renderInline(item, item, interact)}</li>
        ))}
      </Tag>,
    );
    listItems = [];
    listType = null;
  };

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    const trimmed = line.trim();
    if (!trimmed) {
      flushList();
      continue;
    }
    const headingMatch = trimmed.match(/^#{1,4}\s+(.*)$/);
    if (headingMatch) {
      flushList();
      blocks.push(<h4 key={blockKey++}>{renderInline(headingMatch[1], trimmed, interact)}</h4>);
      continue;
    }
    const ulMatch = trimmed.match(/^[-*•]\s+(.*)$/);
    if (ulMatch) {
      if (listType !== 'ul') {
        flushList();
        listType = 'ul';
      }
      listItems.push(ulMatch[1]);
      continue;
    }
    const olMatch = trimmed.match(/^\d+[.)]\s+(.*)$/);
    if (olMatch) {
      if (listType !== 'ol') {
        flushList();
        listType = 'ol';
      }
      listItems.push(olMatch[1]);
      continue;
    }
    flushList();
    blocks.push(<p key={blockKey++}>{renderInline(trimmed, trimmed, interact)}</p>);
  }
  flushList();

  return (
    <div className={styles.mdBody}>
      {blocks.length > 0 ? blocks : <p>{content}</p>}
      {streaming && <span className={styles.cursor} />}
    </div>
  );
};

const AiChartDrawer: React.FC<AiChartDrawerProps> = ({
  open,
  onClose,
  context,
  getLastPrice,
  captureSnapshot,
  pinnedHighlights = [],
  onHoverHighlight,
  onHoverCandle,
  onTogglePinHighlight,
  onClearPinnedHighlights,
  onNavigateChart,
}) => {
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [pendingImage, setPendingImage] = useState<{ dataUrl: string; context: ChartChatContext } | null>(null);
  const [capturing, setCapturing] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [sessions, setSessions] = useState<ChartConversation[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const conversation = useRef<{ id: string; revision: number } | null>(null);
  const loadSerial = useRef(0);
  const snapSerial = useRef(0);
  const restored = useRef(false);
  const sending = useRef(false);
  const blobPreview = useRef('');

  useEffect(() => {
    if (!open || historyOpen) onHoverCandle(null);
  }, [open, historyOpen, onHoverCandle]);

  const remember = (id?: string) => {
    try {
      if (id) sessionStorage.setItem('chart-chat.active', id);
      else sessionStorage.removeItem('chart-chat.active');
    } catch { /* The server history remains available when browser storage is disabled. */ }
  };

  const openConversation = useCallback(async (id: string) => {
    const serial = ++loadSerial.current;
    ++snapSerial.current;
    setCapturing(false);
    setLoadingHistory(true);
    setHistoryError('');
    try {
      const saved = await openChartConversation(id);
      if (loadSerial.current !== serial) return;
      conversation.current = { id, revision: saved.revision };
      remember(id);
      setMessages(saved.messages.map(m => ({
        id: id + '-' + m.seq, role: m.role, createdAt: m.created_at,
        content: m.status === 'complete' ? m.content :
          [m.content, m.status === 'pending' ? '回答生成中，请稍后重新打开。' : m.status === 'failed' ? '本轮生成失败' : '本轮回答已中断'].filter(Boolean).join('\n'),
        error: m.status !== 'complete', provider: m.provider, context: m.context ??
          (saved.symbol && saved.interval ? { symbol: saved.symbol, interval: saved.interval } : undefined),
        snapshotLabel: m.has_image ? [m.context?.symbol, m.context?.interval].filter(Boolean).join(' · ') : undefined,
        storedImage: m.has_image ? { id, seq: m.seq } : undefined,
      })));
      setInput('');
      setPendingImage(null);
      setPreviewUrl(null);
      setHistoryOpen(false);
    } catch (error) {
      if (loadSerial.current === serial) setHistoryError((error as Error).message);
    } finally {
      if (loadSerial.current === serial) setLoadingHistory(false);
    }
  }, []);

  useEffect(() => {
    if (!open || restored.current) return;
    restored.current = true;
    let id: string | null = null;
    try { id = sessionStorage.getItem('chart-chat.active'); } catch { /* optional */ }
    if (id) void openConversation(id);
  }, [open, openConversation]);

  const showHistory = async () => {
    setHistoryOpen(true);
    setLoadingHistory(true);
    setHistoryError('');
    const serial = ++loadSerial.current;
    try {
      const items = await listChartConversations();
      if (serial === loadSerial.current) setSessions(items);
    } catch (error) {
      if (serial === loadSerial.current) setHistoryError((error as Error).message);
    } finally {
      if (serial === loadSerial.current) setLoadingHistory(false);
    }
  };

  const showImage = async (ref: NonNullable<UiMessage['storedImage']>) => {
    const serial = loadSerial.current;
    try {
      const blob = await getChartHistoryImage(ref.id, ref.seq);
      if (serial !== loadSerial.current) return;
      URL.revokeObjectURL(blobPreview.current);
      blobPreview.current = URL.createObjectURL(blob);
      setPreviewUrl(blobPreview.current);
    } catch (error) { setHistoryError((error as Error).message); }
  };

  const pinnedIds = new Set(pinnedHighlights.map((h) => h.id));
  const priceInteract: PriceInteractProps = {
    refPrice: getLastPrice ? getLastPrice() : context.last_price,
    pinnedIds,
    onHover: onHoverHighlight,
    onTogglePin: onTogglePinHighlight,
  };

  const abortRef = useRef<AbortController | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const snapCurrentChart = useCallback(async () => {
    const serial = ++snapSerial.current;
    setCapturing(true);
    try {
      const price = getLastPrice ? getLastPrice() : context.last_price;
      const dataUrl = await captureSnapshot();
      if (!dataUrl || serial !== snapSerial.current) return null;
      const snapshot = { dataUrl, context: { ...context, last_price: price } };
      setPendingImage(snapshot);
      return snapshot;
    } finally {
      if (serial === snapSerial.current) setCapturing(false);
    }
  }, [captureSnapshot, context, getLastPrice]);

  // 首次打开且无对话时，自动截取当前图表并聚焦输入框
  useEffect(() => {
    if (!open || historyOpen || loadingHistory) return;
    if (messages.length === 0 && !pendingImage) {
      void snapCurrentChart();
    }
    const t = window.setTimeout(() => textareaRef.current?.focus(), 60);
    return () => window.clearTimeout(t);
  }, [open, historyOpen, loadingHistory, messages.length, pendingImage, snapCurrentChart]);

  // 空对话时切换币种/周期，自动刷新默认截图
  useEffect(() => {
    if (!open || historyOpen || loadingHistory || messages.length > 0) return;
    const t = window.setTimeout(() => {
      void snapCurrentChart();
    }, 350);
    return () => window.clearTimeout(t);
  }, [open, historyOpen, loadingHistory, context.symbol, context.interval, messages.length, snapCurrentChart]);

  // 消息更新时自动滚到底部
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [messages, streaming]);

  // 卸载时中止未完成请求
  useEffect(() => () => { abortRef.current?.abort(); URL.revokeObjectURL(blobPreview.current); }, []);

  const handleStop = () => {
    abortRef.current?.abort();
  };

  const handleReset = () => {
    ++loadSerial.current;
    ++snapSerial.current;
    conversation.current = null;
    remember();
    setHistoryOpen(false);
    setHistoryError('');
    setLoadingHistory(false);
    setInput('');
    setPreviewUrl(null);
    handleStop();
    setMessages([]);
    setPendingImage(null);
    onHoverHighlight?.(null);
    onHoverCandle(null);
    onClearPinnedHighlights?.();
    void snapCurrentChart();
  };

  const sendMessage = async (textOverride?: string) => {
    const text = (textOverride ?? input).trim();
    if (!text || sending.current || loadingHistory || historyOpen) return;
    sending.current = true;
    setStreaming(true);

    let snapshot = pendingImage;

    // 第一轮发消息时如果还没截图，自动现截一张发给 AI
    if (!snapshot && messages.length === 0) {
      snapshot = await snapCurrentChart().catch(() => null);
    }

    const imageToSend = snapshot?.dataUrl;
    const oldContext = [...messages].reverse().find(m => m.context)?.context;
    const price = getLastPrice ? getLastPrice() : context.last_price;
    const turnContext = snapshot?.context ?? oldContext ?? {
      ...context, ...(price != null ? {last_price: price} : {}),
    };
    const createdAt = Date.now();
    const userMsg: UiMessage = {
      id: `u_${createdAt}`,
      createdAt,
      role: 'user',
      content: text,
      image: imageToSend,
      snapshotLabel: snapshot ? `${turnContext.symbol} · ${turnContext.interval}` : undefined,
      context: turnContext,
    };

    const assistantId = `a_${createdAt}`;
    const assistantPlaceholder: UiMessage = {
      id: assistantId,
      createdAt,
      context: turnContext,
      role: 'assistant',
      content: '',
    };

    const nextHistory: ChartChatMessage[] = [
      ...messages
        .filter((m) => !m.error)
        .map(({ role, content }) => ({ role, content })),
      {
        role: 'user',
        content: text,
        ...(imageToSend ? { image: imageToSend } : {}),
      },
    ];
    let chars = nextHistory.reduce((n, m) => n + m.content.length, 0);
    while (nextHistory.length > 1 && (nextHistory.length > 100 || chars > 100_000 || nextHistory[0].role !== 'user')) {
      chars -= nextHistory.shift()!.content.length;
    }

    setInput('');
    setPendingImage(null);
    setMessages((prev) => [...prev, userMsg, assistantPlaceholder]);
    setStreaming(true);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      await sendChartChat(
        {
          messages: nextHistory,
          context: turnContext,
          ...(conversation.current ? { conversation_id: conversation.current.id, revision: conversation.current.revision } : {}),
        },
        {
          signal: controller.signal,
          onConversation: (id, revision) => {
            conversation.current = { id, revision };
            remember(id);
          },
          onMeta: (meta) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? {
                      ...m,
                      model: meta.model ?? m.model,
                      provider: meta.provider ?? m.provider,
                    }
                  : m,
              ),
            );
          },
          onDelta: (delta) => {
            setMessages((prev) =>
              prev.map((m) => (m.id === assistantId ? { ...m, content: m.content + delta } : m)),
            );
          },
        },
      );
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantId && !m.content.trim()
            ? { ...m, content: '（AI 未返回内容）' }
            : m,
        ),
      );
    } catch (err) {
      if ((err as Error).name === 'AbortError') {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? { ...m, content: [m.content, '已停止生成。'].filter(Boolean).join('\n'), error: true }
              : m,
          ),
        );
      } else {
        const msg = (err as Error).message || '请求失败，请检查后端 /api/ai/chart-chat';
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? { ...m, content: `分析失败：${msg}`, error: true }
              : m,
          ),
        );
      }
    } finally {
      sending.current = false;
      if (abortRef.current === controller) abortRef.current = null;
      setStreaming(false);
    }
  };

  if (!open) return null;

  return (
    <>
      <aside className={styles.panel}>
        <div className={styles.header}>
          <div className={styles.headerLeft}>
            <span className={styles.title}>✦ AI 看盘助手</span>
            <span className={styles.ctxBadge}>
              {context.symbol} · {context.interval}
            </span>
          </div>
          <div className={styles.headerActions}>
            <button type="button" className={styles.iconBtn} disabled={streaming}
              onClick={() => {
                if (!historyOpen) { void showHistory(); return; }
                ++loadSerial.current;
                setHistoryOpen(false);
                setLoadingHistory(false);
              }}>
              {historyOpen ? '返回对话' : '历史对话'}
            </button>
            <button
              type="button"
              className={styles.iconBtn}
              disabled={streaming}
              title="保留当前对话，开始新对话"
              onClick={handleReset}
            >
              新对话
            </button>
            <button
              type="button"
              className={styles.iconBtn}
              title="关闭 (Alt+A)"
              onClick={onClose}
            >
              ✕
            </button>
          </div>
        </div>

        {pinnedHighlights.length > 0 && (
          <div className={styles.pinnedBar}>
            <span>📌 图上已固定 {pinnedHighlights.length} 个 AI 价位</span>
            <button
              type="button"
              className={styles.iconBtn}
              onClick={() => onClearPinnedHighlights?.()}
            >
              全部清除
            </button>
          </div>
        )}

        {historyError && <div className={styles.historyError} role="alert">{historyError}</div>}
        {historyOpen ? <section className={styles.messages} aria-label="历史对话">
          {loadingHistory ? <p>正在读取历史对话…</p> : !sessions.length && !historyError ? <p>暂无历史对话</p> :
            sessions.map(s => <button type="button" key={s.id} className={styles.historyItem}
              disabled={loadingHistory} onClick={() => { onHoverHighlight?.(null); onClearPinnedHighlights?.(); void openConversation(s.id); }}>
              <span>{s.title}</span>
              <small>
                <span>{[s.symbol, s.interval].filter(Boolean).join(' · ')}</span>
                <ChatTime timestamp={s.updated_at} label="最近更新" />
              </small>
            </button>)}
        </section> : <>
        <div ref={listRef} className={styles.messages}>
          {messages.length === 0 ? (
            <div className={styles.emptyState}>
              <div className={styles.emptyTitle}>把当前 K 线图发给 AI 一起看</div>
              <p className={styles.emptyDesc}>
                首条消息会自动附带当前图表截图（含你的画线、均线和副图指标）以及币种、周期、最新价上下文。你可以直接点下面问题，或自由提问：
              </p>
              <div className={styles.quickPrompts}>
                {QUICK_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    className={styles.promptChip}
                    onClick={() => void sendMessage(prompt)}
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((msg, idx) => {
              const isLastAssistant =
                msg.role === 'assistant' && idx === messages.length - 1;
              return (
                <div
                  key={msg.id}
                  className={`${styles.msgRow} ${
                    msg.role === 'user' ? styles.msgUser : styles.msgAssistant
                  }`}
                >
                  <span className={styles.msgMeta}>
                    {msg.role === 'user' ? (
                      (() => {
                        const target = parseSnapshotTarget(msg);
                        if (msg.snapshotLabel && target && onNavigateChart) {
                          return (
                            <>
                              <span>你 · 已附</span>
                              <button
                                type="button"
                                className={styles.symbolLink}
                                title={`点击切换到 ${target.symbol}${target.interval ? ` ${target.interval}` : ''} K 线`}
                                onClick={() => onNavigateChart(target.symbol, target.interval)}
                              >
                                {msg.snapshotLabel}
                              </button>
                              <span>截图</span>
                            </>
                          );
                        }
                        return msg.snapshotLabel ? `你 · 已附 ${msg.snapshotLabel} 截图` : '你';
                      })()
                    ) : (
                      <>
                        <span>AI 分析</span>
                        {formatAiLabel(msg.provider, msg.model) && (
                          <span className={styles.modelTag}>
                            {formatAiLabel(msg.provider, msg.model)}
                          </span>
                        )}
                      </>
                    )}
                  </span>
                  <small className={styles.messageTime}>
                    <ChatTime timestamp={msg.createdAt} context={msg.context} onHover={onHoverCandle} />
                  </small>
                  <div
                    className={`${styles.bubble} ${
                      msg.role === 'user'
                        ? styles.bubbleUser
                        : msg.error
                          ? `${styles.bubbleAssistant} ${styles.bubbleError}`
                          : styles.bubbleAssistant
                    }`}
                  >
                    {msg.storedImage && <button type="button" className={styles.snapBtn} onClick={() => void showImage(msg.storedImage!)}>查看当时的截图</button>}
                    {msg.image && (
                      <img
                        src={msg.image}
                        alt="K线截图"
                        className={styles.msgThumb}
                        onClick={() => setPreviewUrl(msg.image!)}
                      />
                    )}
                    {msg.role === 'assistant' ? (
                      <MarkdownLite
                        content={msg.content || (streaming && isLastAssistant ? '正在看图分析…' : '')}
                        streaming={streaming && isLastAssistant}
                        interact={priceInteract}
                      />
                    ) : (
                      msg.content
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className={styles.composer}>
          {pendingImage && (
            <div className={styles.attachBar}>
              <img
                src={pendingImage.dataUrl}
                alt="待发送截图"
                className={styles.attachThumb}
                onClick={() => setPreviewUrl(pendingImage.dataUrl)}
              />
              <div className={styles.attachInfo}>
                <span className={styles.attachTitle}>已附带当前图：{pendingImage.context.symbol} · {pendingImage.context.interval}</span>
                <span className={styles.attachSub}>含画线与指标 · 点击缩略图放大</span>
              </div>
              <button
                type="button"
                className={styles.iconBtn}
                disabled={capturing}
                title="重新截取当前画面"
                onClick={() => void snapCurrentChart()}
              >
                重截
              </button>
              <button
                type="button"
                className={styles.iconBtn}
                title="移除截图（仅发文字）"
                onClick={() => setPendingImage(null)}
              >
                ✕
              </button>
            </div>
          )}

          <div className={styles.inputWrap}>
            <textarea
              ref={textareaRef}
              className={styles.textarea}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void sendMessage();
                }
              }}
              placeholder={
                pendingImage
                  ? '问 AI 对这张 K 线图的看法… (Enter 发送，Shift+Enter 换行)'
                  : '继续追问，或点左下角重新附带当前截图…'
              }
            />
            <div className={styles.composerFooter}>
              <div className={styles.leftControls}>
                <button
                  type="button"
                  className={`${styles.snapBtn} ${pendingImage ? styles.snapBtnActive : ''}`}
                  disabled={capturing || streaming}
                  title="截取当前激活图表的最新画面附带发送"
                  onClick={() => void snapCurrentChart()}
                >
                  {capturing ? '截图中…' : pendingImage ? '✓ 已附当前图' : '📷 附带当前图'}
                </button>
              </div>
              {streaming ? (
                <button type="button" className={styles.stopBtn} onClick={handleStop}>
                  停止
                </button>
              ) : (
                <button
                  type="button"
                  className={styles.sendBtn}
                  disabled={!input.trim()}
                  onClick={() => void sendMessage()}
                >
                  发送
                </button>
              )}
            </div>
          </div>
        </div>
        </>}
      </aside>

      {previewUrl && (
        <div className={styles.lightbox} onClick={() => setPreviewUrl(null)}>
          <img src={previewUrl} alt="K线大图预览" />
        </div>
      )}
    </>
  );
};

export default AiChartDrawer;
