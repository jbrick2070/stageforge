import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent, ReactNode } from 'react';
import type { ProjectorBlendOverlap, ResolvedProjectorFootprint } from '../data/avProjectors';
import { MAX_LOGICAL_DMX_UNIVERSE } from '../data/dmxUniverses';
import { parseRigJson } from '../data/rigImport';
import {
  Building2,
  Check,
  DraftingCompass,
  Hand,
  Maximize,
  Monitor,
  MousePointer2,
  Plus,
  Redo2,
  Route,
  Shapes,
  Slash,
  Speaker,
  Square,
  Undo2,
  Video,
  X,
  Minus,
} from 'lucide-react';
import {
  createBlankDesign,
  getPlatforms,
  makeTrussPath,
  MAX_PATH_POINTS,
  MAX_PLATFORMS,
  MIN_TRUSS_SPAN,
  normalizeDesign,
  pathLength,
  podLocalPoint,
  podWorldPoint,
  stageSurfaceHeight,
  withPlatforms,
} from '../data/stageDesign';
import type { PlanPoint, RigConfig, ShowState, StagePlatform, TrussPodConfig } from '../types/show';
import type { WallSupportKind } from '../types/avTypes';
import type { IldaClip } from '../data/ilda';
import type { NativeStage, StageLayoutModel } from '../data/showFile';
import { AvDraftMedia } from '../data/avDraftMedia';
import { MAX_RETAINED_BUNDLE_ASSET_BYTES, type BundleAssetInput } from '../data/bundleAssets';
import { putCachedAsset } from '../data/assetCache';
import type { AutoPlacePreview } from '../data/fixtureAutoPlace';
import {
  commitDraggedFixturePose,
  computeDraggedFixturePose,
  findFixtureBySelectionKey,
  fixtureSelectionKey,
  formatMetresOrFeet,
} from '../data/fixtureDrag';
import {
  matchesDesignerKind,
  SELECTION_FILTER_OPTIONS,
  type SelectionFilterCategory,
} from '../data/selectionFilter';
import {
  MAX_STAGE_MODELS,
  modelPlanFootprint,
  removeStageModel,
  upsertStageModel,
} from '../data/stageModels';
import { FixtureAutoPlacePanel } from './FixtureAutoPlacePanel';
import { GlbImportPreviewCard, StageModelInspector, useGlbImportPreview } from './StageModelInspector';
import { VenueShellEditor } from './VenueShellEditor';
import { VenueSeatingEditor } from './VenueSeatingEditor';
import { VenueSightlinesEditor } from './VenueSightlinesEditor';
import { VenueAccessDrapesEditor } from './VenueAccessDrapesEditor';
import { resolveSeatingBlock, wallPlanSegments } from '../data/venueArchitecture';
import { evaluateVenueAccessAndDrapes } from '../data/venueAccessDrapes';
import { evaluateVenueSightlines } from '../data/venueSightlines';
import { CustomAudienceImport } from './CustomAudienceImport';
import {
  CROWD_MODEL_PRESETS,
  crowdModelMix,
  enableCrowdSettings,
  makeDefaultCrowd,
  pickCrowdTheatreSeat,
  planCrowdPlacement,
  addCrowdAssetDigests,
  resolveCrowdLayout,
  theatreSeatAnchors,
  withCrowdModelMix,
  type CrowdLayout,
  type CrowdModelMix,
  type CrowdPlacementRequest,
  type CrowdV1UpgradePreview,
} from '../data/crowdPlacement';
import { CROWD_CHARACTER_IDS, LEGACY_CROWD_CHARACTER_IDS } from '../data/crowdCharacterIds';
import { worldwideCrowdWeights, type CrowdSettings } from '../data/crowdSettings';
import { CROWD_CHARACTER_LABELS } from './crowdCharacterLabels';
import { STEAMBOAT_MODEL_IDS } from '../data/crowdFilmCast';
import { CROWD_MAX_AUTHORED_OCCUPANTS, CROWD_MODEL_REGISTRY, crowdModel, type CrowdModelId, type CrowdPose } from '../data/crowdModels';
import { GRID_HEIGHT } from '../data/stageEquipment';
import { FixtureUnitEditor } from './FixtureUnitEditor';
import { placeFixtures } from '../data/fixturePlacement';
import { computeReachMap, computeVenueBounds, evaluateLaserZones } from '../data/measure';
import { INITIAL_SHOW_STATE } from '../data/showSeed';
import { SAVED_DESIGN_SCHEMA_VERSIONS, showSchemasReady, STAGE_DESIGNER_SCHEMA_VERSIONS, warmShowSchemasInPairs, withShowSchemas } from '../data/showFile';
import { specToSvgPath, symbolForHardware } from '../data/equipmentSymbols';
import {
  createSecondaryWall,
  MAX_STAGE_WALLS,
  MAX_WALL_HEIGHT,
  MAX_WALL_WIDTH,
  resolveWallBasis,
  upsertStageWall,
  wallPlanOutline,
  identifyStageLayout,
  type LayoutProp,
  type SpeakerHang,
  type StageWall,
} from '../data/studioGeometry';
import {
  canAuthorWall,
  canAddHang,
  canAddWall,
  convertLayoutTruss,
  createDesignerApplyGate,
  effectiveHangs,
  facing,
  finalizeStage,
  finalizeStageVersions,
  type DesignerApplyGate,
  hangAimHandle,
  HANG_COVERAGE_DEG,
  MAX_LAYOUT_ITEMS,
  MIN_LAYOUT_SPAN,
  moveStageItem,
  newHang,
  patchWall,
  planWalls,
  removeStageItem,
  setHangs,
  setLayoutProps,
  setLayoutReplace,
  setLayoutTrusses,
  spanLength,
  stagePlanPoints,
  wallHandles,
  widthAxis,
  wrapDegrees,
  type LayoutTruss,
  type PlanItem,
  type PlanItemKind,
  type PlanWall,
} from '../data/stagePlan';
import { StageLayers } from './StageLayers';
import {
  organizationView, protectedOrganizationObjectChanged, pruneOrganization,
  type LayerView, type LayerViewAction,
} from '../data/stageOrganization';
import './StageDesigner.css';
import { linkedLayoutIds, linkedSelectionObjects, type LinkedSelectionTarget } from '../data/linkedSelection';
import { buildStageOverlay, type StageOverlayMode } from '../data/stageOverlay';
import { StageOverlayControls } from './StageOverlayControls';

const AvProjectorMappingEditor = lazy(() =>
  import('./AvProjectorMappingEditor').then((m) => ({ default: m.AvProjectorMappingEditor })),
);

type Tool = 'select' | 'platform' | 'path' | 'wall' | 'hang' | 'span' | 'prop' | 'venue' | 'av' | 'pan' | 'crowd';
type Kind = 'platform' | 'truss' | PlanItemKind | 'fixture' | 'model';
type Selection = { kind: Kind; id: string; node?: number };
type View = { x: number; z: number; width: number };
type Drag = {
  origin: PlanPoint;
  at: PlanPoint;
  pointer: number;
  selection?: Selection;
  pan?: View;
  /** When dragging a fixture, holds the unit snapshot captured at pointerdown. */
  fixtureUnit?: ReturnType<typeof placeFixtures>[number];
  constrainToTruss?: boolean;
  /** Under `All`, clicking an unselected fixture over a truss drags the truss if moved, or selects the fixture on click. */
  fallbackClickFixture?: Selection;
};
/** One undoable state: the rig plus the native stage overlay (walls, hangs, layout, wall cues). */
type Draft = { rig: RigConfig; stage?: NativeStage; crowd?: CrowdLayout };
type CrowdAssetWrite = 'pending' | 'saved' | 'failed' | 'acknowledged';
type EditorProps = {
  rig: RigConfig;
  stage?: NativeStage;
  crowd?: CrowdLayout;
  legacyFixtureUuids?: Readonly<Record<string, string>>;
  laserState?: ShowState['laser'];
  ildaClip?: IldaClip | null;
  layerView: LayerView;
  onLayerView: LayerViewAction;
  overlayMode: StageOverlayMode;
  onOverlayMode: (mode: StageOverlayMode) => void;
  initialLinkedTarget?: LinkedSelectionTarget | null;
  /** Live layout before the designer uses any IDs previously assigned by export. */
  linkedSourceStage?: NativeStage;
  availableAssetDigests?: readonly string[];
  retainedAssetBytes?: number;
  resolveAssetBytes?: (digest: string) => Uint8Array | undefined;
  modelLoadErrors?: Readonly<Record<string, string>>;
  /** Wall IDs referenced by cableBook so newly added walls never silently reuse a deleted wall's ID. */
  reservedWallIds?: ReadonlySet<string>;
  availableMedia?: readonly { kind: 'video' | 'image'; name: string }[];
  /** Presence enables picking AV clips; picked files stay in a designer-local overlay until `onChange` hands them over. */
  onRegisterMediaFile?: (kind: 'video' | 'image', file: File) => void;
  onOpenAvOutputPreview?: (draftStage: NativeStage | undefined, projectorId?: string, mappingId?: string) => void;
  onOpenAvPixelMapPreview?: (draftStage: NativeStage | undefined, pixelMapId?: string) => void;
  getAvLiveSampleSource?: (mappingId: string) => { source: CanvasImageSource; kind: 'video' | 'image' | 'live' } | null;
  getAvMasterLevel?: () => number;
  getAvBlackout?: () => boolean;
  avLiveActiveCount?: number;
  onStopAvLiveCapture?: () => void;
  /** Return false to keep the designer open (for example when the user declines a discard prompt). */
  onChange: (
    rig: RigConfig,
    stage: NativeStage | undefined,
    crowd: CrowdLayout | undefined,
    replacing: boolean,
    stagedAssets?: readonly BundleAssetInput[],
    /** AV clips picked in the designer and still referenced by the applied mappings; the host links them inside the same edit. */
    avMediaFiles?: readonly { kind: 'video' | 'image'; file: File }[],
  ) => boolean | void;
  onClose: () => void;
};
const guides = [
  { id: 'select', name: 'Select', Icon: MousePointer2 },
  { id: 'platform', name: 'Platform', Icon: Square },
  { id: 'path', name: 'Truss path', Icon: Route },
  { id: 'wall', name: 'Screen', Icon: Monitor },
  { id: 'hang', name: 'Speaker hang', Icon: Speaker },
  { id: 'span', name: 'Layout truss', Icon: Slash },
  { id: 'prop', name: 'Layout prop', Icon: Shapes },
  { id: 'venue', name: 'Venue shell', Icon: Building2 },
  { id: 'av', name: 'AV & Projectors', Icon: Video },
  { id: 'pan', name: 'Pan', Icon: Hand },
] as const;
const PREFIX: Record<Kind, string> = { platform: 'p', truss: 't', wall: 'w', hang: 'h', span: 's', prop: 'o', fixture: 'f', model: 'm' };
const KIND_BY_PREFIX = Object.fromEntries(Object.entries(PREFIX).map(([kind, prefix]) => [prefix, kind])) as Record<string, Kind>;
const rounded = (n: number) => Number(n.toFixed(3));
const distance = (a: PlanPoint, b: PlanPoint) => Math.hypot(a.x - b.x, a.z - b.z);
const limit = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));
const pointString = (points: PlanPoint[]) => points.map((p) => `${p.x},${p.z}`).join(' ');
const isStageKind = (kind: Kind): kind is PlanItemKind => kind === 'wall' || kind === 'hang' || kind === 'span' || kind === 'prop';
/** Handles that aim an object: they follow the pointer freely and snap the angle instead of the grid. */
const isAimHandle = (s?: Selection) => !!s && ((s.kind === 'wall' && s.node === 1) || (s.kind === 'hang' && s.node === 0));

function designerSelection(target: LinkedSelectionTarget | null | undefined, rig: RigConfig, stage?: NativeStage): Selection | undefined {
  if (!target) return undefined;
  if (target.kind === 'fixture') {
    const unit = placeFixtures(rig).find(u => u.unitId === target.id);
    return unit ? { kind: 'fixture', id: fixtureSelectionKey(unit) } : undefined;
  }
  const { kind, id } = target;
  if (kind === 'deck') return { kind: 'platform', id };
  if (kind === 'wall') return { kind, id };
  if (kind === 'model') return { kind: 'model', id };
  if (kind === 'truss' && target.organizationKind !== 'span') return { kind, id };
  if (kind === 'prop' && target.organizationKind === 'scenery') return undefined;
  const layout = stage?.layout;
  const ids = kind === 'truss' ? linkedLayoutIds(layout?.trusses)
    : kind === 'prop' ? linkedLayoutIds(layout?.props) : linkedLayoutIds(layout?.hangs);
  const index = ids.indexOf(id);
  if (index >= 0) return { kind: kind === 'truss' ? 'span' : kind, id: String(index) };
  return undefined;
}

function corners(p: StagePlatform): PlanPoint[] {
  return [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([dx, dz]) => ({ x: p.x + (dx * p.width) / 2, z: p.z + (dz * p.depth) / 2 }));
}
function knots(p: TrussPodConfig): PlanPoint[] {
  const r = p.width / 2;
  if (p.shape === 'path') return p.path ?? [];
  if (p.shape === 'circle')
    return [
      [1, 0],
      [0, 1],
      [-1, 0],
      [0, -1],
    ].map(([x, z]) => ({ x: x * r, z: z * r }));
  if (p.shape === 'chevron')
    return [
      { x: -r, z: -r * Math.tan(0.36) },
      { x: 0, z: 0 },
      { x: r, z: -r * Math.tan(0.36) },
    ];
  return [
    { x: -r, z: 0 },
    { x: r, z: 0 },
  ];
}
function frameDesign(rig: RigConfig, aspect: number, stage?: NativeStage): View {
  const points = [
    ...getPlatforms(rig).flatMap(corners),
    ...rig.trussPods.flatMap((p) =>
      p.shape === 'circle'
        ? [
            { x: p.x - p.width / 2, z: p.z - p.width / 2 },
            { x: p.x + p.width / 2, z: p.z + p.width / 2 },
          ]
        : knots(p).map((n) => podWorldPoint(p, n)),
    ),
    ...stagePlanPoints(rig, stage),
  ];
  const xs = points.map((p) => p.x),
    zs = points.map((p) => p.z);
  const left = Math.min(-8, ...xs),
    right = Math.max(8, ...xs),
    top = Math.min(-5, ...zs),
    bottom = Math.max(5, ...zs);
  return {
    x: (left + right) / 2,
    z: (top + bottom) / 2,
    width: Math.max(right - left + 5, (bottom - top + 5) * aspect),
  };
}
function resized(p: StagePlatform, node: number, at: PlanPoint): StagePlatform {
  const opposite = corners(p)[(node + 2) % 4];
  const right = node === 1 || node === 2,
    bottom = node > 1;
  const x = right ? Math.max(at.x, opposite.x + 0.25) : Math.min(at.x, opposite.x - 0.25);
  const z = bottom ? Math.max(at.z, opposite.z + 0.25) : Math.min(at.z, opposite.z - 0.25);
  return {
    ...p,
    x: (x + opposite.x) / 2,
    z: (z + opposite.z) / 2,
    width: Math.abs(x - opposite.x),
    depth: Math.abs(z - opposite.z),
  };
}
function moveKnot(p: TrussPodConfig, node: number, at: PlanPoint): TrussPodConfig {
  if (p.shape === 'circle') return { ...p, width: Math.max(0.25, 2 * Math.hypot(at.x - p.x, at.z - p.z)) };
  const points = knots(p),
    local = podLocalPoint(p, at);
  const closed = points.length > 2 && distance(points[0], points[points.length - 1]) < 0.001;
  const path = points.map((q, i) =>
    i === node ||
    (closed && (node === 0 || node === points.length - 1) && (i === 0 || i === points.length - 1))
      ? local
      : q,
  );
  if (path.some((q, i) => i > 0 && distance(q, path[i - 1]) < MIN_TRUSS_SPAN)) return p;
  return { ...p, shape: 'path', path, width: pathLength(path) };
}
function moveRigItem(rig: RigConfig, selection: Selection, from: PlanPoint, at: PlanPoint): RigConfig {
  const dx = at.x - from.x,
    dz = at.z - from.z,
    node = selection.node;
  if (selection.kind === 'platform')
    return withPlatforms(
      rig,
      getPlatforms(rig).map((p) =>
        p.id !== selection.id
          ? p
          : node === undefined
            ? { ...p, x: rounded(p.x + dx), z: rounded(p.z + dz) }
            : resized(p, node, at),
      ),
    );
  return {
    ...rig,
    trussPods: rig.trussPods.map((p) =>
      p.id !== selection.id
        ? p
        : node === undefined
          ? { ...p, x: rounded(p.x + dx), z: rounded(p.z + dz) }
          : moveKnot(p, node, at),
    ),
  };
}
function moveItem(draft: Draft, selection: Selection, from: PlanPoint, at: PlanPoint, angleStep: number): Draft {
  if (selection.kind === 'fixture') return draft;
  if (selection.kind === 'model') {
    const models = draft.stage?.layout?.models ?? [];
    const target = models.find(m => m.id === selection.id);
    if (!target) return draft;
    const dx = at.x - from.x, dz = at.z - from.z;
    return { ...draft, stage: upsertStageModel(draft.rig, draft.stage, { ...target, x: rounded(target.x + dx), z: rounded(target.z + dz) }) };
  }
  if (isStageKind(selection.kind)) {
    return { ...draft, stage: moveStageItem(draft.rig, draft.stage, selection as PlanItem, from, at, angleStep) };
  }
  return { ...draft, rig: moveRigItem(draft.rig, selection, from, at) };
}
function Field({
  label,
  value,
  onChange,
  min,
  max,
  integer = false,
  unit = 'm',
  exact = false,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  integer?: boolean;
  unit?: string;
  exact?: boolean;
}) {
  const formatted = String(exact ? value : rounded(value));
  const [text, setText] = useState(formatted);
  const [invalid, setInvalid] = useState(false);
  const displayedRef = useRef(formatted);
  useEffect(() => {
    displayedRef.current = formatted;
    setText(formatted);
    setInvalid(false);
  }, [formatted]);
  const finish = () => {
    const next = Number(text);
    if (text.trim() !== '' && Number.isFinite(next) && (min === undefined || next >= min) &&
        (max === undefined || next <= max) && (!integer || Number.isInteger(next))) {
      // Compare against the last displayed value so tabbing through float-rounded values
      // (e.g. 29.999999999999996 shown as "30") does not spuriously commit an edit.
      if (next !== Number(displayedRef.current)) {
        onChange(next);
      }
      setText(displayedRef.current);
      setInvalid(false);
    } else setInvalid(true);
  };
  const range = min !== undefined && max !== undefined ? `${min}–${max} ${unit}` : min !== undefined ? `minimum ${min} ${unit}` : max !== undefined ? `maximum ${max} ${unit}` : '';
  return (
    <label className="sd-field">
      <span>{label}</span>
      <span className="sd-input-unit">
        <input
          type="number"
          required
          step={integer ? 1 : 'any'}
          min={min}
          max={max}
          value={text}
          aria-label={label}
          aria-invalid={invalid}
          onChange={(e) => {
            setText(e.target.value);
            setInvalid(false);
          }}
          onBlur={finish}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
          }}
        />
        <span>{unit}</span>
      </span>
      {invalid && (
        <span className="sd-error">
          {integer ? 'Enter a whole number' : 'Enter a finite number'}{range ? `, ${range}` : ''}.
        </span>
      )}
    </label>
  );
}
function NameField({
  label,
  value,
  onChange,
  optional = false,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  optional?: boolean;
}) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <input
      aria-label={label}
      value={text}
      maxLength={optional ? 512 : undefined}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        const next = text.trim();
        if ((next || optional) && next !== value) onChange(next);
        setText(next || (optional ? '' : value));
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
      }}
    />
  );
}
function Arrow({ from, to, size }: { from: PlanPoint; to: PlanPoint; size: number }) {
  const angle = Math.atan2(to.z - from.z, to.x - from.x);
  const head = (a: number) => `${to.x - size * Math.cos(angle + a)},${to.z - size * Math.sin(angle + a)}`;
  return (
    <>
      <line x1={from.x} y1={from.z} x2={to.x} y2={to.z} />
      <polygon points={`${to.x},${to.z} ${head(0.45)} ${head(-0.45)}`} />
    </>
  );
}

