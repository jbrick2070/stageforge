import type { SongSectionsStatus } from '../audio/songSections';

export interface EasyCoachProps {
  hasRecipe: boolean;
  songState: SongSectionsStatus['state'];
  playing: boolean;
  clipOpened: boolean;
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
  clipOpened,
  phone = false,
  onDone,
}: EasyCoachProps) {
  const doneFlags = [hasRecipe, songState !== 'none', playing, clipOpened];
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
          onClick={onDone}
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
          <button type="button" data-testid="easy-coach-done" className="easy-btn easy-btn--primary" onClick={onDone}>
            Done
          </button>
        </div>
      ) : (
        <button type="button" data-testid="easy-coach-skip" className="easy-btn" onClick={onDone}>
          Skip
        </button>
      )}
    </aside>
  );
}
