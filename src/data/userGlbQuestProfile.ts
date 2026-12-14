import {
  XR_SHOW_MAX_CALLS_PER_VIEW,
  XR_SHOW_MAX_STEREO_CALLS,
  XR_SHOW_MAX_STEREO_TRIS,
  XR_SHOW_MAX_TRIS_PER_VIEW,
} from './concertOptics';
import type { ValidatedUserGlb } from './userGlb';

export type QuestAssetTierId = 'background' | 'prop' | 'hero';
export type QuestTargetTier = 'auto' | QuestAssetTierId;
export type QuestTierDecidingFactor = 'balanced' | 'triangles' | 'texture';

export interface QuestAssetTier {
  readonly id: QuestAssetTierId;
  readonly label: 'Background prop' | 'Ordinary prop' | 'Hero model';
  /** Nominal lower end of this tier's triangle range (informational guidance only; never a minimum requirement). */
  readonly recommendedMinTriangles: number;
  /** Recommended per-asset triangle ceiling for this tier (advisory; never a hard cap). */
  readonly maxTriangles: number;
  /** Recommended maximum texture width or height (px) for this tier (advisory; never a hard cap). */
  readonly maxTextureDim: 512 | 1024 | 2048;
  readonly textureLabel: '512 px' | '1K' | '2K';
  /** Recommended maximum distinct material slots per glTF mesh across all Quest tiers. */
  readonly maxMaterialsPerMesh: 1;
}

/**
 * Recommended per-asset Meta Quest WebXR content tiers (advisory budgets, never blocking hard caps).
 * Every tier fits strictly inside StageForge's desktop safety caps in `userGlbConstants.ts`.
 */
export const QUEST_ASSET_TIERS: readonly QuestAssetTier[] = Object.freeze([
  Object.freeze({
    id: 'background',
    label: 'Background prop',
    recommendedMinTriangles: 0,
    maxTriangles: 1_500,
    maxTextureDim: 512,
    textureLabel: '512 px',
    maxMaterialsPerMesh: 1,
  }),
  Object.freeze({
    id: 'prop',
    label: 'Ordinary prop',
    recommendedMinTriangles: 1_500,
    maxTriangles: 6_000,
    maxTextureDim: 1024,
    textureLabel: '1K',
    maxMaterialsPerMesh: 1,
  }),
  Object.freeze({
    id: 'hero',
    label: 'Hero model',
    recommendedMinTriangles: 12_000,
    maxTriangles: 25_000,
    maxTextureDim: 2048,
    textureLabel: '2K',
    maxMaterialsPerMesh: 1,
  }),
]);

/**
 * Scene-level XR budget ceilings shared by the venue, lighting rig, crowd, and all placed custom 3D models.
 * Single-sourced directly from `XR_SHOW_MAX_*` in `src/data/concertOptics.ts`.
 */
export const QUEST_SCENE_BUDGET = Object.freeze({
  maxDrawCallsPerView: XR_SHOW_MAX_CALLS_PER_VIEW,
  maxTrianglesPerView: XR_SHOW_MAX_TRIS_PER_VIEW,
  maxStereoDrawCalls: XR_SHOW_MAX_STEREO_CALLS,
  maxStereoTriangles: XR_SHOW_MAX_STEREO_TRIS,
});

export type QuestAssetStatsInput = Pick<
  ValidatedUserGlb,
  | 'triangles'
  | 'drawCallsPerView'
  | 'trianglesPerView'
  | 'maxMaterialsPerMesh'
  | 'multiMaterialMeshCount'
  | 'worstMaterialMesh'
  | 'splitSameMaterialMeshCount'
  | 'maxTextureDim'
  | 'unusedImageCount'
  | 'doubleSidedBlendMaterialCount'
>;

export interface CustomModelsSceneTotals {
  readonly modelCount: number;
  readonly drawCallsPerView: number;
  readonly trianglesPerView: number;
  readonly omittedModelCount?: number;
}

export type QuestOverageKind =
  | 'triangles'
  | 'materials-per-mesh'
  | 'texture-dim'
  | 'model-draw-calls'
  | 'model-triangles-per-view'
  | 'scene-draw-calls'
  | 'scene-triangles-per-view';

export interface QuestBudgetOverage {
  readonly kind: QuestOverageKind;
  readonly actual: number;
  readonly budget: number;
  readonly excess: number;
  readonly message: string;
}

