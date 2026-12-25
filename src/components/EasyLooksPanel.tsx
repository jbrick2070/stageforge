import React from 'react';
import { EASY_COMING_SOON, EASY_LOOK_PRESETS, easyLookToPatches, type EasyLookPatches, type EasyLookPreset } from '../data/easyLooks';
import { COLOR_PALETTES } from '../data/showSeed';
import type { ShowState } from '../types/show';

interface EasyLooksPanelProps {
  look: ShowState;
  onApplyLook: (patches: EasyLookPatches) => boolean;
  onStatus: (msg: string) => void;
  onClose: () => void;
}

export const EasyLooksPanel: React.FC<EasyLooksPanelProps> = ({
  look,
  onApplyLook,
  onStatus,
  onClose,
}) => {
  const handlePick = (preset: EasyLookPreset) => {
    const ok = onApplyLook(easyLookToPatches(preset, look));
    if (!ok) {
      onStatus('Stage change was declined or unavailable');
      return;
    }
    onStatus(`Look on: ${preset.title}. Press Resume to let the lights follow the music again.`);
  };

  return (
    <div className="easy-ai-panel easy-looks-panel" data-testid="easy-looks-panel">
      <div className="easy-looks-head">
        <span className="easy-group-title" style={{ margin: 0 }}>Looks</span>
        <button type="button" className="easy-btn" onClick={onClose}>Close</button>
      </div>
      <div className="easy-looks-grid">
        {EASY_LOOK_PRESETS.map((preset) => {
          const palette = COLOR_PALETTES[preset.mood] ?? COLOR_PALETTES[0];
          return (
            <button
              key={preset.id}
              type="button"
              data-testid={`easy-look-${preset.id}`}
              className="easy-mood-chip easy-look-chip"
              onClick={() => handlePick(preset)}
            >
              <span
                className="easy-mood-swatch"
                style={{
                  background: `linear-gradient(105deg, ${palette.primary} 55%, ${palette.accent} 55%)`,
                }}
              />
              <span className="easy-mood-name">{preset.title}</span>
            </button>
          );
        })}
      </div>
      <p className="easy-group-title easy-soon-heading">Coming soon</p>
      <div className="easy-looks-grid">
        {EASY_COMING_SOON.map((item) => (
          <button
            key={item.id}
            type="button"
            disabled
            data-testid={`easy-soon-${item.id}`}
            className="easy-mood-chip easy-soon-tile"
          >
            <span className="easy-mood-name">{item.title}</span>
            <span className="easy-soon-label">Coming soon</span>
          </button>
        ))}
      </div>
    </div>
  );
};
