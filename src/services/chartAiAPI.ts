import { API_BASE_URL } from './apiClient';

export interface ChartChatMessage {
  role: 'user' | 'assistant';
  content: string;
  /** 可选 base64 data URL（如 data:image/jpeg;base64,...） */
  image?: string;
}

export interface ChartChatContext {
  symbol: string;
  interval: string;
  last_price?: number | null;
  indicators?: Record<string, number[]>;
}

export interface ChartChatRequest {
  messages: ChartChatMessage[];
  context?: ChartChatContext;
  conversation_id?: string;
  revision?: number;
}

export interface ChartChatMeta {
  model?: string;
  provider?: string;
}

export interface ChartChatOptions {
  signal?: AbortSignal;
  onDelta?: (delta: string) => void;
  onMeta?: (meta: ChartChatMeta) => void;
  onConversation?: (id: string, revision: number) => void;
}

export interface ChartConversation {
  id: string;
  title: string;
  symbol: string | null;
  interval: string | null;
  updated_at: number | string;
  revision: number;
}

interface StoredMessage extends ChartChatMessage {
  seq: number;
  created_at?: number | string;
  has_image: boolean;
  context?: ChartChatContext;
  provider?: string;
  status: 'complete' | 'pending' | 'interrupted' | 'failed';
}

const historyUrl = API_BASE_URL + '/api/ai/chart-chat/history';
const relayHeaders: Record<string, string> = import.meta.env.VITE_MARKET_RELAY_TOKEN
  ? { 'X-Relay-Token': import.meta.env.VITE_MARKET_RELAY_TOKEN } : {};

async function historyRequest(path: string) {
  const response = await fetch(historyUrl + path, { headers: relayHeaders, cache: 'no-store' });
  if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || '读取历史对话失败');
  return response;
}

export async function listChartConversations(): Promise<ChartConversation[]> {
  return (await (await historyRequest('')).json()).items;
}

export async function openChartConversation(id: string): Promise<ChartConversation & { messages: StoredMessage[] }> {
  return (await historyRequest('/' + encodeURIComponent(id))).json();
}

export async function getChartHistoryImage(id: string, seq: number): Promise<Blob> {
  return (await historyRequest('/' + encodeURIComponent(id) + '/images/' + seq)).blob();
}

export interface ChartChatResult {
  reply: string;
  model?: string;
  provider?: string;
}

