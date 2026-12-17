import type * as THREE from 'three';

/** How well the headset keeps up, counted over the frames the visitor could see. */
export interface XrPacingDiagnostics {
  /** The headset's own rate, or 72 when the browser doesn't say. */
  readonly targetHz: number;
  readonly frames: number;
  /** Frames that took longer than 1.35 times the target time. */
  readonly late: number;
  /** Late frames where the page's own work alone was too long, so a smaller picture could not have helped. */
  readonly lateByWork: number;
  /** Longest gap between two visible frames, in milliseconds. */
  readonly worstMs: number;
  /** The page's own work per frame, in milliseconds, without the graphics chip. */
  readonly workMs: number;
  /** Share of the headset's full picture size in use now, 0 to 1. */
  readonly scale: number;
  /** Smallest picture size used in this visit. */
  readonly lowestScale: number;
  /** Whether this browser really changes the picture size when asked. 'checking' until the first request was tested. */
  readonly liveScale: 'on' | 'checking' | 'unsupported' | 'off';
  /** Softening towards the edges of the view, 0 to 1. */
  readonly foveation: number;
}

/** Runs inside the headset loop, once per visible frame. It must not allocate. */
export interface XrPacing {
  begin(timeMs: number, frame: XRFrame | undefined, camera: THREE.ArrayCamera): void;
  /** The page's own work for this frame is done. */
  end(workMs: number): void;
  diagnostics(): XrPacingDiagnostics;
}
