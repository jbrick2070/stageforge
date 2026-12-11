import {
  EDITOR_VR_MAX_STEREO_CALLS,
  EDITOR_VR_MAX_STEREO_TRIS,
  XR_SHOW_MAX_CALLS_PER_VIEW,
  XR_SHOW_MAX_TRIS_PER_VIEW,
} from '../data/concertOptics';

export type XrAdmissionMode = 'xr-show' | 'editor-vr';

/** Conservative safety reserve subtracted from triangle budget during static admission. */
export const XR_ADMISSION_TRIANGLE_RESERVE = 10_000;
/** Shared untextured InstancedMesh placeholder batch costs 1 draw call per view and 12 triangles per placeholder box. */
export const XR_PLACEHOLDER_BATCH_DRAW_CALLS = 1;
export const XR_PLACEHOLDER_TRIANGLES_PER_MODEL = 12;

export interface XrBaseVenueCost {
  /** Per-eye draw calls for 'xr-show'; stereo total calls for 'editor-vr'. */
  calls: number;
  /** Per-eye triangles for 'xr-show'; stereo total triangles for 'editor-vr'. */
  triangles: number;
}

export interface XrModelCandidate {
  id: string;
  name: string;
  digest: string;
  /** Per-view draw calls of the validated GLB template (or 0 if missing/failed). */
  calls: number;
  /** Per-view triangles of the validated GLB template (or 0 if missing/failed). */
  triangles: number;
  /** True when the validated GLB template is available for full mesh admission. */
  available: boolean;
}

export interface XrAdmissionDecision {
  mode: XrAdmissionMode;
  admittedIds: Set<string>;
  placeholderIds: Set<string>;
  /** Models downgraded specifically because of VR frame-budget caps (excludes missing/failed assets). */
  budgetDowngradedCount: number;
  entryAllowed: boolean;
  projectedCalls: number;
  projectedTriangles: number;
  maxCalls: number;
  maxTriangles: number;
  effectiveMaxTriangles: number;
  notice: string | null;
}

function clampNonNegInt(n: number): number {
  return Number.isFinite(n) && n > 0 ? Math.ceil(n) : 0;
}

/**
 * Deterministic greedy partial admission for custom 3D GLB models in WebXR.
 *
 * Evaluates candidates strictly in `stage.models` array order (eliminating async
 * load-order variance). Rejected or unavailable models share a single untextured
 * instanced placeholder batch (1 draw call per view, 12 tris per box).
 */