const pickStr = (...vals: unknown[]): string | undefined => {
  for (const v of vals) {
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return undefined;
};

const extractMetaFromObj = (obj: Record<string, unknown> | null | undefined): ChartChatMeta => {
  if (!obj || typeof obj !== 'object') return {};
  const data = (obj.data && typeof obj.data === 'object' ? obj.data : null) as Record<string, unknown> | null;
  const meta = (obj.meta && typeof obj.meta === 'object' ? obj.meta : null) as Record<string, unknown> | null;
  const model = pickStr(
    obj.model,
    obj.model_version,
    obj.model_name,
    obj.modelName,
    obj.ai,
    data?.model,
    data?.model_version,
    data?.model_name,
    data?.modelName,
    data?.ai,
    meta?.model,
    meta?.model_version,
    meta?.model_name,
  );
  const provider = pickStr(
    obj.provider,
    obj.vendor,
    data?.provider,
    data?.vendor,
    meta?.provider,
    meta?.vendor,
  );
  return { ...(model ? { model } : {}), ...(provider ? { provider } : {}) };
};

/**
 * 调用 POST /api/ai/chart-chat
 * 自动兼容两种后端返回：
 * 1. SSE 流式（Content-Type: text/event-stream）：data: {"delta":"..."} / data: [DONE] / data: {"error":"..."}
 * 2. 普通 JSON：{ success: true, data: { reply: "...", model: "..." } } 或 { reply: "...", model: "..." }
 */
export async function sendChartChat(
  payload: ChartChatRequest,
  options: ChartChatOptions = {},
): Promise<ChartChatResult> {
  const { signal, onDelta, onMeta } = options;

  const res = await fetch(`${API_BASE_URL}/api/ai/chart-chat`, {
    method: 'POST',
    headers: {
      ...relayHeaders,
      'Content-Type': 'application/json',
      Accept: 'text/event-stream, application/json',
    },
    body: JSON.stringify(payload),
    signal,
  });

  if (!res.ok) {
    let errMsg = `AI 请求失败 (HTTP ${res.status})`;
    try {
      const body = await res.json();
      errMsg = body?.error || body?.message || errMsg;
    } catch {
      const text = await res.text().catch(() => '');
      if (text) errMsg = text.slice(0, 200);
    }
    throw new Error(errMsg);
  }

  let resolvedMeta: ChartChatMeta = {
    model: pickStr(res.headers.get('x-ai-model'), res.headers.get('x-model')),
    provider: pickStr(res.headers.get('x-ai-provider'), res.headers.get('x-provider')),
  };
  const mergeMeta = (incoming: ChartChatMeta) => {
    const nextModel = incoming.model || resolvedMeta.model;
    const nextProvider = incoming.provider || resolvedMeta.provider;
    if (nextModel !== resolvedMeta.model || nextProvider !== resolvedMeta.provider) {
      resolvedMeta = {
        ...(nextModel ? { model: nextModel } : {}),
        ...(nextProvider ? { provider: nextProvider } : {}),
      };
      onMeta?.(resolvedMeta);
    }
  };
  if (resolvedMeta.model || resolvedMeta.provider) {
    onMeta?.(resolvedMeta);
  }

  const contentType = (res.headers.get('content-type') || '').toLowerCase();

  if (contentType.includes('text/event-stream') && res.body) {
    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let fullText = '';
    let completed = false;

    const processLine = (rawLine: string) => {
      const line = rawLine.trim();
      if (!line || !line.startsWith('data:')) return;
      const dataStr = line.slice(5).trim();
      if (dataStr === '[DONE]') { completed = true; return; }
      if (!dataStr || completed) return;

      let parsed: Record<string, unknown> | null = null;
      try {
        parsed = JSON.parse(dataStr);
      } catch {
        // 如果后端直接推送纯文本片段
        fullText += dataStr;
        onDelta?.(dataStr);
        return;
      }

      if (!parsed) return;
      if (typeof parsed.conversation_id === 'string' && typeof parsed.revision === 'number') {
        options.onConversation?.(parsed.conversation_id, parsed.revision);
      }
      mergeMeta(extractMetaFromObj(parsed));
      if (typeof parsed.error === 'string' && parsed.error) {
        throw new Error(parsed.error);
      }
      const chunk =
        (typeof parsed.delta === 'string' && parsed.delta) ||
        (typeof parsed.content === 'string' && parsed.content) ||
        (typeof parsed.text === 'string' && parsed.text) ||
        '';
      if (chunk) {
        fullText += chunk;
        onDelta?.(chunk);
      }
    };

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          processLine(line);
        }
      }
      buffer += decoder.decode();
      if (buffer.trim()) {
        for (const line of buffer.split(/\r?\n/)) {
          processLine(line);
        }
      }
    } finally {
      reader.releaseLock();
    }

    if (!completed) throw new Error('连接中断，回答未完成');
    return { reply: fullText, ...resolvedMeta };
  }

  // 普通 JSON 响应
  const body = await res.json().catch(() => null);
  if (!body) throw new Error('AI 响应解析失败');
  mergeMeta(extractMetaFromObj(body));
  if (body.success === false) {
    throw new Error(body.error || body.message || 'AI 分析失败');
  }
  const reply: string =
    body?.data?.reply ??
    body?.data?.content ??
    body?.reply ??
    body?.content ??
    (typeof body?.data === 'string' ? body.data : '');

  if (reply) onDelta?.(reply);
  return { reply, ...resolvedMeta };
}
