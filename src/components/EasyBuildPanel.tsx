import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { EASY_MORE_KITS } from '../data/easyKits';
import {
  addMyStage,
  readMyStages,
  removeMyStage,
  renameMyStage,
  safeLocalStorage,
  starMyStage,
  type MyStageEntry,
  type MyStagesResult,
} from '../data/myStages';
import {
  cleanStagePictures,
  makeStagePicture,
  readStagePicture,
  removeStagePicture,
  saveStagePicture,
} from '../data/stagePictures';
import { songStatusText, type SongSectionsStatus } from '../audio/songSections';
import type { DemoTrackMap } from '../data/demoTrack';
import type { StillCaptureHost } from '../capture/stillCapture';
import type { HardwareType } from '../data/equipmentCatalog';
import type { CameraPreset, RigConfig, ShowState } from '../types/show';
import {
  buildRigFromRecipe,
  changeTruss,
  EASY_FLOOR_PARTS,
  EASY_HUNG_PARTS,
  EASY_KITS,
  EASY_ROOM_LIMITS,
  easyLookPatch,
  easyNamePatch,
  easyPieceSpace,
  easyPiecesLost,
  easySlotsFor,
  easyPhoneReady,
  easyTotals,
  lightStage,
  trussChangeLoss,
  maxSliderHeightForRoom,
  mirrorSlot,
  movePart,
  nearestSlot,
  nextFreeSlots,
  parseEasyRecipe,
  placePart,
  recipeFromRig,
  removeOutermostPart,
  removePart,
  sameEasyRecipe,
  sameSlotRef,
  sanitizeEasyName,
  setRowCount,
  spaceEvenly,
  type EasyRecipe,
  type EasyRoom,
  type EasySlotRef,
  type EasyStage,
  type EasyTruss,
} from '../data/easyBuild';
import {
  EASY_PIECE_KINDS,
  newPiece,
  piecePlatforms,
  PIECE_PLACEMENT_REASON,
  proposePiecePlacement,
  removePieceMirrored,
  snapPiece,
  type EasyPieceKind,
  type EasyPieceTuple,
} from '../data/easyPieces';
import { formatPieceOffset, phoneBuildStageBounds, screenToPlane } from '../data/easyPieceView';
import { stageSurfaceHeight } from '../data/stageDesign';
import type { LayerView } from '../data/stageOrganization';
import { COLOR_PALETTES } from '../data/showSeed';
import { AI_RECIPE_PARSE_ERROR, buildAiRecipePrompt, extractRecipeFromAiReply } from '../data/easyBuildAi';
import { EasySlotLayer, slotKey, type ProjectedSlotCandidate } from './EasySlotLayer';
import { EasyPieceLayer, type PieceDragPreview, type PieceEdgeSide } from './EasyPieceLayer';
import EasyPiecesTray from './EasyPiecesTray';
import { EquipmentThumbnail } from './EquipmentThumbnail';
import EasyCoach from './EasyCoach';
import { EasyLooksPanel } from './EasyLooksPanel';
import { EASY_PATTERNS, EasyPatternsPanel } from './EasyPatternsPanel';
import { EasyEffectsPanel, type EasySkyKind } from './EasyEffectsPanel';
import type { ConcertOptics } from '../data/concertOptics';
import type { EasyLookPatches } from '../data/easyLooks';
import { deferredComponent } from './deferred';
import { ErrorBoundary } from './ErrorBoundary';
import { checkAudienceViews, sameAudiencePose, type AudienceCameraPose, type AudienceViewContext } from './easyAudienceView';
import './EasyBuildPanel.css';

const LayoutGallery = deferredComponent(() => import('./LayoutGallery').then((m) => m.default));
const EasyCueListPanel = React.lazy(() => import('./EasyCueListPanel'));
const pieceDragCameraHint = 'Choose Front or Top to drag pieces.';
const pieceDragShallowHint = 'Aim at the stage or try Top.';
type PieceDragViewHint = '' | typeof pieceDragCameraHint | typeof pieceDragShallowHint;
const isPieceDragViewHint = (message: string) => message === pieceDragCameraHint || message === pieceDragShallowHint;
const eyeAbovePiecePlane = (eyeY: number, planeY: number) => eyeY > planeY + 0.01;

export interface EasyBuildPanelProps {
  rig: RigConfig;
  look: ShowState;
  phone: boolean;
  onUndo?: () => void;
  onRedo?: () => void;
  onApplyRig: (next: RigConfig, replace: boolean, gesture?: symbol, onReplacedLook?: () => void) => boolean;
  onPatchState: (patch: Partial<ShowState>) => void;
  onPatchAtmo: (patch: Partial<ShowState['atmo']>) => void;
  onPatchLed?: (patch: Partial<ShowState['led']>) => void;
  onApplyLook?: (patches: EasyLookPatches) => boolean;
  onChangeOptics?: (next: ConcertOptics) => void;
  effects?: { readonly kinds: readonly string[]; readonly locked: boolean };
  onToggleEffect?: (kind: EasySkyKind) => void;
  captureThumb?: (opts: { maxWidth: number; quality: number; maxBytes: number }) => Promise<{ base64: string } | null> | null;
  getPosterHost?: () => StillCaptureHost | 'rec' | 'dark' | 'none';
  autoLights?: boolean;
  onResumeAutoLights?: () => void;
  onUseMySong?: (file: File) => void;
  songStatus?: SongSectionsStatus;
  readSongMap?: () => DemoTrackMap | null;
  onReplaceSongParts?: (map: DemoTrackMap | null, expectedMap?: DemoTrackMap) => boolean;
  startInPicker?: boolean;
  coach?: boolean;
  playing?: boolean;
  onCoachDone?: () => void;
  onSelectCamera: (cam: CameraPreset) => void;
  onOpenProDesigner: () => void;
  onMakeClip?: () => void;
  onSaveShow?: () => void;
  onPlay: () => void;
  onClose: () => void;
  projectPoint?: (x: number, y: number, z: number) => { x: number; y: number } | null | undefined;
  getStageCameraPose?: () => { position: [number, number, number]; target: [number, number, number] } | null | undefined;
  onFrameStage?: (pos: [number, number, number], target: [number, number, number], audience?: boolean) => boolean;
  getAudienceViewContext?: (rig: RigConfig) => AudienceViewContext | null | undefined;
  audienceDocumentRevision?: number;
  audienceLayerView?: LayerView;
}

const ROOM_CARDS: ReadonlyArray<{ id: EasyRoom; label: string }> = [
  { id: 'club', label: 'Club' },
  { id: 'warehouse', label: 'Warehouse' },
  { id: 'arena', label: 'Arena' },
  { id: 'festival', label: 'Festival' },
];

const TRUSS_CARDS: ReadonlyArray<{ id: EasyTruss; label: string }> = [
  { id: 'straight', label: 'Straight' },
  { id: 'v', label: 'V shape' },
  { id: 'ring', label: 'Ring' },
];

const STAGE_CARDS: ReadonlyArray<{ id: EasyStage; label: string }> = [
  { id: 'plain', label: 'Plain' },
  { id: 'runway', label: 'Runway' },
  { id: 'thrust', label: 'Thrust' },
];

const KIT_CARDS: ReadonlyArray<{
  id: keyof typeof EASY_KITS;
  title: string;
  desc: string;
}> = [
  { id: 'club', title: 'Club', desc: 'Compact room, washes, beams & smoke' },
  { id: 'festival', title: 'Festival', desc: 'Three truss rows, runway & full crowd' },
  { id: 'laser-dome', title: 'Laser dome', desc: 'Overhead ring of lasers & thrust stage' },
  { id: 'empty', title: 'Start empty', desc: 'Clean arena deck ready for your parts' },
];

const ALL_PARTS = [...EASY_HUNG_PARTS, ...EASY_FLOOR_PARTS] as const;

function typeForLetter(letter: string): HardwareType {
  return ALL_PARTS.find((p) => p.letter === letter)?.type ?? 'beam';
}

function RoomIcon({ id }: { id: EasyRoom }) {
  return (
    <svg viewBox="0 0 36 22" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      {id === 'club' && <rect x="6" y="6" width="24" height="12" rx="2" />}
      {id === 'warehouse' && <path d="M4 18V8l14-4 14 4v10H4Z" />}
      {id === 'arena' && <path d="M3 18C3 9 10 4 18 4s15 5 15 14H3Z" />}
      {id === 'festival' && <path d="M2 18L10 6l8 5 8-5 8 12H2Z" />}
    </svg>
  );
}

function TrussIcon({ id }: { id: EasyTruss }) {
  return (
    <svg viewBox="0 0 36 22" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      {id === 'straight' && <line x1="5" y1="11" x2="31" y2="11" />}
      {id === 'v' && <polyline points="5,7 18,16 31,7" />}
      {id === 'ring' && <ellipse cx="18" cy="11" rx="11" ry="6.5" />}
    </svg>
  );
}

function StageIcon({ id }: { id: EasyStage }) {
  return (
    <svg viewBox="0 0 36 22" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      {id === 'plain' && <rect x="6" y="5" width="24" height="12" rx="1.5" />}
      {id === 'runway' && <path d="M6 4h24v8H21v7h-6v-7H6V4Z" />}
      {id === 'thrust' && <path d="M6 4h24v9h-6v5H12v-5H6V4Z" />}
    </svg>
  );
}

function countLetter(recipe: EasyRecipe, letter: string): number {
  let n = 0;
  for (const row of recipe.rows) {
    for (let i = 0; i < row.length; i++) {
      if (row[i] === letter) n++;
    }
  }
  for (let i = 0; i < recipe.floor.length; i++) {
    if (recipe.floor[i] === letter) n++;
  }
  return n;
}

function pieceLayoutKey(recipe: EasyRecipe | null): string {
  if (!recipe) return '';
  const { mood, haze, name, ...layout } = recipe;
  return JSON.stringify(layout);
}

function recipeNeedsHaze(recipe: EasyRecipe): boolean {
  for (const row of recipe.rows) {
    if (row.includes('b') || row.includes('l')) return true;
  }
  return recipe.floor.includes('f');
}

interface DragSession {
  source: 'tray' | 'slot';
  letter: string;
  fromRef?: EasySlotRef;
  pointerId: number;
  startX: number;
  startY: number;
  active: boolean;
  target: EasySlotRef | null;
  capturedEl: HTMLButtonElement;
}

interface SlotMenuState {
  ref: EasySlotRef;
  letter: string;
  x: number;
  y: number;
}

export function BuildTransportMore({ captureRecording }: { captureRecording: boolean }) {
  const buildToolsButton = useRef<HTMLButtonElement>(null);
  const [buildToolsOpen, setBuildToolsOpen] = useState(false);

  useEffect(() => {
    if (!buildToolsOpen) return;
    const button = buildToolsButton.current;
    const nav = button?.closest('header')?.querySelector('#transport-tools');
    if (!button?.offsetWidth || !nav) {
      setBuildToolsOpen(false);
      return;
    }
    const resize = new ResizeObserver(() => {
      if (!button.offsetWidth) setBuildToolsOpen(false);
    });
    resize.observe(button);
    const closeOutside = (event: PointerEvent) => {
      if (!(event.target instanceof Node) || button.contains(event.target) || nav.contains(event.target)) return;
      if (nav.querySelector(':is([data-help-trigger], [data-testid="topbar-capture-toggle"])[aria-expanded="true"]')) return;
      setBuildToolsOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || !button.offsetWidth) return;
      if (nav.querySelector('[aria-controls][aria-expanded="true"], :is([data-help-trigger], [data-testid="topbar-capture-toggle"])[aria-expanded="true"]')) return;
      event.preventDefault();
      const layers = nav.querySelector<HTMLDetailsElement>(':scope > details[open]');
      if (layers) {
        layers.open = false;
        layers.querySelector('summary')?.focus();
        return;
      }
      setBuildToolsOpen(false);
      button.focus();
    };
    nav.querySelector<HTMLElement>('button:not(:disabled), select:not(:disabled), a[href]')?.focus();
    window.addEventListener('pointerdown', closeOutside);
    window.addEventListener('keydown', escape);
    return () => {
      resize.disconnect();
      const layers = nav.querySelector<HTMLDetailsElement>(':scope > details[open]');
      if (layers) layers.open = false;
      window.removeEventListener('pointerdown', closeOutside);
      window.removeEventListener('keydown', escape);
    };
  }, [buildToolsOpen]);

  return (
    <button ref={buildToolsButton} type="button" className="transport-btn easy-build-transport-more"
      data-testid="easy-build-transport-more" aria-controls="transport-tools"
      aria-expanded={buildToolsOpen} onClick={() => setBuildToolsOpen((open) => !open)}>
      More
      {captureRecording && <span className="preflight-status-dot" style={{ background: '#f43f5e' }}
        role="img" aria-label="Recording active" />}
    </button>
  );
}