const CROWD_SHARES = [
  { key: 'seatedPercent', label: 'Seated share' },
  { key: 'phonePercent', label: 'Phone holder share' },
  { key: 'costumePercent', label: 'Mascot costume share' },
] as const;

function SavedCrowdControls({ settings, venue, placed, onChange }: {
  settings: CrowdSettings;
  venue: RigConfig['venue'];
  placed: number;
  onChange: (settings: CrowdSettings) => void;
}) {
  const [weightReset, setWeightReset] = useState(0);
  const shares = venue === 'theatre' ? CROWD_SHARES : CROWD_SHARES.filter(({ key }) => key !== 'seatedPercent');
  const shareTotal = settings.phonePercent + settings.costumePercent + (venue === 'theatre' ? settings.seatedPercent : 0);
  const change = (next: CrowdSettings) => onChange(venue === 'theatre' ? next : { ...next, seatedPercent: 0 });
  return (
    <section aria-label="Saved crowd settings" className="sd-crowd-settings">
      <Field label="Total crowd count" unit="people" integer min={0} max={CROWD_MAX_AUTHORED_OCCUPANTS}
        value={settings.totalCount} onChange={totalCount => change({ ...settings, totalCount })} />
      <p className="sd-note">{placed} of {settings.totalCount} requested people placed. Venue space and seats limit placement.
        Deliberate placements take priority.</p>
      {shares.map(({ key, label }) => (
        <Field key={key} label={label} unit="%" integer min={0} max={100 - shareTotal + settings[key]}
          value={settings[key]} onChange={value => change({ ...settings, [key]: value })} />
      ))}
      <p className="sd-note">Shares apply to generated people. Phone holders and mascot costumes use standing positions.
        {venue === 'theatre' && ' Seated people use the stalls. Standing space is limited.'}</p>
      <details>
        <summary>Detailed character weights</summary>
        <button onClick={() => {
          setWeightReset(reset => reset + 1);
          change({ ...settings, characterWeights: worldwideCrowdWeights() });
        }}>Worldwide mix</button>
        <p className="sd-note">Worldwide mix gives each character equal weight. Use zero to omit a character.</p>
        {CROWD_CHARACTER_IDS.map(id => (
          <div className="sd-crowd-character" key={id}>
            <img src={`${import.meta.env.BASE_URL}models/crowd-thumbnails/${id}.webp`}
              width="56" height="72" alt="" loading="lazy" />
            <Field key={weightReset} label={CROWD_CHARACTER_LABELS[id]} unit="" integer
              min={CROWD_CHARACTER_IDS.some(other => other !== id && (settings.characterWeights[other] ?? 0) > 0) ? 0 : 1}
              max={100} value={settings.characterWeights[id] ?? 0}
              onChange={value => {
                const characterWeights = { ...settings.characterWeights, [id]: value };
                if (value === 0 && !LEGACY_CROWD_CHARACTER_IDS.some(legacyId => legacyId === id)) delete characterWeights[id];
                change({ ...settings, characterWeights });
              }} />
          </div>
        ))}
      </details>
    </section>
  );
}