export interface QuestAssetImportReport {
  readonly desktopOk: true;
  readonly desktopBadge: 'Desktop OK';
  readonly questOk: boolean;
  readonly questBadge: 'Quest OK' | 'Over the Quest budget';
  /** Matched Quest tier when `questOk` is true (or explicit `targetTier`), otherwise `null`. */
  readonly matchedTier: QuestAssetTier | null;
  /** Reference tier against which per-asset budgets were evaluated (`hero` when auto-mode exceeds all tiers). */
  readonly referenceTier: QuestAssetTier;
  readonly decidingFactor: QuestTierDecidingFactor;
  readonly overages: readonly QuestBudgetOverage[];
  readonly tips: readonly string[];
  readonly customModelsTotals: CustomModelsSceneTotals;
  /** Plain per-model Quest verdict (`"Quest OK · ..."` or `"Over the Quest budget: ..."`). */
  readonly questHeadline: string;
  /** Combined single-line report (`"Desktop OK · Quest OK · ..."` or `"Desktop OK · Over the Quest budget: ..."`). */
  readonly summary: string;
  /** Scene-level XR ceiling context (never claims the whole scene is Quest OK without knowing venue/rig cost). */
  readonly sceneBudgetNote: string;
}

const EN_US_INT = new Intl.NumberFormat('en-US');

function fmt(n: number): string {
  return EN_US_INT.format(Math.max(0, Math.trunc(n)));
}

function nonNegInt(n: number): number {
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
}

export function getQuestAssetTier(id: QuestAssetTierId): QuestAssetTier {
  const found = QUEST_ASSET_TIERS.find(t => t.id === id);
  return found ?? QUEST_ASSET_TIERS[QUEST_ASSET_TIERS.length - 1];
}

export function sumCustomModelsSceneTotals(
  placements: ReadonlyArray<Pick<ValidatedUserGlb, 'drawCallsPerView' | 'trianglesPerView'>>,
  omittedModelCount = 0,
): CustomModelsSceneTotals {
  let drawCallsPerView = 0;
  let trianglesPerView = 0;
  for (const item of placements) {
    drawCallsPerView += nonNegInt(item.drawCallsPerView);
    trianglesPerView += nonNegInt(item.trianglesPerView);
  }
  const omitted = nonNegInt(omittedModelCount);
  return {
    modelCount: placements.length + omitted,
    drawCallsPerView,
    trianglesPerView,
    ...(omitted > 0 ? { omittedModelCount: omitted } : {}),
  };
}

/**
 * Evaluate an already-validated user GLB against StageForge's advisory Meta Quest asset tiers and
 * enforced per-view XR ceilings (`165` draw calls / `420,000` triangles per view; `330` / `840,000` stereo).
 *
 * Pure and side-effect-free: warns and never throws or blocks placement.
 */
