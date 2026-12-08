import type { OverlayMode } from 'klinecharts';

export interface SavedDrawingPoint {
  timestamp?: number;
  value?: number;
}

export interface SavedDrawing {
  id: string;
  name: string;
  points: SavedDrawingPoint[];
  mode?: OverlayMode;
  lock?: boolean;
  color?: string;
  lineSize?: number;
  lineStyle?: 'solid' | 'dashed';
  extendData?: unknown;
}

const STORAGE_PREFIX = 'terminal.drawings.v1.';

const keyOf = (symbol: string) => `${STORAGE_PREFIX}${symbol.toUpperCase()}`;

export const loadDrawings = (symbol: string): SavedDrawing[] => {
  try {
    const raw = localStorage.getItem(keyOf(symbol));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is SavedDrawing =>
        Boolean(item) &&
        typeof item.id === 'string' &&
        typeof item.name === 'string' &&
        Array.isArray(item.points) &&
        item.points.length > 0,
    );
  } catch {
    return [];
  }
};

export const saveDrawings = (symbol: string, drawings: SavedDrawing[]): void => {
  try {
    if (drawings.length === 0) {
      localStorage.removeItem(keyOf(symbol));
      return;
    }
    localStorage.setItem(keyOf(symbol), JSON.stringify(drawings));
  } catch {
    // ignore quota errors
  }
};

export const clearDrawingsStorage = (symbol: string): void => {
  try {
    localStorage.removeItem(keyOf(symbol));
  } catch {
    // ignore
  }
};

export const colorToFill = (hex: string, alpha = 0.14): string => {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return `rgba(56, 189, 248, ${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
};
