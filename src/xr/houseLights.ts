/**
 * House lights for the Detroit theatre opening. Level 1 holds at the start, then fades to 0.
 * The two times sit on bar lines of Act 1 (114.5 bpm, first downbeat 0.341 s, 2.096 s a bar):
 * the hold ends where bar 2 ends (2.437 s) and the fade ends where bar 6 starts (10.82 s).
 */
export const HOUSE_LIGHTS_HOLD_S = 2.437;
export const HOUSE_LIGHTS_END_S = 10.82;

/** Smooth 1 to 0 curve of the music time. Odd input (NaN, negative, infinite) is safe. */
export function houseLightLevel(timeSeconds: number): number {
  if (!(timeSeconds > HOUSE_LIGHTS_HOLD_S)) return 1;
  if (!(timeSeconds < HOUSE_LIGHTS_END_S)) return 0;
  const x = (timeSeconds - HOUSE_LIGHTS_HOLD_S) / (HOUSE_LIGHTS_END_S - HOUSE_LIGHTS_HOLD_S);
  return 1 - x * x * (3 - 2 * x);
}
