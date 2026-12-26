import React, { useState } from 'react';
import { Flame, PartyPopper, Sparkles, Star } from 'lucide-react';
import { DEFAULT_CONCERT_OPTICS, type ConcertOptics } from '../data/concertOptics';
import type { ShowState, VenueType } from '../types/show';

export type EasySkyKind = 'flames' | 'fireworks' | 'drones';

interface EasyEffectsPanelProps {
  venue: VenueType;
  look: ShowState;
  kinds: readonly string[];
  locked: boolean;
  onChangeOptics?: (next: ConcertOptics) => void;
  onToggleEffect?: (kind: EasySkyKind) => void;
  onClose: () => void;
  panelRef?: React.RefObject<HTMLDivElement | null>;
}

interface EffectTileDef {
  readonly id: 'confetti' | EasySkyKind;
  readonly name: string;
  readonly icon: React.ReactNode;
  readonly allowed: (venue: VenueType) => boolean;
  readonly reason?: string;
}

const EFFECT_TILES: readonly EffectTileDef[] = [
  {
    id: 'confetti',
    name: 'Confetti',
    icon: <PartyPopper size={18} aria-hidden="true" />,
    allowed: () => true,
  },
  {
    id: 'flames',
    name: 'Flames',
    icon: <Flame size={18} aria-hidden="true" />,
    allowed: (v) => v === 'arena' || v === 'festival',
    reason: 'Arena or Festival',
  },
  {
    id: 'fireworks',
    name: 'Fireworks',
    icon: <Sparkles size={18} aria-hidden="true" />,
    allowed: (v) => v === 'festival',
    reason: 'Festival only',
  },
  {
    id: 'drones',
    name: 'Drones',
    icon: <Star size={18} aria-hidden="true" />,
    allowed: (v) => v === 'festival',
    reason: 'Festival only',
  },
];

export const EasyEffectsPanel: React.FC<EasyEffectsPanelProps> = ({
  venue,
  look,
  kinds,
  locked,
  onChangeOptics,
  onToggleEffect,
  onClose,
  panelRef,
}) => {
  const [status, setStatus] = useState('');
  const confettiOn = Boolean(look.concertOptics?.confetti.enabled);

  const isPressed = (id: EffectTileDef['id']) => (id === 'confetti' ? confettiOn : kinds.includes(id));

  const handlePress = (tile: EffectTileDef) => {
    const nextOn = !isPressed(tile.id);
    if (tile.id === 'confetti') {
      if (!onChangeOptics) return;
      const base = look.concertOptics ?? DEFAULT_CONCERT_OPTICS;
      onChangeOptics({
        ...base,
        confetti: {
          ...base.confetti,
          enabled: nextOn,
        },
      });
    } else {
      if (locked || !onToggleEffect) return;
      onToggleEffect(tile.id);
    }
    setStatus(nextOn ? `${tile.name} on. Press Play and wait for the drop.` : `${tile.name} off.`);
  };

  return (
    <div ref={panelRef} className="easy-ai-panel easy-effects-panel" data-testid="easy-effects-panel">
      <div className="easy-looks-head">
        <span className="easy-group-title" style={{ margin: 0 }}>Effects</span>
        <button type="button" className="easy-btn" style={{ minHeight: 40 }} onClick={onClose}>Close</button>
      </div>
      <p className="easy-ai-note">
        They go off at the drops and the finale of your song. A microphone has no drops.
      </p>
      {locked && (
        <p className="easy-ai-note" data-testid="easy-effects-locked">
          This show has its own effects from Pro.
        </p>
      )}
      <div className="easy-mood-grid">
        {EFFECT_TILES.map((tile) => {
          const roomOk = tile.allowed(venue);
          const isSky = tile.id !== 'confetti';
          const disabled = (isSky && (locked || !onToggleEffect || !roomOk)) || (!isSky && !onChangeOptics);
          const pressed = isPressed(tile.id);
          return (
            <button
              key={tile.id}
              type="button"
              data-testid={`easy-effect-${tile.id}`}
              className="easy-mood-chip easy-pattern-chip"
              aria-pressed={pressed}
              disabled={disabled}
              onClick={() => handlePress(tile)}
            >
              {tile.icon}
              <span className="easy-mood-name">{tile.name}</span>
              {isSky && !roomOk && tile.reason && (
                <span className="easy-effect-note">{tile.reason}</span>
              )}
            </button>
          );
        })}
      </div>
      {status && (
        <p className="easy-ai-note" role="status" data-testid="easy-effects-status">
          {status}
        </p>
      )}
    </div>
  );
};
