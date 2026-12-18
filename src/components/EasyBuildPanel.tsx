import React, { useRef, useState } from 'react';
import type { CameraPreset, RigConfig, ShowState } from '../types/show';
import {
  buildRigFromRecipe,
  changeTruss,
  EASY_FLOOR_PARTS,
  EASY_HUNG_PARTS,
  EASY_KITS,
  EASY_ROOM_LIMITS,
  easyLookPatch,
  easyTotals,
  maxSliderHeightForRoom,
  nextFreeSlots,
  parseEasyRecipe,
  placePart,
  recipeFromRig,
  removeOutermostPart,
  setRowCount,
  type EasyRecipe,
  type EasyRoom,
  type EasyStage,
  type EasyTruss,
} from '../data/easyBuild';
import { COLOR_PALETTES } from '../data/showSeed';
import { EquipmentThumbnail } from './EquipmentThumbnail';
import './EasyBuildPanel.css';

export interface EasyBuildPanelProps {
  rig: RigConfig;
  look: ShowState;
  phone: boolean;
  onUndo?: () => void;
  onRedo?: () => void;
  onApplyRig: (next: RigConfig, replace: boolean, gesture?: symbol) => boolean;
  onPatchState: (patch: Partial<ShowState>) => void;
  onPatchAtmo: (patch: Partial<ShowState['atmo']>) => void;
  onSelectCamera: (cam: CameraPreset) => void;
  onOpenProDesigner: () => void;
  onPlay: () => void;
  onClose: () => void;
}

const ROOM_CARDS: ReadonlyArray<{ id: EasyRoom; label: string }> = [
  { id: 'club', label: 'Club' },
  { id: 'warehouse', label: 'Warehouse' },
  { id: 'arena', label: 'Arena' },
  { id: 'festival', label: 'Festival' },
];

const TRUSS_CARDS: ReadonlyArray<{ id: EasyTruss; label: string }> = [
  { id: 'straight', label: 'Straight' },
  { id: 'v', label: 'V shape' },
  { id: 'ring', label: 'Ring' },
];

const STAGE_CARDS: ReadonlyArray<{ id: EasyStage; label: string }> = [
  { id: 'plain', label: 'Plain' },
  { id: 'runway', label: 'Runway' },
  { id: 'thrust', label: 'Thrust' },
];

const KIT_CARDS: ReadonlyArray<{
  id: keyof typeof EASY_KITS;
  title: string;
  desc: string;
}> = [
  { id: 'club', title: 'Club', desc: 'Compact room, washes, beams & smoke' },
  { id: 'festival', title: 'Festival', desc: 'Three truss rows, runway & full crowd' },
  { id: 'laser-dome', title: 'Laser dome', desc: 'Overhead ring of lasers & thrust stage' },
  { id: 'empty', title: 'Start empty', desc: 'Clean arena deck ready for your parts' },
];

function RoomIcon({ id }: { id: EasyRoom }) {
  return (
    <svg viewBox="0 0 36 22" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      {id === 'club' && <rect x="6" y="6" width="24" height="12" rx="2" />}
      {id === 'warehouse' && <path d="M4 18V8l14-4 14 4v10H4Z" />}
      {id === 'arena' && <path d="M3 18C3 9 10 4 18 4s15 5 15 14H3Z" />}
      {id === 'festival' && <path d="M2 18L10 6l8 5 8-5 8 12H2Z" />}
    </svg>
  );
}

function TrussIcon({ id }: { id: EasyTruss }) {
  return (
    <svg viewBox="0 0 36 22" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      {id === 'straight' && <line x1="5" y1="11" x2="31" y2="11" />}
      {id === 'v' && <polyline points="5,7 18,16 31,7" />}
      {id === 'ring' && <ellipse cx="18" cy="11" rx="11" ry="6.5" />}
    </svg>
  );
}

function StageIcon({ id }: { id: EasyStage }) {
  return (
    <svg viewBox="0 0 36 22" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      {id === 'plain' && <rect x="6" y="5" width="24" height="12" rx="1.5" />}
      {id === 'runway' && <path d="M6 4h24v8H21v7h-6v-7H6V4Z" />}
      {id === 'thrust' && <path d="M6 4h24v9h-6v5H12v-5H6V4Z" />}
    </svg>
  );
}

function countLetter(recipe: EasyRecipe, letter: string): number {
  let n = 0;
  for (const row of recipe.rows) {
    for (let i = 0; i < row.length; i++) {
      if (row[i] === letter) n++;
    }
  }
  for (let i = 0; i < recipe.floor.length; i++) {
    if (recipe.floor[i] === letter) n++;
  }
  return n;
}