export function evaluateQuestAssetProfile(
  stats: QuestAssetStatsInput,
  options?: {
    targetTier?: QuestTargetTier;
    customModelsTotals?: CustomModelsSceneTotals;
  },
): QuestAssetImportReport {
  const triangles = nonNegInt(stats.triangles);
  const drawCallsPerView = Math.max(1, nonNegInt(stats.drawCallsPerView));
  const trianglesPerView = Math.max(triangles, nonNegInt(stats.trianglesPerView));
  const maxMaterialsPerMesh = nonNegInt(stats.maxMaterialsPerMesh);
  const multiMaterialMeshCount = nonNegInt(stats.multiMaterialMeshCount);
  const splitSameMaterialMeshCount = nonNegInt(stats.splitSameMaterialMeshCount);
  const maxTextureDim = nonNegInt(stats.maxTextureDim);
  const unusedImageCount = nonNegInt(stats.unusedImageCount);
  const doubleSidedBlendMaterialCount = nonNegInt(stats.doubleSidedBlendMaterialCount);

  const rawTotals = options?.customModelsTotals;
  const omittedModels = nonNegInt(rawTotals?.omittedModelCount ?? 0);
  const customModelsTotals: CustomModelsSceneTotals = rawTotals
    ? {
        modelCount: Math.max(1, nonNegInt(rawTotals.modelCount)),
        drawCallsPerView: Math.max(drawCallsPerView, nonNegInt(rawTotals.drawCallsPerView)),
        trianglesPerView: Math.max(trianglesPerView, nonNegInt(rawTotals.trianglesPerView)),
        ...(omittedModels > 0 ? { omittedModelCount: omittedModels } : {}),
      }
    : {
        modelCount: 1,
        drawCallsPerView,
        trianglesPerView,
      };

  const targetTier: QuestTargetTier = options?.targetTier ?? 'auto';
  const heroTier = QUEST_ASSET_TIERS[QUEST_ASSET_TIERS.length - 1];

  let autoMatchedTier: QuestAssetTier | null = null;
  for (const tier of QUEST_ASSET_TIERS) {
    if (
      triangles <= tier.maxTriangles &&
      maxTextureDim <= tier.maxTextureDim &&
      maxMaterialsPerMesh <= tier.maxMaterialsPerMesh
    ) {
      autoMatchedTier = tier;
      break;
    }
  }

  let decidingFactor: QuestTierDecidingFactor = 'balanced';
  const triTierIdx = QUEST_ASSET_TIERS.findIndex(t => triangles <= t.maxTriangles);
  const texTierIdx = QUEST_ASSET_TIERS.findIndex(t => maxTextureDim <= t.maxTextureDim);
  if (triTierIdx >= 0 && texTierIdx >= 0) {
    if (texTierIdx > triTierIdx) decidingFactor = 'texture';
    else if (triTierIdx > texTierIdx) decidingFactor = 'triangles';
  }

  const referenceTier: QuestAssetTier = targetTier === 'auto'
    ? (autoMatchedTier ?? heroTier)
    : getQuestAssetTier(targetTier);

  const overages: QuestBudgetOverage[] = [];

  if (triangles > referenceTier.maxTriangles) {
    const excess = triangles - referenceTier.maxTriangles;
    overages.push({
      kind: 'triangles',
      actual: triangles,
      budget: referenceTier.maxTriangles,
      excess,
      message: `${fmt(triangles)} triangles (+${fmt(excess)} over the ${fmt(referenceTier.maxTriangles)} ${referenceTier.label.toLowerCase()} budget)`,
    });
  }

  if (maxMaterialsPerMesh > referenceTier.maxMaterialsPerMesh) {
    const excess = maxMaterialsPerMesh - referenceTier.maxMaterialsPerMesh;
    const worst = stats.worstMaterialMesh;
    const meshDetail = worst
      ? `Mesh "${worst.name}" uses ${fmt(worst.materials)} materials`
      : `${fmt(maxMaterialsPerMesh)} materials on a single mesh`;
    const multiSuffix = multiMaterialMeshCount > 1
      ? `; ${fmt(multiMaterialMeshCount)} meshes exceed ${referenceTier.maxMaterialsPerMesh}`
      : '';
    overages.push({
      kind: 'materials-per-mesh',
      actual: maxMaterialsPerMesh,
      budget: referenceTier.maxMaterialsPerMesh,
      excess,
      message: `${meshDetail} (+${fmt(excess)} over ${referenceTier.maxMaterialsPerMesh} material per mesh${multiSuffix})`,
    });
  }

  if (maxTextureDim > referenceTier.maxTextureDim) {
    const excess = maxTextureDim - referenceTier.maxTextureDim;
    overages.push({
      kind: 'texture-dim',
      actual: maxTextureDim,
      budget: referenceTier.maxTextureDim,
      excess,
      message: `${fmt(maxTextureDim)} px max texture (+${fmt(excess)} px over the ${fmt(referenceTier.maxTextureDim)} px ${referenceTier.label.toLowerCase()} budget)`,
    });
  }

  if (drawCallsPerView > QUEST_SCENE_BUDGET.maxDrawCallsPerView) {
    const excess = drawCallsPerView - QUEST_SCENE_BUDGET.maxDrawCallsPerView;
    overages.push({
      kind: 'model-draw-calls',
      actual: drawCallsPerView,
      budget: QUEST_SCENE_BUDGET.maxDrawCallsPerView,
      excess,
      message: `${fmt(drawCallsPerView)} draw calls per view (+${fmt(excess)} over the ${fmt(QUEST_SCENE_BUDGET.maxDrawCallsPerView)} per-view XR ceiling)`,
    });
  } else if (
    customModelsTotals.modelCount > 1 &&
    customModelsTotals.drawCallsPerView > QUEST_SCENE_BUDGET.maxDrawCallsPerView
  ) {
    const excess = customModelsTotals.drawCallsPerView - QUEST_SCENE_BUDGET.maxDrawCallsPerView;
    overages.push({
      kind: 'scene-draw-calls',
      actual: customModelsTotals.drawCallsPerView,
      budget: QUEST_SCENE_BUDGET.maxDrawCallsPerView,
      excess,
      message: `Custom models together use ${fmt(customModelsTotals.drawCallsPerView)} draw calls per view (+${fmt(excess)} over the ${fmt(QUEST_SCENE_BUDGET.maxDrawCallsPerView)} per-view XR ceiling)`,
    });
  }

  if (trianglesPerView > QUEST_SCENE_BUDGET.maxTrianglesPerView) {
    const excess = trianglesPerView - QUEST_SCENE_BUDGET.maxTrianglesPerView;
    overages.push({
      kind: 'model-triangles-per-view',
      actual: trianglesPerView,
      budget: QUEST_SCENE_BUDGET.maxTrianglesPerView,
      excess,
      message: `${fmt(trianglesPerView)} rendered triangles per view (+${fmt(excess)} over the ${fmt(QUEST_SCENE_BUDGET.maxTrianglesPerView)} per-view XR ceiling)`,
    });
  } else if (
    customModelsTotals.modelCount > 1 &&
    customModelsTotals.trianglesPerView > QUEST_SCENE_BUDGET.maxTrianglesPerView
  ) {
    const excess = customModelsTotals.trianglesPerView - QUEST_SCENE_BUDGET.maxTrianglesPerView;
    overages.push({
      kind: 'scene-triangles-per-view',
      actual: customModelsTotals.trianglesPerView,
      budget: QUEST_SCENE_BUDGET.maxTrianglesPerView,
      excess,
      message: `Custom models together use ${fmt(customModelsTotals.trianglesPerView)} rendered triangles per view (+${fmt(excess)} over the ${fmt(QUEST_SCENE_BUDGET.maxTrianglesPerView)} per-view XR ceiling)`,
    });
  }

  const tips: string[] = [];
  if (targetTier === 'auto' && decidingFactor === 'texture' && triTierIdx >= 0 && autoMatchedTier) {
    const lowerTier = QUEST_ASSET_TIERS[triTierIdx];
    tips.push(
      `Texture resolution (${fmt(maxTextureDim)} px) promotes a ${fmt(triangles)}-triangle mesh from ${lowerTier.label} to ${autoMatchedTier.label} — resize to ${fmt(lowerTier.maxTextureDim)} px if used as a ${lowerTier.label.toLowerCase()}.`,
    );
  }
  if (splitSameMaterialMeshCount > 0) {
    tips.push(
      `${fmt(splitSameMaterialMeshCount)} ${splitSameMaterialMeshCount === 1 ? 'mesh splits' : 'meshes split'} one material across multiple primitives — run gltf-transform join to merge static draw calls.`,
    );
  }
  if (unusedImageCount > 0) {
    tips.push(
      `${fmt(unusedImageCount)} embedded ${unusedImageCount === 1 ? 'image is' : 'images are'} not used by active materials — strip unused textures or run gltf-transform prune to shrink texture memory.`,
    );
  }
  if (doubleSidedBlendMaterialCount > 0) {
    tips.push(
      `${fmt(doubleSidedBlendMaterialCount)} double-sided alpha-blended ${doubleSidedBlendMaterialCount === 1 ? 'material renders' : 'materials render'} in 2 passes per view.`,
    );
  }

  const questOk = overages.length === 0;
  const matchedTier: QuestAssetTier | null = questOk ? referenceTier : null;

  let questHeadline: string;
  if (questOk && matchedTier) {
    const triDesc = targetTier === 'auto' && decidingFactor === 'triangles' && matchedTier.id !== 'background'
      ? `${fmt(triangles)} tris [${matchedTier.label.toLowerCase()} tier]`
      : `${fmt(triangles)} tris`;
    const texDesc = maxTextureDim > 0
      ? (targetTier === 'auto' && decidingFactor === 'texture'
          ? `${fmt(maxTextureDim)} px max texture [${matchedTier.textureLabel} tier]`
          : `${fmt(maxTextureDim)} px max texture`)
      : 'untextured';
    const matDesc = maxMaterialsPerMesh === 0 ? 'no active meshes' : '1 material/mesh';
    const callDesc = `${fmt(drawCallsPerView)} ${drawCallsPerView === 1 ? 'draw call' : 'draw calls'}/view`;
    questHeadline = `Quest OK · ${matchedTier.label} (${triDesc}, ${texDesc}, ${matDesc}, ${callDesc})`;
  } else {
    questHeadline = `Over the Quest budget: ${overages.map(o => o.message).join('; ')}`;
  }

  const omittedSuffix = omittedModels > 0
    ? ` (${fmt(omittedModels)} uncached/placeholder ${omittedModels === 1 ? 'model' : 'models'} not included in mesh totals.)`
    : '';
  const sceneBudgetNote =
    `Custom models use ${fmt(customModelsTotals.drawCallsPerView)} of ${fmt(QUEST_SCENE_BUDGET.maxDrawCallsPerView)} draw calls ` +
    `and ${fmt(customModelsTotals.trianglesPerView)} of ${fmt(QUEST_SCENE_BUDGET.maxTrianglesPerView)} triangles per view ` +
    `(${fmt(QUEST_SCENE_BUDGET.maxStereoDrawCalls)} calls / ${fmt(QUEST_SCENE_BUDGET.maxStereoTriangles)} triangles across both eyes). ` +
    'The venue, lighting rig, and XR safety reserve share this ceiling; models that do not fit in XR Show render as bounding-box placeholders.' +
    omittedSuffix;

  return {
    desktopOk: true,
    desktopBadge: 'Desktop OK',
    questOk,
    questBadge: questOk ? 'Quest OK' : 'Over the Quest budget',
    matchedTier,
    referenceTier,
    decidingFactor,
    overages,
    tips,
    customModelsTotals,
    questHeadline,
    summary: `Desktop OK · ${questHeadline}`,
    sceneBudgetNote,
  };
}