export const EasyBuildPanel: React.FC<EasyBuildPanelProps> = ({
  rig,
  look,
  phone,
  onUndo,
  onRedo,
  onApplyRig,
  onPatchState,
  onPatchAtmo,
  onPatchLed,
  onApplyLook,
  onChangeOptics,
  effects,
  onToggleEffect,
  captureThumb,
  getPosterHost,
  autoLights = false,
  onResumeAutoLights,
  onUseMySong,
  songStatus,
  readSongMap,
  onReplaceSongParts,
  startInPicker = false,
  coach = false,
  playing = false,
  onCoachDone,
  onSelectCamera,
  onOpenProDesigner,
  onMakeClip,
  onSaveShow,
  onPlay,
  onClose,
  projectPoint,
  getStageCameraPose,
  onFrameStage,
  getAudienceViewContext,
  audienceDocumentRevision,
  audienceLayerView,
}) => {
  const recipe = recipeFromRig(rig, look);
  const [mirror, setMirror] = useState(true);
  const [snap, setSnap] = useState(true);
  const [trayMode, setTrayMode] = useState<'lights' | 'pieces'>('lights');
  const [selectedPiece, setSelectedPiece] = useState<number | null>(null);
  const [pieceDragPreview, setPieceDragPreview] = useState<PieceDragPreview | null>(null);
  const [status, setStatus] = useState('');
  const [phoneTab, setPhoneTab] = useState<'parts' | 'stage' | 'mood'>('parts');
  const [dragGhost, setDragGhost] = useState<{ letter: string; x: number; y: number } | null>(null);
  const [snapTarget, setSnapTarget] = useState<EasySlotRef | null>(null);
  const [snapTwin, setSnapTwin] = useState<EasySlotRef | null>(null);
  const [slotMenu, setSlotMenu] = useState<SlotMenuState | null>(null);
  const [popKeys, setPopKeys] = useState<ReadonlySet<string>>(() => new Set());
  const [shareFallbackUrl, setShareFallbackUrl] = useState<string | null>(null);
  const [vrShareState, setVrShareState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [vrShare, setVrShare] = useState<{
    url: string;
    questHref: string;
    qr: { size: number; d: string } | null;
  } | null>(null);
  const qrDialogRef = useRef<HTMLDialogElement | null>(null);
  const posterDialogRef = useRef<HTMLDialogElement | null>(null);
  const posterBusyRef = useRef(false);
  const posterUrlRef = useRef<string | null>(null);
  const [posterBusy, setPosterBusy] = useState(false);
  const [posterData, setPosterData] = useState<{
    readonly blob: Blob;
    readonly url: string;
    readonly title: string;
    readonly shareFile: File | null;
    readonly canShare: boolean;
  } | null>(null);
  const revokePosterUrl = () => {
    if (posterUrlRef.current) {
      URL.revokeObjectURL(posterUrlRef.current);
      posterUrlRef.current = null;
    }
  };
  useEffect(() => () => {
    revokePosterUrl();
  }, []);
  const closePosterDialog = () => {
    if (posterDialogRef.current?.open) posterDialogRef.current.close();
    revokePosterUrl();
    setPosterData(null);
  };
  const handleMakePoster = async () => {
    if (posterBusyRef.current || !recipe || !getPosterHost) return;
    const hostOrCode = getPosterHost();
    if (hostOrCode === 'rec') {
      setStatus('Finish the recording first.');
      return;
    }
    if (hostOrCode === 'dark') {
      setStatus('Your stage is dark. Turn the lights on first.');
      return;
    }
    if (hostOrCode === 'none') {
      setStatus("The stage isn't ready yet.");
      return;
    }
    posterBusyRef.current = true;
    setPosterBusy(true);
    try {
      const [{ renderStagePoster }, { easyShareUrl }] = await Promise.all([
        import('../data/stagePoster'),
        import('../data/easyShare'),
      ]);
      const link = easyShareUrl(recipe, window.location);
      const blob = await renderStagePoster({
        host: hostOrCode,
        title: recipe.name ?? '',
        room: recipe.room,
        link,
      });
      if (!mountedRef.current) return;
      revokePosterUrl();
      const url = URL.createObjectURL(blob);
      posterUrlRef.current = url;
      let shareFile: File | null = null;
      let canShare = false;
      try {
        shareFile = new File([blob], 'stage-poster.png', { type: 'image/png' });
        canShare = typeof navigator.share === 'function'
          && typeof navigator.canShare === 'function'
          && navigator.canShare({ files: [shareFile] });
      } catch {
        shareFile = null;
        canShare = false;
      }
      setPosterData({ blob, url, title: recipe.name || 'stage', shareFile, canShare });
      setStatus('');
      requestAnimationFrame(() => {
        if (posterDialogRef.current && !posterDialogRef.current.open) {
          posterDialogRef.current.showModal();
        }
      });
    } catch (err) {
      if (mountedRef.current) {
        const msg = err instanceof Error && /VR|Side-by-Side|MAX_TEXTURE_SIZE|GPU/i.test(err.message)
          ? err.message
          : "The poster didn't work. Try again.";
        setStatus(msg);
      }
    } finally {
      posterBusyRef.current = false;
      if (mountedRef.current) setPosterBusy(false);
    }
  };
  const handleSavePoster = async () => {
    if (!posterData) return;
    try {
      const { saveCaptureBlob, sanitizeCaptureFilenameBase } = await import('../capture/captureSession');
      const name = `${sanitizeCaptureFilenameBase(posterData.title)}-poster.png`;
      const outcome = await saveCaptureBlob(posterData.blob, name);
      if (outcome.status === 'canceled') return;
    } catch {
      if (mountedRef.current) setStatus("The poster couldn't be saved. Try again.");
    }
  };
  const [nameDraft, setNameDraft] = useState(recipe?.name ?? '');
  const recipeKey = recipe ? JSON.stringify(recipe) : '';
  const [pendingTruss, setPendingTruss] = useState<{ id: EasyTruss; lost: number } | null>(null);
  const [pendingPiecesConfirm, setPendingPiecesConfirm] = useState<{
    next: EasyRecipe;
    lost: number;
    gesture?: symbol;
    field?: 'heightM' | 'widthM';
  } | null>(null);
  const [sliderDraft, setSliderDraft] = useState<{
    field: 'heightM' | 'widthM';
    value: number;
    lost: number;
  } | null>(null);
  const sliderPullRef = useRef<{
    field: 'heightM' | 'widthM';
    baseRecipe: EasyRecipe;
    gesture: symbol;
    value: number;
    lost: number;
    candidate: EasyRecipe;
  } | null>(null);
  useEffect(() => {
    setPendingTruss(null);
    setPendingPiecesConfirm(null);
    if (!sliderPullRef.current) setSliderDraft(null);
  }, [recipeKey]);
  useEffect(() => {
    if (!pendingPiecesConfirm) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        setPendingPiecesConfirm(null);
        setSliderDraft(null);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [pendingPiecesConfirm]);
  useEffect(() => {
    if (selectedPiece !== null && !recipe?.pieces?.some((p) => p[0] === selectedPiece)) {
      setSelectedPiece(null);
    }
  }, [recipeKey, selectedPiece]);
  useEffect(() => {
    if (trayMode === 'pieces' && !projectPoint) {
      setStatus('Switch to the 3D view to move pieces.');
    }
  }, [trayMode, projectPoint]);
  useEffect(() => {
    return () => {
      pieceDragCleanupRef.current?.();
      canceledPieceClickRef.current?.();
    };
  }, []);
  useEffect(() => {
    if (trayMode !== 'pieces' || selectedPiece === null) return;
    let downX = 0;
    let downY = 0;
    let tracking = false;
    const onDown = (ev: PointerEvent) => {
      const target = ev.target as Element | null;
      if (!target || typeof target.closest !== 'function') return;
      if (target.closest('.easy-build-left,.easy-build-stage,.easy-build-bottom,.easy-build-sheet,[data-no-fly],header,[role=dialog],button')) {
        return;
      }
      tracking = true;
      downX = ev.clientX;
      downY = ev.clientY;
    };
    const onUp = (ev: PointerEvent) => {
      if (!tracking) return;
      tracking = false;
      if (Math.hypot(ev.clientX - downX, ev.clientY - downY) <= 6) {
        setSelectedPiece(null);
      }
    };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointerup', onUp);
    };
  }, [trayMode, selectedPiece]);
  const [aiOpen, setAiOpen] = useState(false);
  const [pendingAiConfirm, setPendingAiConfirm] = useState<{ next: EasyRecipe; base: EasyRecipe; removed: number } | null>(null);
  const aiConfirmRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (pendingAiConfirm) aiConfirmRef.current?.scrollIntoView({ block: 'nearest' });
  }, [pendingAiConfirm]);
  useEffect(() => {
    setPendingAiConfirm(null);
  }, [recipeKey, aiOpen]);
  const [shareOpen, setShareOpen] = useState(false);
  const [looksOpen, setLooksOpen] = useState(false);
  const [patternsOpen, setPatternsOpen] = useState(false);
  const [effectsOpen, setEffectsOpen] = useState(false);
  const looksPanelRef = useRef<HTMLDivElement>(null);
  const patternsPanelRef = useRef<HTMLDivElement>(null);
  const effectsPanelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!looksOpen) return;
    const raf = window.requestAnimationFrame(() => looksPanelRef.current?.scrollIntoView({ block: 'nearest' }));
    return () => window.cancelAnimationFrame(raf);
  }, [looksOpen]);
  useEffect(() => {
    if (!patternsOpen) return;
    const raf = window.requestAnimationFrame(() => patternsPanelRef.current?.scrollIntoView({ block: 'nearest' }));
    return () => window.cancelAnimationFrame(raf);
  }, [patternsOpen]);
  useEffect(() => {
    if (!effectsOpen) return;
    const raf = window.requestAnimationFrame(() => effectsPanelRef.current?.scrollIntoView({ block: 'nearest' }));
    return () => window.cancelAnimationFrame(raf);
  }, [effectsOpen]);
  const [cueListOpen, setCueListOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(() => Boolean(startInPicker));
  const [showLayouts, setShowLayouts] = useState(false);
  const [layoutBoundaryKey, setLayoutBoundaryKey] = useState(0);
  const [layoutPosition, setLayoutPosition] = useState({ query: '', category: '', page: 0 });
  const browseLayouts = () => {
    setSlotMenu(null);
    setShowLayouts(true);
    setPickerOpen(true);
  };
  const [myStages, setMyStages] = useState<MyStageEntry[]>(() => readMyStages(safeLocalStorage()).stages);
  const [myPictures, setMyPictures] = useState<Record<string, string>>(() => {
    const storage = safeLocalStorage();
    const out: Record<string, string> = {};
    for (const s of readMyStages(storage).stages) {
      const pic = readStagePicture(storage, s.id);
      if (pic) out[s.id] = pic;
    }
    return out;
  });
  const [brokenMyPictures, setBrokenMyPictures] = useState<ReadonlySet<string>>(() => new Set());
  const [myError, setMyError] = useState<string | null>(() => readMyStages(safeLocalStorage()).error ?? null);
  const [mySearch, setMySearch] = useState('');
  const [renamingMyId, setRenamingMyId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [confirmRemoveMyId, setConfirmRemoveMyId] = useState<string | null>(null);
  const loadPicturesFor = (stages: readonly MyStageEntry[]) => {
    const storage = safeLocalStorage();
    const out: Record<string, string> = {};
    for (const s of stages) {
      const pic = readStagePicture(storage, s.id);
      if (pic) out[s.id] = pic;
    }
    setMyPictures(out);
  };
  const applyMyResult = (res: MyStagesResult) => {
    if (res.error) {
      setMyError(res.error);
      return;
    }
    setMyStages(res.stages);
    loadPicturesFor(res.stages);
    setMyError(null);
  };
  const refreshMyStages = () => {
    applyMyResult(readMyStages(safeLocalStorage()));
  };
  useEffect(() => {
    if (!recipe || pickerOpen) refreshMyStages();
  }, [Boolean(recipe), pickerOpen]);
  useEffect(() => {
    if (!recipe || pickerOpen || showLayouts) {
      LayoutGallery.preload().catch(() => {});
    }
  }, [Boolean(recipe), pickerOpen, showLayouts]);
  const [aiWish, setAiWish] = useState('');
  const [aiPaste, setAiPaste] = useState('');
  const [aiTools, setAiTools] = useState<ReadonlyArray<{ id: 'claude'; label: string }> | null>(null);
  const [aiToolId, setAiToolId] = useState<'claude' | null>(null);
  const [aiApproved, setAiApproved] = useState(false);
  const [aiRunning, setAiRunning] = useState(false);
  const [aiDeferredReady, setAiDeferredReady] = useState(false);

  const sliderGestureRef = useRef<symbol | undefined>(undefined);
  const projectedRef = useRef<ProjectedSlotCandidate[]>([]);
  const dragSessionRef = useRef<DragSession | null>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const draggedRef = useRef(false);
  const recipeRef = useRef(recipe);
  const layoutKey = pieceLayoutKey(recipe);
  const pieceContextRef = useRef({ layoutKey, trayMode, revision: 0 });
  const updatePieceContext = (key: string) => {
    const previous = pieceContextRef.current;
    if (previous.layoutKey !== key || previous.trayMode !== trayMode) {
      pieceContextRef.current = { layoutKey: key, trayMode, revision: previous.revision + 1 };
    }
  };
  updatePieceContext(layoutKey);
  const pieceRevision = pieceContextRef.current.revision;
  const pieceSelectionRef = useRef({ id: selectedPiece });
  if (pieceSelectionRef.current.id !== selectedPiece) pieceSelectionRef.current = { id: selectedPiece };
  const rigRef = useRef(rig);
  const lookRef = useRef(look);
  const mirrorRef = useRef(mirror);
  const snapRef = useRef(snap);
  const pieceDraggedRef = useRef(false);
  const pieceDragCleanupRef = useRef<((suppressClick?: boolean) => void) | null>(null);
  const wasPieceDragged = useCallback(() => pieceDraggedRef.current, []);
  const canceledPieceClickRef = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    pieceDragCleanupRef.current?.(true);
  }, [pieceRevision]);
  const projectPointRef = useRef(projectPoint);
  const getStageCameraPoseRef = useRef(getStageCameraPose);
  const [audienceHint, setAudienceHint] = useState<{
    message: string; pose?: AudienceCameraPose | null; foh?: AudienceCameraPose;
  } | null>(null);
  const audienceHintRef = useRef<HTMLDivElement>(null);
  const audienceButtonRef = useRef<HTMLButtonElement>(null);
  const audienceEnabled = Boolean(getAudienceViewContext && onFrameStage);
  useLayoutEffect(() => { setAudienceHint(null); }, [rig, audienceDocumentRevision, audienceLayerView, pieceRevision, audienceEnabled]);
  useLayoutEffect(() => {
    const hint = audienceHintRef.current;
    if (!phone || !hint || !audienceHint) return;
    for (let pane = hint.parentElement; pane && pane !== sheetRef.current; pane = pane.parentElement) {
      if (getComputedStyle(pane).overflowY !== 'auto') continue;
      const bounds = hint.getBoundingClientRect();
      const clip = pane.getBoundingClientRect();
      if (bounds.bottom > clip.bottom) pane.scrollTop += bounds.bottom - clip.bottom + 2;
      else if (bounds.top < clip.top) pane.scrollTop -= clip.top - bounds.top + 2;
      return;
    }
  }, [audienceHint, phone]);
  useEffect(() => {
    if (!audienceHint) return;
    if (!audienceHint.pose) {
      const timeout = setTimeout(() => setAudienceHint(null), 5000);
      return () => clearTimeout(timeout);
    }
    const pose = audienceHint.pose;
    let frame = requestAnimationFrame(function checkPose() {
      if (sameAudiencePose(getStageCameraPoseRef.current?.(), pose)) frame = requestAnimationFrame(checkPose);
      else setAudienceHint(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [audienceHint]);
  useEffect(() => {
    if (!isPieceDragViewHint(status)) return;
    const pose = getStageCameraPoseRef.current?.();
    if (!pose) return;
    let frame: number | undefined;
    const checkPose = () => {
      if (sameAudiencePose(getStageCameraPoseRef.current?.(), pose)) frame = requestAnimationFrame(checkPose);
      else setStatus(current => current === status ? '' : current);
    };
    // Give the warning time to be read even when the camera is already settling.
    const timer = setTimeout(checkPose, 1500);
    return () => {
      clearTimeout(timer);
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, [status]);
  snapRef.current = snap;
  projectPointRef.current = projectPoint;
  getStageCameraPoseRef.current = getStageCameraPose;
  const aiOpenRef = useRef(aiOpen);
  const aiRunningRef = useRef(false);
  const aiStoppedRef = useRef(false);
  const mountedRef = useRef(true);
  const sectionRef = useRef<HTMLElement | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const trayRef = useRef<HTMLDivElement | null>(null);
  const stagePanelRef = useRef<HTMLDivElement | null>(null);
  const bottomBarRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const popTimerRef = useRef<number | null>(null);
  const shareInputRef = useRef<HTMLInputElement | null>(null);
  const songInputRef = useRef<HTMLInputElement | null>(null);
  const aiPanelRef = useRef<HTMLDivElement | null>(null);
  const aiWishRef = useRef<HTMLTextAreaElement | null>(null);
  const aiPromptRef = useRef<HTMLTextAreaElement | null>(null);
  const lastCommittedNameRef = useRef(recipe?.name ?? '');

  recipeRef.current = recipe;
  rigRef.current = rig;
  lookRef.current = look;
  mirrorRef.current = mirror;
  aiOpenRef.current = aiOpen;

  useEffect(() => {
    mountedRef.current = true;
    void import('../data/easyShare').catch(() => {});
    return () => {
      mountedRef.current = false;
      // Leaving Easy Build must not leave the user's AI running on their account.
      if (aiRunningRef.current) void window.stageforgeDesktop?.aiHelperCancel?.().catch(() => {});
      if (popTimerRef.current !== null) window.clearTimeout(popTimerRef.current);
      dragCleanupRef.current?.();
    };
  }, []);

  useEffect(() => {
    if (!slotMenu) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (menuRef.current?.contains(target)) return;
      if (target.closest('.easy-slot-marker')) return;
      setSlotMenu(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSlotMenu(null);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [slotMenu]);

  const triggerPop = (refs: readonly EasySlotRef[]) => {
    if (!refs.length) return;
    if (popTimerRef.current !== null) window.clearTimeout(popTimerRef.current);
    setPopKeys(new Set(refs.map(slotKey)));
    popTimerRef.current = window.setTimeout(() => {
      setPopKeys(new Set());
      popTimerRef.current = null;
    }, 300);
  };

  const endSliderGesture = () => {
    sliderGestureRef.current = undefined;
  };
  const startSliderGesture = () => {
    sliderGestureRef.current = Symbol('easy-slider');
    window.addEventListener('pointerup', endSliderGesture, { once: true });
    window.addEventListener('pointercancel', endSliderGesture, { once: true });
  };

  useEffect(() => {
    const nextName = recipe?.name ?? '';
    lastCommittedNameRef.current = nextName;
    setNameDraft(nextName);
  }, [recipe?.name]);

  const commitName = (raw: string) => {
    const cleaned = sanitizeEasyName(raw);
    setNameDraft(cleaned);
    if (cleaned !== lastCommittedNameRef.current) {
      lastCommittedNameRef.current = cleaned;
      onPatchLed?.(easyNamePatch(cleaned));
    }
  };

  useEffect(() => {
    if (shareFallbackUrl && shareInputRef.current) {
      shareInputRef.current.focus();
      shareInputRef.current.select();
    }
  }, [shareFallbackUrl]);

  const applyRecipe = (next: EasyRecipe, gesture?: symbol, popped: readonly EasySlotRef[] = []): boolean => {
    setPendingTruss(null);
    const parsed = parseEasyRecipe(next);
    if (recipeRef.current && sameEasyRecipe(parsed, recipeRef.current)) {
      setStatus('');
      return false;
    }
    const ok = onApplyRig(buildRigFromRecipe(parsed), false, gesture);
    if (!ok) {
      setStatus('Stage change was declined or unavailable');
    } else {
      recipeRef.current = parsed;
      const revision = pieceContextRef.current.revision;
      updatePieceContext(pieceLayoutKey(parsed));
      if (pieceContextRef.current.revision !== revision) pieceDragCleanupRef.current?.(true);
      setShareFallbackUrl(null);
      setStatus('');
      if (popped.length) triggerPop(popped);
    }
    return ok;
  };

  const applyStageGuard = (nextRaw: EasyRecipe, gesture?: symbol): boolean => {
    const lost = easyPiecesLost(nextRaw);
    if (lost > 0) {
      setSliderDraft(null);
      setPendingPiecesConfirm({ next: nextRaw, lost, gesture });
      return false;
    }
    setPendingPiecesConfirm(null);
    return applyRecipe(nextRaw, gesture);
  };

  const endGuardedSliderPull = () => {
    const pull = sliderPullRef.current;
    sliderPullRef.current = null;
    if (!pull) return;
    if (pull.lost > 0) {
      setPendingPiecesConfirm({
        next: pull.candidate,
        lost: pull.lost,
        gesture: pull.gesture,
        field: pull.field,
      });
    } else {
      setSliderDraft(null);
    }
  };

  const startGuardedSliderPull = (field: 'heightM' | 'widthM') => {
    const cur = recipeRef.current;
    if (!cur) return;
    setPendingPiecesConfirm(null);
    setSliderDraft(null);
    const gesture = Symbol('easy-slider');
    sliderPullRef.current = {
      field,
      baseRecipe: cur,
      gesture,
      value: cur[field],
      lost: 0,
      candidate: cur,
    };
    const onUp = () => {
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      endGuardedSliderPull();
    };
    window.addEventListener('pointerup', onUp, { once: true });
    window.addEventListener('pointercancel', onUp, { once: true });
  };

  const changeGuardedSlider = (field: 'heightM' | 'widthM', value: number) => {
    const pull = sliderPullRef.current?.field === field ? sliderPullRef.current : null;
    const base = pull ? pull.baseRecipe : recipeRef.current;
    if (!base) return;
    const gesture = pull ? pull.gesture : Symbol('easy-slider-key');
    const candidate: EasyRecipe = { ...base, [field]: value };
    const lost = easyPiecesLost(candidate);
    if (pull) {
      pull.value = value;
      pull.lost = lost;
      pull.candidate = candidate;
    }
    setSliderDraft({ field, value, lost });
    if (lost === 0) {
      setPendingPiecesConfirm(null);
      applyRecipe(candidate, gesture);
    } else if (!pull) {
      setPendingPiecesConfirm({ next: candidate, lost, gesture, field });
    }
  };

  const handlePickKit = (nextRecipe: EasyRecipe) => {
    let replacedInsideHistory = false;
    const ok = onApplyRig(buildRigFromRecipe(nextRecipe), true, undefined, () => {
      replacedInsideHistory = true;
      onPatchState(easyLookPatch(nextRecipe));
      onPatchAtmo({ hazeLevel: nextRecipe.haze });
      onPatchLed?.(easyNamePatch(nextRecipe.name));
    });
    if (!ok) {
      setStatus('Stage change was declined or unavailable');
      return;
    }
    if (!replacedInsideHistory) {
      onPatchState(easyLookPatch(nextRecipe));
      onPatchAtmo({ hazeLevel: nextRecipe.haze });
      onPatchLed?.(easyNamePatch(nextRecipe.name));
    }
    setPickerOpen(false);
    setSelectedPiece(null);
    setShowLayouts(false);
    setShareFallbackUrl(null);
    setStatus('');
  };

  const handleKeepMyStage = () => {
    const cur = recipeRef.current;
    if (!cur) return;
    const storage = safeLocalStorage();
    const beforeIds = new Set(readMyStages(storage).stages.map((s) => s.id));
    let res = addMyStage(storage, cur);
    if (
      !res.ok
      && res.error === "This browser won't let StageForge save here. Use Share to keep a link."
      && cleanStagePictures(storage, []) > 0
    ) {
      setMyPictures({});
      res = addMyStage(storage, cur);
    }
    applyMyResult(res);
    if (!res.ok) {
      setStatus(res.error ?? "This browser won't let StageForge save here. Use Share to keep a link.");
      return;
    }
    setStatus('Kept in My stages, in this browser only.');
    cleanStagePictures(storage, res.stages.map((s) => s.id));
    const added = res.stages.filter((s) => !beforeIds.has(s.id));
    if (added.length === 1 && captureThumb) {
      const newId = added[0].id;
      let thumbPromise: Promise<{ base64: string } | null> | null = null;
      try {
        thumbPromise = captureThumb({ maxWidth: 512, quality: 0.8, maxBytes: 131072 });
      } catch {
        thumbPromise = null;
      }
      if (thumbPromise) {
        void thumbPromise
          .then((res) => (res?.base64 ? makeStagePicture(res.base64) : null))
          .then((dataUrl) => {
            if (!dataUrl) return;
            const latest = readMyStages(safeLocalStorage());
            if (!latest.ok || !latest.stages.some((s) => s.id === newId)) return;
            if (!saveStagePicture(safeLocalStorage(), newId, dataUrl)) return;
            if (mountedRef.current) {
              setMyPictures((prev) => ({ ...prev, [newId]: dataUrl }));
            }
          })
          .catch(() => {});
      }
    }
  };

  const handleShare = async () => {
    const curRecipe = recipeRef.current;
    if (!curRecipe) return;
    setSlotMenu(null);
    let url: string;
    try {
      const { easyShareUrl } = await import('../data/easyShare');
      url = easyShareUrl(curRecipe, window.location);
    } catch {
      setStatus('Could not create share link');
      return;
    }
    if (phone && typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: 'My StageForge stage', url });
        setShareFallbackUrl(null);
        return;
      } catch (err) {
        if (err && typeof err === 'object' && 'name' in err && (err as { name?: string }).name === 'AbortError') {
          return;
        }
      }
    }
    try {
      if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
        throw new Error('Clipboard unavailable');
      }
      await navigator.clipboard.writeText(url);
      setShareFallbackUrl(null);
      setStatus('Link copied');
    } catch {
      setShareFallbackUrl(url);
      setStatus('Copy this link');
    }
  };

  const hasDesktopAi =
    typeof window !== 'undefined' && typeof window.stageforgeDesktop?.aiHelperFind === 'function';

  const stopDesktopAi = () => {
    if (!aiRunningRef.current) return;
    aiStoppedRef.current = true;
    void window.stageforgeDesktop?.aiHelperCancel?.().catch(() => {});
  };

  const closeAiPanel = () => {
    setAiOpen(false);
    setAiApproved(false);
    if (aiRunningRef.current) {
      stopDesktopAi();
      setStatus('Stopped asking your AI');
    }
  };

  const handleToggleShare = () => {
    setSlotMenu(null);
    if (aiOpen) closeAiPanel();
    setShareOpen((open) => {
      const next = !open;
      if (next) {
        if (phone) setPhoneTab('stage');
        else stagePanelRef.current?.scrollTo({ top: 0 });
      }
      return next;
    });
  };

  const handleToggleAi = () => {
    setSlotMenu(null);
    setShareOpen(false);
    if (aiOpen) {
      closeAiPanel();
      return;
    }
    setAiOpen(true);
    setAiApproved(false);
    if (phone) setPhoneTab('stage');
    if (hasDesktopAi) {
      setAiTools(null);
      void window.stageforgeDesktop!
        .aiHelperFind()
        .then((list) => {
          if (!mountedRef.current) return;
          const safeList = Array.isArray(list) ? list : [];
          setAiTools(safeList);
          setAiToolId(safeList[0]?.id ?? null);
        })
        .catch(() => {
          if (!mountedRef.current) return;
          setAiTools([]);
          setAiToolId(null);
        });
    }
    window.requestAnimationFrame(() => {
      aiPanelRef.current?.scrollIntoView({ block: 'nearest' });
      aiWishRef.current?.focus();
    });
  };

  const applyAiRecipe = (nextRecipe: EasyRecipe, confirmed = false): boolean => {
    const current = recipeFromRig(rigRef.current, lookRef.current);
    if (!confirmed && current?.pieces?.length) {
      const nextPieces = nextRecipe.pieces ?? [];
      const sameBody = (a: readonly (string | number)[], b: readonly (string | number)[]) =>
        a.length === 7 && b.length === 7 && a[1] === b[1] && a[2] === b[2] && a[3] === b[3] && a[4] === b[4] && a[5] === b[5] && a[6] === b[6];
      const usedNext = new Set<number>();
      let removed = 0;
      for (const oldPiece of current.pieces) {
        const matchIdx = nextPieces.findIndex((np, idx) => !usedNext.has(idx) && sameBody(oldPiece, np));
        if (matchIdx >= 0) usedNext.add(matchIdx);
        else removed++;
      }
      if (removed > 0) {
        setPendingAiConfirm({ next: nextRecipe, base: current, removed });
        return false;
      }
    }
    setPendingAiConfirm(null);
    const nameChanged = nextRecipe.name !== (current?.name ?? '');
    let lookedInsideHistory = false;
    const ok = onApplyRig(buildRigFromRecipe(nextRecipe), current === null, undefined, () => {
      lookedInsideHistory = true;
      onPatchState(easyLookPatch(nextRecipe));
      onPatchAtmo({ hazeLevel: nextRecipe.haze });
      if (nameChanged) onPatchLed?.(easyNamePatch(nextRecipe.name));
    });
    if (!ok) {
      setStatus('Stage change was declined or unavailable');
      return false;
    }
    if (!lookedInsideHistory) {
      onPatchState(easyLookPatch(nextRecipe));
      onPatchAtmo({ hazeLevel: nextRecipe.haze });
      if (nameChanged) onPatchLed?.(easyNamePatch(nextRecipe.name));
    }
    setShareFallbackUrl(null);
    setAiDeferredReady(false);
    setStatus('Your AI changed the stage. Undo puts it back.');
    return true;
  };

  const handleCopyAiPrompt = async (promptText: string) => {
    try {
      if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
        throw new Error('Clipboard unavailable');
      }
      await navigator.clipboard.writeText(promptText);
      setStatus('Prompt copied');
    } catch {
      aiPromptRef.current?.focus();
      aiPromptRef.current?.select();
      setStatus('Select and copy this prompt');
    }
  };

  const handleApplyAiPaste = () => {
    try {
      const nextRecipe = extractRecipeFromAiReply(aiPaste, recipeRef.current);
      applyAiRecipe(nextRecipe);
    } catch (err) {
      setStatus(err instanceof Error && err.message ? err.message : AI_RECIPE_PARSE_ERROR);
    }
  };

  const handleRunDesktopAi = async () => {
    if (aiRunning || !hasDesktopAi || !window.stageforgeDesktop?.aiHelperRun) return;
    const selectedTool = aiTools?.find((t) => t.id === aiToolId) ?? aiTools?.[0] ?? null;
    if (!selectedTool) return;
    const askedRecipe = recipeRef.current;
    const promptText = buildAiRecipePrompt(aiWish, askedRecipe);
    setAiRunning(true);
    aiRunningRef.current = true;
    aiStoppedRef.current = false;
    try {
      const res = await window.stageforgeDesktop.aiHelperRun(selectedTool.id, promptText);
      if (!mountedRef.current || aiStoppedRef.current) return;
      if (!res.ok) {
        setStatus(res.error || 'It stopped with an error.');
        return;
      }
      let nextRecipe: EasyRecipe;
      try {
        nextRecipe = extractRecipeFromAiReply(res.text, askedRecipe);
      } catch (err) {
        setStatus(err instanceof Error && err.message ? err.message : AI_RECIPE_PARSE_ERROR);
        return;
      }
      const liveCurrent = recipeFromRig(rigRef.current, lookRef.current);
      if (
        aiOpenRef.current
        && askedRecipe !== null
        && liveCurrent !== null
        && sameEasyRecipe(askedRecipe, liveCurrent)
      ) {
        applyAiRecipe(nextRecipe);
      } else {
        const deferred: Record<string, unknown> = { ...nextRecipe };
        if (!nextRecipe.pieces?.length) deferred.pieces = [];
        if (!nextRecipe.sides) deferred.sides = false;
        setAiPaste(JSON.stringify(deferred, null, 2));
        setAiDeferredReady(true);
        setAiOpen(true);
        setStatus("Your AI's stage recipe is ready below. Click Apply to use it.");
      }
    } catch {
      if (mountedRef.current && !aiStoppedRef.current) {
        setStatus('It stopped with an error.');
      }
    } finally {
      aiRunningRef.current = false;
      aiStoppedRef.current = false;
      if (mountedRef.current) {
        setAiRunning(false);
        setAiApproved(false);
      }
    }
  };

  useEffect(() => {
    if (!shareOpen) {
      if (qrDialogRef.current?.open) qrDialogRef.current.close();
      return;
    }
    const curRecipe = recipeRef.current;
    if (!curRecipe) {
      setVrShare(null);
      setVrShareState('error');
      return;
    }
    let cancelled = false;
    setVrShareState('loading');
    void Promise.all([
      import('../data/easyShare'),
      import('../xr/questShowUrl'),
      import('../xr/OpenOnQuest'),
    ])
      .then(([{ encodeEasyRecipe }, { questBuildUrl, questOpenLink }, { qrPath }]) => {
        if (cancelled) return;
        const latest = recipeRef.current;
        if (!latest) {
          setVrShare(null);
          setVrShareState('error');
          return;
        }
        const encoded = encodeEasyRecipe(latest);
        const url = questBuildUrl(window.location, encoded);
        const questHref = questOpenLink(url);
        const qr = !phone && url.length <= 900 ? qrPath(url) : null;
        setVrShare({ url, questHref, qr });
        setVrShareState('ready');
      })
      .catch(() => {
        if (cancelled) return;
        setVrShare(null);
        setVrShareState('error');
      });
    return () => {
      cancelled = true;
    };
  }, [shareOpen, recipeKey, phone]);

  const handleCopyVrLink = async () => {
    if (!vrShare?.url) return;
    const url = vrShare.url;
    try {
      if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
        throw new Error('Clipboard unavailable');
      }
      await navigator.clipboard.writeText(url);
      setShareFallbackUrl(null);
      setStatus('Link copied');
    } catch {
      setShareFallbackUrl(url);
      setStatus('Copy this link');
    }
  };

  const renderSharePanel = () => {
    if (!shareOpen) return null;
    const inDesktopApp = typeof window !== 'undefined' && window.location.protocol === 'stageforge:';
    const vrReady = vrShareState === 'ready' && vrShare !== null;
    const qrTooBig = vrReady && vrShare.url.length > 900;
    return (
      <div data-testid="easy-share-panel" role="group" aria-label="Share" className="easy-share-panel">
        <div className="easy-share-row easy-share-vr" data-testid="easy-share-vr">
          <p className="easy-share-vr-title">Stand on it in VR</p>
          {vrShareState === 'error' ? (
            <p className="easy-share-desc">Couldn't make the link. Close this and try again.</p>
          ) : (
            <>
              {!inDesktopApp && (
                <>
                  {vrReady ? (
                    <a
                      href={vrShare.questHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-testid="easy-share-quest"
                      className="easy-btn easy-share-link"
                    >
                      Send to my Quest
                    </a>
                  ) : (
                    <button type="button" disabled data-testid="easy-share-quest" className="easy-btn">
                      Send to my Quest
                    </button>
                  )}
                  <p className="easy-share-desc">You need to be signed in to Meta in this browser.</p>
                  {vrReady ? (
                    <a
                      href={vrShare.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-testid="easy-share-look"
                      className="easy-btn easy-share-link"
                    >
                      Look around it here
                    </a>
                  ) : (
                    <button type="button" disabled data-testid="easy-share-look" className="easy-btn">
                      Look around it here
                    </button>
                  )}
                </>
              )}
              <button
                type="button"
                data-testid="easy-share-vr-copy"
                className="easy-btn"
                disabled={!vrReady}
                onClick={() => void handleCopyVrLink()}
              >
                Copy the VR link
              </button>
              {!phone && vrReady && vrShare.qr && (
                <div className="easy-share-qr-wrap">
                  <div className="easy-share-qr-box">
                    <svg
                      role="img"
                      aria-label="QR code that opens this stage in VR"
                      viewBox={`0 0 ${vrShare.qr.size} ${vrShare.qr.size}`}
                      data-testid="easy-share-qr"
                      data-url={vrShare.url}
                    >
                      <rect width={vrShare.qr.size} height={vrShare.qr.size} fill="#fff" />
                      <path d={vrShare.qr.d} fill="#000" />
                    </svg>
                  </div>
                  <p className="easy-share-desc">Or scan this with your phone.</p>
                  <button
                    type="button"
                    data-testid="easy-share-qr-big"
                    className="easy-btn"
                    onClick={() => qrDialogRef.current?.showModal()}
                  >
                    Make it bigger
                  </button>
                  <dialog
                    ref={qrDialogRef}
                    className="easy-share-qr-dialog"
                    aria-label="QR code that opens this stage in VR"
                    onClick={(e) => {
                      if (e.target === e.currentTarget) e.currentTarget.close();
                    }}
                  >
                    <div className="easy-share-qr-dialog-inner">
                      <div className="easy-share-qr-dialog-box">
                        <svg
                          role="img"
                          aria-label="QR code that opens this stage in VR"
                          width={440}
                          height={440}
                          viewBox={`0 0 ${vrShare.qr.size} ${vrShare.qr.size}`}
                        >
                          <rect width={vrShare.qr.size} height={vrShare.qr.size} fill="#fff" />
                          <path d={vrShare.qr.d} fill="#000" />
                        </svg>
                      </div>
                      <button
                        type="button"
                        className="easy-btn"
                        onClick={() => qrDialogRef.current?.close()}
                      >
                        Close
                      </button>
                    </div>
                  </dialog>
                </div>
              )}
              {!phone && qrTooBig && (
                <p className="easy-share-desc">This stage is too big for a code. Copy the link instead.</p>
              )}
            </>
          )}
          <p className="easy-share-desc">Your stage name is in the link. Your song isn't.</p>
        </div>
        {getPosterHost && (
          <div className="easy-share-row">
            <button
              type="button"
              data-testid="easy-share-poster"
              className="easy-btn"
              disabled={posterBusy}
              onClick={() => {
                void handleMakePoster();
              }}
            >
              {posterBusy ? 'Making it…' : 'Make a poster'}
            </button>
            <p className="easy-share-desc">A picture of your stage with a code that opens it.</p>
          </div>
        )}
        <div className="easy-share-row">
          <button
            type="button"
            data-testid="easy-share-stage"
            className="easy-btn"
            onClick={() => {
              setShareOpen(false);
              void handleShare();
            }}
          >
            Share my stage
          </button>
          <p className="easy-share-desc">Anyone with the link can open and change a copy. Your stage name is in the link. Your song isn't.</p>
        </div>
        {onMakeClip && (
          <div className="easy-share-row">
            <button
              type="button"
              data-testid="easy-share-video"
              className="easy-btn"
              onClick={() => {
                setShareOpen(false);
                onMakeClip();
              }}
            >
              Share a video
            </button>
            <p className="easy-share-desc">A phone clip of your show, with your song.</p>
          </div>
        )}
        {onSaveShow && (
          <div className="easy-share-row">
            <button
              type="button"
              data-testid="easy-share-show"
              className="easy-btn"
              onClick={() => {
                setShareOpen(false);
                onSaveShow();
              }}
            >
              Send the whole show
            </button>
            <p className="easy-share-desc">Everything, including your song, to open in StageForge.</p>
          </div>
        )}
        <dialog
          ref={posterDialogRef}
          className="easy-poster-dialog"
          aria-label="Stage poster"
          onClose={() => {
            revokePosterUrl();
            setPosterData(null);
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget) closePosterDialog();
          }}
        >
          {posterData && (
            <div className="easy-share-qr-dialog-inner">
              <img
                src={posterData.url}
                alt={`Poster of ${posterData.title}`}
                data-testid="easy-poster-picture"
                className="easy-poster-img"
              />
              <div className="easy-poster-actions">
                <button
                  type="button"
                  data-testid="easy-poster-save"
                  className="easy-btn easy-poster-btn"
                  onClick={() => {
                    void handleSavePoster();
                  }}
                >
                  Save poster
                </button>
                {posterData.canShare && posterData.shareFile && (
                  <button
                    type="button"
                    data-testid="easy-poster-share"
                    className="easy-btn easy-poster-btn"
                    onClick={() => {
                      const file = posterData.shareFile;
                      if (!file) return;
                      void navigator.share({ files: [file] }).catch((err) => {
                        if (err && typeof err === 'object' && 'name' in err && err.name === 'AbortError') return;
                      });
                    }}
                  >
                    Share poster
                  </button>
                )}
                <button
                  type="button"
                  className="easy-btn easy-poster-btn"
                  onClick={closePosterDialog}
                >
                  Close
                </button>
              </div>
            </div>
          )}
        </dialog>
      </div>
    );
  };

  const renderAiSection = (includeOwnStatus: boolean) => {
    if (!aiOpen) return null;
    const aiPrompt = buildAiRecipePrompt(aiWish, recipe);
    const selectedTool = aiTools?.find((t) => t.id === aiToolId) ?? aiTools?.[0] ?? null;
    const showWebPath = !hasDesktopAi || (aiTools !== null && aiTools.length === 0) || aiDeferredReady;

    return (
      <div ref={aiPanelRef} data-testid="easy-ai-panel" className="easy-ai-panel">
        <div className="easy-ai-head">
          <span className="easy-group-title">Ask your AI</span>
          <button
            type="button"
            className="easy-btn"
            onClick={closeAiPanel}
          >
            Close
          </button>
        </div>

        <label className="easy-ai-field">
          <span className="easy-ai-label">Describe the stage you want</span>
          <textarea
            ref={aiWishRef}
            rows={2}
            maxLength={500}
            data-testid="easy-ai-wish"
            aria-label="Describe the stage you want"
            placeholder="dark techno stage with lots of lasers"
            value={aiWish}
            className="easy-ai-textarea"
            onChange={(e) => {
              setAiWish(e.target.value);
              setAiApproved(false);
            }}
          />
        </label>

        {hasDesktopAi && aiTools === null && (
          <div className="easy-ai-note">Checking installed AI tools…</div>
        )}

        {hasDesktopAi && aiTools !== null && aiTools.length === 0 && (
          <div className="easy-ai-note">No AI tool found on this computer</div>
        )}

        {hasDesktopAi && aiTools !== null && aiTools.length > 0 && selectedTool && (
          <div className="easy-ai-desktop">
            <div className="easy-ai-tools" role="radiogroup" aria-label="Installed AI tools">
              {aiTools.map((tool) => (
                <label key={tool.id} className="easy-ai-radio">
                  <input
                    type="radio"
                    name="easy-ai-tool"
                    data-testid={`easy-ai-tool-${tool.id}`}
                    checked={selectedTool.id === tool.id}
                    onChange={() => {
                      setAiToolId(tool.id);
                      setAiApproved(false);
                    }}
                  />
                  <span>{tool.label}</span>
                </label>
              ))}
            </div>

            {!aiApproved ? (
              <button
                type="button"
                data-testid="easy-ai-run"
                className="easy-btn easy-btn--primary"
                disabled={aiRunning}
                onClick={() => setAiApproved(true)}
              >
                {`Ask ${selectedTool.label}`}
              </button>
            ) : (
              <div className="easy-ai-approval">
                <p className="easy-ai-note">
                  {`This sends your wish and this stage's picks, no files, to ${selectedTool.label} on this computer. It uses your own account.`}
                </p>
                <button
                  type="button"
                  data-testid="easy-ai-approve"
                  className="easy-btn easy-btn--primary"
                  disabled={aiRunning}
                  onClick={() => { void handleRunDesktopAi(); }}
                >
                  {aiRunning ? 'Asking…' : 'Yes, ask it'}
                </button>
              </div>
            )}
          </div>
        )}

        {showWebPath && (
          <div className="easy-ai-web">
            <label className="easy-ai-field">
              <span className="easy-ai-label">1. Copy this prompt into any AI chat</span>
              <textarea
                ref={aiPromptRef}
                rows={3}
                readOnly
                value={aiPrompt}
                data-testid="easy-ai-prompt"
                aria-label="Prompt to copy into your AI chat"
                className="easy-ai-textarea easy-ai-textarea--mono"
                onFocus={(e) => e.currentTarget.select()}
              />
            </label>
            <button
              type="button"
              data-testid="easy-ai-copy"
              className="easy-btn"
              onClick={() => { void handleCopyAiPrompt(aiPrompt); }}
            >
              Copy prompt
            </button>

            <label className="easy-ai-field">
              <span className="easy-ai-label">2. Paste the AI&apos;s JSON answer</span>
              <textarea
                rows={3}
                value={aiPaste}
                data-testid="easy-ai-paste"
                aria-label="Paste the AI answer here"
                placeholder='{"v":1,"room":"club",...}'
                className="easy-ai-textarea easy-ai-textarea--mono"
                onChange={(e) => setAiPaste(e.target.value)}
              />
            </label>
            <button
              type="button"
              data-testid="easy-ai-apply"
              className="easy-btn easy-btn--primary"
              onClick={handleApplyAiPaste}
            >
              Apply
            </button>
            {pendingAiConfirm && (
              <div
                ref={aiConfirmRef}
                data-testid="easy-ai-confirm"
                role="alertdialog"
                aria-label="Confirm AI piece changes"
                className="easy-confirm-box"
              >
                <p>This removes {pendingAiConfirm.removed} {pendingAiConfirm.removed === 1 ? 'piece' : 'pieces'}. Change it?</p>
                <div className="easy-confirm-actions">
                  <button
                    type="button"
                    data-testid="easy-ai-confirm-yes"
                    className="easy-btn easy-btn--primary"
                    onClick={() => {
                      const pending = pendingAiConfirm;
                      const live = recipeFromRig(rigRef.current, lookRef.current);
                      if (!live || !sameEasyRecipe(live, pending.base)) {
                        setPendingAiConfirm(null);
                        setStatus('Your stage changed. Ask again.');
                        return;
                      }
                      applyAiRecipe(pending.next, true);
                    }}
                  >
                    Yes
                  </button>
                  <button
                    type="button"
                    data-testid="easy-ai-confirm-no"
                    className="easy-btn"
                    onClick={() => setPendingAiConfirm(null)}
                  >
                    No
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {includeOwnStatus && status && (
          <div
            role="status"
            aria-live="polite"
            data-testid="easy-build-status"
            className="easy-status-line"
          >
            {status}
          </div>
        )}
      </div>
    );
  };

  // A resize can put the removal tray under a stationary pointer during a drag.
  const watchDragLayout = () => {
    const sheet = sheetRef.current;
    const width = window.innerWidth;
    const height = window.innerHeight;
    const bounds = sheet ? phoneBuildStageBounds(sheet) : null;
    return () => {
      if (sheet !== sheetRef.current) return true;
      if (!bounds || !sheet) return false;
      if (width !== window.innerWidth || height !== window.innerHeight) return true;
      const current = phoneBuildStageBounds(sheet);
      return (['left', 'right', 'top', 'bottom'] as const).some(edge =>
        Math.abs(bounds[edge] - current[edge]) > 0.5);
    };
  };

  // Existing slot and piece buttons only open controls. A tray click can edit the rig.
  const watchStationaryPress = (
    { currentTarget: button, clientX: x, clientY: y }: React.PointerEvent<HTMLButtonElement>,
    checkSelection = false,
  ) => {
    const sheet = sheetRef.current;
    const revision = pieceContextRef.current.revision;
    const selection = pieceSelectionRef.current;
    let moved = false;
    return {
      move(event: PointerEvent) {
        if (event.clientX !== x || event.clientY !== y) moved = true;
      },
      canClick(event: PointerEvent) {
        return !moved && event.clientX === x && event.clientY === y && sheet !== null && sheetRef.current === sheet
          && pieceContextRef.current.revision === revision && (!checkSelection || pieceSelectionRef.current === selection)
          && button.isConnected && !button.disabled
          && button.contains(document.elementFromPoint(x, y));
      },
    };
  };

  const isPointInsideWindow = (clientX: number, clientY: number): boolean =>
    clientX >= 0 && clientX <= window.innerWidth && clientY >= 0 && clientY <= window.innerHeight;

  const isPointInOpenStage = (clientX: number, clientY: number): boolean => {
    if (!isPointInsideWindow(clientX, clientY)) return false;
    const vh = window.innerHeight;
    if (phone) {
      const { left, right, top, bottom } = phoneBuildStageBounds(sheetRef.current);
      return clientX >= left && clientX <= right && clientY >= top && clientY < bottom;
    }
    const topEdge = sectionRef.current?.getBoundingClientRect().top ?? 64;
    if (clientY < topEdge) return false;
    const leftEdge = trayRef.current?.getBoundingClientRect().right ?? 132;
    const rightEdge = stagePanelRef.current?.getBoundingClientRect().left ?? window.innerWidth - 260;
    const bottomEdge = bottomBarRef.current?.getBoundingClientRect().top ?? vh - 56;
    return clientX >= leftEdge && clientX <= rightEdge && clientY <= bottomEdge;
  };

  const isPointOverTray = (clientX: number, clientY: number): boolean => {
    if (!isPointInsideWindow(clientX, clientY)) return false;
    if (phone) {
      const sheetTop = sheetRef.current?.getBoundingClientRect().top ?? window.innerHeight;
      return clientY >= sheetTop;
    }
    const r = trayRef.current?.getBoundingClientRect();
    return r ? clientX < r.right && clientY >= r.top && clientY <= r.bottom : clientX < 132;
  };

  const resolveDragTarget = (curRecipe: EasyRecipe, letter: string, clientX: number, clientY: number): EasySlotRef | null => {
    if (!isPointInOpenStage(clientX, clientY)) return null;
    const allowed = easySlotsFor(curRecipe, letter);
    const matching = projectedRef.current.filter((cand) => allowed.some((a) => sameSlotRef(a, cand.ref)));
    return nearestSlot(matching, clientX, clientY, 48);
  };

  const clearDragUi = () => {
    dragCleanupRef.current?.();
    dragCleanupRef.current = null;
    const session = dragSessionRef.current;
    if (session) {
      try {
        if (session.capturedEl.hasPointerCapture(session.pointerId)) {
          session.capturedEl.releasePointerCapture(session.pointerId);
        }
      } catch {
        // Ignore synthetic pointer release issues.
      }
    }
    dragSessionRef.current = null;
    setDragGhost(null);
    setSnapTarget(null);
    setSnapTwin(null);
  };

  const beginPointerDrag = (
    e: React.PointerEvent<HTMLButtonElement>,
    source: 'tray' | 'slot',
    letter: string,
    fromRef?: EasySlotRef,
  ) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (!letter) return;
    e.stopPropagation();
    setAudienceHint(null);
    clearDragUi();
    draggedRef.current = false;
    setSlotMenu(null);
    const layoutChanged = watchDragLayout();
    const stationaryPress = source === 'slot' ? watchStationaryPress(e) : null;
    const capturedEl = e.currentTarget;
    try {
      capturedEl.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic events without an active pointer ID.
    }
    dragSessionRef.current = {
      source,
      letter,
      fromRef,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      active: false,
      target: null,
      capturedEl,
    };

    const onWindowMove = (ev: PointerEvent) => {
      const session = dragSessionRef.current;
      const curRecipe = recipeRef.current;
      if (!session || session.pointerId !== ev.pointerId || !curRecipe) return;
      if (!session.active) {
        stationaryPress?.move(ev);
        if (Math.hypot(ev.clientX - session.startX, ev.clientY - session.startY) <= 6) return;
        session.active = true;
        draggedRef.current = true;
      }
      const target = resolveDragTarget(curRecipe, session.letter, ev.clientX, ev.clientY);
      session.target = target;
      setDragGhost({ letter: session.letter, x: ev.clientX, y: ev.clientY });
      setSnapTarget(target);
      if (target && session.source === 'tray' && mirrorRef.current) {
        const twin = mirrorSlot(curRecipe, target);
        setSnapTwin(sameSlotRef(twin, target) ? null : twin);
      } else {
        setSnapTwin(null);
      }
    };

    const onWindowUp = (ev: PointerEvent) => {
      const session = dragSessionRef.current;
      if (!session || session.pointerId !== ev.pointerId) return;
      if (layoutChanged()) {
        const allowClick = !session.active && stationaryPress?.canClick(ev);
        if (session.active) setStatus('Screen changed. Drag again.');
        clearDragUi();
        draggedRef.current = false;
        if (!allowClick) suppressCanceledDragClick(ev.pointerId);
        return;
      }
      const curRecipe = recipeRef.current;
      const curMirror = mirrorRef.current;
      if (!session.active || !curRecipe) {
        clearDragUi();
        return;
      }
      draggedRef.current = true;
      window.setTimeout(() => {
        draggedRef.current = false;
      }, 0);

      const target = resolveDragTarget(curRecipe, session.letter, ev.clientX, ev.clientY);
      clearDragUi();

      if (session.source === 'tray') {
        if (target) {
          const next = placePart(curRecipe, target, session.letter, curMirror);
          const popped = curMirror ? [target, mirrorSlot(curRecipe, target)] : [target];
          applyRecipe(next, undefined, popped);
        } else {
          setStatus('Drop it on a glowing ring');
        }
        return;
      }

      if (session.fromRef) {
        if (target) {
          if (sameSlotRef(session.fromRef, target)) return;
          const next = movePart(curRecipe, session.fromRef, target);
          applyRecipe(next, undefined, [target]);
        } else if (isPointOverTray(ev.clientX, ev.clientY)) {
          const next = removePart(curRecipe, session.fromRef, false);
          if (applyRecipe(next)) {
            setStatus('Removed');
          }
        } else if (isPointInsideWindow(ev.clientX, ev.clientY)) {
          setStatus('Put back. Drop it on the parts tray to remove it.');
        }
      }
    };

    const onWindowCancel = (ev: PointerEvent) => {
      const session = dragSessionRef.current;
      if (!session || session.pointerId !== ev.pointerId) return;
      if (session.active) {
        draggedRef.current = true;
        window.setTimeout(() => {
          draggedRef.current = false;
        }, 0);
      }
      clearDragUi();
    };

    window.addEventListener('pointermove', onWindowMove);
    window.addEventListener('pointerup', onWindowUp);
    window.addEventListener('pointercancel', onWindowCancel);
    dragCleanupRef.current = () => {
      window.removeEventListener('pointermove', onWindowMove);
      window.removeEventListener('pointerup', onWindowUp);
      window.removeEventListener('pointercancel', onWindowCancel);
    };
  };

  const renderSongInput = () => onUseMySong ? (
    <input
      ref={songInputRef}
      type="file"
      hidden
      accept="audio/*"
      data-testid="easy-use-song-input"
      aria-label="Choose a song"
      onChange={(e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (file) onUseMySong(file);
      }}
    />
  ) : null;

  const renderSongStatus = () => songStatus && songStatus.state !== 'none' ? (
    <span data-testid="easy-song-status" role="status" aria-live="polite" className="easy-song-status">
      {songStatusText(songStatus)}
    </span>
  ) : null;

  const renderPicker = (overExisting: boolean) => {
    const q = mySearch.trim().toLowerCase();
    const visibleMyStages = q
      ? myStages.filter((s) => s.name.toLowerCase().includes(q) || s.recipe.room.toLowerCase().includes(q))
      : myStages;
    const allKits: ReadonlyArray<{ id: string; title: string; desc: string; recipe: EasyRecipe }> = [
      ...KIT_CARDS.map((k) => ({ ...k, recipe: EASY_KITS[k.id] })),
      ...EASY_MORE_KITS,
    ];
    return (
      <div className="easy-build-kits-wrap">
        <div className="easy-build-kits">
          <div className="easy-kits-head">
            <h2>{showLayouts ? 'Stage layouts' : 'Pick a starting stage'}</h2>
            {overExisting ? (
              <button
                type="button"
                data-testid="easy-kits-back"
                className="easy-btn"
                onClick={() => { setShowLayouts(false); setPickerOpen(false); }}
              >
                Back
              </button>
            ) : (
              <button
                type="button"
                data-testid="easy-build-close"
                className="easy-btn"
                onClick={onClose}
              >
                Done
              </button>
            )}
          </div>
          {showLayouts ? (
            <ErrorBoundary
              key={layoutBoundaryKey}
              label="Stage layouts"
              fallback={(
                <div className="easy-ai-panel" role="alert">
                  <p className="easy-status-line">The layouts didn&apos;t load. Check your connection.</p>
                  <div className="easy-my-row">
                    <button
                      type="button"
                      className="easy-btn easy-btn--primary"
                      data-testid="layout-retry"
                      onClick={() => setLayoutBoundaryKey((k) => k + 1)}
                    >
                      Try again
                    </button>
                    <button
                      type="button"
                      className="easy-btn"
                      onClick={() => setShowLayouts(false)}
                    >
                      Back to starters
                    </button>
                  </div>
                </div>
              )}
            >
              <LayoutGallery
                onPick={handlePickKit}
                onBack={() => setShowLayouts(false)}
                phone={phone}
                position={layoutPosition}
                onPosition={setLayoutPosition}
              />
            </ErrorBoundary>
          ) : (
            <>
              <button
                type="button"
                className="easy-btn easy-btn--primary"
                style={{ minHeight: 42, flexShrink: 0 }}
                data-testid="browse-layouts"
                onClick={browseLayouts}
              >
                Browse 120 stage layouts
              </button>
          {(myStages.length > 0 || myError) && (
            <div data-testid="easy-my-stages" className="easy-my-stages">
              <div className="easy-my-head">
                <p className="easy-group-title">My stages</p>
                <span className="easy-my-note">Saved in this browser only</span>
              </div>
              {myError && (
                <p role="status" className="easy-status-line" data-testid="easy-my-error">
                  {myError}
                </p>
              )}
              {myStages.length > 6 && (
                <input
                  type="search"
                  data-testid="easy-my-search"
                  className="easy-name-input"
                  aria-label="Search My stages"
                  placeholder="Search name or room"
                  value={mySearch}
                  onChange={(e) => setMySearch(e.target.value)}
                />
              )}
              <div className="easy-my-grid">
                {visibleMyStages.map((s) => {
                  const totals = easyTotals(s.recipe);
                  const pieceCount = s.recipe.pieces?.length ?? 0;
                  return (
                    <div key={s.id} className="easy-my-card">
                      {myPictures[s.id] && !brokenMyPictures.has(s.id) && (
                        <img
                          className="easy-my-picture"
                          src={myPictures[s.id]}
                          alt=""
                          width={256}
                          height={144}
                          onError={() => setBrokenMyPictures((prev) => {
                            if (prev.has(s.id)) return prev;
                            const next = new Set(prev);
                            next.add(s.id);
                            return next;
                          })}
                        />
                      )}
                      {renamingMyId === s.id ? (
                        <form
                          className="easy-my-rename"
                          onSubmit={(e) => {
                            e.preventDefault();
                            const res = renameMyStage(safeLocalStorage(), s.id, renameDraft);
                            applyMyResult(res);
                            setRenamingMyId(null);
                          }}
                        >
                          <input
                            type="text"
                            data-testid={`easy-my-rename-input-${s.id}`}
                            className="easy-name-input"
                            value={renameDraft}
                            maxLength={40}
                            onChange={(e) => setRenameDraft(e.target.value)}
                          />
                          <button type="submit" className="easy-btn easy-btn--primary">Save</button>
                        </form>
                      ) : (
                        <strong>{s.name}</strong>
                      )}
                      <span className="easy-my-meta">
                        {s.recipe.room} · {totals.lights} lights · {pieceCount} {pieceCount === 1 ? 'piece' : 'pieces'}
                      </span>
                      {confirmRemoveMyId === s.id ? (
                        <div className="easy-my-actions">
                          <span>Remove?</span>
                          <button
                            type="button"
                            data-testid={`easy-my-remove-yes-${s.id}`}
                            className="easy-btn easy-btn--danger"
                            onClick={() => {
                              const storage = safeLocalStorage();
                              const res = removeMyStage(storage, s.id);
                              applyMyResult(res);
                              if (res.ok) {
                                removeStagePicture(storage, s.id);
                                cleanStagePictures(storage, res.stages.map((x) => x.id));
                                setMyPictures((prev) => {
                                  if (!(s.id in prev)) return prev;
                                  const next = { ...prev };
                                  delete next[s.id];
                                  return next;
                                });
                              }
                              setConfirmRemoveMyId(null);
                            }}
                          >
                            Yes
                          </button>
                          <button type="button" className="easy-btn" onClick={() => setConfirmRemoveMyId(null)}>No</button>
                        </div>
                      ) : (
                        <div className="easy-my-actions">
                          <button
                            type="button"
                            data-testid={`easy-my-open-${s.id}`}
                            className="easy-btn easy-btn--primary"
                            onClick={() => handlePickKit(s.recipe)}
                          >
                            Open
                          </button>
                          <button
                            type="button"
                            data-testid={`easy-my-star-${s.id}`}
                            aria-pressed={s.starred}
                            className="easy-btn"
                            onClick={() => applyMyResult(starMyStage(safeLocalStorage(), s.id))}
                          >
                            {s.starred ? '★' : '☆'}
                          </button>
                          <button
                            type="button"
                            data-testid={`easy-my-rename-${s.id}`}
                            className="easy-btn"
                            onClick={() => {
                              setRenamingMyId(s.id);
                              setRenameDraft(s.name);
                            }}
                          >
                            Rename
                          </button>
                          <button
                            type="button"
                            data-testid={`easy-my-remove-${s.id}`}
                            className="easy-btn"
                            onClick={() => setConfirmRemoveMyId(s.id)}
                          >
                            Remove
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
          <div className="easy-kits-grid">
            {allKits.map((kit) => {
              const friendly = easyPhoneReady(kit.recipe);
              return (
                <button
                  key={kit.id}
                  type="button"
                  data-testid={`easy-kit-${kit.id}`}
                  className="easy-kit-card"
                  onClick={() => handlePickKit(kit.recipe)}
                >
                  <img
                    className="easy-kit-picture"
                    src={`${import.meta.env.BASE_URL}kits/${kit.id}.webp`}
                    alt=""
                    width={480}
                    height={270}
                    decoding="async"
                    onError={(e) => { e.currentTarget.style.display = 'none'; }}
                  />
                  <strong>{kit.title}</strong>
                  <span>{kit.desc}</span>
                  {phone && (
                    <span
                      data-testid={`easy-kit-badge-${kit.id}`}
                      data-friendly={String(friendly)}
                      className="easy-phone-badge"
                    >
                      {friendly ? 'Runs well on phones' : 'Best on a computer'}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          {!overExisting && onUseMySong && (
            <div className="easy-kits-song">
              <button
                type="button"
                data-testid="easy-use-song"
                className="easy-btn"
                onClick={() => songInputRef.current?.click()}
              >
                Use my song
              </button>
              {renderSongStatus()}
            </div>
          )}
          {!overExisting && (
            <>
              <div className="easy-kits-foot">
                <button
                  type="button"
                  data-testid="easy-ai"
                  className="easy-btn"
                  aria-expanded={aiOpen}
                  onClick={handleToggleAi}
                >
                  Ask your AI
                </button>
                {!phone && (
                <button
                  type="button"
                  data-testid="easy-build-pro-designer"
                  className="easy-btn"
                  onClick={onOpenProDesigner}
                >
                  Stage designer
                </button>
                )}
              </div>
              {renderAiSection(true)}
            </>
          )}
            </>
          )}
        </div>
      </div>
    );
  };

  if (!recipe || pickerOpen) {
    return (
      <section
        ref={sectionRef}
        role="region"
        aria-label="Easy Build"
        data-testid="easy-build-panel"
        className={`easy-build-root${phone ? ' easy-build-root--phone' : ''}`}
      >
        {renderSongInput()}
        {!recipe && coach && onCoachDone && (
          <EasyCoach
            hasRecipe={false}
            songState={songStatus?.state ?? 'none'}
            playing={playing}
            phone={phone}
            onDone={onCoachDone}
          />
        )}
        {renderPicker(Boolean(recipe))}
      </section>
    );
  }

  const limits = EASY_ROOM_LIMITS[recipe.room];
  const maxHeight = maxSliderHeightForRoom(recipe.room);
  const totals = easyTotals(recipe);
  const totalsText = `${totals.lights} lights · ${totals.lasers} lasers · ${totals.floor} floor effects · ${totals.size} size`;
  const phoneFriendly = easyPhoneReady(recipe);
  const phoneBadgeText = phoneFriendly ? 'Runs well on phones' : 'Best on a computer';
  const showPhoneCrowdHint = phone && !phoneFriendly && recipe.crowd > 0 && easyPhoneReady({ ...recipe, crowd: 0 });
  const showHazeHint = recipeNeedsHaze(recipe) && look.atmo.hazeLevel < 0.3;

  const handleAddPart = (letter: string) => {
    if (draggedRef.current) {
      draggedRef.current = false;
      return;
    }
    setSlotMenu(null);
    const slots = nextFreeSlots(recipe, letter, mirror);
    if (!slots) {
      setStatus('No free slot for that part');
      return;
    }
    let next = recipe;
    for (const ref of slots) {
      next = placePart(next, ref, letter, false);
    }
    applyRecipe(next, undefined, slots);
  };

  const handleRemovePart = (letter: string) => {
    setSlotMenu(null);
    const next = removeOutermostPart(recipe, letter, mirror);
    if (next !== recipe) {
      applyRecipe(next);
    }
  };

  const handleSlotClick = (ref: EasySlotRef, letter: string, sx: number, sy: number) => {
    if (draggedRef.current) {
      draggedRef.current = false;
      return;
    }
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
    const clampedX = Math.max(12, Math.min(vw - 164, sx + 14));
    const clampedY = Math.max(68, Math.min(vh - 200, sy - 12));
    setSlotMenu((prev) =>
      prev && sameSlotRef(prev.ref, ref) ? null : { ref, letter, x: clampedX, y: clampedY },
    );
  };

  const suppressCanceledDragClick = (pointerId: number) => {
    canceledPieceClickRef.current?.();
    const cleanup = () => {
      window.removeEventListener('click', onClick, true);
      window.removeEventListener('pointerdown', onNewPress, true);
      window.removeEventListener('pointercancel', onNewPress, true);
      canceledPieceClickRef.current = null;
    };
    const onNewPress = (ev: PointerEvent) => {
      if (ev.pointerId === pointerId) cleanup();
    };
    const onClick = (ev: MouseEvent) => {
      if (!(ev instanceof PointerEvent) || ev.pointerId !== pointerId || ev.detail === 0) return;
      ev.preventDefault();
      ev.stopPropagation();
      cleanup();
    };
    canceledPieceClickRef.current = cleanup;
    window.addEventListener('click', onClick, true);
    window.addEventListener('pointerdown', onNewPress, true);
    window.addEventListener('pointercancel', onNewPress, true);
  };

  const projectPieceDrag = (clientX: number, clientY: number, planeY: number, startHint: PieceDragViewHint) => {
    const proj = projectPointRef.current;
    const pose = getStageCameraPoseRef.current?.();
    const inStage = phone ? isPointInOpenStage(clientX, clientY) : isPointInsideWindow(clientX, clientY);
    if (!proj || !pose || !inStage) return { hit: null, viewHint: '' };
    if (!eyeAbovePiecePlane(pose.position[1], planeY)) return { hit: null, viewHint: pieceDragCameraHint };
    if (startHint) return { hit: null, viewHint: startHint };
    let viewHint: PieceDragViewHint = '';
    const hit = screenToPlane(proj, pose, clientX, clientY, planeY, () => { viewHint = pieceDragShallowHint; });
    return { hit, viewHint };
  };

  const beginPieceDrag = (
    e: React.PointerEvent<HTMLButtonElement>,
    source: 'tray' | 'handle',
    kindOrTuple: EasyPieceKind | EasyPieceTuple,
  ) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const curProj = projectPointRef.current;
    const curPose = getStageCameraPoseRef.current?.() ?? null;
    const curRecipe = recipeRef.current;
    if (!curProj || !curPose || !curRecipe) return;
    e.stopPropagation();
    setAudienceHint(null);
    pieceDragCleanupRef.current?.();
    pieceDraggedRef.current = false;

    const layoutChanged = watchDragLayout();
    const stationaryPress = source === 'handle' ? watchStationaryPress(e, true) : null;
    const startRevision = pieceContextRef.current.revision;
    const isCurrent = () => pieceContextRef.current.revision === startRevision;
    const pointerId = e.pointerId;
    const startX = e.clientX;
    const startY = e.clientY;
    const capturedEl = e.currentTarget;
    try {
      capturedEl.setPointerCapture(pointerId);
    } catch {
      // Ignore synthetic events.
    }

    const space0 = easyPieceSpace(curRecipe);
    const pieces0 = curRecipe.pieces ?? [];
    const allPlatforms0 = [...space0.base, ...piecePlatforms(pieces0, space0)];
    let planeY = space0.stageHeight;
    let startHint: PieceDragViewHint = eyeAbovePiecePlane(curPose.position[1], planeY) ? '' : pieceDragCameraHint;
    let offsetX = 0;
    let offsetZ = 0;
    if (source === 'handle') {
      const tuple = kindOrTuple as EasyPieceTuple;
      const spec = EASY_PIECE_KINDS.find((k) => k.kind === tuple[1]);
      planeY =
        spec?.category === 'deck'
          ? space0.stageHeight + tuple[6] / 100
          : stageSurfaceHeight({ platforms: allPlatforms0 } as RigConfig, tuple[2] / 100, tuple[3] / 100);
      startHint = eyeAbovePiecePlane(curPose.position[1], planeY) ? '' : pieceDragCameraHint;
      const hit0 = !startHint && screenToPlane(curProj, curPose, startX, startY, planeY, () => { startHint = pieceDragShallowHint; });
      if (hit0) {
        offsetX = tuple[2] / 100 - hit0.x;
        offsetZ = tuple[3] / 100 - hit0.z;
      }
    }

    let active = false;

    const computePreview = (clientX: number, clientY: number) => {
      const r = recipeRef.current;
      const point = isCurrent() && r ? projectPieceDrag(clientX, clientY, planeY, startHint) : null;
      const hit = point?.hit;
      if (!r || !hit) {
        setPieceDragPreview(null);
        return { proposal: null, viewHint: point?.viewHint ?? '' };
      }
      const space = easyPieceSpace(r);
      const curPieces = r.pieces ?? [];
      const rawX = hit.x + offsetX;
      const rawZ = hit.z + offsetZ;
      const original = source === 'handle' ? kindOrTuple as EasyPieceTuple : null;
      const candidate: EasyPieceTuple = original
        ? [original[0], original[1], Math.round(rawX * 100), Math.round(rawZ * 100), original[4], original[5], original[6]]
        : newPiece(curPieces, kindOrTuple as EasyPieceKind, rawX, rawZ, space);
      const snapped = snapPiece(candidate, curPieces, space, snapRef.current);
      const edited = proposePiecePlacement(curPieces, space, original
        ? { type: 'edit', primaryId: original[0], candidate: snapped, mirror: mirrorRef.current }
        : { type: 'add', primaryId: snapped[0], changed: [snapped] });
      const x = snapped[2] / 100;
      const z = snapped[3] / 100;
      const anchorY = EASY_PIECE_KINDS.find((k) => k.kind === snapped[1])?.category === 'deck'
        ? space.stageHeight + snapped[6] / 100
        : stageSurfaceHeight({
            platforms: [...space.base, ...piecePlatforms(edited.ok ? edited.pieces : curPieces, space)],
          } as RigConfig, x, z);
      setPieceDragPreview({
        tuples: edited.ok ? edited.changed : [snapped],
        valid: edited.ok,
        readout: edited.ok ? formatPieceOffset(x, z) : PIECE_PLACEMENT_REASON[edited.code],
        anchor: [x, anchorY, z],
      });
      return { proposal: edited, viewHint: '' };
    };

    const finish = (suppressClick = false) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('keydown', onKeyDown, true);
      pieceDragCleanupRef.current = null;
      if (suppressClick) {
        pieceDraggedRef.current = false;
        suppressCanceledDragClick(pointerId);
      }
      try {
        if (capturedEl.hasPointerCapture(pointerId)) capturedEl.releasePointerCapture(pointerId);
      } catch {
        // Ignore synthetic release.
      }
      setPieceDragPreview(null);
    };

    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      if (!active) {
        stationaryPress?.move(ev);
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) <= 6) return;
        active = true;
        pieceDraggedRef.current = true;
        setStatus('');
      }
      computePreview(ev.clientX, ev.clientY);
    };

    const onUp = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      if (layoutChanged()) {
        const allowClick = !active && stationaryPress?.canClick(ev);
        if (active) setStatus('Screen changed. Drag again.');
        finish(!allowClick);
        return;
      }
      if (!active) {
        finish();
        return;
      }
      pieceDraggedRef.current = true;
      window.setTimeout(() => {
        pieceDraggedRef.current = false;
      }, 0);
      const r = recipeRef.current;
      if (!r || !isCurrent()) {
        finish();
        return;
      }
      if (isPointOverTray(ev.clientX, ev.clientY)) {
        finish();
        if (source === 'tray') return;
        const tuple = kindOrTuple as EasyPieceTuple;
        const removed = removePieceMirrored(r.pieces ?? [], tuple[0], easyPieceSpace(r), mirrorRef.current);
        if (!removed) {
          setStatus('Something stands on it. Move that first.');
        } else {
          const nextRecipe: EasyRecipe = removed.length
            ? { ...r, v: 2, pieces: removed }
            : { ...r, pieces: undefined };
          if (applyRecipe(nextRecipe)) {
            setSelectedPiece(null);
            setStatus('Removed.');
          }
        }
        return;
      }
      const { proposal, viewHint } = computePreview(ev.clientX, ev.clientY);
      finish();
      if (proposal?.ok) {
        if (applyRecipe({ ...r, v: 2, pieces: proposal.pieces })) {
          setSelectedPiece(source === 'tray' ? proposal.changed[0][0] : (kindOrTuple as EasyPieceTuple)[0]);
          setStatus(source === 'tray' ? 'Added. Drag it on the stage to move it.' : '');
        }
      } else if (isPointInsideWindow(ev.clientX, ev.clientY)) {
        setStatus(viewHint || (proposal ? PIECE_PLACEMENT_REASON[proposal.code] : 'Aim at the stage'));
      }
    };

    const onCancel = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      if (active) {
        pieceDraggedRef.current = true;
        window.setTimeout(() => {
          pieceDraggedRef.current = false;
        }, 0);
      }
      finish();
    };

    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        finish(true);
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('keydown', onKeyDown, true);
    pieceDragCleanupRef.current = finish;
  };

  const beginEdgeDrag = (
    e: React.PointerEvent<HTMLButtonElement>,
    tuple: EasyPieceTuple,
    edge: PieceEdgeSide,
  ) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const curPose = getStageCameraPoseRef.current?.() ?? null;
    const curRecipe = recipeRef.current;
    if (!projectPointRef.current || !curPose || !curRecipe) return;
    e.stopPropagation();
    setAudienceHint(null);
    pieceDragCleanupRef.current?.();
    pieceDraggedRef.current = false;
    const layoutChanged = watchDragLayout();
    const startRevision = pieceContextRef.current.revision;
    const isCurrent = () => pieceContextRef.current.revision === startRevision;
    const pointerId = e.pointerId;
    const capturedEl = e.currentTarget;
    try {
      capturedEl.setPointerCapture(pointerId);
    } catch {
      // Ignore synthetic events.
    }

    const space0 = easyPieceSpace(curRecipe);
    const planeY = space0.stageHeight + tuple[6] / 100;
    const startHint = eyeAbovePiecePlane(curPose.position[1], planeY) ? '' : pieceDragCameraHint;
    const origLeft = tuple[2] - tuple[4] / 2;
    const origRight = tuple[2] + tuple[4] / 2;
    const origBack = tuple[3] - tuple[5] / 2;
    const origFront = tuple[3] + tuple[5] / 2;

    let moved = false;

    const fmtSize = (cm: number) => {
      const m = cm / 100;
      return m % 1 === 0 ? String(m) : m.toFixed(1);
    };

    const computePreview = (clientX: number, clientY: number) => {
      const r = recipeRef.current;
      const point = isCurrent() && r ? projectPieceDrag(clientX, clientY, planeY, startHint) : null;
      const hit = point?.hit;
      if (!r || !hit) {
        setPieceDragPreview(null);
        return { proposal: null, viewHint: point?.viewHint ?? '' };
      }
      const space = easyPieceSpace(r);
      const curPieces = r.pieces ?? [];
      let nextW = tuple[4];
      let nextD = tuple[5];
      let nextX = tuple[2];
      let nextZ = tuple[3];
      if (edge === 'right') {
        nextW = Math.max(100, Math.min(800, Math.round((hit.x * 100 - origLeft) / 50) * 50));
        nextX = Math.round(origLeft + nextW / 2);
      } else if (edge === 'left') {
        nextW = Math.max(100, Math.min(800, Math.round((origRight - hit.x * 100) / 50) * 50));
        nextX = Math.round(origRight - nextW / 2);
      } else if (edge === 'front') {
        nextD = Math.max(100, Math.min(800, Math.round((hit.z * 100 - origBack) / 50) * 50));
        nextZ = Math.round(origBack + nextD / 2);
      } else {
        nextD = Math.max(100, Math.min(800, Math.round((origFront - hit.z * 100) / 50) * 50));
        nextZ = Math.round(origFront - nextD / 2);
      }
      const nextTuple: EasyPieceTuple = [tuple[0], tuple[1], nextX, nextZ, nextW, nextD, tuple[6]];
      const edited = proposePiecePlacement(curPieces, space, {
        type: 'edit', primaryId: tuple[0], candidate: nextTuple, mirror: mirrorRef.current,
      });
      setPieceDragPreview({
        tuples: edited.ok ? edited.changed : [nextTuple],
        valid: edited.ok,
        readout: edited.ok ? `${fmtSize(nextW)} × ${fmtSize(nextD)} m` : PIECE_PLACEMENT_REASON[edited.code],
        anchor: [nextX / 100, planeY, nextZ / 100],
      });
      return { proposal: edited, viewHint: '' };
    };

    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      if (!moved) setStatus('');
      moved = true;
      computePreview(ev.clientX, ev.clientY);
    };

    const finish = (suppressClick = false) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('keydown', onKeyDown, true);
      pieceDragCleanupRef.current = null;
      if (suppressClick) suppressCanceledDragClick(pointerId);
      try {
        if (capturedEl.hasPointerCapture(pointerId)) capturedEl.releasePointerCapture(pointerId);
      } catch {
        // Ignore synthetic release.
      }
      setPieceDragPreview(null);
    };

    const onUp = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      if (layoutChanged()) {
        if (moved) setStatus('Screen changed. Drag again.');
        finish(true);
        return;
      }
      const r = recipeRef.current;
      if (!moved || !r || !isCurrent()) {
        finish();
        return;
      }
      const { proposal, viewHint } = computePreview(ev.clientX, ev.clientY);
      finish();
      if (proposal?.ok) {
        if (applyRecipe({ ...r, v: 2, pieces: proposal.pieces })) setStatus('');
      } else if (isPointInsideWindow(ev.clientX, ev.clientY)) {
        setStatus(viewHint || (proposal ? PIECE_PLACEMENT_REASON[proposal.code] : 'Aim at the stage'));
      }
    };

    const onCancel = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      finish();
    };

    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        finish();
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('keydown', onKeyDown, true);
    pieceDragCleanupRef.current = finish;
  };

  const renderModeSwitch = () => (
    <div role="group" aria-label="What to add" className="easy-mode-switch" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
      <button
        type="button"
        data-testid="easy-mode-lights"
        aria-pressed={trayMode === 'lights'}
        className="easy-mode-btn"
        onClick={() => setTrayMode('lights')}
      >
        Lights
      </button>
      <button
        type="button"
        data-testid="easy-mode-pieces"
        aria-pressed={trayMode === 'pieces'}
        className="easy-mode-btn"
        onClick={() => {
          setSlotMenu(null);
          setTrayMode('pieces');
        }}
      >
        Pieces
      </button>
      <button type="button" data-testid="easy-layouts" style={{ padding: 0 }} className="easy-mode-btn" onClick={browseLayouts}>
        Layouts
      </button>
    </div>
  );

  const renderPartsContent = () => (
    <>
      {trayMode === 'pieces' ? (
        <div className="easy-mirror-snap-row">
          <button
            type="button"
            data-testid="easy-mirror"
            aria-pressed={mirror}
            className="easy-mirror-btn"
            onClick={() => setMirror((v) => !v)}
          >
            <span>Mirror</span>
            <span>{mirror ? 'On' : 'Off'}</span>
          </button>
          <button
            type="button"
            data-testid="easy-snap"
            aria-pressed={snap}
            className="easy-mirror-btn"
            onClick={() => setSnap((v) => !v)}
          >
            <span>Snap</span>
            <span>{snap ? 'On' : 'Off'}</span>
          </button>
        </div>
      ) : (
        <>
          <button
            type="button"
            data-testid="easy-mirror"
            aria-pressed={mirror}
            className="easy-mirror-btn"
            onClick={() => setMirror((v) => !v)}
          >
            <span>Mirror</span>
            <span>{mirror ? 'On' : 'Off'}</span>
          </button>
          <button
            type="button"
            data-testid="easy-light-stage"
            className="easy-mirror-btn"
            onClick={() => {
              const cur = recipeRef.current ?? recipe;
              if (!cur) return;
              const next = lightStage(cur, phone);
              if (sameEasyRecipe(cur, next)) {
                setStatus('Your stage already has its lights.');
                return;
              }
              if (applyRecipe(next)) {
                setStatus('Lights added. Undo takes them back.');
              }
            }}
          >
            Light my stage
          </button>
        </>
      )}

      {trayMode === 'pieces' ? (
        <EasyPiecesTray
          recipe={recipe}
          mirror={mirror}
          selectedId={selectedPiece}
          pieceRevision={pieceRevision}
          layoutKey={layoutKey}
          onSelect={setSelectedPiece}
          onApply={(next) => applyRecipe(next)}
          onApplyMirror={(id, pieces) => {
            const current = recipeRef.current;
            if (!current || pieceDragCleanupRef.current || pieceSelectionRef.current.id !== id
              || pieceContextRef.current.revision !== pieceRevision) return false;
            return applyRecipe({ ...current, v: 2, pieces });
          }}
          onStatus={setStatus}
          onPieceAddPointerDown={(e, kind) => beginPieceDrag(e, 'tray', kind)}
          wasPieceDragged={wasPieceDragged}
          phone={phone}
        />
      ) : (
        <>
          <div>
            <p className="easy-group-title">On the truss</p>
            <div className="easy-part-list">
              {EASY_HUNG_PARTS.map((part) => {
                const count = countLetter(recipe, part.letter);
                return (
                  <div key={part.letter} className="easy-part-row">
                    <button
                      type="button"
                      data-testid={`easy-part-${part.letter}`}
                      className="easy-part-btn"
                      onPointerDown={(e) => beginPointerDrag(e, 'tray', part.letter)}
                      onClick={() => handleAddPart(part.letter)}
                    >
                      <EquipmentThumbnail type={part.type} className="w-10 h-10" />
                      <span className="easy-part-meta">
                        <span>{part.label}</span>
                        <span className="easy-part-count">{count}</span>
                      </span>
                    </button>
                    <button
                      type="button"
                      data-testid={`easy-part-remove-${part.letter}`}
                      aria-label={`Remove ${part.label}`}
                      className="easy-part-remove"
                      disabled={count === 0}
                      onClick={() => handleRemovePart(part.letter)}
                    >
                      −
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          <div>
            <p className="easy-group-title">On the floor</p>
            <div className="easy-part-list">
              {EASY_FLOOR_PARTS.map((part) => {
                const count = countLetter(recipe, part.letter);
                return (
                  <div key={part.letter} className="easy-part-row">
                    <button
                      type="button"
                      data-testid={`easy-part-${part.letter}`}
                      className="easy-part-btn"
                      onPointerDown={(e) => beginPointerDrag(e, 'tray', part.letter)}
                      onClick={() => handleAddPart(part.letter)}
                    >
                      <EquipmentThumbnail type={part.type} className="w-10 h-10" />
                      <span className="easy-part-meta">
                        <span>{part.label}</span>
                        <span className="easy-part-count">{count}</span>
                      </span>
                    </button>
                    <button
                      type="button"
                      data-testid={`easy-part-remove-${part.letter}`}
                      aria-label={`Remove ${part.label}`}
                      className="easy-part-remove"
                      disabled={count === 0}
                      onClick={() => handleRemovePart(part.letter)}
                    >
                      −
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}

      {(!phone || !isPieceDragViewHint(status)) && <div
        role="status"
        aria-live="polite"
        data-testid="easy-build-status"
        className="easy-status-line"
      >
        {status}
      </div>}
    </>
  );

  const renderStageCardsAndSliders = () => (
    <>
      <div>
        <p className="easy-group-title">Room</p>
        <div role="radiogroup" aria-label="Room" className="easy-card-grid">
          {ROOM_CARDS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="radio"
              aria-checked={recipe.room === item.id}
              data-testid={`easy-room-${item.id}`}
              className="easy-pic-card"
              onClick={() => applyStageGuard({ ...recipe, room: item.id })}
            >
              <RoomIcon id={item.id} />
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      </div>

      <div>
        <p className="easy-group-title">Truss shape</p>
        <div role="radiogroup" aria-label="Truss shape" className="easy-card-grid easy-card-grid--3">
          {TRUSS_CARDS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="radio"
              aria-checked={recipe.truss === item.id}
              data-testid={`easy-truss-${item.id}`}
              className="easy-pic-card"
              onClick={() => {
                const lost = trussChangeLoss(recipe, item.id);
                if (lost > 0) {
                  setPendingTruss({ id: item.id, lost });
                } else {
                  applyRecipe(changeTruss(recipe, item.id));
                }
              }}
            >
              <TrussIcon id={item.id} />
              <span>{item.label}</span>
            </button>
          ))}
        </div>
        {pendingTruss && (
          <div data-testid="easy-confirm-change" role="alertdialog" aria-label="Confirm truss change" className="easy-confirm-box">
            <p>This removes {pendingTruss.lost} parts. Change it?</p>
            <div className="easy-confirm-actions">
              <button
                type="button"
                data-testid="easy-confirm-yes"
                className="easy-btn easy-btn--primary"
                onClick={() => {
                  const nextId = pendingTruss.id;
                  setPendingTruss(null);
                  applyRecipe(changeTruss(recipe, nextId));
                }}
              >
                Change it
              </button>
              <button
                type="button"
                data-testid="easy-confirm-no"
                className="easy-btn"
                onClick={() => setPendingTruss(null)}
              >
                Keep my parts
              </button>
            </div>
          </div>
        )}
      </div>

      <div>
        <p className="easy-group-title">Stage shape</p>
        <div role="radiogroup" aria-label="Stage shape" className="easy-card-grid easy-card-grid--3">
          {STAGE_CARDS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="radio"
              aria-checked={recipe.stage === item.id}
              data-testid={`easy-stage-${item.id}`}
              className="easy-pic-card"
              onClick={() => applyStageGuard({ ...recipe, stage: item.id })}
            >
              <StageIcon id={item.id} />
              <span>{item.label}</span>
            </button>
          ))}
        </div>
        {(recipe.room === 'arena' || recipe.room === 'festival') && (
          <button
            type="button"
            data-testid="easy-sides"
            aria-pressed={Boolean(recipe.sides)}
            className="easy-btn"
            style={{ marginTop: 8, width: '100%' }}
            onClick={() => applyRecipe(
              recipe.sides
                ? { ...recipe, sides: undefined, v: recipe.pieces?.length ? 2 : 1 }
                : { ...recipe, v: 2, sides: true },
            )}
          >
            Side screens
          </button>
        )}
      </div>

      <label className="easy-slider-row">
        <span className="easy-slider-label">
          <span>Truss height</span>
          <span>{sliderDraft?.field === 'heightM' ? sliderDraft.value : recipe.heightM} m</span>
        </span>
        <input
          type="range"
          data-testid="easy-height"
          aria-label="Truss height"
          min={limits.minHeight}
          max={maxHeight}
          step={0.5}
          value={sliderDraft?.field === 'heightM' ? sliderDraft.value : recipe.heightM}
          onPointerDown={() => startGuardedSliderPull('heightM')}
          onPointerUp={endGuardedSliderPull}
          onPointerCancel={endGuardedSliderPull}
          onBlur={endGuardedSliderPull}
          onChange={(e) => changeGuardedSlider('heightM', Number(e.target.value))}
        />
        {sliderDraft?.field === 'heightM' && sliderDraft.lost > 0 && (
          <span data-testid="easy-heightM-warn" className="easy-slider-warn">
            {sliderDraft.lost} pieces won&apos;t fit
          </span>
        )}
      </label>

      <label className="easy-slider-row">
        <span className="easy-slider-label">
          <span>Stage width</span>
          <span>{sliderDraft?.field === 'widthM' ? sliderDraft.value : recipe.widthM} m</span>
        </span>
        <input
          type="range"
          data-testid="easy-width"
          aria-label="Stage width"
          min={limits.minWidth}
          max={limits.maxWidth}
          step={1}
          value={sliderDraft?.field === 'widthM' ? sliderDraft.value : recipe.widthM}
          onPointerDown={() => startGuardedSliderPull('widthM')}
          onPointerUp={endGuardedSliderPull}
          onPointerCancel={endGuardedSliderPull}
          onBlur={endGuardedSliderPull}
          onChange={(e) => changeGuardedSlider('widthM', Number(e.target.value))}
        />
        {sliderDraft?.field === 'widthM' && sliderDraft.lost > 0 && (
          <span data-testid="easy-widthM-warn" className="easy-slider-warn">
            {sliderDraft.lost} pieces won&apos;t fit
          </span>
        )}
      </label>

      {pendingPiecesConfirm && (
        <div
          data-testid="easy-pieces-confirm"
          role="alertdialog"
          aria-label="Confirm piece removal"
          className="easy-confirm-box"
        >
          <p>This removes {pendingPiecesConfirm.lost} pieces. Change it?</p>
          <div className="easy-confirm-actions">
            <button
              type="button"
              data-testid="easy-pieces-yes"
              className="easy-btn easy-btn--primary"
              onClick={() => {
                const pending = pendingPiecesConfirm;
                setPendingPiecesConfirm(null);
                setSliderDraft(null);
                applyRecipe(pending.next, pending.gesture);
              }}
            >
              Change it
            </button>
            <button
              type="button"
              data-testid="easy-pieces-no"
              className="easy-btn"
              onClick={() => {
                setPendingPiecesConfirm(null);
                setSliderDraft(null);
              }}
            >
              Keep my pieces
            </button>
          </div>
        </div>
      )}

      <label className="easy-slider-row">
        <span className="easy-slider-label">
          <span>Truss rows</span>
          <span>{recipe.rows.length}</span>
        </span>
        <input
          type="range"
          data-testid="easy-rows"
          aria-label="Truss rows"
          min={1}
          max={3}
          step={1}
          disabled={recipe.truss === 'ring'}
          value={recipe.rows.length}
          onPointerDown={startSliderGesture}
          onPointerUp={endSliderGesture}
          onPointerCancel={endSliderGesture}
          onBlur={endSliderGesture}
          onChange={(e) =>
            applyRecipe(setRowCount(recipe, Number(e.target.value)), sliderGestureRef.current)
          }
        />
      </label>

      <label className="easy-slider-row">
        <span className="easy-slider-label">
          <span>Crowd</span>
          <span>{Math.round(recipe.crowd * 100)}%</span>
        </span>
        <input
          type="range"
          data-testid="easy-crowd"
          aria-label="Crowd"
          min={0}
          max={1}
          step={0.05}
          value={recipe.crowd}
          onPointerDown={startSliderGesture}
          onPointerUp={endSliderGesture}
          onPointerCancel={endSliderGesture}
          onBlur={endSliderGesture}
          aria-describedby={showPhoneCrowdHint ? 'easy-phone-crowd-hint' : undefined}
          onChange={(e) =>
            applyRecipe({ ...recipe, crowd: Number(e.target.value) }, sliderGestureRef.current)
          }
        />
        {showPhoneCrowdHint && (
          <small id="easy-phone-crowd-hint">Set Crowd to 0% for smoother phone playback.</small>
        )}
      </label>

      <div>
        <p className="easy-group-title">Space evenly</p>
        <div className="easy-space-list">
          {recipe.rows.map((_, rowIdx) => (
            <button
              key={rowIdx}
              type="button"
              data-testid={`easy-space-row-${rowIdx}`}
              className="easy-btn"
              onClick={() => applyRecipe(spaceEvenly(recipe, { kind: 'row', row: rowIdx }))}
            >
              {recipe.rows.length > 1 ? `Truss ${rowIdx + 1}` : 'Truss'}
            </button>
          ))}
          <button
            type="button"
            data-testid="easy-space-floor"
            className="easy-btn"
            onClick={() => applyRecipe(spaceEvenly(recipe, { kind: 'floor' }))}
          >
            Floor
          </button>
        </div>
      </div>

      <label className="easy-name-field">
        <span className="easy-group-title">Name on the big screen</span>
        <input
          type="text"
          data-testid="easy-name"
          aria-label="Name on the big screen"
          maxLength={40}
          placeholder="YOUR NAME // WORLD TOUR"
          value={nameDraft}
          className="easy-name-input"
          onChange={(e) => setNameDraft(e.target.value)}
          onBlur={(e) => commitName(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault();
              commitName(e.currentTarget.value);
            }
          }}
        />
      </label>
    </>
  );

  const renderMoodAndHaze = () => (
    <>
      <div>
        <p className="easy-group-title">Mood colours</p>
        <div className="easy-mood-grid">
          {COLOR_PALETTES.map((palette, idx) => (
            <button
              key={palette.name}
              type="button"
              data-testid={`easy-mood-${idx}`}
              aria-pressed={recipe.mood === idx}
              className="easy-mood-chip"
              onClick={() => onPatchState(easyLookPatch({ mood: idx }))}
            >
              <span
                className="easy-mood-swatch"
                style={{
                  background: `linear-gradient(105deg, ${palette.primary} 55%, ${palette.accent} 55%)`,
                }}
              />
              <span className="easy-mood-name">{palette.name}</span>
            </button>
          ))}
        </div>
      </div>

      {(onApplyLook || onChangeOptics || onToggleEffect) && (() => {
        const goboSlot = look.concertOptics?.gobo.slot ?? 0;
        const patternMatch = EASY_PATTERNS.find((p) => p.slot === goboSlot);
        const patternsLabel = goboSlot === 0
          ? 'Light patterns'
          : patternMatch
            ? `Light patterns: ${patternMatch.name}`
            : 'Light patterns: another one';
        const hasMovingLights = recipe.rows.some((row) => row.includes('b'));
        const activeKinds = effects?.locked ? [] : (effects?.kinds ?? []);
        const effectsCount = (look.concertOptics?.confetti.enabled ? 1 : 0) + activeKinds.length;
        const effectsLabel = effectsCount > 0 ? `Effects: ${effectsCount} on` : 'Effects';
        const showEffectsBtn = Boolean(onToggleEffect || onChangeOptics);
        return (
          <>
            <div className="easy-my-row">
              {onApplyLook && (
                <button
                  type="button"
                  data-testid="easy-looks"
                  className="easy-btn"
                  style={{ minHeight: 40 }}
                  aria-expanded={looksOpen}
                  onClick={() => {
                    setPatternsOpen(false);
                    setEffectsOpen(false);
                    setLooksOpen((v) => !v);
                  }}
                >
                  Looks
                </button>
              )}
              {onChangeOptics && (
                <button
                  type="button"
                  data-testid="easy-patterns"
                  className="easy-btn"
                  style={{ minHeight: 40 }}
                  aria-expanded={patternsOpen}
                  onClick={() => {
                    setLooksOpen(false);
                    setEffectsOpen(false);
                    setPatternsOpen((v) => !v);
                  }}
                >
                  {patternsLabel}
                </button>
              )}
              {showEffectsBtn && (
                <button
                  type="button"
                  data-testid="easy-effects"
                  className="easy-btn"
                  style={{ minHeight: 40 }}
                  aria-expanded={effectsOpen}
                  onClick={() => {
                    setLooksOpen(false);
                    setPatternsOpen(false);
                    setEffectsOpen((v) => !v);
                  }}
                >
                  {effectsLabel}
                </button>
              )}
            </div>
            {looksOpen && onApplyLook && (
              <div ref={looksPanelRef}>
                <EasyLooksPanel
                  look={look}
                  onApplyLook={onApplyLook}
                  onStatus={setStatus}
                  onClose={() => setLooksOpen(false)}
                />
              </div>
            )}
            {patternsOpen && onChangeOptics && (
              <EasyPatternsPanel
                panelRef={patternsPanelRef}
                look={look}
                hasMovingLights={hasMovingLights}
                onChangeOptics={onChangeOptics}
                onSelectCamera={selectBuildCamera}
                onAddMovingLights={() => handleAddPart('b')}
                onClose={() => setPatternsOpen(false)}
              />
            )}
            {effectsOpen && showEffectsBtn && (
              <EasyEffectsPanel
                panelRef={effectsPanelRef}
                venue={recipe.room}
                look={look}
                kinds={effects?.kinds ?? []}
                locked={Boolean(effects?.locked)}
                onChangeOptics={onChangeOptics}
                onToggleEffect={onToggleEffect}
                onClose={() => setEffectsOpen(false)}
              />
            )}
          </>
        );
      })()}

      <label className="easy-slider-row">
        <span className="easy-slider-label">
          <span>Haze</span>
          <span>{Math.round(recipe.haze * 100)}%</span>
        </span>
        <input
          type="range"
          data-testid="easy-haze"
          aria-label="Haze"
          min={0}
          max={1}
          step={0.05}
          value={recipe.haze}
          onChange={(e) => onPatchAtmo({ hazeLevel: Number(e.target.value) })}
        />
      </label>

      {showHazeHint && (
        <button
          type="button"
          data-testid="easy-haze-hint"
          className="easy-btn easy-btn--hint"
          onClick={() => onPatchAtmo({ hazeLevel: 0.55 })}
        >
          Beams need haze: add some
        </button>
      )}
      {songStatus?.state === 'found' && readSongMap && onReplaceSongParts && (
        <>
          <div className="easy-my-row">
            <button
              type="button"
              data-testid="easy-cue-list"
              className="easy-btn"
              style={{ minHeight: 40 }}
              aria-expanded={cueListOpen}
              onClick={() => setCueListOpen((v) => !v)}
            >
              Add a cue list
            </button>
          </div>
          {cueListOpen && (
            <React.Suspense fallback={null}>
              <EasyCueListPanel
                fromCues={Boolean(songStatus.fromCues)}
                readSongMap={readSongMap}
                onReplaceSongParts={onReplaceSongParts}
                onClose={() => setCueListOpen(false)}
              />
            </React.Suspense>
          )}
        </>
      )}
      <div className="easy-my-row">
        <button
          type="button"
          data-testid="easy-keep"
          className="easy-btn"
          onClick={handleKeepMyStage}
        >
          Keep in My stages
        </button>
        <button
          type="button"
          data-testid="easy-start-over"
          className="easy-btn"
          onClick={() => setPickerOpen(true)}
        >
          Starting stages
        </button>
      </div>
    </>
  );

  const clearPieceDragViewHint = () => setStatus(current => isPieceDragViewHint(current) ? '' : current);

  const selectBuildCamera = (camera: CameraPreset) => {
    setAudienceHint(null);
    clearPieceDragViewHint();
    onSelectCamera(camera);
  };

  const viewFromAudience = (checkedFoh?: AudienceCameraPose) => {
    const previousPose = getStageCameraPoseRef.current?.();
    if (checkedFoh && (!audienceHint?.pose || !sameAudiencePose(previousPose, audienceHint.pose))) {
      setAudienceHint(null);
      return;
    }
    const context = getAudienceViewContext?.(rig);
    if (!context || !onFrameStage) return;
    const views = checkAudienceViews(context);
    if (!views) return;
    const { seats, populated } = views;
    const front = seats['stage-front'], floor = seats.floor, foh = seats.foh;
    if (checkedFoh && (!foh || !sameAudiencePose(foh.pose, checkedFoh))) {
      setAudienceHint({ message: 'That front-of-house spot changed. Check the audience view again.' });
      return;
    }
    const id = checkedFoh ? 'foh' : front?.clear ? 'stage-front' : floor?.clear ? 'floor' : 'foh';
    const seat = seats[id];
    if (!seat) {
      const message = front || floor
        ? 'The stage or scenery blocks the closer views. Front of house is unavailable.'
        : 'No usable audience spot is available for this layout.';
      setAudienceHint({ message });
      return;
    }
    if (!onFrameStage(seat.pose.position, seat.pose.target, true)) return;
    clearPieceDragViewHint();
    const message = id === 'foh'
      ? checkedFoh ? (seat.clear ? 'Front of house.' : 'The stage or scenery crosses the front-of-house view.')
        : seat.clear ? 'The closer views are blocked or unavailable. Viewing from front of house.'
          : 'The closer views are blocked or unavailable. The stage or scenery also crosses the front-of-house view.'
      : id === 'stage-front' ? 'Stage front.'
        : populated ? 'Audience floor. People may block the view.' : 'Audience floor.';
    setAudienceHint({
      message, pose: getStageCameraPoseRef.current?.(),
      foh: id === 'floor' && populated ? foh?.pose : undefined,
    });
  };

  const renderAudienceHint = () => (
    <div className={audienceHint ? 'easy-audience-hint' : 'easy-audience-hint easy-audience-hint--empty'} ref={audienceHintRef}>
      <span role="status" data-testid={audienceHint ? 'easy-audience-hint' : undefined}>{audienceHint?.message}</span>
      {audienceHint?.foh && (
        <button type="button" className="easy-btn" data-testid="easy-audience-foh" onClick={(event) => {
          if (event.currentTarget === document.activeElement) audienceButtonRef.current?.focus({ preventScroll: true });
          viewFromAudience(audienceHint.foh);
        }}>
          Try front of house
        </button>
      )}
    </div>
  );

  const renderViewButtons = () => (
    <div className="easy-bottom-group">
      <button
        type="button"
        data-testid="easy-view-front"
        className="easy-btn"
        onClick={() => selectBuildCamera('foh')}
      >
        Front
      </button>
      <button
        type="button"
        data-testid="easy-view-angle"
        className="easy-btn"
        onClick={() => selectBuildCamera('wide_arena')}
      >
        Angle
      </button>
      <button
        type="button"
        data-testid="easy-view-top"
        className="easy-btn"
        onClick={() => selectBuildCamera('overhead')}
      >
        Top
      </button>
      <button
        type="button"
        data-testid="easy-view-audience"
        className="easy-btn"
        ref={audienceButtonRef}
        disabled={!audienceEnabled}
        onClick={() => viewFromAudience()}
      >
        Audience
      </button>
    </div>
  );

  const renderOverlays = () => (
    <>
      {trayMode === 'pieces' && projectPoint && (
        <EasyPieceLayer
          recipe={recipe}
          space={easyPieceSpace(recipe)}
          selectedId={selectedPiece}
          snap={snap}
          mirror={mirror}
          projectPoint={projectPoint}
          getStageCameraPose={getStageCameraPose}
          onFrameStage={onFrameStage && ((p, t) => { setAudienceHint(null); onFrameStage(p, t); })}
          dragPreview={pieceDragPreview}
          phone={phone}
          onSelect={setSelectedPiece}
          onApply={(next) => applyRecipe(next)}
          onStatus={setStatus}
          onHandlePointerDown={(e, tuple) => beginPieceDrag(e, 'handle', tuple)}
          onEdgePointerDown={(e, tuple, edge) => beginEdgeDrag(e, tuple, edge)}
          onHandleClick={(id) => {
            if (pieceDraggedRef.current) return;
            setSelectedPiece(id);
          }}
        />
      )}

      {trayMode === 'lights' && (
        <EasySlotLayer
          recipe={recipe}
          projectPoint={projectPoint}
          getStageCameraPose={getStageCameraPose}
          projectedRef={projectedRef}
          snapTarget={snapTarget}
          snapTwin={snapTwin}
          popKeys={popKeys}
          onSlotPointerDown={(e, ref, letter) => {
            if (letter) beginPointerDrag(e, 'slot', letter, ref);
            else draggedRef.current = false;
          }}
          onSlotClick={handleSlotClick}
        />
      )}

      {dragGhost && (
        <div
          data-testid="easy-drag-ghost"
          className="easy-drag-ghost"
          style={{
            transform: `translate(${(dragGhost.x - 24).toFixed(1)}px, ${(dragGhost.y - 24).toFixed(1)}px)`,
          }}
        >
          <EquipmentThumbnail type={typeForLetter(dragGhost.letter)} className="w-12 h-12" />
        </div>
      )}

      {trayMode === 'lights' && slotMenu && (
        <div
          ref={menuRef}
          data-testid="easy-slot-menu"
          className="easy-slot-menu"
          style={{ left: `${slotMenu.x}px`, top: `${slotMenu.y}px` }}
        >
          {slotMenu.letter ? (
            <>
              <button
                type="button"
                data-testid="easy-slot-remove"
                className="easy-slot-menu-btn"
                onClick={() => {
                  const next = removePart(recipe, slotMenu.ref, mirror);
                  setSlotMenu(null);
                  applyRecipe(next);
                }}
              >
                Remove
              </button>
              <button
                type="button"
                data-testid="easy-slot-mirror"
                className="easy-slot-menu-btn"
                onClick={() => {
                  const twin = mirrorSlot(recipe, slotMenu.ref);
                  const next = placePart(recipe, twin, slotMenu.letter, false);
                  setSlotMenu(null);
                  applyRecipe(next, undefined, [twin]);
                }}
              >
                Mirror it
              </button>
            </>
          ) : (
            (slotMenu.ref.kind === 'floor' ? EASY_FLOOR_PARTS : EASY_HUNG_PARTS).map((part) => (
              <button
                key={part.letter}
                type="button"
                data-testid={`easy-slot-add-${part.letter}`}
                className="easy-slot-menu-btn"
                onClick={() => {
                  const next = placePart(recipe, slotMenu.ref, part.letter, mirror);
                  const popped = mirror ? [slotMenu.ref, mirrorSlot(recipe, slotMenu.ref)] : [slotMenu.ref];
                  setSlotMenu(null);
                  applyRecipe(next, undefined, popped);
                }}
              >
                <EquipmentThumbnail type={part.type} className="w-5 h-5" />
                <span>{part.label}</span>
              </button>
            ))
          )}
        </div>
      )}
    </>
  );

  const renderLightsDriverChip = () => autoLights ? (
    <span data-testid="easy-lights-driver" data-auto="true" className="easy-lights-driver">
      Lights follow the music
    </span>
  ) : (
    <button
      type="button"
      data-testid="easy-lights-driver"
      data-auto="false"
      className="easy-lights-driver"
      onClick={onResumeAutoLights}
    >
      Manual lights · Resume
    </button>
  );

  if (phone) {
    const showDragHint = phoneTab === 'parts' && isPieceDragViewHint(status);
    return (
      <>
        {renderSongInput()}
        {renderOverlays()}
        <section
          ref={sectionRef}
          role="region"
          aria-label="Easy Build"
          data-testid="easy-build-panel"
          className="easy-build-root easy-build-root--phone"
        >
          <div ref={sheetRef} data-testid="easy-build-sheet" className="easy-build-sheet">
            <div className="easy-sheet-top">
              <div className="easy-sheet-summary">
                <div className="easy-sheet-details">
                  <span data-testid="easy-totals" className="easy-totals-text">
                    {totalsText}
                  </span>
                  {renderSongStatus()}
                  <span
                    role="status"
                    data-testid={showDragHint ? 'easy-build-status' : undefined}
                    className={showDragHint ? 'easy-status-line' : 'easy-audience-hint--empty'}
                  >
                    {showDragHint ? status : ''}
                  </span>
                </div>
                <span
                  data-testid="easy-phone-badge"
                  data-friendly={String(phoneFriendly)}
                  className="easy-phone-badge"
                >
                  {phoneBadgeText}
                </span>
              </div>
              <div className="easy-sheet-controls">
                {renderLightsDriverChip()}
                <div className="easy-sheet-actions">
                  <button
                    type="button"
                    data-testid="easy-undo"
                    aria-label="Undo"
                    className="easy-btn"
                    disabled={!onUndo}
                    onClick={onUndo}
                  >
                    Undo
                  </button>
                  <button
                    type="button"
                    data-testid="easy-redo"
                    aria-label="Redo"
                    className="easy-btn"
                    disabled={!onRedo}
                    onClick={onRedo}
                  >
                    Redo
                  </button>
                  <button
                    type="button"
                    data-testid="easy-ai"
                    className="easy-btn"
                    aria-expanded={aiOpen}
                    onClick={handleToggleAi}
                  >
                    Ask your AI
                  </button>
                  <button
                    type="button"
                    data-testid="easy-share"
                    className="easy-btn"
                    aria-expanded={shareOpen}
                    onClick={handleToggleShare}
                  >
                    Share
                  </button>
                  {onMakeClip && (
                    <button
                      type="button"
                      data-testid="easy-make-clip"
                      className="easy-btn"
                      onClick={onMakeClip}
                    >
                      Make a phone clip
                    </button>
                  )}
                  {onUseMySong && (
                    <button
                      type="button"
                      data-testid="easy-use-song"
                      className="easy-btn"
                      onClick={() => songInputRef.current?.click()}
                    >
                      Use my song
                    </button>
                  )}
                  <button
                    type="button"
                    data-testid="easy-build-play"
                    className="easy-btn easy-btn--primary"
                    onClick={onPlay}
                  >
                    Play it
                  </button>
                </div>
                <button
                  type="button"
                  data-testid="easy-build-close"
                  className="easy-btn"
                  onClick={onClose}
                >
                  Done
                </button>
              </div>
            </div>

            {coach && onCoachDone && (
              <EasyCoach
                hasRecipe={Boolean(recipe)}
                songState={songStatus?.state ?? 'none'}
                playing={playing}
                phone
                onDone={onCoachDone}
              />
            )}
            <div className="easy-sheet-lower">
              <div className="easy-sheet-content">
                <div className="easy-sheet-navigation">
                  <div role="tablist" aria-label="Easy Build tabs" className="easy-sheet-tabs">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={phoneTab === 'parts'}
                      data-testid="easy-tab-parts"
                      className="easy-sheet-tab"
                      onClick={() => setPhoneTab('parts')}
                    >
                      Parts
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={phoneTab === 'stage'}
                      data-testid="easy-tab-stage"
                      className="easy-sheet-tab"
                      onClick={() => setPhoneTab('stage')}
                    >
                      Stage
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={phoneTab === 'mood'}
                      data-testid="easy-tab-mood"
                      className="easy-sheet-tab"
                      onClick={() => setPhoneTab('mood')}
                    >
                      Mood
                    </button>
                  </div>
                  {phoneTab === 'parts' && renderModeSwitch()}
                </div>
                <div className="easy-sheet-body">
                  {songStatus && songStatus.state !== 'none' && (
                    <p className="easy-song-status easy-song-status--full" aria-hidden="true">
                      {songStatusText(songStatus)}
                    </p>
                  )}
                  {shareFallbackUrl && (
                    <input
                      ref={shareInputRef}
                      type="text"
                      readOnly
                      value={shareFallbackUrl}
                      data-testid="easy-share-url"
                      aria-label="Share link"
                      className="easy-share-input"
                      onFocus={(e) => e.currentTarget.select()}
                    />
                  )}
                  {phoneTab !== 'parts' && status && (
                    <div
                      role="status"
                      aria-live="polite"
                      data-testid="easy-build-status"
                      className="easy-status-line"
                    >
                      {status}
                    </div>
                  )}
                  {phoneTab === 'parts' && renderPartsContent()}
                  {phoneTab === 'stage' && (
                    <>
                      {renderSharePanel()}
                      {renderAiSection(false)}
                      {renderStageCardsAndSliders()}
                      {renderViewButtons()}
                      {renderAudienceHint()}
                      {!phone && (
                      <button
                        type="button"
                        data-testid="easy-build-pro-designer"
                        className="easy-btn"
                        onClick={onOpenProDesigner}
                      >
                        Stage designer
                      </button>
                      )}
                    </>
                  )}
                  {phoneTab === 'mood' && renderMoodAndHaze()}
                </div>
              </div>
            </div>
          </div>
        </section>
      </>
    );
  }

  return (
    <>
      {renderSongInput()}
      {renderOverlays()}
      <section
        ref={sectionRef}
        role="region"
        aria-label="Easy Build"
        data-testid="easy-build-panel"
        className="easy-build-root"
      >
        <div className="easy-build-left">
          {renderModeSwitch()}
          <div ref={trayRef} className="easy-build-tray">{renderPartsContent()}</div>
          {coach && onCoachDone && (
            <EasyCoach
              hasRecipe
              songState={songStatus?.state ?? 'none'}
              playing={playing}
              onDone={onCoachDone}
            />
          )}
        </div>

        <div ref={stagePanelRef} className="easy-build-stage">
          {renderSharePanel()}
          {renderStageCardsAndSliders()}
          {renderMoodAndHaze()}
          {renderAiSection(false)}
        </div>

        <div ref={bottomBarRef} className="easy-build-bottom">
          <div className="easy-bottom-group">
            <button
              type="button"
              data-testid="easy-undo"
              className="easy-btn"
              disabled={!onUndo}
              onClick={onUndo}
            >
              Undo
            </button>
            <button
              type="button"
              data-testid="easy-redo"
              className="easy-btn"
              disabled={!onRedo}
              onClick={onRedo}
            >
              Redo
            </button>
            {renderViewButtons()}
          </div>

          <div className="easy-bottom-group easy-bottom-group--info">
            {renderAudienceHint()}
            {renderLightsDriverChip()}
            <span data-testid="easy-totals" className="easy-totals-text">
              {totalsText}
            </span>
            {renderSongStatus()}
            {phone && (
              <span
                data-testid="easy-phone-badge"
                data-friendly={String(phoneFriendly)}
                className="easy-phone-badge"
              >
                {phoneBadgeText}
              </span>
            )}
            {showHazeHint && (
              <button
                type="button"
                data-testid="easy-haze-hint"
                className="easy-btn easy-btn--hint"
                onClick={() => onPatchAtmo({ hazeLevel: 0.55 })}
              >
                Beams need haze: add some
              </button>
            )}
          </div>

          <div className="easy-bottom-group">
            {shareFallbackUrl && (
              <input
                ref={shareInputRef}
                type="text"
                readOnly
                value={shareFallbackUrl}
                data-testid="easy-share-url"
                aria-label="Share link"
                className="easy-share-input"
                onFocus={(e) => e.currentTarget.select()}
              />
            )}
            <button
              type="button"
              data-testid="easy-ai"
              className="easy-btn"
              aria-expanded={aiOpen}
              onClick={handleToggleAi}
            >
              Ask your AI
            </button>
            <button
              type="button"
              data-testid="easy-share"
              className="easy-btn"
              aria-expanded={shareOpen}
              onClick={handleToggleShare}
            >
              Share
            </button>
            {onUseMySong && (
              <button
                type="button"
                data-testid="easy-use-song"
                className="easy-btn"
                onClick={() => songInputRef.current?.click()}
              >
                Use my song
              </button>
            )}
            {onMakeClip && (
              <button
                type="button"
                data-testid="easy-make-clip"
                className="easy-btn"
                onClick={onMakeClip}
              >
                Make a phone clip
              </button>
            )}
            {!phone && (
            <button
              type="button"
              data-testid="easy-build-pro-designer"
              className="easy-btn"
              onClick={onOpenProDesigner}
            >
              Stage designer
            </button>
            )}
            <button
              type="button"
              data-testid="easy-build-play"
              className="easy-btn easy-btn--primary"
              onClick={onPlay}
            >
              Play it
            </button>
            <button
              type="button"
              data-testid="easy-build-close"
              className="easy-btn"
              onClick={onClose}
            >
              Done
            </button>
          </div>
        </div>
      </section>
    </>
  );
};