export function admitXrCustomModels(
  mode: XrAdmissionMode,
  base: XrBaseVenueCost,
  candidates: readonly XrModelCandidate[],
): XrAdmissionDecision {
  const maxCalls = mode === 'xr-show' ? XR_SHOW_MAX_CALLS_PER_VIEW : EDITOR_VR_MAX_STEREO_CALLS;
  const maxTriangles = mode === 'xr-show' ? XR_SHOW_MAX_TRIS_PER_VIEW : EDITOR_VR_MAX_STEREO_TRIS;
  const effectiveMaxTriangles = Math.max(0, maxTriangles - XR_ADMISSION_TRIANGLE_RESERVE);
  const viewMult = mode === 'xr-show' ? 1 : 2;

  const baseCalls = clampNonNegInt(base.calls);
  const baseTris = clampNonNegInt(base.triangles);

  const admittedIds = new Set<string>();
  const placeholderIds = new Set<string>();

  if (candidates.length === 0) {
    const entryAllowed = baseCalls <= maxCalls && baseTris <= effectiveMaxTriangles;
    return {
      mode,
      admittedIds,
      placeholderIds,
      budgetDowngradedCount: 0,
      entryAllowed,
      projectedCalls: baseCalls,
      projectedTriangles: baseTris,
      maxCalls,
      maxTriangles,
      effectiveMaxTriangles,
      notice: entryAllowed
        ? null
        : 'Base venue exceeds the VR frame budget; reduce rig complexity before entering VR.',
    };
  }

  // Minimum cost floor if every custom model is shown in the 1-draw instanced placeholder batch.
  const allPlaceholderCalls = XR_PLACEHOLDER_BATCH_DRAW_CALLS * viewMult;
  const allPlaceholderTris = candidates.length * XR_PLACEHOLDER_TRIANGLES_PER_MODEL * viewMult;
  if (baseCalls + allPlaceholderCalls > maxCalls || baseTris + allPlaceholderTris > effectiveMaxTriangles) {
    for (const c of candidates) placeholderIds.add(c.id);
    const downgraded = candidates.filter((c) => c.available).length;
    if (mode === 'editor-vr') {
      // Editor-VR suppresses desktop effects after lease entry and relies on runtime fallback for the base venue,
      // so adding custom models never blocks a rig that can enter Editor-VR on its own — downgrade them to placeholders.
      return {
        mode,
        admittedIds,
        placeholderIds,
        budgetDowngradedCount: downgraded,
        entryAllowed: true,
        projectedCalls: baseCalls + allPlaceholderCalls,
        projectedTriangles: baseTris + allPlaceholderTris,
        maxCalls,
        maxTriangles,
        effectiveMaxTriangles,
        notice: downgraded > 0
          ? `${downgraded} of ${candidates.length} custom models shown as placeholders to hold the VR frame budget`
          : null,
      };
    }
    return {
      mode,
      admittedIds,
      placeholderIds,
      budgetDowngradedCount: downgraded,
      entryAllowed: false,
      projectedCalls: baseCalls + allPlaceholderCalls,
      projectedTriangles: baseTris + allPlaceholderTris,
      maxCalls,
      maxTriangles,
      effectiveMaxTriangles,
      notice: 'Scene exceeds the VR frame budget even with custom model placeholders; reduce rig or model complexity before entering VR.',
    };
  }

  // Fast path: if every candidate is available and the entire set fits with zero placeholders, admit all!
  const allAvailable = candidates.every((c) => c.available);
  if (allAvailable) {
    let totalCalls = baseCalls;
    let totalTris = baseTris;
    for (const c of candidates) {
      totalCalls += clampNonNegInt(c.calls) * viewMult;
      totalTris += clampNonNegInt(c.triangles) * viewMult;
    }
    if (totalCalls <= maxCalls && totalTris <= effectiveMaxTriangles) {
      for (const c of candidates) admittedIds.add(c.id);
      return {
        mode,
        admittedIds,
        placeholderIds,
        budgetDowngradedCount: 0,
        entryAllowed: true,
        projectedCalls: totalCalls,
        projectedTriangles: totalTris,
        maxCalls,
        maxTriangles,
        effectiveMaxTriangles,
        notice: null,
      };
    }
  }

  // Greedy partial admission strictly in `stage.models` order.
  // Because at least one model will use the shared placeholder batch (unavailable or over budget),
  // reserve the 1-draw placeholder batch upfront and reserve 12 tris for every rejected/remaining model
  // so admitting model i never invalidates the placeholder floor for later models.
  const batchDrawCalls = XR_PLACEHOLDER_BATCH_DRAW_CALLS * viewMult;
  let admittedCalls = 0;
  let admittedTris = 0;
  let placeholderCount = 0;
  let budgetDowngradedCount = 0;

  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    const remainingAfter = candidates.length - 1 - i;
    if (!c.available) {
      placeholderIds.add(c.id);
      placeholderCount++;
      continue;
    }
    const modelCalls = clampNonNegInt(c.calls) * viewMult;
    const modelTris = clampNonNegInt(c.triangles) * viewMult;
    const neededBatchCalls = batchDrawCalls;
    const worstCasePlaceholderTris = (placeholderCount + remainingAfter) * XR_PLACEHOLDER_TRIANGLES_PER_MODEL * viewMult;

    if (
      baseCalls + admittedCalls + modelCalls + neededBatchCalls <= maxCalls &&
      baseTris + admittedTris + modelTris + worstCasePlaceholderTris <= effectiveMaxTriangles
    ) {
      admittedIds.add(c.id);
      admittedCalls += modelCalls;
      admittedTris += modelTris;
    } else {
      placeholderIds.add(c.id);
      placeholderCount++;
      budgetDowngradedCount++;
    }
  }

  const finalPlaceholderBatchCalls = placeholderCount > 0 ? batchDrawCalls : 0;
  const finalPlaceholderTris = placeholderCount * XR_PLACEHOLDER_TRIANGLES_PER_MODEL * viewMult;
  const projectedCalls = baseCalls + admittedCalls + finalPlaceholderBatchCalls;
  const projectedTriangles = baseTris + admittedTris + finalPlaceholderTris;

  const notice = budgetDowngradedCount > 0
    ? `${budgetDowngradedCount} of ${candidates.length} custom models shown as placeholders to hold the VR frame budget`
    : null;

  return {
    mode,
    admittedIds,
    placeholderIds,
    budgetDowngradedCount,
    entryAllowed: true,
    projectedCalls,
    projectedTriangles,
    maxCalls,
    maxTriangles,
    effectiveMaxTriangles,
    notice,
  };
}