export function StageDesigner({
  rig, stage, crowd, legacyFixtureUuids, laserState, ildaClip, layerView, onLayerView, overlayMode, onOverlayMode,
  initialLinkedTarget, linkedSourceStage, availableAssetDigests, retainedAssetBytes = 0, resolveAssetBytes, modelLoadErrors, reservedWallIds,
  availableMedia, onRegisterMediaFile, onOpenAvOutputPreview, onOpenAvPixelMapPreview, getAvLiveSampleSource, getAvMasterLevel, getAvBlackout, avLiveActiveCount = 0, onStopAvLiveCapture, onChange, onClose,
}: EditorProps) {
  const [history, setHistory] = useState(() => ({
    past: [] as Draft[],
    // The designer edits private copies; Cancel discards them without touching the live rig or stage.
    now: { rig: structuredClone(rig), stage: identifyStageLayout(stage && structuredClone(stage), rig, legacyFixtureUuids), crowd: crowd && structuredClone(crowd) } as Draft,
    future: [] as Draft[],
  }));
  const draft = history.now.rig;
  const stageDraft = history.now.stage;
  const crowdDraft = history.now.crowd;
  const [crowdCharacter, setCrowdCharacter] = useState<CrowdModelId>('stageforge-steamboat-1928-mickey-capped');
  const [crowdPose, setCrowdPose] = useState<CrowdPose>(() => draft.venue === 'theatre' ? 'seated' : 'standing');
  const [crowdPoint, setCrowdPoint] = useState({ x: '0', z: String(rounded(draft.stageDepth / 2 + 1)) });
  const [crowdSeatId, setCrowdSeatId] = useState('');
  const [crowdYaw, setCrowdYaw] = useState('');
  const [pendingCrowdUpgrade, setPendingCrowdUpgrade] = useState<{
    rig: RigConfig;
    draft: CrowdLayout;
    request: CrowdPlacementRequest;
    preview: CrowdV1UpgradePreview;
  }>();
  const hideProceduralSeating = stageDraft?.venue?.seating?.replaceProcedural === true;
  const placementPose = draft.venue === 'theatre' && !hideProceduralSeating ? crowdPose : 'standing';
  const theatreSeats = useMemo(() => (hideProceduralSeating ? [] : theatreSeatAnchors(draft)), [draft, hideProceduralSeating]);
  const seatRows = useMemo(() => {
    const rows = new Map<number, typeof theatreSeats>();
    for (const seat of theatreSeats) {
      const row = rows.get(seat.row);
      if (row) row.push(seat);
      else rows.set(seat.row, [seat]);
    }
    return [...rows];
  }, [theatreSeats]);
  const activeSeat = theatreSeats.find(seat => seat.id === crowdSeatId) ?? theatreSeats[0];
  const placementFilm = crowdModel(crowdCharacter).filmReference;
  const crowdUpgrade = pendingCrowdUpgrade && pendingCrowdUpgrade.draft === crowdDraft && pendingCrowdUpgrade.rig === draft ? pendingCrowdUpgrade : undefined;
  const [tool, setTool] = useState<Tool>('select');
  const [selectedVenueWallId, setSelectedVenueWallId] = useState<string | null>(null);
  const [selectedSeatingBlockId, setSelectedSeatingBlockId] = useState<string | null>(null);
  const [venueEditorTab, setVenueEditorTab] = useState<'shell' | 'seating' | 'sightlines' | 'access'>('shell');
  const [avPlanOverlay, setAvPlanOverlay] = useState<{
    footprints: readonly ResolvedProjectorFootprint[];
    overlaps: readonly ProjectorBlendOverlap[];
  } | null>(null);
  useEffect(() => {
    const projectors = stageDraft?.av?.projectors;
    if (!projectors?.length) {
      setAvPlanOverlay(null);
      return;
    }
    let cancelled = false;
    void import('../data/avProjectors').then(({ evaluateProjectorBlendOverlaps, evaluateProjectorFootprint }) => {
      if (cancelled) return;
      const footprints = projectors.map((p) => evaluateProjectorFootprint(p, draft, stageDraft));
      const overlaps = evaluateProjectorBlendOverlaps(footprints);
      setAvPlanOverlay({ footprints, overlaps });
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [draft, stageDraft]);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const [applying, setApplying] = useState(false);
  const applyGateRef = useRef<DesignerApplyGate | null>(null);
  const crowdAssetWrites = useRef(new Map<string, CrowdAssetWrite>());
  const [, setCrowdAssetWriteRevision] = useState(0);
  if (!applyGateRef.current) applyGateRef.current = createDesignerApplyGate();
  const cancelPendingApply = () => {
    applyGateRef.current?.invalidate();
    setApplying(false);
  };
  // Clips picked in the AV tab stay here until Apply; Discard simply drops them.
  const avDraftMedia = useRef<AvDraftMedia | undefined>(undefined);
  if (!avDraftMedia.current) avDraftMedia.current = new AvDraftMedia();
  const [avDraftVersion, setAvDraftVersion] = useState(0);
  const registerAvDraftMedia = onRegisterMediaFile
    ? (kind: 'video' | 'image', file: File) => { avDraftMedia.current!.register(kind, file); setAvDraftVersion(v => v + 1); }
    : undefined;
  const avMediaOptions = useMemo(
    () => avDraftMedia.current!.options(availableMedia ?? []),
    [availableMedia, avDraftVersion],
  );
  useEffect(() => () => {
    applyGateRef.current?.invalidate();
    crowdAssetWrites.current.clear();
    avDraftMedia.current?.clear();
  }, []);
  const keepEditingRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    let active = true;
    void warmShowSchemasInPairs([...STAGE_DESIGNER_SCHEMA_VERSIONS, ...SAVED_DESIGN_SCHEMA_VERSIONS], () => active).catch(() => {});
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (confirmDiscardOpen) {
      keepEditingRef.current?.focus();
    }
  }, [confirmDiscardOpen]);
  const [selection, setSelected] = useState<Selection | undefined>(() => designerSelection(initialLinkedTarget, rig, linkedSourceStage ?? stage));
  const [selectionFilter, setSelectionFilter] = useState<SelectionFilterCategory>('all');
  const [displayUnit, setDisplayUnit] = useState<'m' | 'ft'>('m');
  const [constrainFixtureDrag, setConstrainFixtureDrag] = useState(true);
  const [autoPlacePreview, setAutoPlacePreview] = useState<AutoPlacePreview | null>(null);
  const [stagedAssets, setStagedAssets] = useState<BundleAssetInput[]>([]);
  const [points, setPoints] = useState<PlanPoint[]>([]);
  const [drag, setDrag] = useState<Drag>();
  useEffect(() => {
    if (drag || points.length > 0) cancelPendingApply();
  }, [drag, points.length]);
  const [nextPoint, setNextPoint] = useState<PlanPoint>({ x: 0, z: 0 });
  const [hover, setHover] = useState<PlanPoint>();
  const [snap, setSnap] = useState(0.5);
  const [snapCustomized, setSnapCustomized] = useState(false);
  const fixtureSnap = snapCustomized ? snap : 0.1;
  const [showFixtures, setShowFixtures] = useState(true);
  const [showAudienceZone, setShowAudienceZone] = useState(false);
  const [showLaserNohd, setShowLaserNohd] = useState(false);
  const [showReachMap, setShowReachMap] = useState(false);
  const [showSightlines, setShowSightlines] = useState(false);
  const [propType, setPropType] = useState<LayoutProp['type']>('inflatable');
  const gridHeight = GRID_HEIGHT[draft.venue];
  const [elevation, setElevation] = useState(() => Math.min(7, gridHeight - 0.8));
  const [message, setMessage] = useState('');
  const [aspect, setAspect] = useState(1.5);
  const [view, setView] = useState<View>(() => frameDesign(rig, 1.5, stage));
  const dialog = useRef<HTMLDialogElement>(null),
    svg = useRef<SVGSVGElement>(null);
  const original = useRef({ rig, stage });
  useLayoutEffect(() => {
    const element = dialog.current,
      canvas = svg.current;
    if (!element || !canvas) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    element.showModal();
    canvas.focus({ preventScroll: true });
    let previous = 0;
    const observer = new ResizeObserver(() => {
      const box = canvas.getBoundingClientRect();
      if (!box.width || !box.height) return;
      const ratio = box.width / box.height;
      setAspect(ratio);
      if (!previous) setView(frameDesign(original.current.rig, ratio, original.current.stage));
      previous = ratio;
    });
    observer.observe(canvas);
    return () => {
      observer.disconnect();
      element.close();
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);
  const angleStep = snap ? 5 : 0;
  const originalPlatforms = getPlatforms(draft);
  // The drag preview never needs wall cues; leaving them out keeps each pointer move from cloning them.
  const previewBase = drag?.selection && isStageKind(drag.selection.kind) && history.now.stage?.screenEvents.length
    ? { ...history.now, stage: { ...history.now.stage, screenEvents: [] } }
    : history.now;
  const draggedFixturePreview = useMemo(() => {
    if (!drag?.selection || drag.selection.kind !== 'fixture' || !drag.fixtureUnit) return null;
    try {
      const pose = computeDraggedFixturePose(history.now.rig, drag.fixtureUnit, drag.at, {
        constrainToTruss: drag.constrainToTruss ?? constrainFixtureDrag,
        snapStep: fixtureSnap,
      });
      return { key: fixtureSelectionKey(drag.fixtureUnit), pose };
    } catch {
      return null;
    }
  }, [drag, history.now.rig, constrainFixtureDrag, fixtureSnap]);
  const showing = !drag?.selection || drag.selection.kind === 'fixture'
    ? history.now
    : moveItem(previewBase, drag.selection, drag.origin, drag.at, angleStep);
  const shownRig = showing.rig,
    shownStage = showing.stage,
    shownCrowd = showing.crowd;
  const platforms = getPlatforms(shownRig);
  const walls = planWalls(shownRig, shownStage);
  const hangInfo = effectiveHangs(shownRig, shownStage);
  const spans = shownStage?.layout?.trusses ?? [];
  const layoutProps = shownStage?.layout?.props ?? [];
  const layoutModels = shownStage?.layout?.models ?? [];
  const replaced = shownStage?.layout?.replace === true;
  const draftFixtures = useMemo(() => stageDraft?.layout?.replace ? [] : placeFixtures(draft), [draft, stageDraft?.layout?.replace]);
  const planFixtures = useMemo(() => {
    if (!showFixtures || replaced) return [];
    const base = shownRig === draft ? draftFixtures : placeFixtures(shownRig);
    if (!draggedFixturePreview) return base;
    return base.map(unit => (
      fixtureSelectionKey(unit) !== draggedFixturePreview.key
        ? unit
        : {
          ...unit,
          position: {
            x: draggedFixturePreview.pose.x,
            y: draggedFixturePreview.pose.y,
            z: draggedFixturePreview.pose.z,
          },
          yaw: draggedFixturePreview.pose.yaw,
        }
    ));
  }, [showFixtures, replaced, shownRig, draft, draftFixtures, draggedFixturePreview]);
  const allAvailableDigests = useMemo(() => {
    const set = new Set(availableAssetDigests ?? []);
    for (const a of stagedAssets) set.add(a.entry.sha256);
    return [...set];
  }, [availableAssetDigests, stagedAssets]);
  const totalRetainedAssetBytes = useMemo(() => {
    const existing = new Set(availableAssetDigests ?? []);
    let extra = 0;
    const seenNew = new Set<string>();
    for (const a of stagedAssets) {
      if (!existing.has(a.entry.sha256) && !seenNew.has(a.entry.sha256)) {
        seenNew.add(a.entry.sha256);
        extra += a.entry.bytes;
      }
    }
    return retainedAssetBytes + extra;
  }, [availableAssetDigests, retainedAssetBytes, stagedAssets]);
  const draftGenerationStateRef = useRef({ draft, stageDraft, gen: 0 });
  if (draftGenerationStateRef.current.draft !== draft || draftGenerationStateRef.current.stageDraft !== stageDraft) {
    draftGenerationStateRef.current = {
      draft,
      stageDraft,
      gen: draftGenerationStateRef.current.gen + 1,
    };
  }
  const draftGeneration = draftGenerationStateRef.current.gen;
  const latestImportContextRef = useRef({
    draft,
    stageDraft,
    layoutModels,
    allAvailableDigests,
    totalRetainedAssetBytes,
    draftGeneration,
  });
  latestImportContextRef.current = {
    draft,
    stageDraft,
    layoutModels,
    allAvailableDigests,
    totalRetainedAssetBytes,
    draftGeneration,
  };
  const handleImportModel = (
    model: StageLayoutModel,
    assetInput: BundleAssetInput,
    _stats: unknown,
    expectedGeneration: number,
  ): boolean => {
    const latest = latestImportContextRef.current;
    if (expectedGeneration !== latest.draftGeneration) {
      setMessage('Stage draft changed while importing GLB — please retry.');
      return false;
    }
    if (latest.layoutModels.length >= MAX_STAGE_MODELS) {
      setMessage(`A stage can hold up to ${MAX_STAGE_MODELS} custom 3D models.`);
      return false;
    }
    const alreadyStored = latest.allAvailableDigests.includes(assetInput.entry.sha256);
    if (!alreadyStored && latest.totalRetainedAssetBytes + assetInput.entry.bytes > MAX_RETAINED_BUNDLE_ASSET_BYTES) {
      setMessage('Adding this GLB exceeds the 256 MiB retained bundle asset budget.');
      return false;
    }
    setStagedAssets(prev => [...prev.filter(a => a.entry.sha256 !== assetInput.entry.sha256), assetInput]);
    commitStage(upsertStageModel(latest.draft, latest.stageDraft, model));
    setSelected({ kind: 'model', id: model.id });
    return true;
  };
  const resolveDesignerAssetBytes = useCallback(
    (digest: string) => stagedAssets.find(a => a.entry.sha256 === digest)?.data ?? resolveAssetBytes?.(digest),
    [stagedAssets, resolveAssetBytes],
  );
  const glbPreview = useGlbImportPreview({
    models: layoutModels,
    availableDigests: allAvailableDigests,
    retainedBytes: totalRetainedAssetBytes,
    resolveAssetBytes: resolveDesignerAssetBytes,
    draftGeneration,
    onImportModel: handleImportModel,
    onError: setMessage,
    onStatus: setMessage,
  });
  const unappliedChangeCount = history.past.length + (glbPreview.pendingPreview ? 1 : 0);
  const requestClose = () => {
    if (glbPreview.placing) return;
    cancelPendingApply();
    if (unappliedChangeCount > 0) {
      setConfirmDiscardOpen(true);
    } else {
      onClose();
    }
  };
  const planAudienceZone = useMemo(
    () => (showAudienceZone ? computeVenueBounds(shownRig).audienceZone : null),
    [showAudienceZone, shownRig],
  );
  const planLaserZones = useMemo(
    () =>
      showLaserNohd && !replaced
        ? evaluateLaserZones(
            shownRig,
            { ...(laserState ?? INITIAL_SHOW_STATE.laser), enabled: true, intensity: 1 },
            { stage: shownStage, ildaClip: ildaClip ?? null },
          ).zones
        : [],
    [showLaserNohd, replaced, shownRig, shownStage, laserState, ildaClip],
  );
  const planReachMap = useMemo(
    () => (showReachMap && !replaced ? computeReachMap(shownRig, shownStage) : null),
    [showReachMap, replaced, shownRig, shownStage],
  );
  const planSightlines = useMemo(
    () => ((showSightlines || (tool === 'venue' && venueEditorTab === 'sightlines')) && !replaced
      ? evaluateVenueSightlines(shownRig, shownStage)
      : null),
    [showSightlines, tool, venueEditorTab, replaced, shownRig, shownStage],
  );
  const planAccessDrapes = useMemo(
    () => (!replaced && (shownStage?.venue?.stairs?.length || shownStage?.venue?.ramps?.length || shownStage?.venue?.drapes?.length)
      ? evaluateVenueAccessAndDrapes(shownRig, shownStage)
      : null),
    [replaced, shownRig, shownStage],
  );
  const crowdResult = useMemo(() => {
    if (!shownCrowd) return null;
    try {
      return {
        value: resolveCrowdLayout(shownRig, shownCrowd, {
          hideProceduralSeating: shownStage?.venue?.seating?.replaceProcedural === true,
        }),
        error: '',
      };
    } catch (error) {
      return { value: null, error: error instanceof Error ? error.message : 'Invalid crowd layout.' };
    }
  }, [shownRig, shownCrowd, shownStage?.venue?.seating?.replaceProcedural]);
  const access = useMemo(() => organizationView(shownStage?.organization, layerView), [shownStage?.organization, layerView]);
  const displayOverlay = useMemo(() => {
    if (overlayMode === 'off') return undefined;
    const shapes = linkedSelectionObjects(shownRig, shownStage, layerView).filter(object => !object.fixture);
    const fixtures = planFixtures.flatMap(unit => {
      const organizationKey = 'fixture:' + unit.unitId;
      return access.hidden.has(organizationKey) ? [] : [{ organizationKey, position: unit.position, fixture: unit }];
    });
    return buildStageOverlay([...shapes, ...fixtures], shownStage?.organization, overlayMode, shownRig, shownStage);
  }, [overlayMode, shownRig, shownStage, layerView, planFixtures, access]);
  const keyForSelection = ({ kind, id }: Selection) => {
    if (kind === 'platform') return 'deck:' + id;
    if (kind === 'hang') return 'hang:' + hangInfo.hangs[Number(id)]?.id;
    if (kind === 'span') return 'span:' + spans[Number(id)]?.id;
    if (kind === 'prop') return 'prop:' + layoutProps[Number(id)]?.id;
    if (kind === 'model') return 'model:' + id;
    if (kind === 'fixture') {
      const unit = findFixtureBySelectionKey(draftFixtures, id);
      return unit ? 'fixture:' + unit.unitId : 'fixture:' + id;
    }
    return kind + ':' + id;
  };
  const canEdit = (key: string) => !access.hidden.has(key) && !access.locked.has(key);
  const selected = selection && canEdit(keyForSelection(selection)) ? selection : undefined;
  useEffect(() => {
    if (selection && !selected) {
      setSelected(undefined);
      setDrag(undefined);
    }
  }, [selection, selected]);
  const planVisibility = (key: string) => ({
    style: access.hidden.has(key) ? { display: 'none' } : undefined,
    'data-local-lock': access.locked.has(key) ? '' : undefined,
  });
  const index = selected && !['platform', 'truss', 'wall', 'fixture', 'model'].includes(selected.kind) ? Number(selected.id) : -1;
  const platform = selected?.kind === 'platform' ? platforms.find((p) => p.id === selected.id) : undefined;
  const truss = selected?.kind === 'truss' ? shownRig.trussPods.find((p) => p.id === selected.id) : undefined;
  const wall = selected?.kind === 'wall' ? walls.find((w) => w.wall.id === selected.id) : undefined;
  const hang = selected?.kind === 'hang' ? hangInfo.hangs[index] : undefined;
  const span = selected?.kind === 'span' ? spans[index] : undefined;
  const prop = selected?.kind === 'prop' ? layoutProps[index] : undefined;
  const selectedModel = selected?.kind === 'model' ? layoutModels.find((m) => m.id === selected.id) : undefined;
  const selectedFixture = selected?.kind === 'fixture' ? findFixtureBySelectionKey(planFixtures.length ? planFixtures : draftFixtures, selected.id) : undefined;
  const inspectedElevation = tool === 'path' || tool === 'span' ? elevation : truss?.baseY ?? span?.height;
  const vertices = platform
    ? corners(platform)
    : truss
      ? knots(truss).map((p) => podWorldPoint(truss, p))
      : wall
        ? wallHandles(wall.frame)
        : hang
          ? [hangAimHandle(hang)]
          : span
            ? [{ x: span.x, z: span.z }, { x: span.endX, z: span.endZ }]
            : [];
  const vertex = selected?.node !== undefined && (platform || truss) ? vertices[selected.node] : undefined;
  const newDesignDrafts = useRef(new WeakSet<RigConfig>());
  const commitDraft = (next: Draft, replacing = false) => {
    if (!replacing && protectedOrganizationObjectChanged(draft, stageDraft, next.rig, next.stage, layerView)) {
      setMessage('Show and unlock the affected objects before editing them.');
      return false;
    }
    cancelPendingApply();
    next = { ...next, stage: pruneOrganization(next.rig, next.stage) };
    if (replacing || newDesignDrafts.current.has(draft)) newDesignDrafts.current.add(next.rig);
    setHistory((h) => ({ past: [...h.past.slice(-79), h.now], now: next, future: [] }));
    setMessage('');
    return true;
  };
  const commit = (next: RigConfig, replacing = false) => commitDraft({ ...history.now, rig: next }, replacing);
  const commitStage = (next: NativeStage | undefined) => commitDraft({ ...history.now, stage: next });
  const commitCrowd = (next: CrowdLayout | undefined) => commitDraft({ ...history.now, crowd: next });
  // A write follows its digest through undo and redo. Only the current draft can block Apply.
  const crowdAssetDigests = useMemo(() => addCrowdAssetDigests(new Set(), crowdDraft, 'standing'), [crowdDraft]);
  const crowdAssetRecovery = () => {
    const writes = [...crowdAssetDigests].map(digest => crowdAssetWrites.current.get(digest));
    const unacknowledged = writes.includes('failed');
    return { pending: writes.includes('pending'), unacknowledged, failed: unacknowledged || writes.includes('acknowledged') };
  };
  const recovery = crowdAssetRecovery();
  const acknowledgeCrowdAssetFailures = () => {
    for (const digest of crowdAssetDigests) {
      if (crowdAssetWrites.current.get(digest) === 'failed') crowdAssetWrites.current.set(digest, 'acknowledged');
    }
    setCrowdAssetWriteRevision(revision => revision + 1);
  };
  const cachePlacedCrowdAssets = (imports: readonly BundleAssetInput[]) => {
    const writes = crowdAssetWrites.current;
    for (const { entry, data } of imports) {
      const digest = entry.sha256;
      const prior = writes.get(digest);
      if (prior === 'pending' || prior === 'saved') continue;
      writes.set(digest, 'pending');
      const settle = (saved: boolean) => {
        if (writes.get(digest) !== 'pending') return;
        writes.set(digest, saved ? 'saved' : 'failed');
        setCrowdAssetWriteRevision(revision => revision + 1);
      };
      const cache = data ? putCachedAsset(digest, data, { mime: entry.mime, name: entry.name }) : Promise.resolve(false);
      void cache.then(settle, () => settle(false));
    }
  };
  const activateCrowdSettings = () => {
    try {
      commitCrowd(enableCrowdSettings(draft, crowdDraft));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Fix the crowd layout before enabling saved crowd settings.');
    }
  };
  const requestCrowdPlacement = (request: CrowdPlacementRequest, imports: readonly BundleAssetInput[] = []) => {
    if (!crowdDraft) {
      setMessage('Enable the authored crowd before placing a character.');
      return;
    }
    const result = planCrowdPlacement(draft, crowdDraft, request, { hideProceduralSeating });
    if (result.status === 'needs-v1-approval') {
      setPendingCrowdUpgrade({ rig: draft, draft: crowdDraft, request, preview: result.preview });
      setMessage(result.message);
      return;
    }
    if (result.status === 'added') {
      const newBytes = imports.reduce((bytes, asset) =>
        bytes + (allAvailableDigests.includes(asset.entry.sha256) ? 0 : asset.entry.bytes), 0);
      if (totalRetainedAssetBytes + newBytes > MAX_RETAINED_BUNDLE_ASSET_BYTES) {
        setMessage('Adding these GLBs exceeds the 256 MiB retained bundle asset budget.');
        return;
      }
      setPendingCrowdUpgrade(undefined);
      if (!commitCrowd(result.layout)) return;
      if (imports.length) {
        setStagedAssets(previous => [
          ...previous.filter(asset => !imports.some(item => item.entry.sha256 === asset.entry.sha256)), ...imports,
        ]);
        cachePlacedCrowdAssets(imports);
      }
      setMessage(request.kind === 'cast'
        ? `Placed ${result.addedIds.length} cast members.`
        : request.customPerson ? 'Placed custom audience member.' : `Placed ${crowdModel(request.modelId).label}.`);
    } else {
      setPendingCrowdUpgrade(undefined);
      setMessage(result.message);
    }
  };
  const placeCrowdCharacter = (point?: PlanPoint, seatId?: string) => {
    const yaw = crowdYaw.trim() ? Number(crowdYaw) : undefined;
    if (placementPose === 'seated') {
      const id = seatId ?? activeSeat?.id;
      if (!id) return setMessage('Choose a theatre seat.');
      requestCrowdPlacement({ kind: 'single', modelId: crowdCharacter, target: { pose: 'seated', seatId: id }, yaw });
      return;
    }
    const floor = point ?? editedCrowdPoint();
    if (!floor) return setMessage('Enter finite floor X and Z coordinates.');
    requestCrowdPlacement({ kind: 'single', modelId: crowdCharacter, target: { pose: 'standing', ...floor }, yaw });
  };
  const editedCrowdPoint = (): PlanPoint | undefined => {
    if (!crowdPoint.x.trim() || !crowdPoint.z.trim()) return undefined;
    const x = Number(crowdPoint.x), z = Number(crowdPoint.z);
    return Number.isFinite(x) && Number.isFinite(z) ? { x, z } : undefined;
  };
  const placeCustomAudience = (near: BundleAssetInput, far?: BundleAssetInput) => {
    const floor = editedCrowdPoint();
    if (!floor) return setMessage('Enter finite floor X and Z coordinates.');
    const yaw = crowdYaw.trim() ? Number(crowdYaw) : undefined;
    requestCrowdPlacement({
      kind: 'single', modelId: 'stageforge-human-v1', target: { pose: 'standing', ...floor }, yaw,
      customPerson: { assetSha256: near.entry.sha256, ...(far && { farAssetSha256: far.entry.sha256 }) },
    }, far && far.entry.sha256 !== near.entry.sha256 ? [near, far] : [near]);
  };
  const placeFullCast = () => {
    const anchor = placementPose === 'seated' ? activeSeat : editedCrowdPoint();
    if (!anchor) return setMessage(placementPose === 'seated' ? 'Choose a theatre seat.' : 'Enter finite floor X and Z coordinates.');
    requestCrowdPlacement({ kind: 'cast', pose: placementPose, anchor });
  };
  const resetGesture = () => {
    setDrag(undefined);
    setPoints([]);
    setHover(undefined);
    setMessage('');
  };
  const choose = (next: Tool) => {
    resetGesture();
    setPendingCrowdUpgrade(undefined);
    setTool(next);
  };
  // Hangs, layout trusses and props are selected by list index, which can point at another item
  // after the list changes; drop such a selection whenever history moves.
  const dropIndexSelection = () => setSelected((s) => (s && ['hang', 'span', 'prop'].includes(s.kind) ? undefined : s));
  const undo = () => {
    cancelPendingApply();
    resetGesture();
    dropIndexSelection();
    setHistory((h) =>
      h.past.length
        ? { past: h.past.slice(0, -1), now: h.past[h.past.length - 1], future: [h.now, ...h.future] }
        : h,
    );
  };
  const redo = () => {
    cancelPendingApply();
    resetGesture();
    dropIndexSelection();
    setHistory((h) =>
      h.future.length ? { past: [...h.past, h.now], now: h.future[0], future: h.future.slice(1) } : h,
    );
  };
  const editPlatform = (patch: Partial<StagePlatform>) =>
    platform &&
    commit(
      withPlatforms(
        draft,
        originalPlatforms.map((p) => (p.id === platform.id ? { ...p, ...patch } : p)),
      ),
    );
  const editTruss = (patch: Partial<TrussPodConfig>) =>
    truss &&
    commit({ ...draft, trussPods: draft.trussPods.map((p) => (p.id === truss.id ? { ...p, ...patch } : p)) });
  const mainWallFull = 'This stage already has 8 screen entries. Remove a secondary screen to customise the main LED wall.';
  const editWall = (entry: PlanWall, patch: Partial<StageWall>) => {
    if (!canAuthorWall(entry, stageDraft)) return setMessage(mainWallFull);
    commitStage(upsertStageWall(draft, stageDraft, patchWall(entry, patch)));
  };
  const editHang = (patch: Partial<SpeakerHang>) => {
    const { hangs } = effectiveHangs(draft, stageDraft);
    if (hangs[index]) commitStage(setHangs(draft, stageDraft, hangs.map((h, i) => (i === index ? { ...h, ...patch } : h))));
  };
  const editSpan = (patch: Partial<LayoutTruss>) => {
    const list = stageDraft?.layout?.trusses ?? [];
    const target = list[index];
    if (!target) return;
    const next = { ...target, ...patch };
    if (spanLength(next) < MIN_LAYOUT_SPAN) {
      setMessage(`Keep the truss ends at least ${MIN_LAYOUT_SPAN} m apart.`);
      return;
    }
    commitStage(setLayoutTrusses(draft, stageDraft, list.map((t, i) => (i === index ? next : t))));
  };
  const editProp = (patch: Partial<LayoutProp>) => {
    const list = stageDraft?.layout?.props ?? [];
    if (list[index]) commitStage(setLayoutProps(draft, stageDraft, list.map((p, i) => (i === index ? { ...p, ...patch } : p))));
  };
  const editModel = (patch: Partial<StageLayoutModel>) => {
    if (!selectedModel) return;
    commitStage(upsertStageModel(draft, stageDraft, { ...selectedModel, ...patch }));
  };
  const remove = () => {
    if (selected?.kind === 'fixture') {
      setMessage('Remove fixture groups in the Rig builder; individual unit delete is not supported on the plan.');
      return;
    }
    if (selectedModel) {
      commitStage(removeStageModel(draft, stageDraft, selectedModel.id));
      setSelected(undefined);
      return;
    }
    if (platform)
      commit(
        withPlatforms(
          draft,
          originalPlatforms.filter((p) => p.id !== platform.id),
        ),
      );
    else if (truss) commit({ ...draft, trussPods: draft.trussPods.filter((p) => p.id !== truss.id) });
    else if (wall?.primary && wall.stock) {
      // The rig's own LED wall can't be deleted here; turn it off in the Rig builder instead.
      setMessage('The main LED wall comes from the rig. Turn it off in the Rig builder to remove it.');
      return;
    } else if (selected && isStageKind(selected.kind) && (wall || hang || span || prop)) {
      const cues = selected.kind === 'wall' ? stageDraft?.screenEvents.filter((e) => e.target === selected.id).length ?? 0 : 0;
      commitStage(removeStageItem(draft, stageDraft, selected as PlanItem));
      if (selected.kind === 'wall' && selected.id === 'main-led') {
        setMessage('Main screen returned to the rig LED wall.');
        return;
      }
      if (cues) setMessage(`Removed the screen and its ${cues} wall cue${cues === 1 ? '' : 's'}. Undo restores them.`);
    }
    setSelected(undefined);
  };
  const addPlatform = (a: PlanPoint, b: PlanPoint) => {
    if (originalPlatforms.length >= MAX_PLATFORMS) {
      setMessage(`A design can contain up to ${MAX_PLATFORMS} platforms.`);
      return;
    }
    if (Math.abs(b.x - a.x) < 0.25 || Math.abs(b.z - a.z) < 0.25) {
      setMessage('Draw a platform at least 0.25 m wide and deep.');
      return;
    }
    const p = {
      id: crypto.randomUUID(),
      name: `Platform ${originalPlatforms.length + 1}`,
      x: (a.x + b.x) / 2,
      z: (a.z + b.z) / 2,
      width: Math.abs(b.x - a.x),
      depth: Math.abs(b.z - a.z),
      height: 1,
    };
    commit(withPlatforms(draft, [...originalPlatforms, p]));
    choose('select');
    setSelected({ kind: 'platform', id: p.id });
  };
  const addWall = (at?: PlanPoint) => {
    if (!canAddWall(draft, stageDraft)) {
      setMessage(`A stage can carry up to ${MAX_STAGE_WALLS} screens, including the main LED wall.`);
      return;
    }
    const base = createSecondaryWall(draft, stageDraft, reservedWallIds);
    const placed = at ? { ...base, x: rounded(at.x), z: rounded(at.z) } : base;
    commitStage(upsertStageWall(draft, stageDraft, placed));
    choose('select');
    setSelected({ kind: 'wall', id: placed.id });
  };
  const addHang = (at: PlanPoint) => {
    if (!canAddHang(draft, stageDraft)) {
      setMessage(`A stage can carry up to ${MAX_LAYOUT_ITEMS} speaker hangs.`);
      return;
    }
    const { hangs } = effectiveHangs(draft, stageDraft);
    commitStage(setHangs(draft, stageDraft, [...hangs, newHang(draft, at)]));
    choose('select');
    setSelected({ kind: 'hang', id: String(hangs.length) });
  };
  const addSpan = (a: PlanPoint, b: PlanPoint) => {
    const list = stageDraft?.layout?.trusses ?? [];
    if (list.length >= MAX_LAYOUT_ITEMS) {
      setMessage(`A layout can carry up to ${MAX_LAYOUT_ITEMS} trusses.`);
      return false;
    }
    if (distance(a, b) < MIN_LAYOUT_SPAN) {
      setMessage(`Place the other end at least ${MIN_LAYOUT_SPAN} m away.`);
      return false;
    }
    const height = rounded(Math.max(0.5, Math.min(elevation, gridHeight - 0.3)));
    commitStage(setLayoutTrusses(draft, stageDraft, [...list, { x: a.x, z: a.z, endX: b.x, endZ: b.z, height }]));
    choose('select');
    setSelected({ kind: 'span', id: String(list.length) });
    return true;
  };
  const addProp = (at: PlanPoint) => {
    const list = stageDraft?.layout?.props ?? [];
    if (list.length >= MAX_LAYOUT_ITEMS) {
      setMessage(`A layout can carry up to ${MAX_LAYOUT_ITEMS} props.`);
      return;
    }
    commitStage(setLayoutProps(draft, stageDraft, [...list, { x: at.x, z: at.z, type: propType, height: 2 }]));
    choose('select');
    setSelected({ kind: 'prop', id: String(list.length) });
  };
  const addPoint = (point: PlanPoint) => {
    if (points.length >= MAX_PATH_POINTS) {
      setMessage(`A path can contain up to ${MAX_PATH_POINTS} points.`);
      return;
    }
    if (points.length && distance(points[points.length - 1], point) < MIN_TRUSS_SPAN) {
      setMessage('Place the next point at least 0.25 m away.');
      return;
    }
    setPoints([...points, point]);
    setNextPoint(point);
    setMessage('');
  };
  const finishPath = () => {
    if (points.length < 2) return;
    const p = makeTrussPath(points, elevation);
    p.motorMaxY = Math.max(elevation, Math.min(p.motorMaxY, gridHeight - 0.3));
    p.name = `Truss path ${draft.trussPods.length + 1}`;
    commit({ ...draft, trussPods: [...draft.trussPods, p] });
    choose('select');
    setSelected({ kind: 'truss', id: p.id });
  };
  const convertSpan = () => {
    const converted = convertLayoutTruss(draft, stageDraft, index);
    if (!converted) return;
    if (!commitDraft({ ...history.now, ...converted })) return;
    const pod = converted.rig.trussPods[converted.rig.trussPods.length - 1];
    setSelected({ kind: 'truss', id: pod.id });
    setMessage(`${pod.name} is now a rig truss. Hang fixtures on it in the Rig builder.`);
  };
  const world = (e: PointerEvent<SVGSVGElement>, grid = true): PlanPoint => {
    const transform = svg.current!.getScreenCTM()!;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(transform.inverse());
    const round = (v: number) => (grid && snap ? rounded(Math.round(v / snap) * snap) : rounded(v));
    return { x: round(p.x), z: round(p.y) };
  };
  const pointerDown = (e: PointerEvent<SVGSVGElement>) => {
    if (drag || (e.button !== 0 && e.button !== 1)) return;
    e.currentTarget.focus();
    const at = world(e);
    if (tool === 'pan' || e.button === 1) {
      const raw = world(e, false);
      e.currentTarget.setPointerCapture(e.pointerId);
      setDrag({ origin: raw, at: raw, pan: view, pointer: e.pointerId });
      return;
    }
    if (tool === 'crowd') {
      if (!crowdDraft) return choose('select');
      if (placementPose === 'seated') {
        const seat = pickCrowdTheatreSeat(draft, world(e, false));
        if (!seat) return setMessage('Click a marked theatre seat.');
        setCrowdSeatId(seat.id);
        placeCrowdCharacter(undefined, seat.id);
      } else {
        placeCrowdCharacter(at);
      }
      return;
    }
    if (tool === 'path') {
      addPoint(at);
      return;
    }
    if (tool === 'span') {
      if (!points.length) {
        setPoints([at]);
        setMessage('Click the other end of the truss.');
      } else if (addSpan(points[0], at)) setPoints([]);
      return;
    }
    if (tool === 'wall') return addWall(at);
    if (tool === 'hang') return addHang(at);
    if (tool === 'prop') return addProp(at);
    if (tool === 'platform') {
      e.currentTarget.setPointerCapture(e.pointerId);
      setDrag({ origin: at, at, pointer: e.pointerId });
      return;
    }
    const hit = (e.target as Element).closest<SVGElement>('[data-item]');
    if (!hit) {
      setSelected(undefined);
      return;
    }
    const rawSelection: Selection = {
      kind: hit.dataset.item as Kind,
      id: hit.dataset.id!,
      node: hit.dataset.node === undefined ? undefined : Number(hit.dataset.node),
    };
    if (!matchesDesignerKind(selectionFilter, rawSelection.kind)) return;

    // Under `All`, an unselected fixture glyph over a truss must not steal truss drags (Fable Q1):
    // clicking it selects the fixture; dragging from it moves the underlying truss/platform instead.
    if (
      rawSelection.kind === 'fixture' &&
      selectionFilter === 'all' &&
      !(selected?.kind === 'fixture' && selected.id === rawSelection.id)
    ) {
      const underHit = typeof document.elementsFromPoint === 'function'
        ? document.elementsFromPoint(e.clientX, e.clientY)
            .map(el => el.closest<SVGElement>('[data-item]'))
            .find(el => el && el !== hit && (el.dataset.item === 'truss' || el.dataset.item === 'span' || el.dataset.item === 'vertex'))
        : undefined;
      if (underHit) {
        const underSel: Selection = {
          kind: underHit.dataset.item as Kind,
          id: underHit.dataset.id!,
          node: underHit.dataset.node === undefined ? undefined : Number(underHit.dataset.node),
        };
        if (matchesDesignerKind(selectionFilter, underSel.kind) && canEdit(keyForSelection(underSel))) {
          const origin = isAimHandle(underSel) ? world(e, false) : at;
          e.currentTarget.setPointerCapture(e.pointerId);
          setDrag({ origin, at: origin, pointer: e.pointerId, selection: underSel, fallbackClickFixture: rawSelection });
          return;
        }
      }
    }

    if (!canEdit(keyForSelection(rawSelection))) return;
    setSelected(rawSelection);
    if (rawSelection.kind === 'fixture') {
      const unit = findFixtureBySelectionKey(draftFixtures, rawSelection.id);
      if (!unit) return;
      const rawPt = world(e, false);
      e.currentTarget.setPointerCapture(e.pointerId);
      setDrag({
        origin: rawPt,
        at: rawPt,
        pointer: e.pointerId,
        selection: rawSelection,
        fixtureUnit: unit,
        constrainToTruss: constrainFixtureDrag && !e.shiftKey,
      });
      return;
    }
    const entry = rawSelection.kind === 'wall' ? walls.find((w) => w.wall.id === rawSelection.id) : undefined;
    if (entry && !canAuthorWall(entry, stageDraft)) {
      setMessage(mainWallFull);
      return;
    }
    const origin = isAimHandle(rawSelection) ? world(e, false) : at;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ origin, at: origin, pointer: e.pointerId, selection: rawSelection });
  };
  const pointerMove = (e: PointerEvent<SVGSVGElement>) => {
    if (drag && drag.pointer !== e.pointerId) return;
    const freePoint = drag?.pan || isAimHandle(drag?.selection) || drag?.selection?.kind === 'fixture';
    const at = world(e, !freePoint);
    if (drag?.pan) {
      setView((v) => ({ ...v, x: v.x + drag.origin.x - at.x, z: v.z + drag.origin.z - at.z }));
      return;
    }
    if (drag) {
      setDrag({
        ...drag,
        at,
        ...(drag.selection?.kind === 'fixture' ? { constrainToTruss: constrainFixtureDrag && !e.shiftKey } : {}),
      });
    } else if (tool === 'path' || (tool === 'span' && points.length)) setHover(at);
  };
  const pointerUp = (e: PointerEvent<SVGSVGElement>) => {
    if (!drag || drag.pointer !== e.pointerId) return;
    const freePoint = isAimHandle(drag.selection) || drag.selection?.kind === 'fixture';
    const at = world(e, !freePoint);
    setDrag(undefined);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (drag.pan) return;
    if (drag.selection?.kind === 'fixture' && drag.fixtureUnit) {
      if (distance(at, drag.origin) > 0.001) {
        try {
          const nextPose = computeDraggedFixturePose(history.now.rig, drag.fixtureUnit, at, {
            constrainToTruss: drag.constrainToTruss ?? constrainFixtureDrag,
            snapStep: fixtureSnap,
          });
          const nextRig = commitDraggedFixturePose(
            history.now.rig,
            drag.fixtureUnit,
            nextPose,
            newDesignDrafts.current.has(draft) ? undefined : legacyFixtureUuids?.[drag.selection.id],
          );
          commit(nextRig);
        } catch (error) {
          setMessage(error instanceof Error ? error.message : 'The fixture position could not be saved.');
        }
      }
      return;
    }
    if (drag.selection) {
      if (distance(at, drag.origin) > 0.001) {
        setSelected(drag.selection);
        commitDraft(moveItem(history.now, drag.selection, drag.origin, at, angleStep));
      } else if (drag.fallbackClickFixture && canEdit(keyForSelection(drag.fallbackClickFixture))) {
        setSelected(drag.fallbackClickFixture);
      }
    } else if (tool === 'platform') addPlatform(drag.origin, at);
  };
  const anchor = (): PlanPoint | undefined =>
    vertex ?? platform ?? truss ?? wall?.frame ?? hang ?? (span ? { x: span.x, z: span.z } : prop)
      ?? (selectedModel ? { x: selectedModel.x, z: selectedModel.z } : undefined)
      ?? (selectedFixture ? { x: selectedFixture.position.x, z: selectedFixture.position.z } : undefined);
  const rotateSelection = (degrees: number) => {
    if (wall) editWall(wall, { yaw: wrapDegrees(wall.frame.yaw + degrees) });
    else if (hang) editHang({ yaw: wrapDegrees(hang.yaw + degrees) });
    else if (selectedModel) editModel({ yaw: wrapDegrees(selectedModel.yaw + degrees) });
    else if (selectedFixture) {
      try {
        const nextYaw = selectedFixture.yaw + (degrees * Math.PI) / 180;
        commit(commitDraggedFixturePose(
          draft,
          selectedFixture,
          { ...selectedFixture.position, yaw: nextYaw },
          newDesignDrafts.current.has(draft) ? undefined : legacyFixtureUuids?.[selected!.id],
        ));
      } catch (error) {
        setMessage(error instanceof Error ? error.message : 'The fixture rotation could not be saved.');
      }
    }
  };
  const handleKey = (e: KeyboardEvent<HTMLDialogElement>) => {
    e.stopPropagation();
    const editing = /^(INPUT|SELECT|TEXTAREA)$/.test((e.target as HTMLElement).tagName);
    if (e.key === 'Escape') {
      e.preventDefault();
      if (confirmDiscardOpen) {
        setConfirmDiscardOpen(false);
        return;
      }
      if (glbPreview.pendingPreview) {
        glbPreview.cancelPreview();
        return;
      }
      if (drag || tool !== 'select') {
        choose('select');
      } else requestClose();
      return;
    }
    if (confirmDiscardOpen) return;
    if (editing) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      redo();
      return;
    }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      if (tool === 'path' || tool === 'span') setPoints(points.slice(0, -1));
      else if (tool !== 'crowd') remove();
      return;
    }
    if (e.key === 'Enter' && e.target === svg.current && tool === 'path') {
      e.preventDefault();
      finishPath();
      return;
    }
    if (e.target !== svg.current || !selected || tool !== 'select') return;
    if ((e.key === '[' || e.key === ']') && (wall || hang || selectedModel || selectedFixture)) {
      e.preventDefault();
      rotateSelection((e.key === ']' ? 1 : -1) * (e.shiftKey ? 15 : 5));
      return;
    }
    const step = (snap || 0.1) * (e.shiftKey ? 10 : 1);
    const deltas: Record<string, PlanPoint> = {
      ArrowLeft: { x: -step, z: 0 },
      ArrowRight: { x: step, z: 0 },
      ArrowUp: { x: 0, z: -step },
      ArrowDown: { x: 0, z: step },
    };
    const delta = deltas[e.key];
    if (!delta) return;
    e.preventDefault();
    if (wall && !canAuthorWall(wall, stageDraft)) return setMessage(mainWallFull);
    if (selected.kind === 'fixture' && selectedFixture) {
      try {
        const targetPt = { x: selectedFixture.position.x + delta.x, z: selectedFixture.position.z + delta.z };
        const nextPose = computeDraggedFixturePose(draft, selectedFixture, targetPt, {
          constrainToTruss: constrainFixtureDrag && !e.shiftKey,
          snapStep: 0,
        });
        commit(commitDraggedFixturePose(
          draft,
          selectedFixture,
          nextPose,
          newDesignDrafts.current.has(draft) ? undefined : legacyFixtureUuids?.[selected.id],
        ));
      } catch (error) {
        setMessage(error instanceof Error ? error.message : 'The fixture position could not be saved.');
      }
      return;
    }
    const from = anchor();
    // Arrow keys move the whole object; for platform and rig-truss handles they move the selected vertex.
    const target = isStageKind(selected.kind) ? { ...selected, node: undefined } : selected;
    if (from) commitDraft(moveItem(history.now, target, from, { x: from.x + delta.x, z: from.z + delta.z }, angleStep));
  };
  const height = view.width / aspect,
    left = view.x - view.width / 2,
    top = view.z - height / 2;
  const zoom = (factor: number) => setView((v) => ({ ...v, width: limit(v.width * factor, 3, 500) }));
  const units = view.width / Math.max(svg.current?.clientWidth || 700, 1);
  const labelEvery = Math.max(5, 5 * 10 ** Math.floor(Math.log10(view.width / 10)));
  const ticks = (start: number, end: number) => {
    const ticks: number[] = [];
    const first = Math.ceil(start / labelEvery) * labelEvery;
    for (let i = 0; i < 60 && first + i * labelEvery < end; i++) ticks.push(first + i * labelEvery);
    return ticks;
  };
  const apply = () => {
    const { pending, unacknowledged } = crowdAssetRecovery();
    if (applying || glbPreview.pendingPreview || glbPreview.placing || pending || unacknowledged) return;
    const invalid = dialog.current?.querySelector<HTMLInputElement>(
      'input:invalid, input[aria-invalid="true"]',
    );
    if (invalid) {
      setMessage(`Check the value for ${invalid.getAttribute('aria-label')}.`);
      invalid.focus();
      return;
    }
    let next: RigConfig;
    try {
      next = normalizeDesign(parseRigJson(JSON.stringify(draft), MAX_LOGICAL_DMX_UNIVERSE, 2));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Check the geometry before applying this design.');
      return;
    }
    const needed = [...finalizeStageVersions(next, stageDraft, crowdDraft), ...SAVED_DESIGN_SCHEMA_VERSIONS];
    const warm = showSchemasReady(needed);
    const gate = applyGateRef.current!;
    const token = gate.begin();
    if (!warm) setApplying(true);
    void withShowSchemas(needed, () => {
      if (!gate.isActive(token)) return;
      gate.invalidate();
      if (!warm) setApplying(false);
      const { pending, unacknowledged } = crowdAssetRecovery();
      if (pending || unacknowledged) return;
      let nextStage: NativeStage | undefined;
      let nextCrowd: CrowdLayout | undefined;
      try {
        nextStage = finalizeStage(next, stageDraft, crowdDraft);
        nextCrowd = crowdDraft ? structuredClone(crowdDraft) : undefined;
        if (nextCrowd) resolveCrowdLayout(next, nextCrowd, { hideProceduralSeating: nextStage?.venue?.seating?.replaceProcedural === true });
        const activeModelDigests = addCrowdAssetDigests(new Set(nextStage?.layout?.models?.map(m => m.assetSha256)), nextCrowd);
        const keptStagedAssets = stagedAssets.filter(a => activeModelDigests.has(a.entry.sha256));
        const avMediaFiles = avDraftMedia.current!.referenced(nextStage);
        if (onChange(next, nextStage, nextCrowd, newDesignDrafts.current.has(draft), keptStagedAssets.length ? keptStagedAssets : undefined, avMediaFiles.length ? avMediaFiles : undefined) === false) return;
        onClose();
      } catch (error) {
        setMessage(error instanceof Error ? error.message : 'Check the geometry before applying this design.');
      }
    }, (error) => {
      if (!gate.isActive(token)) return;
      gate.invalidate();
      if (!warm) setApplying(false);
      setMessage(error instanceof Error ? error.message : 'Check the geometry before applying this design.');
    });
  };
  const selectedKey = selected && (platform || truss || wall || hang || span || prop || selectedModel) ? `${PREFIX[selected.kind]}:${selected.id}` : '';
  const toolHints: Partial<Record<Tool, string>> = {
    platform: 'Drag from one corner to the opposite corner.',
    path: 'Click to place points. Finish the path when it has two or more.',
    wall: 'Click to place a secondary LED screen. Drag its arrow to aim it.',
    hang: 'Click the hang point of a line array. Drag its arrow to aim it.',
    span: points.length ? 'Click the other end of the truss.' : 'Click the two ends of a layout truss.',
    prop: 'Click to place a layout prop.',
    pan: 'Drag the plan to pan.',
    crowd: placementPose === 'seated' ? 'Click a marked theatre seat.' : 'Click the audience floor to place the character.',
  };
  const context = toolHints[tool] ?? (selectedKey
    ? wall || hang
      ? 'Drag to move, drag the arrow to aim. [ and ] rotate by 5°, arrow keys nudge.'
      : 'Drag the object or its handles. Arrow keys nudge the selection.'
    : 'Select an object to edit it.');
  const counts = [
    `${platforms.length} platforms`,
    `${draft.trussPods.length} trusses`,
    `${walls.length} screens`,
    `${hangInfo.hangs.length} speaker hangs${hangInfo.hangs.length && !hangInfo.authored ? ' (rig)' : ''}`,
    `${spans.length} layout trusses`,
    `${layoutProps.length} layout props`,
  ].join(' · ');
  const objectClass = (kind: Kind, active: boolean, extra = '') =>
    `sd-object sd-${kind} ${active ? 'sd-selected' : ''} ${!matchesDesignerKind(selectionFilter, kind) ? 'sd-filtered-out' : ''} ${extra}`.trim();
  const stageInspector = (): ReactNode => {
    if (wall) {
      const f = wall.frame;
      const cueCount = stageDraft?.screenEvents.filter((e) => e.target === wall.wall.id).length ?? 0;
      return (
        <>
          <p className="sd-note">
            {wall.primary ? (wall.stock ? 'Main LED wall from the rig. Editing pins its position and size.' : 'Custom main LED wall.')
              : `Secondary screen · ID ${wall.wall.id}${cueCount ? ` · ${cueCount} wall cue${cueCount === 1 ? '' : 's'}` : ''}`}
          </p>
          <label className="sd-field">
            <span>Screen label</span>
            <NameField label="Screen label" optional value={wall.wall.label ?? ''} onChange={(label) => editWall(wall, { label: label || undefined })} />
          </label>
          <div className="sd-fields">
            <Field label="Center X" min={-10000} max={10000} value={f.x} onChange={(x) => editWall(wall, { x })} />
            <Field label="Center Z" min={-10000} max={10000} value={f.z} onChange={(z) => editWall(wall, { z })} />
            <Field label="Center height" min={-10000} max={10000} value={f.y} onChange={(y) => editWall(wall, { y })} />
            <Field label="Yaw" unit="°" min={-360} max={360} value={f.yaw} onChange={(yaw) => editWall(wall, { yaw })} />
            <Field label="Pitch" unit="°" min={-90} max={90} value={f.pitch ?? 0} onChange={(pitch) => editWall(wall, { pitch })} />
            <Field label="Roll" unit="°" min={-180} max={180} value={f.roll ?? 0} onChange={(roll) => editWall(wall, { roll })} />
            <Field label="Screen width" min={0.2} max={MAX_WALL_WIDTH} value={f.width} onChange={(width) => editWall(wall, { width })} />
            <Field label="Screen height" min={0.2} max={MAX_WALL_HEIGHT} value={f.height} onChange={(h) => editWall(wall, { height: h })} />
          </div>
          <label className="sd-field">
            <span>Support</span>
            <select
              aria-label="Screen support"
              value={wall.wall.support ?? ''}
              onChange={(e) => {
                const raw = e.currentTarget.value as '' | WallSupportKind;
                editWall(wall, { support: raw || undefined });
              }}
            >
              <option value="">Auto (flown unless specified)</option>
              <option value="flown">Flown (roof load)</option>
              <option value="floor-supported">Floor-supported (excluded from roof load)</option>
              <option value="unknown">Unknown (flagged, counted flown)</option>
            </select>
          </label>
          <div className="sd-actions" style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={() => {
                const deckY = stageSurfaceHeight(draft, f.x, f.z);
                editWall(wall, { pitch: -90, roll: 0, y: Number((deckY + 0.14).toFixed(2)), support: 'floor-supported' });
              }}
            >
              Floor LED (-90°)
            </button>
            <button
              type="button"
              onClick={() => editWall(wall, { pitch: 90, roll: 0, support: 'flown' })}
            >
              Ceiling LED (+90°)
            </button>
            <button
              type="button"
              onClick={() => editWall(wall, { pitch: 0, roll: 0 })}
            >
              Vertical (0°)
            </button>
          </div>
          <button className="sd-delete" onClick={remove} disabled={wall.primary && wall.stock && !wall.wall.support}>
            {wall.primary ? 'Reset to rig LED wall' : 'Delete screen'}
          </button>
        </>
      );
    }
    if (hang) {
      return (
        <>
          <p className="sd-note">
            {hangInfo.authored ? `Speaker hang ${index + 1} of ${hangInfo.hangs.length}` : 'Rig flown array. Editing turns the rig arrays into authored hangs.'}
          </p>
          <div className="sd-fields">
            <Field label="Hang X" min={-10000} max={10000} value={hang.x} onChange={(x) => editHang({ x })} />
            <Field label="Hang Z" min={-10000} max={10000} value={hang.z} onChange={(z) => editHang({ z })} />
            <Field label="Trim height" min={-10000} max={10000} value={hang.y} onChange={(y) => editHang({ y })} />
            <Field label="Aim" unit="°" min={-360} max={360} value={hang.yaw} onChange={(yaw) => editHang({ yaw })} />
            <Field label="Tilt" unit="°" min={-360} max={360} value={hang.tilt} onChange={(tilt) => editHang({ tilt })} />
            <Field label="Splay" unit="°" min={-360} max={360} value={hang.splay} onChange={(splay) => editHang({ splay })} />
            <Field label="Boxes" unit="" integer min={1} max={16} value={hang.count} onChange={(count) => editHang({ count })} />
          </div>
          <button className="sd-delete" onClick={remove}>Remove hang</button>
          {hangInfo.authored && (
            <button onClick={() => { commitStage(setHangs(draft, stageDraft, undefined)); setSelected(undefined); }}>
              Use rig speaker arrays
            </button>
          )}
        </>
      );
    }
    if (span) {
      return (
        <>
          <p className="sd-note">Layout truss · {rounded(spanLength(span))} m span</p>
          <div className="sd-fields">
            <Field label="Start X" min={-10000} max={10000} value={span.x} onChange={(x) => editSpan({ x })} />
            <Field label="Start Z" min={-10000} max={10000} value={span.z} onChange={(z) => editSpan({ z })} />
            <Field label="End X" min={-10000} max={10000} value={span.endX} onChange={(endX) => editSpan({ endX })} />
            <Field label="End Z" min={-10000} max={10000} value={span.endZ} onChange={(endZ) => editSpan({ endZ })} />
            <Field label="Truss height" min={0.01} max={1000} value={span.height} onChange={(h) => editSpan({ height: h })} />
          </div>
          <button onClick={convertSpan} disabled={replaced} title={replaced ? 'Turn off “Replace rig layout” to add rig trusses' : undefined}>
            Convert to rig truss
          </button>
          <FixtureAutoPlacePanel
            rig={draft}
            stage={stageDraft}
            spanIndex={index}
            replaced={replaced}
            displayUnit={displayUnit}
            onPreviewChange={setAutoPlacePreview}
            onApply={(nextRig, nextStage, statusMsg, selectPodId) => {
              if (!commitDraft({ ...history.now, rig: nextRig, stage: nextStage })) return;
              if (selectPodId) setSelected({ kind: 'truss', id: selectPodId });
              setMessage(statusMsg);
            }}
            onError={setMessage}
          />
          <button className="sd-delete" onClick={remove}>Delete layout truss</button>
        </>
      );
    }
    if (prop) {
      return (
        <>
          <p className="sd-note">Layout prop {index + 1}</p>
          <div className="sd-fields">
            <Field label="Prop X" min={-10000} max={10000} value={prop.x} onChange={(x) => editProp({ x })} />
            <Field label="Prop Z" min={-10000} max={10000} value={prop.z} onChange={(z) => editProp({ z })} />
            <Field label="Prop height" min={0.01} max={1000} value={prop.height} onChange={(h) => editProp({ height: h })} />
          </div>
          <label className="sd-field">
            <span>Prop type</span>
            <select aria-label="Prop type" value={prop.type} onChange={(e) => editProp({ type: e.target.value as LayoutProp['type'] })}>
              <option value="inflatable">Inflatable</option>
              <option value="scenic">Scenic</option>
            </select>
          </label>
          <button className="sd-delete" onClick={remove}>Delete prop</button>
        </>
      );
    }
    return null;
  };
  const coverage = (h: SpeakerHang, radius: number) => {
    const half = HANG_COVERAGE_DEG / 2;
    const a = facing(h.yaw - half), b = facing(h.yaw + half);
    // Increasing yaw turns counter-clockwise on screen (+Z is down), so sweep-flag 0.
    return `M${h.x} ${h.z}L${h.x + a.x * radius} ${h.z + a.z * radius}A${radius} ${radius} 0 0 0 ${h.x + b.x * radius} ${h.z + b.z * radius}Z`;
  };
  return (
    <dialog
      className="stage-designer"
      aria-modal="true"
      aria-labelledby="sd-title"
      ref={dialog}
      onKeyDown={handleKey}
      onCancel={(e) => {
        e.preventDefault();
        if (confirmDiscardOpen) {
          setConfirmDiscardOpen(false);
        } else if (glbPreview.pendingPreview) {
          glbPreview.cancelPreview();
        } else if (tool !== 'select' || drag) {
          choose('select');
        } else {
          requestClose();
        }
      }}
    >
      <div className="sd-shell">
        <header className="sd-heading">
          <div className="sd-heading-title">
            <DraftingCompass />
            <h2 id="sd-title">Stage designer</h2>
            {avLiveActiveCount > 0 && (
              <span
                data-testid="sd-av-live-capture-indicator"
                role="status"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  marginLeft: '8px',
                  padding: '2px 8px',
                  borderRadius: '999px',
                  background: 'rgba(220, 38, 38, 0.22)',
                  border: '1px solid rgba(248, 113, 113, 0.7)',
                  color: '#fecaca',
                  fontSize: '11px',
                  fontWeight: 600,
                }}
              >
                LIVE · {avLiveActiveCount} active
                {onStopAvLiveCapture && (
                  <button
                    type="button"
                    data-testid="sd-av-live-capture-stop"
                    onClick={onStopAvLiveCapture}
                    style={{
                      padding: '1px 6px',
                      fontSize: '11px',
                      background: '#dc2626',
                      color: '#fff',
                      border: 'none',
                      borderRadius: '4px',
                      cursor: 'pointer',
                    }}
                  >
                    Stop live
                  </button>
                )}
              </span>
            )}
          </div>
          <div className="sd-rig-name">
            <NameField
              label="Design name"
              value={draft.name}
              onChange={(name) => commit({ ...draft, name })}
            />
          </div>
          <div className="sd-history">
            <button
              type="button"
              title="Undo"
              aria-label="Undo"
              disabled={!history.past.length}
              onClick={undo}
            >
              <Undo2 />
            </button>
            <button
              type="button"
              title="Redo"
              aria-label="Redo"
              disabled={!history.future.length}
              onClick={redo}
            >
              <Redo2 />
            </button>
          </div>
          <button className="sd-close" title="Close designer" aria-label="Close designer" onClick={requestClose}>
            <X />
          </button>
        </header>
        <div className="sd-toolbar" role="toolbar" aria-label="Drawing tools">
          {guides.map(({ id, name, Icon }) => (
            <button
              key={id}
              aria-label={name}
              title={name}
              aria-pressed={tool === id}
              onClick={() => choose(id)}
            >
              <Icon />
              <span>{name}</span>
            </button>
          ))}
          <label className="sd-fixtures-toggle">
            <input
              type="checkbox"
              aria-label="Show fixtures on plan"
              checked={showFixtures}
              onChange={(e) => setShowFixtures(e.target.checked)}
            />
            <span>Fixtures</span>
          </label>
          <label className="sd-fixtures-toggle" title="Audience keep-out zone (0–3.0 m)">
            <input
              type="checkbox"
              aria-label="Show audience keep-out zone on plan"
              data-testid="plan-toggle-audience"
              checked={showAudienceZone}
              onChange={(e) => setShowAudienceZone(e.target.checked)}
            />
            <span>Audience</span>
          </label>
          <label className="sd-fixtures-toggle" title="Laser NOHD envelope (static beam, 0.25 s MPE)">
            <input
              type="checkbox"
              aria-label="Show laser NOHD zones on plan"
              data-testid="plan-toggle-nohd"
              checked={showLaserNohd}
              onChange={(e) => setShowLaserNohd(e.target.checked)}
            />
            <span>NOHD</span>
          </label>
          <label className="sd-fixtures-toggle" title="Approximate moving-head reach map on deck">
            <input
              type="checkbox"
              aria-label="Show fixture reach map on plan"
              data-testid="plan-toggle-reach"
              checked={showReachMap}
              onChange={(e) => setShowReachMap(e.target.checked)}
            />
            <span>Reach</span>
          </label>
          <label className="sd-snap" title="Show Venue V5 sightline rays and obstructions on plan">
            <input
              type="checkbox"
              aria-label="Show sightlines on plan"
              data-testid="plan-toggle-sightlines"
              checked={showSightlines || (tool === 'venue' && venueEditorTab === 'sightlines')}
              onChange={(e) => setShowSightlines(e.target.checked)}
            />
            <span>Sightlines</span>
          </label>
          <label className="sd-snap">
            Snap{' '}
            <select
              aria-label="Grid snap"
              value={snap}
              onChange={(e) => {
                setSnapCustomized(true);
                setSnap(Number(e.target.value));
              }}
            >
              <option value="0">Off</option>
              <option value="0.1">0.1 m</option>
              <option value="0.25">0.25 m</option>
              <option value="0.5">0.5 m</option>
              <option value="1">1 m</option>
            </select>
          </label>
          <div className="sd-unit-toggle" role="group" aria-label="Display units">
            <button
              type="button"
              aria-pressed={displayUnit === 'm'}
              onClick={() => setDisplayUnit('m')}
            >
              m
            </button>
            <button
              type="button"
              aria-pressed={displayUnit === 'ft'}
              onClick={() => setDisplayUnit('ft')}
            >
              ft
            </button>
          </div>
          <div className="sd-filter-pills" role="group" aria-label="Selection filter" data-testid="sd-selection-filter">
            {SELECTION_FILTER_OPTIONS.map(opt => (
              <button
                key={opt.id}
                type="button"
                aria-pressed={selectionFilter === opt.id}
                onClick={() => {
                  setSelectionFilter(opt.id);
                  if (opt.id === 'fixtures' && !showFixtures) setShowFixtures(true);
                }}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
        <div className="sd-body">
          <section className="sd-plan" aria-label="Plan workspace">
            <svg
              ref={svg}
              className={`sd-canvas sd-tool-${tool}`}
              viewBox={`${left} ${top} ${view.width} ${height}`}
              aria-label="Stage plan in metres"
              role="application"
              tabIndex={0}
              onPointerDown={pointerDown}
              onPointerMove={pointerMove}
              onPointerUp={pointerUp}
              onPointerCancel={() => setDrag(undefined)}
              onLostPointerCapture={() => setDrag(undefined)}
              onPointerLeave={() => setHover(undefined)}
            >
              <defs>
                <pattern id="sd-grid" width="1" height="1" patternUnits="userSpaceOnUse">
                  <path d="M1 0H0V1" className="sd-gridline" />
                </pattern>
                <pattern id="sd-grid-major" width="5" height="5" patternUnits="userSpaceOnUse">
                  <rect width="5" height="5" fill="url(#sd-grid)" />
                  <path d="M5 0H0V5" className="sd-majorline" />
                </pattern>
              </defs>
              <rect x={left} y={top} width={view.width} height={height} fill="url(#sd-grid-major)" />
              <path d={`M${left} 0h${view.width} M0 ${top}v${height}`} className="sd-axis" />
              {shownCrowd && (
                <g data-testid="crowd-plan-overlay" pointerEvents="none" aria-hidden="true">
                  {tool === 'crowd' && placementPose === 'seated' && theatreSeats.map(seat => (
                    <circle key={seat.id} cx={seat.x} cy={seat.z} r={0.13} fill="rgba(153, 211, 255, 0.75)" />
                  ))}
                  {shownCrowd.zones.map((zone) => (
                    <rect
                      key={`zone:${zone.id}`}
                      x={zone.rect.minX}
                      y={zone.rect.minZ}
                      width={zone.rect.maxX - zone.rect.minX}
                      height={zone.rect.maxZ - zone.rect.minZ}
                      fill="rgba(70, 170, 255, 0.08)"
                      stroke="rgba(70, 170, 255, 0.85)"
                      strokeWidth={Math.max(0.04, units)}
                      strokeDasharray={`${Math.max(0.18, units * 3)} ${Math.max(0.12, units * 2)}`}
                    />
                  ))}
                  {shownCrowd.exclusions.map((item) => (
                    <rect
                      key={`exclusion:${item.id}`}
                      x={item.rect.minX}
                      y={item.rect.minZ}
                      width={item.rect.maxX - item.rect.minX}
                      height={item.rect.maxZ - item.rect.minZ}
                      fill="rgba(255, 95, 95, 0.18)"
                      stroke="rgba(255, 95, 95, 0.9)"
                      strokeWidth={Math.max(0.05, units)}
                    />
                  ))}
                  {crowdResult?.value?.placements.map((person) => (
                    <circle
                      key={person.id}
                      cx={person.x}
                      cy={person.z}
                      r={person.source === 'explicit' ? 0.16 : 0.09}
                      fill={person.source === 'explicit' ? '#ffd166' : 'rgba(150, 220, 255, 0.75)'}
                    />
                  ))}
                </g>
              )}
              <g className="sd-grid-label" fontSize={9 * units}>
                {ticks(left + 60 * units, left + view.width - 20 * units).map((x) => (
                  <text key={'x' + x} x={x + 3 * units} y={top + 13 * units}>
                    {x}
                  </text>
                ))}
                {ticks(top + 27 * units, top + height - 30 * units).map((z) => (
                  <text key={'z' + z} x={left + 5 * units} y={z - 3 * units}>
                    {z}
                  </text>
                ))}
              </g>
              {platforms.map((p) => (
                <g
                  key={p.id}
                  data-item="platform"
                  {...planVisibility('deck:' + p.id)}
                  data-id={p.id}
                  aria-label={p.name}
                  className={objectClass('platform', p.id === platform?.id, replaced ? 'sd-replaced' : '')}
                >
                  <rect x={p.x - p.width / 2} y={p.z - p.depth / 2} width={p.width} height={p.depth} />
                  <text x={p.x} y={p.z} fontSize={12 * units} textAnchor="middle" dominantBaseline="central">
                    {p.name}
                  </text>
                </g>
              ))}
              {shownRig.trussPods.map((p) => {
                const path = knots(p).map((q) => podWorldPoint(p, q)),
                  ring = p.shape === 'circle';
                return (
                  <g
                    key={p.id}
                    data-item="truss"
                    {...planVisibility('truss:' + p.id)}
                    data-id={p.id}
                    aria-label={p.name}
                    className={objectClass('truss', p.id === truss?.id, replaced ? 'sd-replaced' : '')}
                  >
                    {ring ? (
                      <>
                        <circle className="sd-hit" cx={p.x} cy={p.z} r={p.width / 2} />
                        <circle cx={p.x} cy={p.z} r={p.width / 2} />
                      </>
                    ) : (
                      <>
                        <polyline className="sd-hit" points={pointString(path)} />
                        <polyline points={pointString(path)} />
                      </>
                    )}
                  </g>
                );
              })}
              {planFixtures.length > 0 && (
                <g
                  className={`sf-fixture-symbols ${!matchesDesignerKind(selectionFilter, 'fixture') ? 'sd-filtered-out' : ''}`}
                  data-testid="plan-fixture-symbols"
                  pointerEvents={tool === 'select' && matchesDesignerKind(selectionFilter, 'fixture') ? undefined : 'none'}
                >
                  {planFixtures.filter(unit => !access.hidden.has('fixture:' + unit.unitId)).map((unit) => {
                    const symbol = symbolForHardware(unit.group.type, unit.group.catalogId);
                    const deg = (-unit.yaw * 180) / Math.PI;
                    const selKey = fixtureSelectionKey(unit);
                    const active = selected?.kind === 'fixture' && selected.id === selKey;
                    const locked = access.locked.has('fixture:' + unit.unitId);
                    const label = unit.label ?? `${unit.group.modelName} #${unit.index + 1}`;
                    return (
                      <g
                        key={selKey}
                        data-item="fixture"
                        data-id={selKey}
                        data-unit-id={unit.unitId}
                        data-local-lock={locked ? '' : undefined}
                        aria-label={label}
                        className={`sf-plan-fixture sf-family-${symbol.family} ${active ? 'sf-fixture-selected' : ''}`}
                        transform={`translate(${unit.position.x} ${unit.position.z}) rotate(${deg})`}
                      >
                        <title>{label}</title>
                        <circle className="sf-fixture-hit" r={Math.max(0.32, 9 * units)} />
                        {active && <circle className="sf-fixture-ring" r={Math.max(0.38, 11 * units)} />}
                        {symbol.plan.map((spec, si) => (
                          <path
                            key={si}
                            d={specToSvgPath(spec, false)}
                            className={`sf-sym-${spec.fill ?? 'body'}`}
                          />
                        ))}
                      </g>
                    );
                  })}
                </g>
              )}
              {autoPlacePreview && autoPlacePreview.points.length > 0 && (
                <g className="sd-auto-place-preview" data-testid="auto-place-preview" pointerEvents="none" aria-hidden="true">
                  {autoPlacePreview.points.map((pt, i) => (
                    <circle key={i} cx={pt.world.x} cy={pt.world.z} r={Math.max(0.18, 5.5 * units)} />
                  ))}
                </g>
              )}
              {planAudienceZone && (
                <g
                  data-testid="plan-audience-zone"
                  pointerEvents="none"
                  aria-hidden="true"
                >
                  <rect
                    x={planAudienceZone.minX}
                    y={planAudienceZone.minZ}
                    width={planAudienceZone.maxX - planAudienceZone.minX}
                    height={planAudienceZone.maxZ - planAudienceZone.minZ}
                    fill="rgba(244, 63, 94, 0.12)"
                    stroke="#fb7185"
                    strokeWidth={1.5 * units}
                    strokeDasharray={`${6 * units} ${4 * units}`}
                  />
                  <text
                    x={(planAudienceZone.minX + planAudienceZone.maxX) / 2}
                    y={planAudienceZone.minZ + 16 * units}
                    fontSize={10 * units}
                    fill="#fda4af"
                    textAnchor="middle"
                  >
                    AUDIENCE KEEP-OUT (0–3.0 m)
                  </text>
                </g>
              )}
              {planLaserZones.length > 0 && (
                <g
                  data-testid="plan-nohd-zones"
                  pointerEvents="none"
                  aria-hidden="true"
                >
                  {planLaserZones
                    .filter((z) => z.nohd.canDrawZone && z.planPolygon.length >= 3)
                    .map((z) => (
                      <g key={z.projectorKey}>
                        <polygon
                          points={z.planPolygon.map((p) => `${p.x},${p.z}`).join(' ')}
                          fill={z.audienceInsideNohd ? 'rgba(244, 63, 94, 0.14)' : 'rgba(245, 158, 11, 0.12)'}
                          stroke={z.audienceInsideNohd ? '#fb7185' : '#fbbf24'}
                          strokeWidth={1.3 * units}
                          strokeDasharray={`${4 * units} ${3 * units}`}
                        />
                        {z.nohd.nohdM !== null && (
                          <text
                            x={z.origin.x}
                            y={z.origin.z + 12 * units}
                            fontSize={8.5 * units}
                            fill={z.audienceInsideNohd ? '#fda4af' : '#fcd34d'}
                            textAnchor="middle"
                          >
                            NOHD ~{Math.round(z.nohd.nohdM)}m{z.nohd.assumedAperture ? '*' : ''}
                          </text>
                        )}
                      </g>
                    ))}
                  {planLaserZones
                    .filter((z) => !z.nohd.canDrawZone)
                    .map((z) => {
                      const r = 7 * units;
                      return (
                        <g key={`unknown:${z.projectorKey}`} data-testid="plan-nohd-unknown">
                          <polygon
                            points={`${z.origin.x},${z.origin.z - r} ${z.origin.x + r},${z.origin.z} ${z.origin.x},${z.origin.z + r} ${z.origin.x - r},${z.origin.z}`}
                            fill="rgba(244, 63, 94, 0.25)"
                            stroke="#fb7185"
                            strokeWidth={1.4 * units}
                            strokeDasharray={`${3 * units} ${2 * units}`}
                          />
                          <text
                            x={z.origin.x}
                            y={z.origin.z - 10 * units}
                            fontSize={8 * units}
                            fill="#fda4af"
                            textAnchor="middle"
                          >
                            NOHD ? (cannot assess)
                          </text>
                        </g>
                      );
                    })}
                </g>
              )}
              {planReachMap && (planReachMap.unionPolygon.length >= 3 || planReachMap.areas.some((a) => a.kind === 'locus')) && (
                <g
                  data-testid="plan-reach-map"
                  pointerEvents="none"
                  aria-hidden="true"
                >
                  {planReachMap.unionPolygon.length >= 3 && (
                    <polygon
                      points={planReachMap.unionPolygon.map((p) => `${p.x},${p.z}`).join(' ')}
                      fill="rgba(45, 212, 191, 0.09)"
                      stroke="#2dd4bf"
                      strokeWidth={1.4 * units}
                      strokeDasharray={`${5 * units} ${3 * units}`}
                    />
                  )}
                  {planReachMap.areas
                    .filter((a) => a.kind === 'locus' && a.points.length >= 2)
                    .map((a) => (
                      <line
                        key={a.unitId}
                        x1={a.points[0].x}
                        y1={a.points[0].z}
                        x2={a.points[1].x}
                        y2={a.points[1].z}
                        stroke="#38bdf8"
                        strokeWidth={1.5 * units}
                      />
                    ))}
                </g>
              )}
              {spans.map((t, i) => (
                <g key={'s' + i} data-item="span" {...planVisibility('span:' + t.id)} data-id={i} aria-label={`Layout truss ${i + 1}`}
                  className={objectClass('span', selected?.kind === 'span' && index === i)}>
                  <line className="sd-hit" x1={t.x} y1={t.z} x2={t.endX} y2={t.endZ} />
                  <line x1={t.x} y1={t.z} x2={t.endX} y2={t.endZ} />
                  {selected?.kind === 'span' && index === i && (
                    <text x={(t.x + t.endX) / 2} y={(t.z + t.endZ) / 2 - 8 * units} fontSize={10 * units} textAnchor="middle">
                      {rounded(spanLength(t))} m
                    </text>
                  )}
                </g>
              ))}
              {stageDraft?.venue?.shell && (
                <g data-testid="plan-venue-shell" aria-label="Authored venue shell">
                  {stageDraft.venue.shell.ceiling && (
                    <rect
                      x={stageDraft.venue.shell.ceiling.minX}
                      y={stageDraft.venue.shell.ceiling.minZ}
                      width={stageDraft.venue.shell.ceiling.maxX - stageDraft.venue.shell.ceiling.minX}
                      height={stageDraft.venue.shell.ceiling.maxZ - stageDraft.venue.shell.ceiling.minZ}
                      fill="none"
                      stroke="rgba(148, 178, 194, 0.45)"
                      strokeWidth={1.2 * units}
                      strokeDasharray={`${5 * units} ${4 * units}`}
                      pointerEvents="none"
                    />
                  )}
                  {(stageDraft.venue.shell.walls ?? []).map((vw, idx) => {
                    const { solid, openings } = wallPlanSegments(vw);
                    const isSel = selectedVenueWallId === vw.id;
                    const strokeW = Math.max(vw.thickness ?? 0.3, 2.5 * units);
                    return (
                      <g
                        key={vw.id}
                        data-testid={`plan-venue-wall-${idx}`}
                        aria-label={vw.label?.trim() || `Venue wall ${idx + 1}`}
                        className={`sd-plan-venue-wall${isSel ? ' is-selected' : ''}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelected(undefined);
                          setSelectedVenueWallId(vw.id);
                          setTool('venue');
                        }}
                      >
                        {solid.map((seg, si) => (
                          <line
                            key={`s${si}`}
                            className="sd-vw-solid"
                            x1={seg.x1}
                            y1={seg.z1}
                            x2={seg.x2}
                            y2={seg.z2}
                            strokeWidth={strokeW}
                          />
                        ))}
                        {openings.map((op) => (
                          <line
                            key={op.id}
                            className="sd-vw-opening"
                            x1={op.x1}
                            y1={op.z1}
                            x2={op.x2}
                            y2={op.z2}
                            strokeWidth={Math.max(0.08, 1.5 * units)}
                            strokeDasharray={`${3 * units} ${2 * units}`}
                          />
                        ))}
                      </g>
                    );
                  })}
                </g>
              )}
              {stageDraft?.venue?.seating?.blocks?.length ? (
                <g data-testid="plan-venue-seating" aria-label="Authored seating blocks">
                  {stageDraft.venue.seating.blocks.map((block, bIdx) => {
                    const resolved = resolveSeatingBlock(block);
                    const isSel = selectedSeatingBlockId === block.id;
                    // In SVG (X right, Z down), Three.js rotationY(+yaw) rotates local +X toward (cos, -sin) -> SVG rotate(-yawDeg).
                    return (
                      <g
                        key={block.id}
                        data-testid={`plan-seating-block-${bIdx}`}
                        aria-label={`${block.label}, ${resolved.inventory.regularSeats} seats`}
                        className={`sd-plan-seating-block${isSel ? ' is-selected' : ''}`}
                        transform={`translate(${block.origin.x} ${block.origin.z}) rotate(${-block.yawDeg})`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelected(undefined);
                          setSelectedSeatingBlockId(block.id);
                          setVenueEditorTab('seating');
                          setTool('venue');
                        }}
                      >
                        <rect
                          className="sd-vs-outline"
                          x={-resolved.totalWidthM / 2}
                          y={0}
                          width={resolved.totalWidthM}
                          height={resolved.totalDepthM}
                          strokeWidth={1.6 * units}
                        />
                        {resolved.seatRuns.map((run, ri) => (
                          <rect
                            key={`r${ri}`}
                            className="sd-vs-run"
                            x={run.localMinX + 0.03}
                            y={run.localCenterZ - 0.22}
                            width={Math.max(0.1, run.localMaxX - run.localMinX - 0.06)}
                            height={0.44}
                          />
                        ))}
                        {resolved.wheelchairSpots.map((wc) => (
                          <rect
                            key={wc.id}
                            className="sd-vs-wc"
                            x={wc.localMinX + 0.03}
                            y={wc.localMinZ + 0.04}
                            width={Math.max(0.2, wc.localMaxX - wc.localMinX - 0.06)}
                            height={Math.max(0.2, wc.localMaxZ - wc.localMinZ - 0.08)}
                            strokeWidth={1.2 * units}
                          />
                        ))}
                      </g>
                    );
                  })}
                </g>
              ) : null}
              {planAccessDrapes && (planAccessDrapes.stairs.length > 0 || planAccessDrapes.ramps.length > 0 || planAccessDrapes.drapes.length > 0) && (
                <g data-testid="plan-venue-access-drapes" aria-label="Venue stairs, ramps, and drapes" pointerEvents="none">
                  {planAccessDrapes.stairs.map((st) => (
                    <g key={st.id} className="sd-access-plan-stair">
                      <polygon
                        points={st.planCorners.map((p) => `${p.x},${p.z}`).join(' ')}
                        strokeWidth={1.6 * units}
                      >
                        <title>{`${st.label}: ${st.risers} risers, ${st.widthM.toFixed(2)} m wide`}</title>
                      </polygon>
                      {st.topLandingCorners && (
                        <polygon
                          points={st.topLandingCorners.map((p) => `${p.x},${p.z}`).join(' ')}
                          strokeWidth={1.4 * units}
                        />
                      )}
                      {Array.from({ length: Math.max(0, st.risers - 1) }, (_, idx) => {
                        const v = (idx + 1) * st.treadDepthM;
                        const x0 = st.topX + st.outX * v - st.alongX * (st.widthM * 0.5);
                        const z0 = st.topZ + st.outZ * v - st.alongZ * (st.widthM * 0.5);
                        const x1 = st.topX + st.outX * v + st.alongX * (st.widthM * 0.5);
                        const z1 = st.topZ + st.outZ * v + st.alongZ * (st.widthM * 0.5);
                        return <line key={idx} x1={x0} y1={z0} x2={x1} y2={z1} strokeWidth={0.9 * units} />;
                      })}
                    </g>
                  ))}
                  {planAccessDrapes.ramps.map((rm) => (
                    <g key={rm.id} className="sd-access-plan-ramp">
                      <polygon
                        points={rm.planCorners.map((p) => `${p.x},${p.z}`).join(' ')}
                        strokeWidth={1.6 * units}
                      >
                        <title>{`${rm.label}: 1:${rm.slopeRatio} (${rm.totalLengthM.toFixed(2)} m)`}</title>
                      </polygon>
                      <line
                        x1={rm.topX + rm.outX * rm.vStart}
                        y1={rm.topZ + rm.outZ * rm.vStart}
                        x2={rm.topX + rm.outX * rm.vEnd}
                        y2={rm.topZ + rm.outZ * rm.vEnd}
                        strokeWidth={1.3 * units}
                        strokeDasharray={`${5 * units} ${3 * units}`}
                      />
                    </g>
                  ))}
                  {planAccessDrapes.drapes.map((dr) => (
                    <polyline
                      key={dr.id}
                      className={dr.fabric.startsWith('scrim_') ? 'sd-access-plan-scrim' : 'sd-access-plan-drape'}
                      points={dr.planPoints.map((p) => `${p.x},${p.z}`).join(' ')}
                      strokeWidth={2.4 * units}
                      strokeDasharray={dr.fabric.startsWith('scrim_') ? `${5 * units} ${3 * units}` : undefined}
                    >
                      <title>{`${dr.label} (${dr.kind}, ${dr.fabric})`}</title>
                    </polyline>
                  ))}
                </g>
              )}
              {planSightlines && planSightlines.rays.length > 0 && (
                <g data-testid="plan-venue-sightlines" aria-label="Venue sightline rays" pointerEvents="none">
                  {planSightlines.rays.map((ray) => {
                    const endX = ray.hitPoint ? ray.hitPoint.x : ray.target.x;
                    const endZ = ray.hitPoint ? ray.hitPoint.z : ray.target.z;
                    return (
                      <g key={ray.id} className={`sd-sl-plan-${ray.status}`}>
                        <line
                          x1={ray.eye.x}
                          y1={ray.eye.z}
                          x2={endX}
                          y2={endZ}
                          strokeWidth={1.8 * units}
                          strokeDasharray={ray.status === 'grazing' ? `${6 * units} ${4 * units}` : undefined}
                        >
                          <title>{`${ray.viewpointLabel} → ${ray.targetLabel}: ${ray.reason}`}</title>
                        </line>
                        {ray.hitPoint && (
                          <g className="sd-sl-plan-hit">
                            <line x1={ray.hitPoint.x - 0.22} y1={ray.hitPoint.z - 0.22} x2={ray.hitPoint.x + 0.22} y2={ray.hitPoint.z + 0.22} strokeWidth={2.2 * units} />
                            <line x1={ray.hitPoint.x - 0.22} y1={ray.hitPoint.z + 0.22} x2={ray.hitPoint.x + 0.22} y2={ray.hitPoint.z - 0.22} strokeWidth={2.2 * units} />
                          </g>
                        )}
                      </g>
                    );
                  })}
                  {planSightlines.viewpoints.map((vp) => (
                    <circle key={vp.id} cx={vp.eye.x} cy={vp.eye.z} r={Math.max(0.16, 3.5 * units)} className="sd-sl-plan-eye" />
                  ))}
                  {planSightlines.targets.map((t) => (
                    <polygon
                      key={t.id}
                      points={`${t.x},${t.z - 0.24} ${t.x + 0.24},${t.z} ${t.x},${t.z + 0.24} ${t.x - 0.24},${t.z}`}
                      className="sd-sl-plan-target"
                    />
                  ))}
                </g>
              )}
              {layoutProps.map((p, i) => (
                <g key={'o' + i} data-item="prop" {...planVisibility('prop:' + p.id)} data-id={i} aria-label={`${p.type === 'inflatable' ? 'Inflatable' : 'Scenic'} prop ${i + 1}`}
                  className={objectClass('prop', selected?.kind === 'prop' && index === i)}>
                  {p.type === 'inflatable'
                    ? <circle cx={p.x} cy={p.z} r={0.55} />
                    : <rect x={p.x - 0.5} y={p.z - 0.5} width={1} height={1} />}
                  <text x={p.x} y={p.z + 0.95} fontSize={10 * units} textAnchor="middle">
                    {p.type === 'inflatable' ? 'Inflatable' : 'Scenery'}
                  </text>
                </g>
              ))}
              {layoutModels.map((m) => {
                const footprint = modelPlanFootprint(m);
                return (
                  <g
                    key={m.id}
                    data-item="model"
                    {...planVisibility('model:' + m.id)}
                    data-id={m.id}
                    aria-label={`${m.role === 'performer' ? 'Performer' : 'Custom 3D model'} ${m.name}`}
                    className={objectClass('model', selected?.kind === 'model' && selected.id === m.id)}
                  >
                    <polygon points={pointString(footprint)} />
                    <text x={m.x} y={m.z} fontSize={10 * units} textAnchor="middle" dominantBaseline="central">
                      {m.name}
                    </text>
                  </g>
                );
              })}
              {walls.map(({ wall: w, frame: f, primary, stock }) => {
                const front = facing(f.yaw), depth = 0.16;
                const planShape = wallPlanOutline(f);
                const quad = planShape.closed
                  ? planShape.points
                  : (() => {
                      const [p0, p1] = planShape.points;
                      return [
                        { x: p0.x - front.x * depth, z: p0.z - front.z * depth },
                        { x: p0.x + front.x * depth, z: p0.z + front.z * depth },
                        { x: p1.x + front.x * depth, z: p1.z + front.z * depth },
                        { x: p1.x - front.x * depth, z: p1.z - front.z * depth },
                      ];
                    })();
                const basis = (f.pitch || f.roll) ? resolveWallBasis(f.yaw, f.pitch ?? 0, f.roll ?? 0) : null;
                const horizNormalLen = basis ? Math.hypot(basis.normal.x, basis.normal.z) : 1;
                const reach = Math.max(0.9, f.width * 0.25);
                const name = w.label ?? (primary ? 'Main LED wall' : w.id);
                const pitchTag = f.pitch ? (f.pitch === -90 ? ' · Floor' : f.pitch === 90 ? ' · Ceiling' : ` · ${Math.round(f.pitch)}°`) : '';
                return (
                  <g key={w.id} data-item="wall" {...planVisibility('wall:' + w.id)} data-id={w.id}
                    aria-label={`${name} screen, facing ${Math.round(f.yaw)}°${f.pitch ? `, pitch ${Math.round(f.pitch)}°` : ''}`}
                    className={objectClass('wall', wall?.wall.id === w.id, `${primary ? 'sd-main' : ''} ${stock ? 'sd-stock' : ''}`)}>
                    <polygon className="sd-hit" points={pointString(quad)} />
                    <polygon points={pointString(quad)} />
                    {horizNormalLen > 0.2 && (
                      <g className="sd-facing">
                        <Arrow
                          from={f}
                          to={{
                            x: f.x + (basis ? basis.normal.x / horizNormalLen : front.x) * reach,
                            z: f.z + (basis ? basis.normal.z / horizNormalLen : front.z) * reach,
                          }}
                          size={0.28}
                        />
                      </g>
                    )}
                    <text
                      x={planShape.closed ? f.x : f.x - front.x * 0.55}
                      y={planShape.closed ? f.z : f.z - front.z * 0.55}
                      fontSize={10 * units}
                      textAnchor="middle"
                      dominantBaseline="central"
                    >
                      {name}{pitchTag}
                    </text>
                  </g>
                );
              })}
              {hangInfo.hangs.map((h, i) => {
                const front = facing(h.yaw), side = widthAxis(h.yaw);
                const body = [[-0.3, -0.2], [0.3, -0.2], [0.3, 0.2], [-0.3, 0.2]].map(([s, d]) => ({
                  x: h.x + side.x * s + front.x * d, z: h.z + side.z * s + front.z * d,
                }));
                return (
                  <g key={'h' + i} data-item="hang" {...planVisibility('hang:' + h.id)} data-id={i}
                    aria-label={`Speaker hang ${i + 1}, ${h.count} boxes, aim ${Math.round(h.yaw)}°`}
                    className={objectClass('hang', selected?.kind === 'hang' && index === i, hangInfo.authored ? '' : 'sd-stock')}>
                    <path className="sd-coverage" d={coverage(h, 4)} />
                    <polygon points={pointString(body)} />
                    <g className="sd-facing">
                      <Arrow from={h} to={hangAimHandle(h)} size={0.25} />
                    </g>
                    <text x={h.x + side.x * 0.75} y={h.z + side.z * 0.75 - 0.45} fontSize={10 * units} textAnchor="middle">
                      {`Array ${i + 1} · ${h.count}`}
                    </text>
                  </g>
                );
              })}
              {tool === 'select' &&
                selected &&
                vertices.map((p, i) => {
                  const aim = isAimHandle({ ...selected, node: i });
                  const centre = wall?.frame ?? hang;
                  return (
                    <g
                      key={i}
                      data-item={selected.kind}
                      data-id={selected.id}
                      data-node={i}
                      aria-label={aim ? 'Aim handle' : selected.kind === 'wall' ? 'Width handle' : `Handle ${i + 1}`}
                      className={`sd-handle ${aim ? 'sd-aim-handle' : ''}`}
                    >
                      {aim && centre && <line className="sd-aim-line" x1={centre.x} y1={centre.z} x2={p.x} y2={p.z} />}
                      <circle className="sd-handle-hit" cx={p.x} cy={p.z} r={11 * units} />
                      <circle
                        className={selected.node === i ? 'sd-current-node' : ''}
                        cx={p.x}
                        cy={p.z}
                        r={(aim ? 5.2 : 4.3) * units}
                      />
                    </g>
                  );
                })}
              {avPlanOverlay && avPlanOverlay.footprints.length > 0 && (
                <g data-testid="plan-av-projectors" aria-label="Projector footprints and blend overlaps" pointerEvents="none">
                  {avPlanOverlay.footprints.map((fp) => {
                    const p = stageDraft?.av?.projectors?.find((item) => item.id === fp.projectorId);
                    if (!p) return null;
                    const c = fp.worldCorners;
                    const footPts = c.map((pt) => `${pt.x},${pt.z}`).join(' ');
                    return (
                      <g key={fp.projectorId} data-testid={`plan-projector-${fp.projectorId}`}>
                        {c.map((pt, ci) => (
                          <line
                            key={ci}
                            x1={p.position.x}
                            y1={p.position.z}
                            x2={pt.x}
                            y2={pt.z}
                            stroke="rgba(56, 189, 248, 0.45)"
                            strokeWidth={1.1 * units}
                            strokeDasharray={`${4 * units} ${3 * units}`}
                          />
                        ))}
                        <polygon
                          points={footPts}
                          fill="rgba(56, 189, 248, 0.16)"
                          stroke="#38bdf8"
                          strokeWidth={1.5 * units}
                        />
                        <circle
                          cx={p.position.x}
                          cy={p.position.z}
                          r={4.8 * units}
                          fill="#0ea5e9"
                          stroke="#e0f2fe"
                          strokeWidth={1.2 * units}
                        />
                      </g>
                    );
                  })}
                  {avPlanOverlay.overlaps.map((ov) => (
                    <polygon
                      key={`${ov.projectorAId}-${ov.projectorBId}`}
                      data-testid="plan-av-blend-overlap"
                      points={ov.overlapWorldPoly.map((pt) => `${pt.x},${pt.z}`).join(' ')}
                      fill="rgba(245, 158, 11, 0.35)"
                      stroke="#f59e0b"
                      strokeWidth={1.8 * units}
                    />
                  ))}
                </g>
              )}
              {displayOverlay && (
                <g pointerEvents="none" aria-hidden="true" data-testid="designer-colour-overlay">
                  {displayOverlay.markers.map(({ organizationKey, position, color }) => (
                    <circle key={organizationKey} data-organization-key={organizationKey} cx={position.x} cy={position.z}
                      r={4.5 * units} fill={color} stroke="#172437" strokeWidth={units} />
                  ))}
                </g>
              )}
              {tool === 'platform' && drag && !drag.pan && (
                <rect
                  className="sd-draft"
                  x={Math.min(drag.origin.x, drag.at.x)}
                  y={Math.min(drag.origin.z, drag.at.z)}
                  width={Math.abs(drag.at.x - drag.origin.x)}
                  height={Math.abs(drag.at.z - drag.origin.z)}
                />
              )}
              {(tool === 'path' || tool === 'span') && points.length > 0 && (
                <g className={tool === 'span' ? 'sd-path-draft sd-span-draft' : 'sd-path-draft'}>
                  <polyline points={pointString(hover ? [...points, hover] : points)} />
                  {points.map((p, i) => (
                    <circle key={i} cx={p.x} cy={p.z} r={4 * units} />
                  ))}
                </g>
              )}
            </svg>
            <span className="sd-orientation">↑ Upstage</span>
            <span className="sd-scale">1 m grid · Audience ↓</span>
            <div className="sd-view-tools">
              <button aria-label="Zoom in" title="Zoom in" onClick={() => zoom(0.78)}>
                <Plus />
              </button>
              <button aria-label="Zoom out" title="Zoom out" onClick={() => zoom(1 / 0.78)}>
                <Minus />
              </button>
              <button
                aria-label="Fit plan"
                title="Fit plan"
                onClick={() => setView(frameDesign(draft, aspect, stageDraft))}
              >
                <Maximize />
              </button>
            </div>
          </section>
          <aside className="sd-inspector">
            <h3>
              {tool === 'path' ? 'Draw truss path' : tool === 'platform' ? 'Draw platform' : tool === 'span' ? 'Draw layout truss'
                : tool === 'wall' ? 'Place screen' : tool === 'hang' ? 'Place speaker hang' : tool === 'prop' ? 'Place layout prop'
                : tool === 'venue' ? 'Venue shell' : tool === 'av' ? 'AV & Projectors' : tool === 'crowd' ? 'Place crowd characters' : 'Selection'}
            </h3>
            {glbPreview.pendingPreview && (
              <GlbImportPreviewCard
                preview={glbPreview.pendingPreview}
                customModelsTotals={glbPreview.previewSceneTotals}
                displayUnit={displayUnit}
                placing={glbPreview.placing}
                validating={glbPreview.validating}
                onChangeUnit={glbPreview.setPreviewUnit}
                onChangeAutoGround={glbPreview.setPreviewAutoGround}
                onConfirmPlace={() => void glbPreview.confirmPlace()}
                onCancel={() => glbPreview.cancelPreview()}
              />
            )}
            {inspectedElevation !== undefined && <p>
              {draft.venue === 'club' ? 'Ceiling' : 'Rigging grid'} {gridHeight} m
              {inspectedElevation > gridHeight - 0.3 &&
                <strong className="sd-clearance-warning"> · Truss has less than 0.3 m overhead clearance</strong>}
            </p>}
            {tool === 'path' ? (
              <>
                <div className="sd-path-actions">
                  <button className="sd-positive" disabled={points.length < 2} onClick={finishPath}>
                    Finish path
                  </button>
                  <button onClick={() => choose('select')}>Cancel path</button>
                </div>
                <p>
                  {points.length} of {MAX_PATH_POINTS} points
                </p>
                <div className="sd-fields">
                  <Field
                    label="Next X"
                    value={nextPoint.x}
                    onChange={(x) => setNextPoint((p) => ({ ...p, x }))}
                  />
                  <Field
                    label="Next Z"
                    value={nextPoint.z}
                    onChange={(z) => setNextPoint((p) => ({ ...p, z }))}
                  />
                </div>
                <Field label="Truss elevation" value={elevation} min={0} onChange={setElevation} />
                <button onClick={() => addPoint(nextPoint)}>Add point</button>
                <button disabled={!points.length} onClick={() => setPoints(points.slice(0, -1))}>
                  Remove last point
                </button>
              </>
            ) : tool === 'platform' ? (
              <>
                <p>Drag a rectangle on the plan, or place a 4 × 3 m platform and edit its dimensions.</p>
                <button
                  onClick={() =>
                    addPlatform({ x: view.x - 2, z: view.z - 1.5 }, { x: view.x + 2, z: view.z + 1.5 })
                  }
                >
                  Place platform
                </button>
                <button onClick={() => choose('select')}>Cancel drawing</button>
              </>
            ) : tool === 'span' ? (
              <>
                <p>Layout trusses build in 3D and in the CAD plan. Convert one to a rig truss to hang fixtures on it.</p>
                <Field label="Truss elevation" value={elevation} min={0} onChange={setElevation} />
                <button onClick={() => choose('select')}>Cancel drawing</button>
              </>
            ) : tool === 'venue' ? (
              <>
                <div className="sd-venue-subtabs" role="group" aria-label="Venue editor section">
                  <button
                    type="button"
                    aria-pressed={venueEditorTab === 'shell'}
                    data-testid="venue-tab-shell"
                    onClick={() => setVenueEditorTab('shell')}
                  >
                    Shell
                  </button>
                  <button
                    type="button"
                    aria-pressed={venueEditorTab === 'seating'}
                    data-testid="venue-tab-seating"
                    onClick={() => setVenueEditorTab('seating')}
                  >
                    Seating
                  </button>
                  <button
                    type="button"
                    aria-pressed={venueEditorTab === 'sightlines'}
                    data-testid="venue-tab-sightlines"
                    onClick={() => setVenueEditorTab('sightlines')}
                  >
                    Sightlines
                  </button>
                  <button
                    type="button"
                    aria-pressed={venueEditorTab === 'access'}
                    data-testid="venue-tab-access"
                    onClick={() => setVenueEditorTab('access')}
                  >
                    Access &amp; Drapes
                  </button>
                </div>
                {venueEditorTab === 'shell' ? (
                  <VenueShellEditor
                    rig={draft}
                    stage={stageDraft}
                    crowd={crowdDraft}
                    selectedWallId={selectedVenueWallId}
                    onSelectWall={setSelectedVenueWallId}
                    onCommitStage={commitStage}
                    onStatus={setMessage}
                  />
                ) : venueEditorTab === 'seating' ? (
                  <VenueSeatingEditor
                    rig={draft}
                    stage={stageDraft}
                    crowd={crowdDraft}
                    selectedBlockId={selectedSeatingBlockId}
                    onSelectBlock={setSelectedSeatingBlockId}
                    onCommitStage={commitStage}
                    onStatus={setMessage}
                  />
                ) : venueEditorTab === 'sightlines' ? (
                  <VenueSightlinesEditor
                    rig={draft}
                    stage={stageDraft}
                    crowd={crowdDraft}
                    onCommitStage={commitStage}
                    onStatus={setMessage}
                  />
                ) : (
                  <VenueAccessDrapesEditor
                    rig={draft}
                    stage={stageDraft}
                    crowd={crowdDraft}
                    onCommitStage={commitStage}
                    onStatus={setMessage}
                  />
                )}
              </>
            ) : tool === 'av' ? (
              <Suspense fallback={<p>Loading AV editor…</p>}>
                <AvProjectorMappingEditor
                  rig={draft}
                  stage={stageDraft}
                  availableMedia={avMediaOptions}
                  onRegisterMediaFile={registerAvDraftMedia}
                  onCommitStage={commitStage}
                  onOpenOutputPreview={
                    onOpenAvOutputPreview
                      ? (projectorId, mappingId) => onOpenAvOutputPreview(stageDraft, projectorId, mappingId)
                      : undefined
                  }
                  onOpenPixelMapPreview={
                    onOpenAvPixelMapPreview
                      ? (pixelMapId) => onOpenAvPixelMapPreview(stageDraft, pixelMapId)
                      : undefined
                  }
                  getLiveSampleSource={getAvLiveSampleSource}
                  getMasterLevel={getAvMasterLevel}
                  getBlackout={getAvBlackout}
                  onStatus={setMessage}
                />
              </Suspense>
            ) : tool === 'prop' ? (
              <>
                <label className="sd-field">
                  <span>New prop type</span>
                  <select aria-label="New prop type" value={propType} onChange={(e) => setPropType(e.target.value as LayoutProp['type'])}>
                    <option value="inflatable">Inflatable</option>
                    <option value="scenic">Scenic</option>
                  </select>
                </label>
                <button onClick={() => choose('select')}>Cancel placing</button>
              </>
            ) : tool === 'wall' || tool === 'hang' ? (
              <>
                <p>{tool === 'wall'
                  ? `Screens: ${walls.length} of ${MAX_STAGE_WALLS}. Each secondary screen can carry its own timed media cues.`
                  : `${hangInfo.hangs.length} hangs.${hangInfo.authored ? '' : ' Adding one turns the rig arrays into authored hangs.'}`}</p>
                {tool === 'wall' && <button onClick={() => addWall()}>Place at default position</button>}
                <button onClick={() => choose('select')}>Cancel placing</button>
              </>
            ) : (
              <>
                <StageOverlayControls organization={shownStage?.organization} mode={overlayMode}
                  onMode={onOverlayMode} legend={displayOverlay?.legend} />
                <StageLayers rig={draft} stage={stageDraft} view={layerView} onView={onLayerView}
                  onCommit={(rig, stage) => commitDraft({ ...history.now, rig, stage })}
                  legacyFixtureUuids={newDesignDrafts.current.has(draft) ? undefined : legacyFixtureUuids} onError={setMessage} />
                <FixtureUnitEditor
                  rig={draft}
                  units={draftFixtures.filter(unit => canEdit('fixture:' + unit.unitId))}
                  onChange={commit}
                  initialUnitId={initialLinkedTarget?.kind === 'fixture' ? initialLinkedTarget.id : undefined}
                  selectedKey={selected?.kind === 'fixture' ? selected.id : ''}
                  onSelectKey={(key) => {
                    if (key) {
                      setSelected({ kind: 'fixture', id: key });
                      setTool('select');
                    } else if (selected?.kind === 'fixture') {
                      setSelected(undefined);
                    }
                  }}
                  displayUnit={displayUnit}
                  legacyFixtureUuids={newDesignDrafts.current.has(draft) ? undefined : legacyFixtureUuids}
                />
                {selected?.kind === 'fixture' && selectedFixture && (
                  <label className="sd-check">
                    <input
                      type="checkbox"
                      aria-label="Constrain fixture drag to truss"
                      checked={constrainFixtureDrag}
                      onChange={e => setConstrainFixtureDrag(e.target.checked)}
                    />
                    <span>Constrain drag to truss (Shift to free-drag)</span>
                  </label>
                )}
                <label className="sd-field">
                  <span>Plan objects</span>
                  <select
                    aria-label="Plan objects"
                    value={selectedKey}
                    onChange={(e) => {
                      const value = e.target.value;
                      const kind = KIND_BY_PREFIX[value.split(':')[0]];
                      const next = value && kind ? { kind, id: value.slice(2) } : undefined;
                      setSelected(next && canEdit(keyForSelection(next)) ? next : undefined);
                      setTool('select');
                    }}
                  >
                    <option value="">Select an object</option>
                    <optgroup label="Platforms">
                      {platforms.map((p) => (
                        <option key={p.id} value={`p:${p.id}`} disabled={!canEdit('deck:' + p.id)}>
                          {p.name}
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label="Trusses">
                      {draft.trussPods.map((p) => (
                        <option key={p.id} value={`t:${p.id}`} disabled={!canEdit('truss:' + p.id)}>
                          {p.name}
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label="Screens">
                      {walls.map(({ wall: w, primary }) => (
                        <option key={w.id} value={`w:${w.id}`} disabled={!canEdit('wall:' + w.id)}>
                          {w.label ?? (primary ? 'Main LED wall' : w.id)}
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label="Speaker hangs">
                      {hangInfo.hangs.map((h, i) => (
                        <option key={i} value={`h:${i}`} disabled={!canEdit('hang:' + h.id)}>
                          Array {i + 1} · {h.count} boxes
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label="Layout trusses">
                      {spans.map((t, i) => (
                        <option key={i} value={`s:${i}`} disabled={!canEdit('span:' + t.id)}>
                          Layout truss {i + 1} · {rounded(spanLength(t))} m
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label="Layout props">
                      {layoutProps.map((p, i) => (
                        <option key={i} value={`o:${i}`} disabled={!canEdit('prop:' + p.id)}>
                          {p.type === 'inflatable' ? 'Inflatable' : 'Scenery'} {i + 1}
                        </option>
                      ))}
                    </optgroup>
                    {layoutModels.length > 0 && (
                      <optgroup label="Custom 3D models">
                        {layoutModels.map((m) => (
                          <option key={m.id} value={`m:${m.id}`} disabled={!canEdit('model:' + m.id)}>
                            {m.name}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                </label>
                {platform || truss ? (
                  <>
                    {replaced && <p className="sd-note">Hidden in 3D while “Replace rig layout” is on.</p>}
                    <label className="sd-field">
                      <span>Object name</span>
                      <NameField
                        label="Object name"
                        value={(platform ?? truss)!.name}
                        onChange={(name) => (platform ? editPlatform({ name }) : editTruss({ name }))}
                      />
                    </label>
                    <div className="sd-fields">
                      <Field
                        label="Center X"
                        value={(platform ?? truss)!.x}
                        onChange={(x) => (platform ? editPlatform({ x }) : editTruss({ x }))}
                      />
                      <Field
                        label="Center Z"
                        value={(platform ?? truss)!.z}
                        onChange={(z) => (platform ? editPlatform({ z }) : editTruss({ z }))}
                      />
                      {platform ? (
                        <>
                          <Field
                            label="Width"
                            min={0.25}
                            value={platform.width}
                            onChange={(width) => editPlatform({ width })}
                          />
                          <Field
                            label="Depth"
                            min={0.25}
                            value={platform.depth}
                            onChange={(depth) => editPlatform({ depth })}
                          />
                          <Field
                            label="Top height"
                            min={0.01}
                            value={platform.height}
                            onChange={(height) => editPlatform({ height })}
                          />
                        </>
                      ) : (
                        truss && (
                          <>
                            <Field
                              label="Elevation"
                              min={0}
                              value={truss.baseY}
                              onChange={(baseY) =>
                                editTruss({
                                  baseY,
                                  motorMinY: Math.min(baseY, truss.motorMinY),
                                  motorMaxY: Math.max(baseY, truss.motorMaxY),
                                })
                              }
                            />
                            <Field
                              label="Rotation"
                              unit="°"
                              value={(truss.rotationY * 180) / Math.PI}
                              onChange={(v) => editTruss({ rotationY: (v * Math.PI) / 180 })}
                            />
                            {truss.shape === 'path' ? (
                              <p className="sd-length">
                                Path length <strong>{formatMetresOrFeet(pathLength(truss.path ?? []), displayUnit)}</strong>
                              </p>
                            ) : (
                              <Field
                                label={truss.shape === 'circle' ? 'Diameter' : 'Span'}
                                min={0.25}
                                value={truss.width}
                                onChange={(width) => editTruss({ width })}
                              />
                            )}
                          </>
                        )
                      )}
                    </div>
                    {truss && (
                      <FixtureAutoPlacePanel
                        rig={draft}
                        stage={stageDraft}
                        pod={truss}
                        replaced={replaced}
                        displayUnit={displayUnit}
                        onPreviewChange={setAutoPlacePreview}
                        onApply={(nextRig, nextStage, statusMsg) => {
                          if (!commitDraft({ ...history.now, rig: nextRig, stage: nextStage })) return;
                          setMessage(statusMsg);
                        }}
                        onError={setMessage}
                      />
                    )}
                    <label className="sd-field">
                      <span>{platform ? 'Corner' : 'Vertex'}</span>
                      <select
                        aria-label="Selected vertex"
                        value={selected?.node ?? ''}
                        onChange={(e) =>
                          setSelected({
                            ...selected!,
                            node: e.target.value === '' ? undefined : Number(e.target.value),
                          })
                        }
                      >
                        <option value="">Whole object</option>
                        {vertices.map((_, i) => (
                          <option key={i} value={i}>
                            {platform ? 'Corner' : 'Vertex'} {i + 1}
                          </option>
                        ))}
                      </select>
                    </label>
                    {vertex && (
                      <div className="sd-fields">
                        <Field
                          label="Vertex X"
                          value={vertex.x}
                          onChange={(x) => commitDraft(moveItem(history.now, selected!, vertex, { ...vertex, x }, angleStep))}
                        />
                        <Field
                          label="Vertex Z"
                          value={vertex.z}
                          onChange={(z) => commitDraft(moveItem(history.now, selected!, vertex, { ...vertex, z }, angleStep))}
                        />
                      </div>
                    )}
                    <button className="sd-delete" onClick={remove}>
                      Delete {platform ? 'platform' : 'truss'}
                    </button>
                  </>
                ) : wall || hang || span || prop ? (
                  stageInspector()
                ) : selectedModel ? (
                  <StageModelInspector
                    models={layoutModels}
                    selectedModel={selectedModel}
                    availableDigests={allAvailableDigests}
                    resolveAssetBytes={resolveDesignerAssetBytes}
                    modelLoadErrors={modelLoadErrors}
                    displayUnit={displayUnit}
                    previewController={glbPreview}
                    onUpdateModel={editModel}
                    onDeleteModel={remove}
                  />
                ) : (
                  <>
                    <p>{counts}</p>
                    <VenueShellEditor
                      rig={draft}
                      stage={stageDraft}
                      crowd={crowdDraft}
                      selectedWallId={selectedVenueWallId}
                      onSelectWall={setSelectedVenueWallId}
                      onCommitStage={commitStage}
                      onStatus={setMessage}
                    />
                    <VenueSeatingEditor
                      rig={draft}
                      stage={stageDraft}
                      crowd={crowdDraft}
                      selectedBlockId={selectedSeatingBlockId}
                      onSelectBlock={setSelectedSeatingBlockId}
                      onCommitStage={commitStage}
                      onStatus={setMessage}
                    />
                    <VenueSightlinesEditor
                      rig={draft}
                      stage={stageDraft}
                      crowd={crowdDraft}
                      onCommitStage={commitStage}
                      onStatus={setMessage}
                    />
                    <VenueAccessDrapesEditor
                      rig={draft}
                      stage={stageDraft}
                      crowd={crowdDraft}
                      onCommitStage={commitStage}
                      onStatus={setMessage}
                    />
                    <StageModelInspector
                      models={layoutModels}
                      availableDigests={allAvailableDigests}
                      resolveAssetBytes={resolveDesignerAssetBytes}
                      modelLoadErrors={modelLoadErrors}
                      displayUnit={displayUnit}
                      previewController={glbPreview}
                      onUpdateModel={editModel}
                      onDeleteModel={remove}
                    />
                    <label className="sd-check">
                      <input
                        type="checkbox"
                        aria-label="Replace rig layout"
                        checked={replaced}
                        onChange={(e) => commitStage(setLayoutReplace(draft, stageDraft, e.target.checked))}
                      />
                      <span>Replace rig layout</span>
                    </label>
                    <p className="sd-note">
                      {replaced
                        ? 'The rig’s decks, trusses, floor effects and stock arrays are hidden; only the layout below builds in 3D and in the CAD plan.'
                        : 'Layout trusses, hangs and props add to the rig.'}
                    </p>
                    <label className="sd-check">
                      <input
                        type="checkbox"
                        aria-label="Authored crowd"
                        checked={!!crowdDraft}
                        onChange={(e) => {
                          if (!e.target.checked && tool === 'crowd') choose('select');
                          commitCrowd(e.target.checked ? makeDefaultCrowd(draft) : undefined);
                        }}
                      />
                      <span>Authored crowd</span>
                    </label>
                    {!crowdDraft?.settings && <button onClick={activateCrowdSettings}>Set crowd density and variety</button>}
                    {crowdDraft && (
                      <div data-testid="crowd-editor">
                        <Field label="Crowd generator seed" value={crowdDraft.seed} min={0} max={4294967295}
                          unit="" integer onChange={seed => commitCrowd({ ...crowdDraft, seed })} />
                        {crowdDraft.settings ? (
                          <SavedCrowdControls settings={crowdDraft.settings} venue={draft.venue}
                            placed={crowdResult?.value?.placed ?? 0}
                            onChange={settings => commitCrowd({ ...crowdDraft, settings })} />
                        ) : <>
                          <label className="sd-field">
                            <span>Crowd model mix</span>
                            <select
                              aria-label="Crowd model mix"
                              value={crowdModelMix(crowdDraft)}
                              disabled={!crowdDraft.zones.length}
                              onChange={(e) => {
                                const mix = e.target.value as CrowdModelMix;
                                if (Object.hasOwn(CROWD_MODEL_PRESETS, mix)) commitCrowd(withCrowdModelMix(crowdDraft, mix));
                              }}
                            >
                              <option value="custom" disabled>Custom</option>
                              {Object.entries(CROWD_MODEL_PRESETS).map(([id, preset]) => (
                                <option key={id} value={id}>{preset.label}</option>
                              ))}
                            </select>
                          </label>
                          {crowdDraft.zones[0] && (
                            <Field label="Crowd zone occupancy" unit="" exact min={0} max={1} value={crowdDraft.zones[0].occupancy}
                              onChange={occupancy => commitCrowd({
                                ...crowdDraft,
                                zones: crowdDraft.zones.map((zone, index) => index === 0 ? { ...zone, occupancy } : zone),
                              })} />
                          )}
                        </>}
                        <label className="sd-field">
                          <span>Crowd character</span>
                          <select aria-label="Crowd character" value={crowdCharacter}
                            onChange={e => setCrowdCharacter(e.target.value as CrowdModelId)}>
                            <optgroup label="StageForge originals">
                              {Object.values(CROWD_MODEL_REGISTRY).filter(model => !model.filmReference).map(model => (
                                <option key={model.id} value={model.id}>{model.label}</option>
                              ))}
                            </optgroup>
                            <optgroup label="Steamboat Willie (1928)">
                              {STEAMBOAT_MODEL_IDS.map(id => <option key={id} value={id}>{crowdModel(id).label}</option>)}
                            </optgroup>
                          </select>
                        </label>
                        {placementFilm && (
                          <p className="sd-note">
                            {placementFilm.appearance} · {placementFilm.scene}. <a href={placementFilm.sourceUrl} target="_blank" rel="noreferrer">1928 film reference</a>
                          </p>
                        )}
                        {draft.venue === 'theatre' && !hideProceduralSeating && (
                          <label className="sd-field">
                            <span>Placement</span>
                            <select aria-label="Crowd placement pose" value={placementPose}
                              onChange={e => setCrowdPose(e.target.value as CrowdPose)}>
                              <option value="seated">Theatre seat</option>
                              <option value="standing">Audience floor</option>
                            </select>
                          </label>
                        )}
                        {placementPose === 'seated' ? (
                          <label className="sd-field">
                            <span>Theatre seat</span>
                            <select aria-label="Crowd theatre seat" value={activeSeat?.id ?? ''}
                              onChange={e => setCrowdSeatId(e.target.value)}>
                              {seatRows.map(([row, seats]) => (
                                <optgroup key={row} label={`Row ${row + 1}`}>
                                  {seats.map(seat => <option key={seat.id} value={seat.id}>{`Row ${row + 1}, seat ${seat.column + 1}`}</option>)}
                                </optgroup>
                              ))}
                            </select>
                          </label>
                        ) : (
                          <>
                            <label className="sd-field">
                              <span>Floor X (m)</span>
                              <input inputMode="decimal" aria-label="Crowd floor X" value={crowdPoint.x}
                                onChange={e => setCrowdPoint({ ...crowdPoint, x: e.target.value })} />
                            </label>
                            <label className="sd-field">
                              <span>Floor Z (m)</span>
                              <input inputMode="decimal" aria-label="Crowd floor Z" value={crowdPoint.z}
                                onChange={e => setCrowdPoint({ ...crowdPoint, z: e.target.value })} />
                            </label>
                          </>
                        )}
                        <label className="sd-field">
                          <span>Yaw (°)</span>
                          <input inputMode="decimal" placeholder="Face stage" aria-label="Crowd placement yaw"
                            value={crowdYaw} onChange={e => setCrowdYaw(e.target.value)} />
                        </label>
                        <button aria-pressed={tool === 'crowd'} onClick={() => {
                          setSelected(undefined);
                          choose(tool === 'crowd' ? 'select' : 'crowd');
                        }}>Place characters on plan</button>
                        <button onClick={() => placeCrowdCharacter()}>Place character</button>
                        <button onClick={placeFullCast}>Place full Steamboat Willie cast</button>
                        {placementPose === 'standing' && <CustomAudienceImport onPlace={placeCustomAudience} />}
                        {crowdDraft.placements.filter(person => person.customPerson).map(person => (
                          <button key={person.id} onClick={() => commitCrowd({
                            ...crowdDraft, placements: crowdDraft.placements.filter(item => item.id !== person.id),
                          })}>Remove custom audience member at {person.position ? `${person.position.x}, ${person.position.z} m` : person.seatId}</button>
                        ))}
                        {crowdUpgrade && (
                          <div role="group" aria-label="Crowd generator upgrade">
                            <p className="sd-note">
                              Existing crowd after upgrade: {crowdUpgrade.preview.peopleAfter} people.
                              {crowdUpgrade.preview.generatedChangedInPlace} moved, {crowdUpgrade.preview.generatedRemoved} removed, {crowdUpgrade.preview.generatedAdded} added by the generator.
                            </p>
                            <button onClick={() => requestCrowdPlacement({ ...crowdUpgrade.request, approveV1Upgrade: true })}>Upgrade and place</button>
                            <button onClick={() => {
                              setPendingCrowdUpgrade(undefined);
                              setMessage('Crowd placement cancelled.');
                            }}>Keep current crowd</button>
                          </div>
                        )}
                        <p className="sd-note" role={crowdResult?.error ? 'alert' : undefined}>
                          {crowdResult?.error || `${crowdResult?.value?.placed ?? 0} reproducible people · ${crowdDraft.zones.length} zone${crowdDraft.zones.length === 1 ? '' : 's'} · ${crowdDraft.exclusions.length} exclusion${crowdDraft.exclusions.length === 1 ? '' : 's'}`}
                        </p>
                        <button
                          disabled={crowdDraft.exclusions.length >= 32}
                          onClick={() => {
                            const bounds = computeVenueBounds(draft).audienceZone;
                            const halfWidth = Math.min(0.65, (bounds.maxX - bounds.minX) / 10);
                            const centreX = (bounds.minX + bounds.maxX) / 2;
                            const suffix = crowdDraft.exclusions.length + 1;
                            commitCrowd({
                              ...crowdDraft,
                              exclusions: [...crowdDraft.exclusions, {
                                id: `aisle-${suffix}`,
                                rect: { minX: centreX - halfWidth, minZ: bounds.minZ, maxX: centreX + halfWidth, maxZ: bounds.maxZ },
                              }],
                            });
                          }}
                        >
                          Add centre aisle
                        </button>
                        {crowdDraft.exclusions.length > 0 && (
                          <button onClick={() => commitCrowd({ ...crowdDraft, exclusions: crowdDraft.exclusions.slice(0, -1) })}>
                            Remove last exclusion
                          </button>
                        )}
                      </div>
                    )}
                    <button onClick={() => addWall()}>Add screen</button>
                  </>
                )}
              </>
            )}
            <button
              className="sd-new"
              onClick={() => {
                const blank = createBlankDesign(draft);
                commitDraft({ rig: blank, stage: undefined, crowd: undefined }, true);
                choose('select');
                setSelected(undefined);
                setView(frameDesign(blank, aspect));
              }}
            >
              New blank design
            </button>
          </aside>
        </div>
        <footer className="sd-footer">
          <div className="mr-auto">
            <p role="status">{message || context}</p>
            {recovery.pending && <p role="status">Saving custom audience GLBs for local recovery…</p>}
            {recovery.failed && (
              <p role="alert">Could not save some custom audience GLBs to local storage. Save a Show Bundle before reloading to keep these audience members.</p>
            )}
            {recovery.unacknowledged && (
              <button type="button" className="sd-recovery-ack" onClick={acknowledgeCrowdAssetFailures}>Continue without local recovery</button>
            )}
          </div>
          <button disabled={glbPreview.placing} onClick={requestClose}>Cancel</button>
          <button
            className="sd-apply"
            disabled={applying || !!drag || points.length > 0 || Boolean(glbPreview.pendingPreview) || glbPreview.placing ||
              recovery.pending || recovery.unacknowledged}
            onClick={apply}
          >
            <Check />
            Apply design
          </button>
        </footer>
        {confirmDiscardOpen && (
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="sd-discard-title"
            data-testid="stage-designer-discard-confirm"
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4"
          >
            <div className="w-full max-w-sm rounded-xl border border-amber-400/45 bg-[#0e131e] p-4 shadow-2xl text-zinc-100">
              <h3 id="sd-discard-title" className="text-sm font-semibold text-white mb-1.5">
                Discard {unappliedChangeCount} unapplied stage {unappliedChangeCount === 1 ? 'change' : 'changes'}?
              </h3>
              <p className="text-xs text-zinc-300 mb-4">
                Your edits in Stage Designer have not been applied to the live stage yet.
              </p>
              <div className="flex items-center justify-end gap-2">
                <button
                  ref={keepEditingRef}
                  type="button"
                  onClick={() => setConfirmDiscardOpen(false)}
                  className="px-3 py-1.5 rounded-md bg-cyan-500/25 hover:bg-cyan-500/35 border border-cyan-400/60 text-xs font-mono-tech text-cyan-100 cursor-pointer"
                >
                  Keep editing
                </button>
                <button
                  type="button"
                  onClick={() => {
                    cancelPendingApply();
                    setConfirmDiscardOpen(false);
                    onClose();
                  }}
                  className="px-3 py-1.5 rounded-md bg-rose-600/80 hover:bg-rose-600 border border-rose-400/60 text-xs font-mono-tech text-white cursor-pointer"
                >
                  Discard
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </dialog>
  );
}
