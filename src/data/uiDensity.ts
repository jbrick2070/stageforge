import { isViewerUrlSearch } from '../viewer/capabilities';
import type { HelpLaunchTarget } from '../components/HelpTutorialModal';

export type UiDensity = 'focused' | 'full';

export const UI_DENSITY_STORAGE_KEY = 'stageforge.uiDensity.v1';

export interface UiDensityEnv {
  webdriver?: boolean;
  stored?: string | null;
}

/**
 * Resolve the initial Studio toolbar density (`focused` vs `full`).
 * - Explicit URL params (`?ui=focused|full` or `?density=focused|full`) always win.
 * - Automation (`navigator.webdriver`), `?probe`, and `?view` default to `full`
 *   so existing test harnesses keep the legacy full toolbar unless they opt into `focused`.
 * - Real users default to the clean `focused` mode (Watch · Play · Build · Pro + Pro Tools & I/O),
 *   respecting their device-local preference in localStorage.
 */
export function resolveInitialUiDensity(search: string, env: UiDensityEnv = {}): UiDensity {
  const params = new URLSearchParams(search);
  const explicit = (params.get('ui') ?? params.get('density') ?? '').trim().toLowerCase();
  if (explicit === 'focused') return 'focused';
  if (explicit === 'full') return 'full';

  if (params.has('probe') || isViewerUrlSearch(search) || env.webdriver === true) {
    return 'full';
  }

  if (env.stored === 'focused' || env.stored === 'full') {
    return env.stored;
  }

  return 'focused';
}

export function readStoredUiDensity(): UiDensity | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(UI_DENSITY_STORAGE_KEY);
    return raw === 'focused' || raw === 'full' ? raw : null;
  } catch {
    return null;
  }
}

export function writeStoredUiDensity(density: UiDensity): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(UI_DENSITY_STORAGE_KEY, density);
  } catch {
    // Ignore storage quota or private-mode restrictions.
  }
}

export const PRO_ON_PHONE_NOTICE =
  'Pro tools need a bigger screen. Use a tablet or computer for stage design, rigging and output.';

const PRO_HELP_TARGETS: readonly HelpLaunchTarget[] = [
  'stageDesigner',
  'rigBuilder',
  'showControl',
  'dmxMonitor',
  'preflight',
  'paperwork',
];

export function isProAllowed(phoneLayout: boolean, ioActive: boolean): boolean {
  return !(phoneLayout && !ioActive);
}

export function shownUiDensity(density: UiDensity, proAllowed: boolean): UiDensity {
  return proAllowed ? density : 'focused';
}

export function helpTargetNeedsPro(target: string): boolean {
  return PRO_HELP_TARGETS.includes(target as HelpLaunchTarget);
}
