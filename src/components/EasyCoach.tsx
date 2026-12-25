import { useEffect, useState } from 'react';
import type { SongSectionsStatus } from '../audio/songSections';
import { clearGuideFlags, readGuideFlag, setGuideFlag } from '../data/guideProgress';

export interface EasyCoachProps {
  hasRecipe: boolean;
  songState: SongSectionsStatus['state'];
  playing: boolean;
  phone?: boolean;
  onDone: () => void;
}

const STEPS = [
  'Pick a starting stage',
  'Add your song',
  'Press Play it',
  'Make a phone clip',
] as const;

export default function EasyCoach({
  hasRecipe,
  songState,
  playing,
  phone = false,
  onDone,
}: EasyCoachProps) {
  const [played, setPlayed] = useState<boolean>(() => readGuideFlag('played'));
  const [clip] = useState<boolean>(() => readGuideFlag('clip'));

  useEffect(() => {
    if (playing && !played) {
      setGuideFlag('played');
      setPlayed(true);
    }
  }, [playing, played]);

  const handleDone = () => {
    clearGuideFlags();
    onDone();
  };

  const doneFlags = [hasRecipe, songState !== 'none', played || playing, clip];
  const allDone = doneFlags.every(Boolean);
  const currentIdx = doneFlags.findIndex((d) => !d);

  if (phone) {
    return (
      <aside data-testid="easy-coach" className="easy-coach easy-coach--phone" aria-label="Your first show">
        <span className="easy-coach-current">
          {allDone ? "Nice! That's your first show." : `${currentIdx + 1}/4 · ${STEPS[currentIdx]}`}
        </span>
        <button
          type="button"
          data-testid={allDone ? 'easy-coach-done' : 'easy-coach-skip'}
          className="easy-btn"
          onClick={handleDone}
        >
          {allDone ? 'Done' : 'Skip'}
        </button>
      </aside>
    );
  }

  return (
    <aside data-testid="easy-coach" className="easy-coach" aria-label="Your first show">
      <div className="easy-coach-head">
        <strong>Your first show</strong>
      </div>
      <ol className="easy-coach-list">
        {STEPS.map((label, idx) => (
          <li key={label} data-testid={`easy-coach-step-${idx + 1}`} data-done={String(doneFlags[idx])}>
            {doneFlags[idx] ? '✓ ' : `${idx + 1}. `}{label}
          </li>
        ))}
      </ol>
      {allDone ? (
        <div className="easy-coach-foot">
          <span>Nice! That&apos;s your first show.</span>
          <button type="button" data-testid="easy-coach-done" className="easy-btn easy-btn--primary" onClick={handleDone}>
            Done
          </button>
        </div>
      ) : (
        <button type="button" data-testid="easy-coach-skip" className="easy-btn" onClick={handleDone}>
          Skip
        </button>
      )}
    </aside>
  );
}
