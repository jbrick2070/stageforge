export type GuideFlagName = 'played' | 'clip';

const GUIDE_KEYS: Record<GuideFlagName, string> = {
  played: 'stageforge.guide-played.v1',
  clip: 'stageforge.guide-clip.v1',
};

function safeSessionStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

export function readGuideFlag(name: GuideFlagName): boolean {
  const storage = safeSessionStorage();
  if (!storage) return false;
  try {
    return storage.getItem(GUIDE_KEYS[name]) === '1';
  } catch {
    return false;
  }
}

export function setGuideFlag(name: GuideFlagName): void {
  const storage = safeSessionStorage();
  if (!storage) return;
  try {
    storage.setItem(GUIDE_KEYS[name], '1');
  } catch {
    // Ignore storage errors (private windows / quota).
  }
}

export function clearGuideFlags(): void {
  const storage = safeSessionStorage();
  if (!storage) return;
  try {
    storage.removeItem(GUIDE_KEYS.played);
    storage.removeItem(GUIDE_KEYS.clip);
  } catch {
    // Ignore storage errors.
  }
}
