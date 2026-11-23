import { create } from 'zustand';

// The colors of the measurements on the dashboard, a preference of each
// browser. CPU, memory, network and disk keep their color everywhere.
export type Measurement = 'cpu' | 'ram' | 'net' | 'disk';
export type MeasurementColors = Record<Measurement, string>;

export const DEFAULT_COLORS: MeasurementColors = {
  cpu: '#3b82f6',
  ram: '#22a55a',
  net: '#ef4f4f',
  disk: '#e6b11c',
};

// Suggestions that stay readable on light and dark backgrounds.
export const SUGGESTIONS: MeasurementColors[] = [
  DEFAULT_COLORS,
  { cpu: '#2563eb', ram: '#16a34a', net: '#e11d48', disk: '#d97706' },
  { cpu: '#0ea5e9', ram: '#10b981', net: '#f97316', disk: '#eab308' },
  { cpu: '#6366f1', ram: '#84cc16', net: '#a855f7', disk: '#f59e0b' },
];

const KEY = 'dashboardColors';

function load(): MeasurementColors {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (saved && typeof saved === 'object')
      return { ...DEFAULT_COLORS, ...saved };
  } catch {}
  return DEFAULT_COLORS;
}

export const useDashboardColors = create<{
  colors: MeasurementColors;
  set: (colors: Partial<MeasurementColors>) => void;
  reset: () => void;
}>()((set, get) => ({
  colors: load(),
  set: (colors) => {
    const next = { ...get().colors, ...colors };
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {}
    set({ colors: next });
  },
  reset: () => {
    try {
      localStorage.removeItem(KEY);
    } catch {}
    set({ colors: DEFAULT_COLORS });
  },
}));
