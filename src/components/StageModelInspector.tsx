import { useEffect, useRef, useState } from 'react';
import { getCachedAsset, putCachedAsset } from '../data/assetCache';
import { summarizeStageModelsHealth } from '../data/userGlbLoader';
import { MAX_RETAINED_BUNDLE_ASSET_BYTES, sha256, type BundleAssetInput } from '../data/bundleAssets';
import { formatMetresOrFeet } from '../data/fixtureDrag';
import type { StageLayoutModel } from '../data/showFile';
import {
  convertModelBoundsUnit,
  createModelGlbBundleAsset,
  createStageModel,
  MAX_STAGE_MODELS,
  modelScaledDimensions,
} from '../data/stageModels';
import {
  checkSceneModelBudgets,
  MAX_USER_GLB_BYTES,
  MODEL_SOURCE_UNITS,
  scaleBoundsByUnit,
  validateUserGlb,
  type ModelSourceUnit,
  type ValidatedUserGlb,
} from '../data/userGlb';
import {
  evaluateQuestAssetProfile,
  QUEST_ASSET_TIERS,
  sumCustomModelsSceneTotals,
  type CustomModelsSceneTotals,
  type QuestAssetStatsInput,
  type QuestTargetTier,
} from '../data/userGlbQuestProfile';

export interface PendingGlbImportPreview {
  fileName: string;
  bytes: Uint8Array;
  digest: string;
  rawStats: ValidatedUserGlb;
  sourceUnit: ModelSourceUnit;
  autoGround: boolean;
}

export interface GlbImportPreviewController {
  pendingPreview: PendingGlbImportPreview | null;
  previewSceneTotals: CustomModelsSceneTotals | undefined;
  importUnit: ModelSourceUnit;
  setImportUnit: (unit: ModelSourceUnit) => void;
  validating: boolean;
  placing: boolean;
  startPreviewFromFile: (file: File | undefined) => Promise<void>;
  setPreviewUnit: (unit: ModelSourceUnit) => void;
  setPreviewAutoGround: (autoGround: boolean) => void;
  confirmPlace: () => Promise<void>;
  cancelPreview: (announce?: boolean) => void;
}

interface UseGlbImportPreviewOptions {
  models: readonly StageLayoutModel[];
  availableDigests?: readonly string[];
  retainedBytes?: number;
  resolveAssetBytes?: (digest: string) => Uint8Array | undefined;
  draftGeneration: number;
  onImportModel: (
    model: StageLayoutModel,
    assetInput: BundleAssetInput,
    stats: ValidatedUserGlb,
    expectedGeneration: number,
  ) => boolean | void;
  onError: (message: string) => void;
  onStatus: (message: string) => void;
}

function round4(n: number): number {
  return Number(n.toFixed(4));
}

const MAX_VALIDATED_GLB_CACHE = 128;
const validatedGlbByDigest = new Map<string, ValidatedUserGlb | Error>();

function validateUserGlbCached(digest: string, bytes: Uint8Array, unit: ModelSourceUnit = 'm'): ValidatedUserGlb {
  const existing = validatedGlbByDigest.get(digest);
  if (existing) {
    if (existing instanceof Error) throw existing;
    return unit === 'm' ? existing : { ...existing, bounds: scaleBoundsByUnit(existing.rawBounds, unit) };
  }
  try {
    const parsedM = validateUserGlb(bytes, 'm');
    if (validatedGlbByDigest.size >= MAX_VALIDATED_GLB_CACHE) {
      const oldest = validatedGlbByDigest.keys().next().value;
      if (oldest !== undefined) validatedGlbByDigest.delete(oldest);
    }
    validatedGlbByDigest.set(digest, parsedM);
    return unit === 'm' ? parsedM : { ...parsedM, bounds: scaleBoundsByUnit(parsedM.rawBounds, unit) };
  } catch (err) {
    const errorObj = err instanceof Error ? err : new Error('Stored GLB exceeds current validation limits.');
    if (validatedGlbByDigest.size >= MAX_VALIDATED_GLB_CACHE) {
      const oldest = validatedGlbByDigest.keys().next().value;
      if (oldest !== undefined) validatedGlbByDigest.delete(oldest);
    }
    validatedGlbByDigest.set(digest, errorObj);
    throw errorObj;
  }
}

/**
 * Lifted pre-placement GLB preview state held in `StageDesigner` so changing plan selections never
 * drops an active preview, Escape cancels the preview before closing the designer, and zero
 * IndexedDB writes or draft edits occur until the operator clicks `Place model` (preserving Fable Q1).
 */
