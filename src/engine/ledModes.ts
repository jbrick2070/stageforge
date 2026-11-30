import type { LedVisualMode } from '../types/show';

export const LED_MODE_INDEX: Record<LedVisualMode, number> = {
  tunnel: 0,
  cybergrid: 1,
  spectrum: 2,
  plasma: 3,
  strobe_bars: 4,
  mandala: 5,
  tour_text: 6,
  custom: 7,
};
