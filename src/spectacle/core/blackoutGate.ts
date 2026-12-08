/**
 * Wave F `FL4`: authoritative spectacle blackout gate.
 *
 * Operator blackout, the dark demo opening, or a closed spectacle master (`<= 0.001`) hide every spectacle
 * subsystem group AND the Studio placement-marker group, and force zero emission — on the same frame.
 */

export const SPECTACLE_MASTER_EPSILON = 0.001;

export function isSpectacleBlackedOut(blackoutActive: boolean, darkOpening: boolean, spectacleMaster: number): boolean {
  return blackoutActive || darkOpening || !(spectacleMaster > SPECTACLE_MASTER_EPSILON);
}

export interface BlackoutGatedGroup {
  group: { visible: boolean };
  zeroEmission?(): void;
}

/**
 * Enforce visibility + zero emission. Returns `true` when the gate is closed (callers skip all emission work).
 * When open, subsystem groups are made visible again; the marker group follows `markersAllowed`.
 */
export function enforceSpectacleBlackout(
  blackedOut: boolean,
  subsystems: Iterable<BlackoutGatedGroup>,
  markerGroup: { visible: boolean } | null,
  markersAllowed: boolean,
): boolean {
  for (const entry of subsystems) {
    if (blackedOut) {
      entry.group.visible = false;
      entry.zeroEmission?.();
    } else {
      entry.group.visible = true;
    }
  }
  if (markerGroup) markerGroup.visible = !blackedOut && markersAllowed;
  return blackedOut;
}
