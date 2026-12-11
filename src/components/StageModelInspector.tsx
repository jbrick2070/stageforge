import { useEffect, useRef, useState } from 'react';
import { getCachedAsset, putCachedAsset } from '../data/assetCache';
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
  validateUserGlb,
  type ModelSourceUnit,
  type ValidatedUserGlb,
} from '../data/userGlb';

interface StageModelInspectorProps {
  models: readonly StageLayoutModel[];
  selectedModel?: StageLayoutModel;
  availableDigests?: readonly string[];
  retainedBytes?: number;
  resolveAssetBytes?: (digest: string) => Uint8Array | undefined;
  displayUnit: 'm' | 'ft';
  draftGeneration?: number;
  onImportModel: (
    model: StageLayoutModel,
    assetInput: BundleAssetInput,
    stats: ValidatedUserGlb,
    expectedGeneration: number,
  ) => boolean | void;
  onUpdateModel: (patch: Partial<StageLayoutModel>) => void;
  onDeleteModel: () => void;
  onError: (message: string) => void;
  onStatus: (message: string) => void;
}

export function StageModelInspector({
  models,
  selectedModel,
  availableDigests,
  retainedBytes = 0,
  resolveAssetBytes,
  displayUnit,
  draftGeneration = 0,
  onImportModel,
  onUpdateModel,
  onDeleteModel,
  onError,
  onStatus,
}: StageModelInspectorProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const importingRef = useRef(false);
  const mountedRef = useRef(true);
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
  const [importUnit, setImportUnit] = useState<ModelSourceUnit>('m');
  const [busy, setBusy] = useState(false);
  const [nameDraft, setNameDraft] = useState(selectedModel?.name ?? '');
  const statsCacheRef = useRef(new Map<string, Pick<ValidatedUserGlb, 'triangles' | 'decodedTextureBytes'>>());

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    setNameDraft(selectedModel?.name ?? '');
  }, [selectedModel?.id, selectedModel?.name]);

  const handleFile = async (file: File | undefined) => {
    if (!file || importingRef.current) return;
    const initial = latestRef.current;
    const startedGeneration = initial.draftGeneration;
    if (initial.models.length >= MAX_STAGE_MODELS) {
      initial.onError(`A stage can hold up to ${MAX_STAGE_MODELS} custom 3D models.`);
      return;
    }
    if (file.size > MAX_USER_GLB_BYTES) {
      initial.onError(`This GLB exceeds the ${MAX_USER_GLB_BYTES / (1024 * 1024)} MiB per-model limit.`);
      return;
    }
    importingRef.current = true;
    setBusy(true);
    try {
      const arrayBuf = await file.arrayBuffer();
      const bytes = new Uint8Array(arrayBuf);
      const stats = validateUserGlb(bytes, importUnit);
      const digest = await sha256(bytes);

      if (!mountedRef.current) return;
      if (latestRef.current.draftGeneration !== startedGeneration) {
        latestRef.current.onError('Stage draft changed while importing GLB — please retry.');
        return;
      }

      const currentModels = latestRef.current.models;
      if (currentModels.length >= MAX_STAGE_MODELS) {
        throw new Error(`A stage can hold up to ${MAX_STAGE_MODELS} custom 3D models.`);
      }
      const alreadyStored = latestRef.current.availableDigests?.includes(digest) ?? false;
      if (!alreadyStored && latestRef.current.retainedBytes + bytes.byteLength > MAX_RETAINED_BUNDLE_ASSET_BYTES) {
        throw new Error('Adding this GLB exceeds the 256 MiB retained bundle asset budget.');
      }

      // Populate stats for any previously loaded models so aggregate budgets apply across saved shows/bundles.
      for (const existing of currentModels) {
        if (statsCacheRef.current.has(existing.assetSha256)) continue;
        let existingBytes = latestRef.current.resolveAssetBytes?.(existing.assetSha256);
        if (!existingBytes) {
          const cached = await getCachedAsset(existing.assetSha256);
          existingBytes = cached?.bytes;
        }
        if (existingBytes) {
          try {
            const s = validateUserGlb(existingBytes, existing.sourceUnit);
            statsCacheRef.current.set(existing.assetSha256, {
              triangles: s.triangles,
              decodedTextureBytes: s.decodedTextureBytes,
            });
          } catch {
            // Invalid legacy bytes stay placeholder at runtime.
          }
        }
      }
      if (!mountedRef.current) return;
      if (latestRef.current.draftGeneration !== startedGeneration) {
        latestRef.current.onError('Stage draft changed while importing GLB — please retry.');
        return;
      }

      statsCacheRef.current.set(digest, { triangles: stats.triangles, decodedTextureBytes: stats.decodedTextureBytes });
      const liveModels = latestRef.current.models;
      const budget = checkSceneModelBudgets([...liveModels.map(m => m.assetSha256), digest], statsCacheRef.current);
      if (budget.error) throw new Error(budget.error);

      // Write asset bytes to IndexedDB BEFORE persisting the local draft reference (Fable Q1).
      const cachedOk = await putCachedAsset(digest, bytes, { mime: 'model/gltf-binary', name: file.name });
      if (!mountedRef.current) return;
      if (latestRef.current.draftGeneration !== startedGeneration) {
        latestRef.current.onError('Stage draft changed while importing GLB — please retry.');
        return;
      }

      const model = createStageModel({
        name: file.name,
        assetSha256: digest,
        bounds: stats.bounds,
        sourceUnit: importUnit,
      });
      const bundleInput = await createModelGlbBundleAsset(file.name, bytes, digest);
      if (!mountedRef.current) return;

      const accepted = latestRef.current.onImportModel(model, bundleInput, stats, startedGeneration);
      if (accepted === false) return;
      latestRef.current.onStatus(
        cachedOk
          ? `Imported ${model.name} (${stats.triangles.toLocaleString()} tris).`
          : `Imported ${model.name} (${stats.triangles.toLocaleString()} tris). Browser storage is unavailable — save a Show Bundle to keep this model after reload.`,
      );
    } catch (error) {
      if (mountedRef.current) {
        latestRef.current.onError(error instanceof Error ? error.message : 'Could not import this GLB model.');
      }
    } finally {
      importingRef.current = false;
      if (mountedRef.current) setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const dims = selectedModel ? modelScaledDimensions(selectedModel) : null;
  const missingBytes = selectedModel && availableDigests && !availableDigests.includes(selectedModel.assetSha256);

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
              value={importUnit}
              onChange={e => setImportUnit(e.target.value as ModelSourceUnit)}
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
          onChange={e => void handleFile(e.target.files?.[0])}
        />
        <button
          type="button"
          disabled={busy || models.length >= MAX_STAGE_MODELS}
          onClick={() => inputRef.current?.click()}
        >
          {busy ? 'Validating GLB…' : 'Import GLB 3D model'}
        </button>
        <p className="sd-note">
          Uncompressed glTF 2.0 (.glb) up to 15 MiB / 150k tris. Save as Show Bundle to share with another device.
        </p>
      </div>

      {selectedModel && dims && (
        <div className="space-y-2" data-testid="selected-model-inspector">
          <p className="sd-note">
            Custom 3D model · {formatMetresOrFeet(dims.width, displayUnit)} W × {formatMetresOrFeet(dims.depth, displayUnit)} D × {formatMetresOrFeet(dims.height, displayUnit)} H
          </p>
          {missingBytes && (
            <p className="sd-note text-amber-300" role="status">
              Showing bounding-box placeholder — GLB bytes are not cached in this browser.
            </p>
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
