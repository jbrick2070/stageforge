import type { RigConfig } from '../types/show';
import { isSignalTower } from './signalTower';

/**
 * Stable per-show Saved Camera Shots key derived from the active rig, so history that restores a rig also
 * restores the key the Capture modal reads (QA S2). Concert acts override it at the call site.
 */
export function deriveShowShotDocumentId(rig: RigConfig): string {
  if (isSignalTower(rig)) return 'workspace:signal-tower';
  const signature = `${rig.venue}|${rig.name.trim().toLowerCase() || 'untitled'}`;
  let hash = 2166136261;
  for (let i = 0; i < signature.length; i++) {
    hash ^= signature.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `show:${rig.venue}:${(hash >>> 0).toString(16).padStart(8, '0')}`;
}
