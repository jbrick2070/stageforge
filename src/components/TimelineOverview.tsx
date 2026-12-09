import React, { useEffect, useState } from 'react';

/**
 * Presentation-only shared timeline overview ruler consumed exclusively by the already-lazy
 * `CameraTrackPanel` and `SpectacleBuilderPanel` tabs (`consolePanels` chunk; `0 B` in both
 * `index.html` and `xr-show.html` static startup closures).
 *
 * Uses inline styles only (zero new Tailwind utility classes) so the global startup CSS remains
 * untouched, keeps empty-rail clicks inert, and uses `overflow: visible` so keyboard focus rings
 * on marker buttons are never clipped.
 */
export const TIMELINE_OVERVIEW_SENTINEL = 'stageforge.ui.timelineOverview.v1';

export interface TimelineOverviewMarker {
  readonly key: string;
  readonly atMs: number;
  /** Pre-formatted accessible name and tooltip (each caller preserves its own time format). */
  readonly label: string;
  readonly color: string;
}

export interface TimelineOverviewProps {
  readonly ariaLabel: string;
  readonly testId?: string;
  readonly durationMs?: number;
  readonly playheadMs: number;
  readonly markers: readonly TimelineOverviewMarker[];
  readonly onSeek?: (atMs: number) => void;
  readonly railHeight?: number;
  readonly markerSize?: number;
  readonly marginTop?: number;
}

export function computeTimelineOverviewSpanMs(
  durationMs: number | undefined,
  playheadMs: number,
  markers: readonly Pick<TimelineOverviewMarker, 'atMs'>[],
): number {
  let maxMs = 1000;
  if (typeof durationMs === 'number' && Number.isFinite(durationMs) && durationMs > maxMs) {
    maxMs = durationMs;
  }
  if (Number.isFinite(playheadMs) && playheadMs > maxMs) {
    maxMs = playheadMs;
  }
  for (let i = 0; i < markers.length; i += 1) {
    const at = markers[i].atMs;
    if (Number.isFinite(at) && at > maxMs) maxMs = at;
  }
  return maxMs;
}

export function clampOverviewPercent(atMs: number, spanMs: number, minPct: number, maxPct: number): number {
  if (!Number.isFinite(atMs) || !Number.isFinite(spanMs) || spanMs <= 0) return minPct;
  const pct = (atMs / spanMs) * 100;
  return Math.min(maxPct, Math.max(minPct, pct));
}

export const TimelineOverview: React.FC<TimelineOverviewProps> = ({
  ariaLabel,
  testId,
  durationMs,
  playheadMs,
  markers,
  onSeek,
  railHeight = 16,
  markerSize = 10,
  marginTop = 0,
}) => {
  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  useEffect(() => {
    if (focusedKey !== null && !markers.some((m) => m.key === focusedKey)) {
      setFocusedKey(null);
    }
  }, [focusedKey, markers]);
  if (markers.length === 0) return null;

  const spanMs = computeTimelineOverviewSpanMs(durationMs, playheadMs, markers);
  const playheadPct = clampOverviewPercent(playheadMs, spanMs, 0, 100);
  const markerTop = Math.max(0, (railHeight - markerSize) / 2);
  const markerHalf = markerSize / 2;

  return (
    <div
      data-testid={testId}
      data-timeline-overview={TIMELINE_OVERVIEW_SENTINEL}
      aria-label={ariaLabel}
      style={{
        position: 'relative',
        height: railHeight,
        marginTop,
        borderRadius: 4,
        background: 'rgba(255,255,255,0.05)',
        border: '1px solid rgba(255,255,255,0.1)',
        overflow: 'visible',
      }}
    >
      <div
        aria-hidden="true"
        data-testid={testId ? `${testId}-playhead` : 'timeline-overview-playhead'}
        style={{
          position: 'absolute',
          top: 0,
          bottom: 0,
          width: 2,
          borderRadius: 1,
          background: '#99edd8',
          pointerEvents: 'none',
          left: `${playheadPct}%`,
          transform: 'translateX(-1px)',
        }}
      />
      {markers.map((marker) => {
        const pct = clampOverviewPercent(marker.atMs, spanMs, 1, 99);
        const focused = focusedKey === marker.key;
        return (
          <button
            key={marker.key}
            type="button"
            aria-label={marker.label}
            title={marker.label}
            data-at-ms={marker.atMs}
            onClick={() => onSeek?.(marker.atMs)}
            onFocus={(e) => {
              let visible = true;
              try {
                visible = e.currentTarget.matches(':focus-visible');
              } catch {
                visible = true;
              }
              if (visible) setFocusedKey(marker.key);
            }}
            onBlur={() => setFocusedKey((cur) => (cur === marker.key ? null : cur))}
            style={{
              position: 'absolute',
              top: markerTop,
              width: markerSize,
              height: markerSize,
              padding: 0,
              borderRadius: '9999px',
              left: `calc(${pct}% - ${markerHalf}px)`,
              background: marker.color,
              border: '1px solid rgba(0,0,0,0.6)',
              outline: focused ? '2px solid #99edd8' : 'none',
              outlineOffset: focused ? 2 : 0,
              cursor: onSeek ? 'pointer' : 'default',
            }}
          />
        );
      })}
    </div>
  );
};
