export const LINKED_VIEW_MODES = ['perspective', 'ortho-top', 'ortho-front', 'ortho-side'] as const;
export type LinkedViewMode = typeof LINKED_VIEW_MODES[number];
export type OrthoViewMode = Exclude<LinkedViewMode, 'perspective'>;

type Coordinates = [number, number, number];

export interface PerspectiveCameraPose {
  position: Coordinates;
  target: Coordinates;
  zoom: number;
}

export interface SectionClipState {
  enabled: boolean;
  axis: 'x' | 'y' | 'z';
  positionM: number;
  invert: boolean;
}

export const DEFAULT_SECTION_CLIP_STATE: Readonly<SectionClipState> = {
  enabled: false, axis: 'x', positionM: 0, invert: false,
};

/** The renderer drops the half-space whose signed distance from the plane is negative. */
export function sectionClipPlane(clip: SectionClipState) {
  if (!clip.enabled) return null;
  const normal: Coordinates = [0, 0, 0];
  const sign = clip.invert ? -1 : 1;
  normal[clip.axis === 'x' ? 0 : clip.axis === 'y' ? 1 : 2] = sign;
  return { normal, constant: clip.positionM === 0 ? 0 : -sign * clip.positionM };
}

const copyPose = (pose: PerspectiveCameraPose): PerspectiveCameraPose => ({
  position: [...pose.position], target: [...pose.target], zoom: pose.zoom,
});

/** Viewport state has no references to authored documents or Three resources. */
export class LinkedViewState {
  private mode: LinkedViewMode = 'perspective';
  private clips = new Map<LinkedViewMode, SectionClipState>();
  private savedPerspective: PerspectiveCameraPose | null = null;

  get viewMode() { return this.mode; }

  setViewMode(mode: LinkedViewMode, perspective: PerspectiveCameraPose) {
    if (this.mode === mode) return null;
    if (this.mode === 'perspective') this.savedPerspective = copyPose(perspective);
    this.mode = mode;
    if (mode !== 'perspective') return null;
    const saved = this.savedPerspective;
    this.savedPerspective = null;
    return saved;
  }

  perspectiveCamera(perspective: PerspectiveCameraPose) {
    return copyPose(this.savedPerspective ?? perspective);
  }

  setSectionClip(mode: LinkedViewMode, clip: SectionClipState) {
    if (!Number.isFinite(clip.positionM)) return;
    this.clips.set(mode, { ...clip });
  }

  sectionClip(mode = this.mode): SectionClipState {
    return { ...(this.clips.get(mode) ?? DEFAULT_SECTION_CLIP_STATE) };
  }
}
