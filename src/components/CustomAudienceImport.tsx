import { useRef, useState } from 'react';
import { sha256, type BundleAssetInput } from '../data/bundleAssets';
import { MAX_HUMAN_GLB_BYTES, type HumanLod } from '../data/detailedCrowdModels';
import { inspectHumanGlb } from '../data/detailedHumanGlb';
import { createModelGlbBundleAsset } from '../data/stageModels';

type Upload = { status: 'loading' } | { status: 'ready'; asset: BundleAssetInput } | { status: 'error'; message: string };

export function CustomAudienceImport({ onPlace }: {
  onPlace: (near: BundleAssetInput, far?: BundleAssetInput) => void;
}) {
  const [uploads, setUploads] = useState<Partial<Record<HumanLod, Upload>>>({});
  const requests = useRef({ near: 0, far: 0 });
  const farInput = useRef<HTMLInputElement>(null);
  const load = async (lod: HumanLod, file?: File) => {
    const request = ++requests.current[lod];
    setUploads(previous => ({ ...previous, [lod]: file ? { status: 'loading' } : undefined }));
    if (!file) return;
    try {
      if (!/\.glb$/i.test(file.name) || file.size > MAX_HUMAN_GLB_BYTES) throw new Error('Invalid GLB file');
      const bytes = new Uint8Array(await file.arrayBuffer());
      const { imageBytes, geometry } = inspectHumanGlb(bytes, undefined, lod);
      const bitmap = await createImageBitmap(new Blob([new Uint8Array(imageBytes)], { type: 'image/png' }));
      const matches = bitmap.width === geometry.baseColorSize[0] && bitmap.height === geometry.baseColorSize[1];
      bitmap.close();
      if (!matches) throw new Error('Invalid color atlas');
      const digest = await sha256(bytes);
      if (request !== requests.current[lod]) return;
      const asset = await createModelGlbBundleAsset(file.name, bytes, digest);
      if (request !== requests.current[lod]) return;
      setUploads(previous => ({ ...previous, [lod]: { status: 'ready', asset } }));
    } catch {
      if (request !== requests.current[lod]) return;
      const limits = lod === 'near' ? '3,500 triangles and a 1024 × 1024 px atlas' : '700 triangles and a 256 × 256 px atlas';
      setUploads(previous => ({ ...previous, [lod]: { status: 'error',
        message: `Choose an upright, textured ${lod} GLB up to 3 MiB with at most ${limits}.`,
      } }));
    }
  };
  const { near, far } = uploads;
  return (
    <fieldset className="sd-field">
      <legend>Custom audience member</legend>
      <label className="sd-field">
        <span>Near audience GLB</span>
        <input type="file" accept=".glb" onChange={event => void load('near', event.target.files?.[0])} />
      </label>
      <label className="sd-field">
        <span>Far audience GLB (optional)</span>
        <input type="file" accept=".glb" ref={farInput}
          onChange={event => void load('far', event.target.files?.[0])} />
      </label>
      {far && <button type="button" onClick={() => {
        if (farInput.current) farInput.current.value = '';
        void load('far');
      }}>Clear far GLB</button>}
      {[near, far].map((upload, index) => upload?.status === 'error' &&
        <p key={index} role="alert">{upload.message}</p>)}
      <p className="sd-note">Place the model at the floor coordinates above. Without a far GLB, distant views use a procedural figure.</p>
      <button type="button" disabled={near?.status !== 'ready' || (far !== undefined && far.status !== 'ready')}
        onClick={() => near?.status === 'ready' && onPlace(near.asset, far?.status === 'ready' ? far.asset : undefined)}>
        Place custom audience member
      </button>
    </fieldset>
  );
}