export function useGlbImportPreview({
  models,
  availableDigests,
  retainedBytes = 0,
  resolveAssetBytes,
  draftGeneration,
  onImportModel,
  onError,
  onStatus,
}: UseGlbImportPreviewOptions): GlbImportPreviewController {
  const mountedRef = useRef(true);
  const validationTokenRef = useRef(0);
  const placingRef = useRef(false);
  const statsCacheRef = useRef(
    new Map<
      string,
      Pick<ValidatedUserGlb, 'triangles' | 'decodedTextureBytes' | 'drawCallsPerView' | 'trianglesPerView'>
    >(),
  );
  const latestRef = useRef({
    models,
    availableDigests,
    retainedBytes,
    resolveAssetBytes,
    draftGeneration,
    onImportModel,
    onError,
    onStatus,
  });
  latestRef.current = {
    models,
    availableDigests,
    retainedBytes,
    resolveAssetBytes,
    draftGeneration,
    onImportModel,
    onError,
    onStatus,
  };

  const [importUnit, setImportUnitState] = useState<ModelSourceUnit>('m');
  const [validating, setValidating] = useState(false);
  const [placing, setPlacing] = useState(false);
  const [pendingPreview, setPendingPreview] = useState<PendingGlbImportPreview | null>(null);
  const [, setStatsCacheRev] = useState(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      validationTokenRef.current++;
    };
  }, []);

  const populateExistingModelStats = async (currentModels: readonly StageLayoutModel[]): Promise<boolean> => {
    let added = false;
    for (const existing of currentModels) {
      if (statsCacheRef.current.has(existing.assetSha256)) continue;
      let existingBytes = latestRef.current.resolveAssetBytes?.(existing.assetSha256);
      if (!existingBytes) {
        const cached = await getCachedAsset(existing.assetSha256);
        existingBytes = cached?.bytes;
      }
      if (existingBytes) {
        try {
          const s = validateUserGlbCached(existing.assetSha256, existingBytes, existing.sourceUnit);
          statsCacheRef.current.set(existing.assetSha256, {
            triangles: s.triangles,
            decodedTextureBytes: s.decodedTextureBytes,
            drawCallsPerView: s.drawCallsPerView,
            trianglesPerView: s.trianglesPerView,
          });
          added = true;
        } catch {
          // Invalid legacy bytes stay placeholder at runtime.
        }
      }
    }
    return added;
  };

  const modelsPlacementKey = models.map(m => `${m.id}:${m.assetSha256}`).join('|');
  useEffect(() => {
    if (!pendingPreview) return;
    let cancelled = false;
    void populateExistingModelStats(models).then(added => {
      if (!cancelled && added && mountedRef.current) {
        setStatsCacheRev(r => r + 1);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [Boolean(pendingPreview), modelsPlacementKey]);

  const setImportUnit = (unit: ModelSourceUnit) => {
    setImportUnitState(unit);
    setPendingPreview(prev => (prev ? { ...prev, sourceUnit: unit } : null));
  };

  const setPreviewUnit = (unit: ModelSourceUnit) => {
    setImportUnitState(unit);
    setPendingPreview(prev => (prev ? { ...prev, sourceUnit: unit } : null));
  };

  const setPreviewAutoGround = (autoGround: boolean) => {
    setPendingPreview(prev => (prev ? { ...prev, autoGround } : null));
  };

  const cancelPreview = (announce = true) => {
    if (placingRef.current) return;
    validationTokenRef.current++;
    setValidating(false);
    setPendingPreview(null);
    if (announce) {
      latestRef.current.onStatus('GLB import cancelled.');
    }
  };

  const startPreviewFromFile = async (file: File | undefined): Promise<void> => {
    if (!file || placingRef.current) return;
    const token = ++validationTokenRef.current;
    const initial = latestRef.current;
    if (initial.models.length >= MAX_STAGE_MODELS) {
      initial.onError(`A stage can hold up to ${MAX_STAGE_MODELS} custom 3D models.`);
      return;
    }
    if (file.size > MAX_USER_GLB_BYTES) {
      initial.onError(`This GLB exceeds the ${MAX_USER_GLB_BYTES / (1024 * 1024)} MiB per-model limit.`);
      return;
    }

    setValidating(true);
    try {
      const arrayBuf = await file.arrayBuffer();
      if (!mountedRef.current || validationTokenRef.current !== token) return;
      const bytes = new Uint8Array(arrayBuf);
      const unitAtParse = importUnit;
      const rawStats = validateUserGlb(bytes, unitAtParse);
      const digest = await sha256(bytes);
      if (!mountedRef.current || validationTokenRef.current !== token) return;
      if (!validatedGlbByDigest.has(digest)) {
        if (validatedGlbByDigest.size >= MAX_VALIDATED_GLB_CACHE) {
          const oldest = validatedGlbByDigest.keys().next().value;
          if (oldest !== undefined) validatedGlbByDigest.delete(oldest);
        }
        validatedGlbByDigest.set(
          digest,
          unitAtParse === 'm' ? rawStats : { ...rawStats, bounds: scaleBoundsByUnit(rawStats.rawBounds, 'm') },
        );
      }

      const currentModels = latestRef.current.models;
      if (currentModels.length >= MAX_STAGE_MODELS) {
        throw new Error(`A stage can hold up to ${MAX_STAGE_MODELS} custom 3D models.`);
      }
      const alreadyStored = latestRef.current.availableDigests?.includes(digest) ?? false;
      if (!alreadyStored && latestRef.current.retainedBytes + bytes.byteLength > MAX_RETAINED_BUNDLE_ASSET_BYTES) {
        throw new Error('Adding this GLB exceeds the 256 MiB retained bundle asset budget.');
      }

      await populateExistingModelStats(currentModels);
      if (!mountedRef.current || validationTokenRef.current !== token) return;

      statsCacheRef.current.set(digest, {
        triangles: rawStats.triangles,
        decodedTextureBytes: rawStats.decodedTextureBytes,
        drawCallsPerView: rawStats.drawCallsPerView,
        trianglesPerView: rawStats.trianglesPerView,
      });
      const liveModels = latestRef.current.models;
      const budget = checkSceneModelBudgets([...liveModels.map(m => m.assetSha256), digest], statsCacheRef.current);
      if (budget.error) throw new Error(budget.error);

      const existingEntries = liveModels.map(m => statsCacheRef.current.get(m.assetSha256));
      const placements = [
        ...existingEntries.filter((entry): entry is NonNullable<typeof entry> => entry !== undefined),
        rawStats,
      ];
      const omittedExisting = existingEntries.filter(entry => entry === undefined).length;
      const previewReport = evaluateQuestAssetProfile(rawStats, {
        customModelsTotals: sumCustomModelsSceneTotals(placements, omittedExisting),
      });
      const questStatusSuffix = previewReport.questOk
        ? ` (${previewReport.desktopBadge} · ${previewReport.questBadge})`
        : ` (${previewReport.desktopBadge} · ${previewReport.questHeadline})`;

      setPendingPreview({
        fileName: file.name,
        bytes,
        digest,
        rawStats,
        sourceUnit: unitAtParse,
        autoGround: true,
      });
      latestRef.current.onStatus(
        rawStats.warnings.length > 0
          ? `Review ${file.name} before placing — ${rawStats.warnings[0]}${questStatusSuffix}`
          : `Review ${file.name} dimensions, unit, and pivot, then click Place model.${questStatusSuffix}`,
      );
    } catch (error) {
      if (mountedRef.current && validationTokenRef.current === token) {
        latestRef.current.onError(error instanceof Error ? error.message : 'Could not import this GLB model.');
      }
    } finally {
      if (mountedRef.current && validationTokenRef.current === token) {
        setValidating(false);
      }
    }
  };

  const confirmPlace = async (): Promise<void> => {
    if (!pendingPreview || placingRef.current || validating) return;
    const candidate = pendingPreview;
    const clickGeneration = latestRef.current.draftGeneration;
    placingRef.current = true;
    setPlacing(true);
    try {
      const currentModels = latestRef.current.models;
      if (currentModels.length >= MAX_STAGE_MODELS) {
        throw new Error(`A stage can hold up to ${MAX_STAGE_MODELS} custom 3D models.`);
      }
      const alreadyStored = latestRef.current.availableDigests?.includes(candidate.digest) ?? false;
      if (!alreadyStored && latestRef.current.retainedBytes + candidate.bytes.byteLength > MAX_RETAINED_BUNDLE_ASSET_BYTES) {
        throw new Error('Adding this GLB exceeds the 256 MiB retained bundle asset budget.');
      }

      await populateExistingModelStats(currentModels);
      if (!mountedRef.current) return;
      if (latestRef.current.draftGeneration !== clickGeneration) {
        latestRef.current.onError('Stage draft changed while placing GLB — please click Place model again.');
        return;
      }

      statsCacheRef.current.set(candidate.digest, {
        triangles: candidate.rawStats.triangles,
        decodedTextureBytes: candidate.rawStats.decodedTextureBytes,
        drawCallsPerView: candidate.rawStats.drawCallsPerView,
        trianglesPerView: candidate.rawStats.trianglesPerView,
      });
      const liveModels = latestRef.current.models;
      if (liveModels.length >= MAX_STAGE_MODELS) {
        throw new Error(`A stage can hold up to ${MAX_STAGE_MODELS} custom 3D models.`);
      }
      const budget = checkSceneModelBudgets([...liveModels.map(m => m.assetSha256), candidate.digest], statsCacheRef.current);
      if (budget.error) throw new Error(budget.error);

      // Fable Q1: Write asset bytes to IndexedDB BEFORE persisting the local draft reference.
      const cachedOk = await putCachedAsset(candidate.digest, candidate.bytes, {
        mime: 'model/gltf-binary',
        name: candidate.fileName,
      });
      if (!mountedRef.current) return;
      if (latestRef.current.draftGeneration !== clickGeneration) {
        latestRef.current.onError('Stage draft changed while placing GLB — please click Place model again.');
        return;
      }

      const scaledBounds = scaleBoundsByUnit(candidate.rawStats.rawBounds, candidate.sourceUnit);
      const model = createStageModel({
        name: candidate.fileName,
        assetSha256: candidate.digest,
        bounds: scaledBounds,
        sourceUnit: candidate.sourceUnit,
        autoGround: candidate.autoGround,
      });
      const bundleInput = await createModelGlbBundleAsset(candidate.fileName, candidate.bytes, candidate.digest);
      if (!mountedRef.current) return;
      if (latestRef.current.draftGeneration !== clickGeneration) {
        latestRef.current.onError('Stage draft changed while placing GLB — please click Place model again.');
        return;
      }

      const placedStats: ValidatedUserGlb = { ...candidate.rawStats, bounds: scaledBounds };
      const accepted = latestRef.current.onImportModel(model, bundleInput, placedStats, clickGeneration);
      if (accepted === false) return;

      setPendingPreview(prev => (prev === candidate ? null : prev));
      const warningSuffix = candidate.rawStats.warnings.length > 0 ? ` ${candidate.rawStats.warnings.join(' ')}` : '';
      latestRef.current.onStatus(
        cachedOk
          ? `Imported ${model.name} (${candidate.rawStats.triangles.toLocaleString()} tris).${warningSuffix}`
          : `Imported ${model.name} (${candidate.rawStats.triangles.toLocaleString()} tris). Browser storage is unavailable — save a Show Bundle to keep this model after reload.${warningSuffix}`,
      );
    } catch (error) {
      if (mountedRef.current) {
        latestRef.current.onError(error instanceof Error ? error.message : 'Could not place this GLB model.');
      }
    } finally {
      placingRef.current = false;
      if (mountedRef.current) setPlacing(false);
    }
  };

  const previewSceneTotals: CustomModelsSceneTotals | undefined = (() => {
    if (!pendingPreview) return undefined;
    const entries = models.map(m => statsCacheRef.current.get(m.assetSha256));
    const known = entries.filter((entry): entry is NonNullable<typeof entry> => entry !== undefined);
    const omitted = entries.length - known.length;
    return sumCustomModelsSceneTotals([...known, pendingPreview.rawStats], omitted);
  })();

  return {
    pendingPreview,
    previewSceneTotals,
    importUnit,
    setImportUnit,
    validating,
    placing,
    startPreviewFromFile,
    setPreviewUnit,
    setPreviewAutoGround,
    confirmPlace,
    cancelPreview,
  };
}

function QuestAssetReportBlock({
  stats,
  customModelsTotals,
  resetKey,
  testIdPrefix,
}: {
  stats: QuestAssetStatsInput;
  customModelsTotals?: CustomModelsSceneTotals;
  resetKey: string;
  testIdPrefix: 'glb-preview' | 'selected-model';
}) {
  const [targetTier, setTargetTier] = useState<QuestTargetTier>('auto');
  useEffect(() => {
    setTargetTier('auto');
  }, [resetKey]);
  const report = evaluateQuestAssetProfile(stats, { targetTier, customModelsTotals });

  return (
    <div
      className="rounded border border-white/10 bg-black/25 px-2 py-1.5 space-y-1"
      data-testid={`${testIdPrefix}-quest-report`}
      data-quest-ok={String(report.questOk)}
    >
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span
            className="inline-flex items-center rounded bg-emerald-500/20 border border-emerald-400/40 px-1.5 py-0.5 text-[11px] font-medium text-emerald-200"
            data-testid={`${testIdPrefix}-desktop-badge`}
          >
            {report.desktopBadge}
          </span>
          <span
            className={
              report.questOk
                ? 'inline-flex items-center rounded bg-emerald-500/20 border border-emerald-400/40 px-1.5 py-0.5 text-[11px] font-medium text-emerald-200'
                : 'inline-flex items-center rounded bg-amber-500/20 border border-amber-400/45 px-1.5 py-0.5 text-[11px] font-medium text-amber-200'
            }
            data-testid={`${testIdPrefix}-quest-badge`}
          >
            {report.questBadge}
          </span>
        </div>
        <label className="flex items-center gap-1 text-[11px] text-zinc-300">
          <span>Role</span>
          <select
            aria-label="Quest budget role"
            data-testid={`${testIdPrefix}-quest-role`}
            className="rounded border border-white/15 bg-zinc-900 px-1 py-0.5 text-[11px] text-zinc-100"
            value={targetTier}
            onChange={e => setTargetTier(e.target.value as QuestTargetTier)}
          >
            <option value="auto">Auto tier</option>
            {QUEST_ASSET_TIERS.map(t => (
              <option key={t.id} value={t.id}>
                {t.label} (≤{t.maxTriangles.toLocaleString('en-US')} tris, {t.textureLabel})
              </option>
            ))}
          </select>
        </label>
      </div>
      <p
        className={report.questOk ? 'sd-note text-emerald-200' : 'sd-note text-amber-300'}
        data-testid={`${testIdPrefix}-quest-headline`}
      >
        {report.questHeadline}
      </p>
      <p className="sd-note text-zinc-400" data-testid={`${testIdPrefix}-quest-scene-note`}>
        {report.sceneBudgetNote}
      </p>
      {report.tips.length > 0 && (
        <div className="space-y-0.5" data-testid={`${testIdPrefix}-quest-tips`}>
          {report.tips.map((tip, idx) => (
            <p key={idx} className="sd-note text-zinc-400">{tip}</p>
          ))}
        </div>
      )}
    </div>
  );
}

export function GlbImportPreviewCard({
  preview,
  customModelsTotals,
  displayUnit,
  placing,
  validating = false,
  onChangeUnit,
  onChangeAutoGround,
  onConfirmPlace,
  onCancel,
}: {
  preview: PendingGlbImportPreview;
  customModelsTotals?: CustomModelsSceneTotals;
  displayUnit: 'm' | 'ft';
  placing: boolean;
  validating?: boolean;
  onChangeUnit: (unit: ModelSourceUnit) => void;
  onChangeAutoGround: (autoGround: boolean) => void;
  onConfirmPlace: () => void;
  onCancel: () => void;
}) {
  const busy = placing || validating;
  const scaledBounds = scaleBoundsByUnit(preview.rawStats.rawBounds, preview.sourceUnit);
  const dims = modelScaledDimensions({ bounds: scaledBounds, scale: 1 });
  const baseShiftM = round4(-scaledBounds.min[1]);
  const cleanLabel = preview.fileName.replace(/\.glb$/i, '').trim() || 'Custom 3D model';

  return (
    <div
      className="rounded border border-white/15 bg-white/5 px-2 py-1.5 space-y-2 text-xs"
      role="region"
      aria-label="GLB import preview"
      data-testid="glb-import-preview"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium">Preview 3D model: {cleanLabel}</span>
      </div>
      <p className="sd-note" data-testid="glb-preview-dimensions">
        Scaled size: {formatMetresOrFeet(dims.width, displayUnit)} W × {formatMetresOrFeet(dims.depth, displayUnit)} D × {formatMetresOrFeet(dims.height, displayUnit)} H
      </p>
      <p className="sd-note" data-testid="glb-preview-bounds">
        Bounds (m): X [{scaledBounds.min[0]} .. {scaledBounds.max[0]}], Y [{scaledBounds.min[1]} .. {scaledBounds.max[1]}], Z [{scaledBounds.min[2]} .. {scaledBounds.max[2]}]
      </p>
      <p className="sd-note">
        {preview.rawStats.triangles.toLocaleString()} tris · {preview.rawStats.meshes} {preview.rawStats.meshes === 1 ? 'mesh' : 'meshes'} · {preview.rawStats.materials} {preview.rawStats.materials === 1 ? 'material' : 'materials'} · {preview.rawStats.textureCount} {preview.rawStats.textureCount === 1 ? 'texture' : 'textures'}
      </p>
      <QuestAssetReportBlock
        stats={preview.rawStats}
        customModelsTotals={customModelsTotals}
        resetKey={preview.digest}
        testIdPrefix="glb-preview"
      />
      <label className="sd-field">
        <span>Preview source unit</span>
        <select
          aria-label="Preview model unit"
          value={preview.sourceUnit}
          disabled={busy}
          onChange={e => onChangeUnit(e.target.value as ModelSourceUnit)}
        >
          {MODEL_SOURCE_UNITS.map(u => (
            <option key={u} value={u}>{u}</option>
          ))}
        </select>
      </label>
      <label className="sd-check">
        <input
          type="checkbox"
          aria-label="Preview auto-ground pivot"
          checked={preview.autoGround}
          disabled={busy}
          onChange={e => onChangeAutoGround(e.target.checked)}
        />
        <span>Auto-ground base to stage / floor</span>
      </label>
      <p className="sd-note" data-testid="glb-preview-pivot">
        {preview.autoGround
          ? `Base pivot: shifts Y by ${baseShiftM >= 0 ? '+' : ''}${baseShiftM} m so bounding-box bottom sits on the stage surface. Yaw rotates around model origin (0, 0, 0).`
          : 'Origin pivot: places model origin (0, 0, 0) directly at (X, Y, Z). Yaw rotates around model origin (0, 0, 0).'}
      </p>
      {preview.rawStats.warnings.length > 0 && (
        <div className="space-y-1 text-amber-300" role="status" data-testid="glb-preview-warnings">
          {preview.rawStats.warnings.map((w, idx) => (
            <p key={idx} className="sd-note text-amber-300">{w}</p>
          ))}
        </div>
      )}
      <div className="flex items-center gap-2">
        <button
          type="button"
          className="sd-positive"
          disabled={busy}
          onClick={onConfirmPlace}
        >
          {placing ? 'Placing…' : 'Place model'}
        </button>
        <button
          type="button"
          disabled={placing}
          onClick={onCancel}
        >
          Cancel import
        </button>
      </div>
    </div>
  );
}

interface StageModelInspectorProps {
  models: readonly StageLayoutModel[];
  selectedModel?: StageLayoutModel;
  availableDigests?: readonly string[];
  resolveAssetBytes?: (digest: string) => Uint8Array | undefined;
  modelLoadErrors?: Readonly<Record<string, string>>;
  displayUnit: 'm' | 'ft';
  previewController: GlbImportPreviewController;
  onUpdateModel: (patch: Partial<StageLayoutModel>) => void;
  onDeleteModel: () => void;
}

type StoredAssetHealth =
  | { status: 'checking' }
  | { status: 'missing' }
  | {
      status: 'valid';
      warnings: string[];
      stats: ValidatedUserGlb;
      customModelsTotals?: CustomModelsSceneTotals;
    }
  | { status: 'invalid'; error: string }
  | { status: 'load-failed'; error: string };

export function StageModelInspector({
  models,
  selectedModel,
  availableDigests,
  resolveAssetBytes,
  modelLoadErrors,
  displayUnit,
  previewController,
  onUpdateModel,
  onDeleteModel,
}: StageModelInspectorProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [nameDraft, setNameDraft] = useState(selectedModel?.name ?? '');
  const [assetHealth, setAssetHealth] = useState<StoredAssetHealth>({ status: 'checking' });
  const [overviewNotice, setOverviewNotice] = useState<string | null>(null);

  useEffect(() => {
    setNameDraft(selectedModel?.name ?? '');
  }, [selectedModel?.id, selectedModel?.name]);

  const modelsHealthKey = models.map(m => `${m.id}:${m.name}:${m.assetSha256}:${m.sourceUnit}`).join('|');
  const availableKey = availableDigests?.join(',') ?? '';
  const loadErrorsKey = modelLoadErrors
    ? Object.entries(modelLoadErrors).map(([k, v]) => `${k}:${v}`).join('|')
    : '';
  const resolveAssetBytesRef = useRef(resolveAssetBytes);
  resolveAssetBytesRef.current = resolveAssetBytes;

  useEffect(() => {
    let cancelled = false;
    if (!models.length) {
      setOverviewNotice(null);
      return;
    }
    void summarizeStageModelsHealth(models, d => resolveAssetBytesRef.current?.(d), modelLoadErrors).then(notice => {
      if (!cancelled) setOverviewNotice(notice);
    });
    return () => {
      cancelled = true;
    };
  }, [modelsHealthKey, availableKey, loadErrorsKey]);

  const selectedDigest = selectedModel?.assetSha256;
  const selectedUnit = selectedModel?.sourceUnit ?? 'm';
  const digestListedInMemory = Boolean(selectedDigest && availableDigests?.includes(selectedDigest));
  const selectedRuntimeLoadError = selectedDigest ? modelLoadErrors?.[selectedDigest] : undefined;
  const modelsPlacementKey = models.map(m => `${m.id}:${m.assetSha256}`).join('|');

  useEffect(() => {
    if (!selectedDigest) {
      setAssetHealth({ status: 'checking' });
      return;
    }
    let cancelled = false;
    const buildTotalsFromCache = () => {
      const known: Array<Pick<ValidatedUserGlb, 'drawCallsPerView' | 'trianglesPerView'>> = [];
      let omitted = 0;
      for (const m of models) {
        const entry = validatedGlbByDigest.get(m.assetSha256);
        if (entry && !(entry instanceof Error)) {
          known.push(entry);
        } else {
          omitted++;
        }
      }
      return { known, omitted };
    };

    const cachedSelected = validatedGlbByDigest.get(selectedDigest);
    if (!cachedSelected) {
      setAssetHealth({ status: 'checking' });
    }
    (async () => {
      let stats: ValidatedUserGlb;
      if (cachedSelected) {
        if (cachedSelected instanceof Error) {
          if (!cancelled) {
            setAssetHealth({ status: 'invalid', error: cachedSelected.message });
          }
          return;
        }
        stats = selectedUnit === 'm'
          ? cachedSelected
          : { ...cachedSelected, bounds: scaleBoundsByUnit(cachedSelected.rawBounds, selectedUnit) };
      } else {
        let bytes = resolveAssetBytesRef.current?.(selectedDigest);
        if (!bytes) {
          const cached = await getCachedAsset(selectedDigest);
          bytes = cached?.bytes;
        }
        if (cancelled) return;
        if (!bytes) {
          setAssetHealth(
            selectedRuntimeLoadError
              ? { status: 'load-failed', error: selectedRuntimeLoadError }
              : { status: 'missing' },
          );
          return;
        }
        try {
          stats = validateUserGlbCached(selectedDigest, bytes, selectedUnit);
        } catch (err) {
          if (!cancelled) {
            setAssetHealth({
              status: 'invalid',
              error: err instanceof Error ? err.message : 'Stored GLB exceeds current validation limits.',
            });
          }
          return;
        }
      }

      if (selectedRuntimeLoadError) {
        if (!cancelled) setAssetHealth({ status: 'load-failed', error: selectedRuntimeLoadError });
        return;
      }

      // Immediately publish the selected model's health before awaiting any uncached sibling models.
      const initialTotals = buildTotalsFromCache();
      const uncachedSiblings = models.filter(m => !validatedGlbByDigest.has(m.assetSha256));
      if (!cancelled) {
        setAssetHealth({
          status: 'valid',
          warnings: stats.warnings,
          stats,
          customModelsTotals: initialTotals.known.length > 0
            ? sumCustomModelsSceneTotals(initialTotals.known, initialTotals.omitted)
            : undefined,
        });
      }
      if (uncachedSiblings.length === 0) return;

      let learnedSibling = false;
      for (const m of uncachedSiblings) {
        if (validatedGlbByDigest.has(m.assetSha256)) continue;
        let otherBytes = resolveAssetBytesRef.current?.(m.assetSha256);
        if (!otherBytes) {
          const cachedOther = await getCachedAsset(m.assetSha256);
          otherBytes = cachedOther?.bytes;
        }
        if (cancelled) return;
        if (otherBytes) {
          try {
            validateUserGlbCached(m.assetSha256, otherBytes, m.sourceUnit ?? 'm');
            learnedSibling = true;
          } catch {
            // Invalid legacy bytes remain counted as omitted placeholder models.
          }
        }
      }
      if (learnedSibling && !cancelled) {
        const updatedTotals = buildTotalsFromCache();
        setAssetHealth({
          status: 'valid',
          warnings: stats.warnings,
          stats,
          customModelsTotals: updatedTotals.known.length > 0
            ? sumCustomModelsSceneTotals(updatedTotals.known, updatedTotals.omitted)
            : undefined,
        });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedDigest, selectedUnit, digestListedInMemory, selectedRuntimeLoadError, modelsPlacementKey]);

  const dims = selectedModel ? modelScaledDimensions(selectedModel) : null;
  const busy = previewController.validating || previewController.placing;

  return (
    <div className="space-y-2" data-testid="stage-model-section">
      <div className="rounded bg-white/5 px-2 py-1.5 space-y-1.5 text-xs">
        <div className="flex items-center justify-between gap-2">
          <span className="font-medium">Custom 3D model (.glb)</span>
          <label className="flex items-center gap-1 text-[11px] text-zinc-300">
            <span>Unit</span>
            <select
              aria-label="Import model unit"
              className="rounded border border-white/15 bg-zinc-900 px-1 py-0.5 text-zinc-100"
              value={previewController.importUnit}
              disabled={busy}
              onChange={e => previewController.setImportUnit(e.target.value as ModelSourceUnit)}
            >
              {MODEL_SOURCE_UNITS.map(u => (
                <option key={u} value={u}>{u}</option>
              ))}
            </select>
          </label>
        </div>
        <input
          ref={inputRef}
          type="file"
          accept=".glb,model/gltf-binary"
          aria-label="Upload custom GLB 3D model"
          className="sr-only"
          onChange={e => {
            const picked = e.target.files?.[0];
            e.currentTarget.value = '';
            void previewController.startPreviewFromFile(picked);
          }}
        />
        <button
          type="button"
          disabled={busy || models.length >= MAX_STAGE_MODELS}
          onClick={() => inputRef.current?.click()}
        >
          {previewController.validating ? 'Validating GLB…' : 'Import GLB 3D model'}
        </button>
        <p className="sd-note">
          Uncompressed glTF 2.0 (.glb) up to 15 MiB / 150k tris. Save as Show Bundle to share with another device.
        </p>
        {overviewNotice && (
          <p className="sd-note text-amber-300" role="status" data-testid="stage-models-overview-notice">
            {overviewNotice}
          </p>
        )}
      </div>

      {selectedModel && dims && (
        <div className="space-y-2" data-testid="selected-model-inspector">
          <p className="sd-note">
            Custom 3D model · {formatMetresOrFeet(dims.width, displayUnit)} W × {formatMetresOrFeet(dims.depth, displayUnit)} D × {formatMetresOrFeet(dims.height, displayUnit)} H
          </p>
          {assetHealth.status === 'missing' && (
            <p className="sd-note text-amber-300" role="status">
              Showing bounding-box placeholder — GLB bytes are not cached in this browser.
            </p>
          )}
          {assetHealth.status === 'invalid' && (
            <p className="sd-note text-amber-300" role="status" data-testid="selected-model-validation-error">
              Showing bounding-box placeholder — model exceeds current GLB limits ({assetHealth.error})
            </p>
          )}
          {assetHealth.status === 'load-failed' && (
            <p className="sd-note text-amber-300" role="status" data-testid="selected-model-load-error">
              Showing bounding-box placeholder — model could not be loaded ({assetHealth.error})
            </p>
          )}
          {assetHealth.status === 'valid' && (
            <QuestAssetReportBlock
              stats={assetHealth.stats}
              customModelsTotals={assetHealth.customModelsTotals}
              resetKey={`${selectedModel.id}:${selectedModel.assetSha256}`}
              testIdPrefix="selected-model"
            />
          )}
          {assetHealth.status === 'valid' && assetHealth.warnings.length > 0 && (
            <div className="space-y-1" role="status" data-testid="selected-model-warnings">
              {assetHealth.warnings.map((w, idx) => (
                <p key={idx} className="sd-note text-amber-300">{w}</p>
              ))}
            </div>
          )}
          <label className="sd-field">
            <span>Model name</span>
            <input
              type="text"
              aria-label="Model name"
              maxLength={255}
              value={nameDraft}
              onChange={e => setNameDraft(e.target.value)}
              onBlur={() => {
                const trimmed = nameDraft.trim();
                if (trimmed && trimmed !== selectedModel.name) onUpdateModel({ name: trimmed });
                else setNameDraft(selectedModel.name);
              }}
              onKeyDown={e => {
                if (e.key === 'Enter') e.currentTarget.blur();
              }}
            />
          </label>
          <div className="sd-fields">
            <ModelNumField label="Model X" unit="m" value={selectedModel.x} min={-10000} max={10000}
              onChange={x => onUpdateModel({ x })} />
            <ModelNumField label="Model Y" unit="m" value={selectedModel.y} min={-10000} max={10000}
              onChange={y => onUpdateModel({ y })} />
            <ModelNumField label="Model Z" unit="m" value={selectedModel.z} min={-10000} max={10000}
              onChange={z => onUpdateModel({ z })} />
            <ModelNumField label="Model scale" unit="×" value={selectedModel.scale} min={0.001} max={1000} step={0.1}
              onChange={scale => onUpdateModel({ scale })} />
            <ModelNumField label="Model yaw" unit="°" value={selectedModel.yaw} min={-360} max={360} step={1}
              onChange={yaw => onUpdateModel({ yaw })} />
            <ModelNumField label="Model pitch" unit="°" value={selectedModel.pitch} min={-360} max={360} step={1}
              onChange={pitch => onUpdateModel({ pitch })} />
            <ModelNumField label="Model roll" unit="°" value={selectedModel.roll} min={-360} max={360} step={1}
              onChange={roll => onUpdateModel({ roll })} />
          </div>
          {displayUnit === 'ft' && (
            <p className="sd-note">
              Position in ft: X {formatMetresOrFeet(selectedModel.x, 'ft')} · Y {formatMetresOrFeet(selectedModel.y, 'ft')} · Z {formatMetresOrFeet(selectedModel.z, 'ft')}
            </p>
          )}
          <label className="sd-field">
            <span>Model source unit</span>
            <select
              aria-label="Model source unit"
              value={selectedModel.sourceUnit}
              onChange={e => {
                const nextUnit = e.target.value as ModelSourceUnit;
                const nextBounds = convertModelBoundsUnit(selectedModel.bounds, selectedModel.sourceUnit, nextUnit);
                onUpdateModel({ sourceUnit: nextUnit, bounds: nextBounds });
              }}
            >
              {MODEL_SOURCE_UNITS.map(u => (
                <option key={u} value={u}>{u}</option>
              ))}
            </select>
          </label>
          <label className="sd-check">
            <input
              type="checkbox"
              aria-label="Auto-ground model"
              checked={selectedModel.autoGround}
              onChange={e => onUpdateModel({ autoGround: e.target.checked })}
            />
            <span>Auto-ground to stage / floor</span>
          </label>
          <button type="button" className="sd-delete" onClick={onDeleteModel}>
            Delete model
          </button>
        </div>
      )}
    </div>
  );
}

function ModelNumField({
  label,
  unit,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  unit: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (next: number) => void;
}) {
  return (
    <label className="sd-field">
      <span>{label} ({unit})</span>
      <input
        type="number"
        aria-label={`${label} (${unit})`}
        min={min}
        max={max}
        step="any"
        value={Number.isFinite(value) ? Number(value.toFixed(3)) : 0}
        onChange={e => {
          const n = Number(e.target.value);
          if (Number.isFinite(n) && n >= min && n <= max) onChange(n);
        }}
      />
    </label>
  );
}
