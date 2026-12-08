import axios from 'axios';
import { API_BASE_URL } from './apiClient';

export interface Page<T> { items: T[]; total: number; offset: number; limit: number; next_offset: number | null }
export interface FactorDefinition { id: string; source: string; formula: string; version: string; status: string }
export interface Catalog { factors: FactorDefinition[]; timing: Record<string, number>; availability_mode: string }
export interface Run { id: string; from: string; to: string; factors: string[]; state: string; factor_version: string }
export interface Dataset { id: string; from: string; to: string; symbols: number; rows: number }
export interface Stats {
  n: number; mean_ic: number | null; ic_std: number | null; ic_positive_fraction: number | null;
  group_mean: (number | null)[]; group_coverage: (number | null)[]; spread_mean: number | null;
  daily_ci95_approx?: number[]; days?: number;
}
export interface FactorRow extends Stats { factor: string; horizon: number }
export interface FactorDetail { factor: string; stats: Stats; months: (Stats & { month: string })[]; contributions: { symbol: string; value: number | null }[]; conventions: Record<string, unknown> }
export interface DailyIC { day: string; n: number; mean_ic: number | null }
export interface SnapshotRow { symbol: string; value: number | null; group: number | null }
export interface Snapshot extends Page<SnapshotRow> { signal_time: number; known_at: number }
export interface Manifest {
  from: string; to: string; symbols: string[]; research_from?: string; research_signal_to?: string;
  availability_mode: string; missing_policy: string; timing: Record<string, number>; [key: string]: unknown;
}
export interface Coverage { symbol: string; kind: string; period: string; status: string; rows: number; invalid: number; expected: number | null; missing: number | null; nonnull: Record<string, number> }
export interface Quality { periods: { kind: string; month: string; symbols: number; available_archives: number; tasks: number; rows: number; invalid_rows: number; expected: number | null; missing: number | null; coverage_ratio: number | null }[] }
export interface SeriesPoint { source_time: number; available_at: number; values?: Record<string, number | null>; rate?: number | null; interval_hours?: number | null }

export class ResearchAPIError extends Error {
  status?: number;
  constructor(message: string, status?: number) { super(message); this.status = status; }
}
const client = axios.create({ baseURL: import.meta.env.VITE_FACTOR_RESEARCH_API_URL || API_BASE_URL, timeout: 30000 });
const root = '/api/factor-research';
const id = encodeURIComponent;
type Params = Record<string, string | number | undefined>;
async function get<T>(path: string, params?: Params, signal?: AbortSignal): Promise<T> {
  try { return (await client.get<T>(root + path, { params, signal })).data; }
  catch (error) {
    if (axios.isAxiosError(error)) throw new ResearchAPIError(error.response?.data?.error || error.message, error.response?.status);
    throw error;
  }
}
// Follow server offsets; a full seven-day metrics series exceeds a single page.
async function all<T>(path: string, params?: Params, signal?: AbortSignal): Promise<T[]> {
  const items: T[] = [];
  let offset = 0;
  while (true) {
    const result = await get<Page<T>>(path, { ...params, offset, limit: 1000 }, signal);
    items.push(...result.items);
    if (result.next_offset === null) return items;
    if (result.next_offset <= offset) throw new ResearchAPIError('接口分页未前进，请重试');
    offset = result.next_offset;
  }
}
export const factorResearchAPI = {
  catalog: (signal?: AbortSignal) => get<Catalog>('/catalog', undefined, signal),
  runs: (signal?: AbortSignal) => all<Run>('/runs', undefined, signal),
  datasets: (signal?: AbortSignal) => all<Dataset>('/datasets', undefined, signal),
  run: (run: string, signal?: AbortSignal) => get<{ protocol: Record<string, unknown>; summary: Record<string, unknown> }>(`/runs/${id(run)}`, undefined, signal),
  factors: (run: string, horizon: number, signal?: AbortSignal) => all<FactorRow>(`/runs/${id(run)}/factors`, { horizon }, signal),
  factor: (run: string, factor: string, horizon: number, signal?: AbortSignal) => get<FactorDetail>(`/runs/${id(run)}/factors/${id(factor)}`, { horizon }, signal),
  daily: (run: string, factor: string, horizon: number, signal?: AbortSignal) => all<DailyIC>(`/runs/${id(run)}/timeseries`, { factor, horizon }, signal),
  snapshot: (run: string, factor: string, time: number, offset: number, signal?: AbortSignal) => get<Snapshot>(`/runs/${id(run)}/snapshot`, { factor, time, offset, limit: 100 }, signal),
  manifest: (dataset: string, signal?: AbortSignal) => get<Manifest>(`/datasets/${id(dataset)}`, undefined, signal),
  quality: (dataset: string, signal?: AbortSignal) => get<Quality>(`/datasets/${id(dataset)}/quality`, undefined, signal),
  coverage: (dataset: string, symbol: string, kind: string, period: string, offset: number, signal?: AbortSignal) => get<Page<Coverage>>(`/datasets/${id(dataset)}/coverage`, { symbol: symbol || undefined, kind, period: period || undefined, offset, limit: 100 }, signal),
  series: (dataset: string, symbol: string, kind: string, from: number, to: number, signal?: AbortSignal) => all<SeriesPoint>(`/datasets/${id(dataset)}/series`, { symbol, kind, from, to }, signal),
};