function recipeNeedsHaze(recipe: EasyRecipe): boolean {
  for (const row of recipe.rows) {
    if (row.includes('b') || row.includes('l')) return true;
  }
  return recipe.floor.includes('f');
}

export const EasyBuildPanel: React.FC<EasyBuildPanelProps> = ({
  rig,
  look,
  phone,
  onUndo,
  onRedo,
  onApplyRig,
  onPatchState,
  onPatchAtmo,
  onSelectCamera,
  onOpenProDesigner,
  onPlay,
  onClose,
}) => {
  const recipe = recipeFromRig(rig, look);
  const [mirror, setMirror] = useState(true);
  const [status, setStatus] = useState('');
  const [phoneTab, setPhoneTab] = useState<'parts' | 'stage' | 'mood'>('parts');
  const sliderGestureRef = useRef<symbol | undefined>(undefined);

  const endSliderGesture = () => {
    sliderGestureRef.current = undefined;
  };
  const startSliderGesture = () => {
    sliderGestureRef.current = Symbol('easy-slider');
    window.addEventListener('pointerup', endSliderGesture, { once: true });
    window.addEventListener('pointercancel', endSliderGesture, { once: true });
  };

  const applyRecipe = (next: EasyRecipe, gesture?: symbol): boolean => {
    const parsed = parseEasyRecipe(next);
    const ok = onApplyRig(buildRigFromRecipe(parsed), false, gesture);
    if (!ok) setStatus('Stage change was declined or unavailable');
    else setStatus('');
    return ok;
  };

  const handlePickKit = (kitId: keyof typeof EASY_KITS) => {
    const kit = EASY_KITS[kitId];
    const ok = onApplyRig(buildRigFromRecipe(kit), true);
    if (!ok) {
      setStatus('Stage change was declined or unavailable');
      return;
    }
    onPatchState(easyLookPatch(kit));
    onPatchAtmo({ hazeLevel: kit.haze });
    setStatus('');
  };

  if (!recipe) {
    return (
      <section
        role="region"
        aria-label="Easy Build"
        data-testid="easy-build-panel"
        className={`easy-build-root${phone ? ' easy-build-root--phone' : ''}`}
      >
        <div className="easy-build-kits-wrap">
          <div className="easy-build-kits">
            <div className="easy-kits-head">
              <h2>Pick a starting stage</h2>
              <button
                type="button"
                data-testid="easy-build-close"
                className="easy-btn"
                onClick={onClose}
              >
                Done
              </button>
            </div>
            <div className="easy-kits-grid">
              {KIT_CARDS.map((kit) => (
                <button
                  key={kit.id}
                  type="button"
                  data-testid={`easy-kit-${kit.id}`}
                  className="easy-kit-card"
                  onClick={() => handlePickKit(kit.id)}
                >
                  <strong>{kit.title}</strong>
                  <span>{kit.desc}</span>
                </button>
              ))}
            </div>
            <div className="easy-kits-foot">
              <button
                type="button"
                data-testid="easy-build-pro-designer"
                className="easy-btn"
                onClick={onOpenProDesigner}
              >
                Stage designer
              </button>
            </div>
          </div>
        </div>
      </section>
    );
  }

  const limits = EASY_ROOM_LIMITS[recipe.room];
  const maxHeight = maxSliderHeightForRoom(recipe.room);
  const totals = easyTotals(recipe);
  const totalsText = `${totals.lights} lights · ${totals.lasers} lasers · ${totals.floor} floor effects · ${totals.size} size`;
  const phoneBadgeText = totals.phoneFriendly ? 'Runs well on phones' : 'Best on a computer';
  const showHazeHint = recipeNeedsHaze(recipe) && look.atmo.hazeLevel < 0.3;

  const handleAddPart = (letter: string) => {
    const slots = nextFreeSlots(recipe, letter, mirror);
    if (!slots) {
      setStatus('No free slot for that part');
      return;
    }
    let next = recipe;
    for (const ref of slots) {
      next = placePart(next, ref, letter, false);
    }
    if (applyRecipe(next)) {
      setStatus('');
    }
  };

  const handleRemovePart = (letter: string) => {
    const next = removeOutermostPart(recipe, letter, mirror);
    if (next !== recipe && applyRecipe(next)) {
      setStatus('');
    }
  };

  const renderPartsContent = () => (
    <>
      <button
        type="button"
        data-testid="easy-mirror"
        aria-pressed={mirror}
        className="easy-mirror-btn"
        onClick={() => setMirror((v) => !v)}
      >
        <span>Mirror</span>
        <span>{mirror ? 'On' : 'Off'}</span>
      </button>

      <div>
        <p className="easy-group-title">On the truss</p>
        <div className="easy-part-list">
          {EASY_HUNG_PARTS.map((part) => {
            const count = countLetter(recipe, part.letter);
            return (
              <div key={part.letter} className="easy-part-row">
                <button
                  type="button"
                  data-testid={`easy-part-${part.letter}`}
                  className="easy-part-btn"
                  onClick={() => handleAddPart(part.letter)}
                >
                  <EquipmentThumbnail type={part.type} className="w-10 h-10" />
                  <span className="easy-part-meta">
                    <span>{part.label}</span>
                    <span className="easy-part-count">{count}</span>
                  </span>
                </button>
                <button
                  type="button"
                  data-testid={`easy-part-remove-${part.letter}`}
                  aria-label={`Remove ${part.label}`}
                  className="easy-part-remove"
                  disabled={count === 0}
                  onClick={() => handleRemovePart(part.letter)}
                >
                  −
                </button>
              </div>
            );
          })}
        </div>
      </div>

      <div>
        <p className="easy-group-title">On the floor</p>
        <div className="easy-part-list">
          {EASY_FLOOR_PARTS.map((part) => {
            const count = countLetter(recipe, part.letter);
            return (
              <div key={part.letter} className="easy-part-row">
                <button
                  type="button"
                  data-testid={`easy-part-${part.letter}`}
                  className="easy-part-btn"
                  onClick={() => handleAddPart(part.letter)}
                >
                  <EquipmentThumbnail type={part.type} className="w-10 h-10" />
                  <span className="easy-part-meta">
                    <span>{part.label}</span>
                    <span className="easy-part-count">{count}</span>
                  </span>
                </button>
                <button
                  type="button"
                  data-testid={`easy-part-remove-${part.letter}`}
                  aria-label={`Remove ${part.label}`}
                  className="easy-part-remove"
                  disabled={count === 0}
                  onClick={() => handleRemovePart(part.letter)}
                >
                  −
                </button>
              </div>
            );
          })}
        </div>
      </div>

      <div
        role="status"
        aria-live="polite"
        data-testid="easy-build-status"
        className="easy-status-line"
      >
        {status}
      </div>
    </>
  );

  const renderStageCardsAndSliders = () => (
    <>
      <div>
        <p className="easy-group-title">Room</p>
        <div role="radiogroup" aria-label="Room" className="easy-card-grid">
          {ROOM_CARDS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="radio"
              aria-checked={recipe.room === item.id}
              data-testid={`easy-room-${item.id}`}
              className="easy-pic-card"
              onClick={() => applyRecipe(parseEasyRecipe({ ...recipe, room: item.id }))}
            >
              <RoomIcon id={item.id} />
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      </div>

      <div>
        <p className="easy-group-title">Truss shape</p>
        <div role="radiogroup" aria-label="Truss shape" className="easy-card-grid easy-card-grid--3">
          {TRUSS_CARDS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="radio"
              aria-checked={recipe.truss === item.id}
              data-testid={`easy-truss-${item.id}`}
              className="easy-pic-card"
              onClick={() => applyRecipe(changeTruss(recipe, item.id))}
            >
              <TrussIcon id={item.id} />
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      </div>

      <div>
        <p className="easy-group-title">Stage shape</p>
        <div role="radiogroup" aria-label="Stage shape" className="easy-card-grid easy-card-grid--3">
          {STAGE_CARDS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="radio"
              aria-checked={recipe.stage === item.id}
              data-testid={`easy-stage-${item.id}`}
              className="easy-pic-card"
              onClick={() => applyRecipe({ ...recipe, stage: item.id })}
            >
              <StageIcon id={item.id} />
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      </div>

      <label className="easy-slider-row">
        <span className="easy-slider-label">
          <span>Truss height</span>
          <span>{recipe.heightM} m</span>
        </span>
        <input
          type="range"
          data-testid="easy-height"
          aria-label="Truss height"
          min={limits.minHeight}
          max={maxHeight}
          step={0.5}
          value={recipe.heightM}
          onPointerDown={startSliderGesture}
          onPointerUp={endSliderGesture}
          onPointerCancel={endSliderGesture}
          onBlur={endSliderGesture}
          onChange={(e) =>
            applyRecipe({ ...recipe, heightM: Number(e.target.value) }, sliderGestureRef.current)
          }
        />
      </label>

      <label className="easy-slider-row">
        <span className="easy-slider-label">
          <span>Stage width</span>
          <span>{recipe.widthM} m</span>
        </span>
        <input
          type="range"
          data-testid="easy-width"
          aria-label="Stage width"
          min={limits.minWidth}
          max={limits.maxWidth}
          step={1}
          value={recipe.widthM}
          onPointerDown={startSliderGesture}
          onPointerUp={endSliderGesture}
          onPointerCancel={endSliderGesture}
          onBlur={endSliderGesture}
          onChange={(e) =>
            applyRecipe({ ...recipe, widthM: Number(e.target.value) }, sliderGestureRef.current)
          }
        />
      </label>

      <label className="easy-slider-row">
        <span className="easy-slider-label">
          <span>Truss rows</span>
          <span>{recipe.rows.length}</span>
        </span>
        <input
          type="range"
          data-testid="easy-rows"
          aria-label="Truss rows"
          min={1}
          max={3}
          step={1}
          disabled={recipe.truss === 'ring'}
          value={recipe.rows.length}
          onPointerDown={startSliderGesture}
          onPointerUp={endSliderGesture}
          onPointerCancel={endSliderGesture}
          onBlur={endSliderGesture}
          onChange={(e) =>
            applyRecipe(setRowCount(recipe, Number(e.target.value)), sliderGestureRef.current)
          }
        />
      </label>

      <label className="easy-slider-row">
        <span className="easy-slider-label">
          <span>Crowd</span>
          <span>{Math.round(recipe.crowd * 100)}%</span>
        </span>
        <input
          type="range"
          data-testid="easy-crowd"
          aria-label="Crowd"
          min={0}
          max={1}
          step={0.05}
          value={recipe.crowd}
          onPointerDown={startSliderGesture}
          onPointerUp={endSliderGesture}
          onPointerCancel={endSliderGesture}
          onBlur={endSliderGesture}
          onChange={(e) =>
            applyRecipe({ ...recipe, crowd: Number(e.target.value) }, sliderGestureRef.current)
          }
        />
      </label>
    </>
  );

  const renderMoodAndHaze = () => (
    <>
      <div>
        <p className="easy-group-title">Mood colours</p>
        <div className="easy-mood-grid">
          {COLOR_PALETTES.map((palette, idx) => (
            <button
              key={palette.name}
              type="button"
              data-testid={`easy-mood-${idx}`}
              aria-pressed={recipe.mood === idx}
              className="easy-mood-chip"
              onClick={() => onPatchState(easyLookPatch({ mood: idx }))}
            >
              <span
                className="easy-mood-swatch"
                style={{
                  background: `linear-gradient(105deg, ${palette.primary} 55%, ${palette.accent} 55%)`,
                }}
              />
              <span className="easy-mood-name">{palette.name}</span>
            </button>
          ))}
        </div>
      </div>

      <label className="easy-slider-row">
        <span className="easy-slider-label">
          <span>Haze</span>
          <span>{Math.round(recipe.haze * 100)}%</span>
        </span>
        <input
          type="range"
          data-testid="easy-haze"
          aria-label="Haze"
          min={0}
          max={1}
          step={0.05}
          value={recipe.haze}
          onChange={(e) => onPatchAtmo({ hazeLevel: Number(e.target.value) })}
        />
      </label>

      {showHazeHint && (
        <button
          type="button"
          data-testid="easy-haze-hint"
          className="easy-btn easy-btn--hint"
          onClick={() => onPatchAtmo({ hazeLevel: 0.55 })}
        >
          Beams need haze: add some
        </button>
      )}
    </>
  );

  const renderViewButtons = () => (
    <div className="easy-bottom-group">
      <button
        type="button"
        data-testid="easy-view-front"
        className="easy-btn"
        onClick={() => onSelectCamera('foh')}
      >
        Front
      </button>
      <button
        type="button"
        data-testid="easy-view-angle"
        className="easy-btn"
        onClick={() => onSelectCamera('wide_arena')}
      >
        Angle
      </button>
      <button
        type="button"
        data-testid="easy-view-top"
        className="easy-btn"
        onClick={() => onSelectCamera('overhead')}
      >
        Top
      </button>
    </div>
  );

  if (phone) {
    return (
      <section
        role="region"
        aria-label="Easy Build"
        data-testid="easy-build-panel"
        className="easy-build-root easy-build-root--phone"
      >
        <div data-testid="easy-build-sheet" className="easy-build-sheet">
          <div className="easy-sheet-top">
            <span data-testid="easy-totals" className="easy-totals-text">
              {totalsText}
            </span>
            <span
              data-testid="easy-phone-badge"
              data-friendly={String(totals.phoneFriendly)}
              className="easy-phone-badge"
            >
              {phoneBadgeText}
            </span>
            <button
              type="button"
              data-testid="easy-undo"
              aria-label="Undo"
              className="easy-btn"
              disabled={!onUndo}
              onClick={onUndo}
            >
              Undo
            </button>
            <button
              type="button"
              data-testid="easy-redo"
              aria-label="Redo"
              className="easy-btn"
              disabled={!onRedo}
              onClick={onRedo}
            >
              Redo
            </button>
            <button
              type="button"
              data-testid="easy-build-play"
              className="easy-btn easy-btn--primary"
              onClick={onPlay}
            >
              Play it
            </button>
            <button
              type="button"
              data-testid="easy-build-close"
              className="easy-btn"
              onClick={onClose}
            >
              Done
            </button>
          </div>

          <div role="tablist" aria-label="Easy Build tabs" className="easy-sheet-tabs">
            <button
              type="button"
              role="tab"
              aria-selected={phoneTab === 'parts'}
              data-testid="easy-tab-parts"
              className="easy-sheet-tab"
              onClick={() => setPhoneTab('parts')}
            >
              Parts
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={phoneTab === 'stage'}
              data-testid="easy-tab-stage"
              className="easy-sheet-tab"
              onClick={() => setPhoneTab('stage')}
            >
              Stage
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={phoneTab === 'mood'}
              data-testid="easy-tab-mood"
              className="easy-sheet-tab"
              onClick={() => setPhoneTab('mood')}
            >
              Mood
            </button>
          </div>

          <div className="easy-sheet-body">
            {phoneTab === 'parts' && renderPartsContent()}
            {phoneTab === 'stage' && (
              <>
                {renderStageCardsAndSliders()}
                {renderViewButtons()}
                <button
                  type="button"
                  data-testid="easy-build-pro-designer"
                  className="easy-btn"
                  onClick={onOpenProDesigner}
                >
                  Stage designer
                </button>
              </>
            )}
            {phoneTab === 'mood' && renderMoodAndHaze()}
          </div>
        </div>
      </section>
    );
  }

  return (
    <section
      role="region"
      aria-label="Easy Build"
      data-testid="easy-build-panel"
      className="easy-build-root"
    >
      <div className="easy-build-tray">{renderPartsContent()}</div>

      <div className="easy-build-stage">
        {renderStageCardsAndSliders()}
        {renderMoodAndHaze()}
      </div>

      <div className="easy-build-bottom">
        <div className="easy-bottom-group">
          <button
            type="button"
            data-testid="easy-undo"
            className="easy-btn"
            disabled={!onUndo}
            onClick={onUndo}
          >
            Undo
          </button>
          <button
            type="button"
            data-testid="easy-redo"
            className="easy-btn"
            disabled={!onRedo}
            onClick={onRedo}
          >
            Redo
          </button>
          {renderViewButtons()}
        </div>

        <div className="easy-bottom-group">
          <span data-testid="easy-totals" className="easy-totals-text">
            {totalsText}
          </span>
          <span
            data-testid="easy-phone-badge"
            data-friendly={String(totals.phoneFriendly)}
            className="easy-phone-badge"
          >
            {phoneBadgeText}
          </span>
          {showHazeHint && (
            <button
              type="button"
              data-testid="easy-haze-hint"
              className="easy-btn easy-btn--hint"
              onClick={() => onPatchAtmo({ hazeLevel: 0.55 })}
            >
              Beams need haze: add some
            </button>
          )}
        </div>

        <div className="easy-bottom-group">
          <button
            type="button"
            data-testid="easy-build-pro-designer"
            className="easy-btn"
            onClick={onOpenProDesigner}
          >
            Stage designer
          </button>
          <button
            type="button"
            data-testid="easy-build-play"
            className="easy-btn easy-btn--primary"
            onClick={onPlay}
          >
            Play it
          </button>
          <button
            type="button"
            data-testid="easy-build-close"
            className="easy-btn"
            onClick={onClose}
          >
            Done
          </button>
        </div>
      </div>
    </section>
  );
};
