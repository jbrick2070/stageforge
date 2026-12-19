import { useState } from 'react';
import type { SongTimelinePart } from '../audio/AudioEngine';
import type { DemoSectionId } from '../data/demoShow';

export const PART_COLORS: Record<DemoSectionId, string> = {
  intro: '#5b6b8c',
  groove: '#3fa7d6',
  build: '#f2a541',
  drop: '#e4572e',
  breakdown: '#8e7dbe',
  rebuild: '#f2c14e',
  finale: '#ff3b6b',
  outro: '#4a5568',
};

const MOOD_CHOICES: ReadonlyArray<{ testId: string; label: string; role: DemoSectionId }> = [
  { testId: 'song-mood-drop', label: 'Big drop', role: 'drop' },
  { testId: 'song-mood-build', label: 'Build up', role: 'build' },
  { testId: 'song-mood-groove', label: 'Groove', role: 'groove' },
  { testId: 'song-mood-breakdown', label: 'Quiet breakdown', role: 'breakdown' },
];

function fmtTime(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export interface SongPartsStripProps {
  parts: readonly SongTimelinePart[];
  activeIndex: number | null;
  onJump: (ms: number) => void;
  onSetPartMood?: (index: number, role: DemoSectionId) => void;
  onResetPartMoods?: () => void;
}

export function SongPartsStrip({ parts, activeIndex, onJump, onSetPartMood, onResetPartMoods }: SongPartsStripProps) {
  const [selected, setSelected] = useState<number | null>(null);
  const selectedPart = selected !== null ? parts.find((p) => p.index === selected) ?? null : null;

  return (
    <div>
      <div
        data-testid="song-parts-strip"
        role="group"
        aria-label="Song parts"
        className="song-parts-strip"
        style={{
          display: 'flex',
          gap: '2px',
          height: '28px',
          width: '100%',
          marginTop: '6px',
        }}
      >
        {parts.map((p) => {
          const active = p.index === activeIndex;
          const darkText = p.role === 'groove' || p.role === 'build' || p.role === 'rebuild';
          return (
            <button
              key={p.index}
              type="button"
              data-testid={`song-part-${p.index}`}
              aria-label={`${p.label} at ${fmtTime(p.startMs)}`}
              aria-current={active ? 'true' : undefined}
              title={`${p.label} (${fmtTime(p.startMs)})`}
              onClick={() => {
                setSelected(p.index);
                onJump(p.startMs + 30);
              }}
              style={{
                flexGrow: Math.max(1, p.endMs - p.startMs),
                flexBasis: 0,
                minWidth: 0,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                fontSize: '10px',
                fontWeight: 600,
                lineHeight: '28px',
                padding: '0 4px',
                border: 'none',
                borderRadius: '4px',
                cursor: 'pointer',
                background: PART_COLORS[p.role],
                color: darkText ? '#0f172a' : '#f8fafc',
                outline: active ? '2px solid #ffffff' : 'none',
                outlineOffset: active ? '-2px' : undefined,
              }}
            >
              {p.label}
            </button>
          );
        })}
      </div>

      {selectedPart && onSetPartMood && (
        <div
          data-testid="song-part-moods"
          role="group"
          aria-label={`Mood for ${selectedPart.label}`}
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: '4px',
            marginTop: '6px',
          }}
        >
          {MOOD_CHOICES.map((m) => (
            <button
              key={m.testId}
              type="button"
              data-testid={m.testId}
              aria-pressed={selectedPart.role === m.role}
              onClick={() => onSetPartMood(selectedPart.index, m.role)}
              className="transport-btn"
              style={{ fontSize: '11px', padding: '4px 8px' }}
            >
              {m.label}
            </button>
          ))}
          {onResetPartMoods && (
            <button
              type="button"
              data-testid="song-mood-reset"
              onClick={onResetPartMoods}
              className="transport-btn"
              style={{ fontSize: '11px', padding: '4px 8px' }}
            >
              Automatic
            </button>
          )}
        </div>
      )}
    </div>
  );
}
