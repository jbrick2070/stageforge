import * as THREE from 'three';
import { withExportRole } from '../engine/exportRole';
import {
  menuHitTest,
  offsetPoseForDesiredHead,
  snapYaw,
  viewpointHeadPose,
  type XrEyeMode,
  type XrMenuHit,
  type XrMenuRect,
  type XrPoint3,
  type XrShowPicture,
} from './audienceExperience';
import { pickPreservedViewpoint } from '../data/concertSetlist';
import { nextClearXrViewpoint, type XrShowViewpoint } from './xrShowChoreography';
import { createXrLivePicture } from './xrLivePicture';
import {
  createGazeDwellState,
  createXrHeldStickState,
  finishGazeDwell,
  createXrShowPadState,
  hitTestXrShowPointer,
  pulseXrShowHaptic,
  stepGazeDwell,
  stepXrHeldStick,
  stepXrShowPad,
  xrRayForward,
  xrRayUp,
  XR_SHOW_CONCERT_ACTS_ROW,
  XR_SHOW_CONTROL_ROWS,
  XR_SHOW_INTERMISSION_FADE_MS,
  XR_SHOW_INTERMISSION_WATCHDOG_MS,
  XR_SHOW_PAD_LEFT,
  XR_SHOW_PAD_MENU,
  XR_SHOW_PAD_PLAY,
  XR_SHOW_PAD_RIGHT,
  XR_SHOW_RETRY_CONTROL,
  XR_SHOW_SAFETY_LABEL,
  XR_SHOW_SNAP_FADE_MS,
  XR_SHOW_SPATIAL_HINT_LABEL,
  type XrShowControlId,
  type XrShowInputTier,
} from './xrShowInput';
import {
  buildQuickControls,
  buildStageBuildControls,
  isDeferredAudioControl,
  isDeferredConfirmControl,
  isDwellBlockedBuildControl,
  quickButtonLabel,
  XR_SHOW_BUILD_BOUNDS,
  XR_SHOW_CLOSED_OFFSET_Y_M,
  XR_SHOW_CLOSED_SETS,
  XR_SHOW_HINT_LABEL,
  XR_SHOW_HINT_RECT,
  XR_SHOW_HINT_SECONDS,
  XR_SHOW_LOOK_DOWN_OFF,
  XR_SHOW_LOOK_DOWN_ON,
  XR_SHOW_QUICK_PANEL,
  XR_SHOW_SPOT_HINT_LABEL,
  type XrShowNextId,
} from './xrShowMenuLayout';
import type { EasyPieceKind } from '../data/easyPieces';
import type { RigConfig } from '../types/show';
import type { XrAudienceObstacle } from './audienceExperience';
import { spotFromRay, type XrSpotResult } from './xrSpot';
import type { XrStageBuild, XrStageBuildStatus } from './xrStageBuild';

export interface XrShowHudStatus {
  sectionLabel: string;
  lookLabel: string;
  lookIndex: number;
  crowdDanceLabel: string;
  bar: number;
  totalBars: number;
  timeSeconds: number;
  sectionProgress: number;
  audioState: string;
  audioRetryNeeded: boolean;
  playing: boolean;
  muted: boolean;
  orientationFadeProgress: number;
  orientationFadeComplete: boolean;
  concertActive?: boolean;
  actNumber?: number;
  actCount?: number;
  actTitle?: string;
  venueLabel?: string;
  spatialAudioEnabled?: boolean;
  crowdBedEnabled?: boolean;
  spatialHintDismissed?: boolean;
  spatialAudioNotice?: string;
}

interface XrShowSceneConfig {
  viewpoints: readonly XrShowViewpoint[];
  eyeMode?: XrEyeMode;
  concertMode?: boolean;
  picture: XrShowPicture;
  /** A visitor's own stage: the quick menu offers the next look, not the next section. */
  ownStage?: boolean;
  /** Optional spot-teleport source for Easy Build stages (grip-and-point and MOVE). */
  spots?: () => { rig: RigConfig; obstacles: readonly XrAudienceObstacle[]; blocks?: (x: number, z: number) => boolean };
  /** True when the visitor can enter Build inside VR (Sprint 154). */
  canBuild?: boolean;
  actions: {
    getStatus: () => Readonly<XrShowHudStatus>;
    playPause: () => void;
    prevSection?: () => void;
    nextSection: () => void;
    seekBySeconds?: (deltaSeconds: number) => void;
    prevLook: () => void;
    nextLook: () => void;
    cycleCrowdDance: () => void;
    prevAct?: () => void;
    nextAct?: () => void;
    jumpToAct?: (index: number) => void;
    restart: () => void;
    mute: () => void;
    retryAudio: () => void;
    toggleSpatialAudio?: () => void;
    toggleCrowdBed?: () => void;
    dismissSpatialHint?: () => void;
    onBuildStart?: () => void;
    onBuildDone?: () => void;
    onBuildCancel?: () => void;
    onHeadPose?: (pos: XrPoint3, forward: XrPoint3, up: XrPoint3, timeSeconds: number) => void;
    requestExit: () => void;
    onOrientationStart?: () => void;
  };
}

interface XrShowButton extends XrMenuRect {
  id: XrShowControlId;
  label: string;
  font?: number;
  quick?: boolean;
}

type XrShowPage = 'closed' | 'quick' | 'full' | 'build';

const CANVAS_WIDTH = 1024;
const CANVAS_HEIGHT = 678;
const HUD_WIDTH_M = 1.23;
const HUD_HEIGHT_M = 0.8146;
const HUD_DISTANCE_M = 1.45;
const HUD_OFFSET_Y_M = -0.22;
// Beyond the stage camera's 0.18 m near plane, including the offset stereo eyes.
const COMFORT_PLANE_M = 0.32;
const RING_SEGMENTS = 64;

// The full menu's last row gets a BACK button in front of HIDE HUD and EXIT SHOW.
const lastRow = [{ id: 'menu:back', label: 'BACK' }, ...XR_SHOW_CONTROL_ROWS[5]] as const;

function buildControlButtons(concertMode: boolean): readonly XrShowButton[] {
  const rows = concertMode
    ? [...XR_SHOW_CONTROL_ROWS.slice(0, 5), XR_SHOW_CONCERT_ACTS_ROW, lastRow]
    : [...XR_SHOW_CONTROL_ROWS.slice(0, 5), lastRow];
  const startY = concertMode ? 150 : 168;
  const rowStep = concertMode ? 62 : 70;
  const rowHeight = concertMode ? 50 : 56;
  return rows.flatMap((row, rowIndex) => {
    const margin = 28;
    const gutter = row.length >= 7 ? 8 : 12;
    const width = (CANVAS_WIDTH - margin * 2 - gutter * (row.length - 1)) / row.length;
    return row.map((control, index) => ({
      ...control, x: margin + index * (width + gutter), y: startY + rowIndex * rowStep, width, height: rowHeight,
    }));
  });
}
const defaultControls: readonly XrShowButton[] = buildControlButtons(false);
const concertControls: readonly XrShowButton[] = buildControlButtons(true);
const retryControl: XrShowButton = { ...XR_SHOW_RETRY_CONTROL, x: 28, y: 598, width: 968, height: 56 };
const spatialHintEnableControl: XrShowButton = { id: 'spatial-audio', label: 'TURN ON', x: 656, y: 602, width: 170, height: 48 };
const spatialHintDismissControl: XrShowButton = { id: 'dismiss-spatial-hint', label: 'DISMISS', x: 838, y: 602, width: 150, height: 48 };
const crowdBedControl: XrShowButton = { id: 'crowd-bed', label: 'CROWD BED: OFF', x: 28, y: 598, width: 968, height: 56 };
const panelBounds = [{ id: 'hud-panel', x: 0, y: 0, width: CANVAS_WIDTH, height: CANVAS_HEIGHT }];
const quickBounds = [{ id: 'hud-panel', ...XR_SHOW_QUICK_PANEL }];
const LOOK_HINT_FONT = 'bold 30px sans-serif';
// The first-use hint is shown once per visit, not once per headset session.
let hintSpent = false;

function flatYaw(forward: XrPoint3, fallback: number): number {
  return Math.hypot(forward.x, forward.z) > 0.001 ? Math.atan2(-forward.x, -forward.z) : fallback;
}

export class WebXrShowScene {
  private readonly root = withExportRole(new THREE.Group(), 'preview');
  private readonly context: CanvasRenderingContext2D;
  private readonly texture: THREE.CanvasTexture;
  private readonly menu: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private readonly fade = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 2.4), new THREE.MeshBasicMaterial({
    color: 0x000000, transparent: true, depthTest: false, depthWrite: false, toneMapped: false,
  }));
  private readonly vignette = new THREE.Mesh(new THREE.RingGeometry(0.24, 1.2, 48), new THREE.MeshBasicMaterial({
    color: 0x000000, transparent: true, opacity: 0.68, depthTest: false, depthWrite: false, toneMapped: false,
  }));
  private readonly rayGeometry = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, -1)]);
  private readonly rayMaterial = new THREE.LineBasicMaterial({ color: 0x65d9ee, transparent: true, opacity: 0.55, depthWrite: false });
  private readonly ringGeometry = new THREE.RingGeometry(0.010, 0.013, RING_SEGMENTS);
  private readonly ringMaterial = new THREE.MeshBasicMaterial({
    color: 0xffffff, transparent: true, depthTest: false, depthWrite: false, toneMapped: false,
  });
  private readonly gazeRig = new THREE.Group();
  private readonly gazeArcGeometry = new THREE.RingGeometry(0.010, 0.013, RING_SEGMENTS, 1, Math.PI / 2);
  private readonly gazeArcMaterial = new THREE.MeshBasicMaterial({
    color: 0x63ecff, transparent: true, depthTest: false, depthWrite: false, toneMapped: false,
  });
  private readonly gazeRingMaterial = new THREE.MeshBasicMaterial({
    color: 0xffffff, depthTest: false, depthWrite: false, transparent: true, opacity: 0.5, toneMapped: false,
  });
  private readonly rayVisuals = Array.from({ length: 2 }, () => {
    const group = new THREE.Group();
    const ray = new THREE.Line(this.rayGeometry, this.rayMaterial);
    const reticle = new THREE.Mesh(this.ringGeometry, this.ringMaterial);
    reticle.renderOrder = 9_992;
    reticle.frustumCulled = false;
    group.add(ray, reticle);
    group.visible = false;
    this.root.add(group);
    return { group, ray, reticle };
  });
  private readonly spotRingGeometry = new THREE.RingGeometry(0.22, 0.30, 40);
  private readonly spotRingMaterial = new THREE.MeshBasicMaterial({
    color: 0x63ecff, transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
  });
  private readonly spotRing = new THREE.Mesh(this.spotRingGeometry, this.spotRingMaterial);
  private squeezeSource: XRInputSource | null = null;
  private spotPick = false;
  private spotCache: { rig: RigConfig; obstacles: readonly XrAudienceObstacle[]; blocks?: (x: number, z: number) => boolean } | null = null;
  private lastSpot: XrSpotResult | null = null;
  private readonly spotRayDirection = new THREE.Vector3();
  private readonly buildControls: readonly XrShowButton[] = buildStageBuildControls();
  private buildTool: XrStageBuild | null = null;
  private buildHoldSource: XRInputSource | null = null;
  private buildSelectSource: XRInputSource | null = null;
  private buildLookAwaySince = NaN;
  private viewerPoseValid = false;
  private buildDisabled = false;
  private readonly heldStick = createXrHeldStickState();
  private buildStickNeedsCenter = false;
  private buildStickHadAxes = false;
  // Guard handedness rather than the current inputSources index or object identity.
  private buildStickGuard = 0;
  private lastBuildHoverId: number | null = null;
  private lastActivateSource: XRInputSource | null = null;
  private buildHapticTimer = 0;
  private buildHapticSource: XRInputSource | null = null;
  private drawnBuildStatus: XrStageBuildStatus | null = null;
  private readonly inverseMenu = new THREE.Matrix4();
  private readonly menuRayOrigin = new THREE.Vector3();
  private readonly menuRayEnd = new THREE.Vector3();
  private readonly menuHitScratch: XrMenuHit = { id: '', pixelX: 0, pixelY: 0, distance: 0 };
  private get menuOpen() { return this.page !== 'closed' && !(this.page === 'build' && this.spotPick); }
  private readonly headOrigin = new THREE.Vector3();
  private readonly headDirection = new THREE.Vector3();
  private readonly headUp = new THREE.Vector3(0, 1, 0);
  private readonly overlayPosition = new THREE.Vector3();
  private readonly pointerDirection = new THREE.Vector3();
  private readonly dwell = createGazeDwellState();
  private selectDown = new WeakMap<
    XRInputSource,
    {
      id: XrShowControlId;
      page: 'closed' | 'quick' | 'full' | 'build';
      tool: XrStageBuild | null;
      confirm: boolean;
      selected: number | null;
      revision: number;
    } | null
  >();
  private lastActivateInvalid = false;
  private readonly allControls: readonly XrShowButton[];
  private viewpoints: readonly XrShowViewpoint[];
  private blockedButtons: ReadonlySet<string>;
  private openControls: readonly XrShowButton[];
  private openControlsWithRetry: readonly XrShowButton[];
  private openControlsWithSpatialHint: readonly XrShowButton[];
  private openControlsWithCrowdBed: readonly XrShowButton[];
  private referenceSpace: XRReferenceSpace;
  private currentViewpoint: XrShowViewpoint;
  private pendingViewpoint: XrShowViewpoint;
  private eyeMode: XrEyeMode;
  private yawOffset = 0;
  private page: XrShowPage = 'closed';
  private quickControls: readonly [readonly XrShowButton[], readonly XrShowButton[]];
  private readonly pad = createXrShowPadState();
  private readonly rayHover: (string | null)[] = [null, null];
  private lookDown = false;
  private hintStart = NaN;
  private closedSignature = -1;
  private tabYaw = 0;
  private visible = true;
  private dirty = true;
  private lastStatusDrawMs = -Infinity;
  private frameSerial = 0;
  private claimedFrame = -1;
  private lastGazeActivation = '';
  private lastGazeActivationMs = -Infinity;
  private orientationStarted = false;
  private orientationFadeComplete = false;
  private blink: 'out' | 'in' | null = null;
  private blinkStarted = NaN;
  private blinkDestination: string | null = null;
  private intermission: {
    phase: 'out' | 'hold' | 'in';
    startedAt: number;
    kicker: string;
    title: string;
    subtitle: string;
    onBlackout: (() => void) | null;
    readyToReveal: boolean;
  } | null = null;
  private inputEnabled = false;
  private inputTier: XrShowInputTier = 'gaze-dwell';
  private trackedPointerAiming = false;
  public readonly pacing: ReturnType<typeof createXrLivePicture>;

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    private readonly session: XRSession,
    private readonly baseReferenceSpace: XRReferenceSpace,
    private readonly config: XrShowSceneConfig,
  ) {
    this.pacing = createXrLivePicture(renderer, session, config.picture, () => this.inputEnabled);
    this.allControls = config.concertMode ? concertControls : defaultControls;
    this.viewpoints = config.viewpoints;
    const initial = pickPreservedViewpoint(config.viewpoints, 'foh');
    if (!initial) throw new Error('XR Show has no clear viewpoints.');
    this.currentViewpoint = this.pendingViewpoint = initial;
    this.eyeMode = config.eyeMode ?? 'standing';
    this.referenceSpace = baseReferenceSpace;
    this.blockedButtons = new Set(config.viewpoints.filter(view => view.blocked).map(view => `seat:${view.id}`));
    this.openControls = this.allControls.filter(button => !this.blockedButtons.has(button.id));
    this.openControlsWithRetry = [...this.openControls, retryControl];
    this.openControlsWithSpatialHint = [...this.openControls, spatialHintEnableControl, spatialHintDismissControl];
    this.openControlsWithCrowdBed = [...this.openControls, crowdBedControl];
    const next: XrShowNextId = config.concertMode ? 'next-act' : config.ownStage ? 'next-look' : 'next-section';
    const hasSpots = Boolean(config.spots);
    const canBuild = Boolean(config.canBuild);
    this.quickControls = [
      buildQuickControls(next, false, hasSpots, canBuild, false),
      buildQuickControls(next, true, hasSpots, canBuild, false),
    ];

    const canvas = document.createElement('canvas');
    canvas.width = CANVAS_WIDTH;
    canvas.height = CANVAS_HEIGHT;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('XR Show HUD is unavailable.');
    this.context = context;
    this.texture = new THREE.CanvasTexture(canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.generateMipmaps = false;
    this.texture.minFilter = THREE.LinearFilter;
    this.menu = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({
      map: this.texture, transparent: true, depthTest: false, depthWrite: false, toneMapped: false,
    }));
    this.menu.name = 'XR Show HUD';
    this.menu.scale.set(HUD_WIDTH_M, HUD_HEIGHT_M, 1);
    this.menu.renderOrder = 9_990;
    this.menu.frustumCulled = false;
    this.fade.renderOrder = 10_000;
    this.fade.frustumCulled = false;
    this.vignette.renderOrder = 9_999;
    this.vignette.frustumCulled = false;
    this.vignette.visible = false;
    const ring = new THREE.Mesh(this.ringGeometry, this.gazeRingMaterial);
    const arc = new THREE.Mesh(this.gazeArcGeometry, this.gazeArcMaterial);
    ring.renderOrder = 9_993;
    arc.renderOrder = 9_994;
    ring.frustumCulled = arc.frustumCulled = false;
    this.gazeRig.add(ring, arc);
    this.gazeRig.visible = false;
    this.spotRing.rotation.x = -Math.PI / 2;
    this.spotRing.renderOrder = 9_991;
    this.spotRing.frustumCulled = false;
    this.spotRing.visible = false;
    this.root.add(this.menu, this.fade, this.vignette, this.gazeRig, this.spotRing);
    this.placeMenuForViewpoint();
    this.drawMenu(this.config.actions.getStatus(), performance.now());
    scene.add(this.root);
    session.addEventListener('selectstart', this.handleSelectStart);
    session.addEventListener('select', this.handleSelect);
    session.addEventListener('selectend', this.handleSelectEnd);
    session.addEventListener('squeezestart', this.handleSqueezeStart);
    session.addEventListener('squeezeend', this.handleSqueezeEnd);
    session.addEventListener('inputsourceschange', this.handleInputSourcesChange);
    session.addEventListener('end', this.handleSessionEnd);
  }

  private positionMenu(head: XrPoint3, yaw: number, offsetY = HUD_OFFSET_Y_M) {
    const half = yaw / 2;
    this.menu.quaternion.set(0, Math.sin(half), 0, Math.cos(half));
    this.menu.position.set(
      head.x - Math.sin(yaw) * HUD_DISTANCE_M,
      head.y + offsetY,
      head.z - Math.cos(yaw) * HUD_DISTANCE_M,
    );
    this.menu.updateMatrixWorld(true);
    this.inverseMenu.copy(this.menu.matrixWorld).invert();
  }

  private placeMenuForViewpoint() {
    const head = viewpointHeadPose(this.currentViewpoint, this.eyeMode, this.yawOffset);
    const yaw = -this.currentViewpoint.yawRad - this.yawOffset;
    if (this.page === 'build') {
      this.tabYaw = yaw;
      this.positionMenu(head.position, yaw, XR_SHOW_CLOSED_OFFSET_Y_M);
    } else {
      this.positionMenu(head.position, yaw);
    }
  }

  public setBuildUnavailable() {
    this.buildDisabled = true;
    const next: XrShowNextId = this.config.concertMode ? 'next-act' : this.config.ownStage ? 'next-look' : 'next-section';
    const hasSpots = Boolean(this.config.spots);
    const canBuild = Boolean(this.config.canBuild);
    this.quickControls = [
      buildQuickControls(next, false, hasSpots, canBuild, true),
      buildQuickControls(next, true, hasSpots, canBuild, true),
    ];
    this.dirty = true;
  }

  public setBuildTool(tool: XrStageBuild | null) {
    this.selectDown = new WeakMap();
    this.cancelSpot();
    if (this.buildHoldSource) this.clearBuildHaptic(this.buildHoldSource);
    this.guardBuildStick(this.buildHoldSource);
    this.buildHoldSource = null;
    this.buildSelectSource = null;
    this.resetBuildStick();
    this.buildLookAwaySince = NaN;
    if (this.buildTool && this.buildTool !== tool) {
      this.buildTool.cancelHold();
      this.buildTool.root.removeFromParent();
    }
    this.buildTool = tool;
    this.drawnBuildStatus = null;
    if (tool) {
      this.root.add(tool.root);
      this.page = 'build';
      if (this.viewerPoseValid) tool.setHeadPosition(this.headOrigin.x, this.headOrigin.z);
      else tool.invalidateHeadPosition();
      this.placeMenuForViewpoint();
    } else if (this.page === 'build') {
      this.page = 'closed';
      this.placeMenuForViewpoint();
    }
    this.resetDwell();
    this.dirty = true;
  }

  private activeButtons(): readonly XrShowButton[] {
    const status = this.config.actions.getStatus();
    if (this.page === 'build') {
      return this.spotPick ? XR_SHOW_CLOSED_SETS[(status.audioRetryNeeded ? 1 : 0) | (this.lookDown ? 2 : 0)] : this.buildControls;
    }
    if (this.page === 'closed') return XR_SHOW_CLOSED_SETS[(status.audioRetryNeeded ? 1 : 0) | (this.lookDown ? 2 : 0)];
    if (this.page === 'quick') return this.quickControls[status.audioRetryNeeded ? 1 : 0];
    if (status.audioRetryNeeded) return this.openControlsWithRetry;
    if (status.spatialAudioEnabled) return this.openControlsWithCrowdBed;
    if (!status.spatialHintDismissed) return this.openControlsWithSpatialHint;
    return this.openControls;
  }

  private readonly menuRayHit = (origin: XrPoint3, direction: XrPoint3): XrMenuHit | null => {
    const localOrigin = this.menuRayOrigin.copy(origin).applyMatrix4(this.inverseMenu);
    const localDirection = this.menuRayEnd.copy(origin).add(direction).applyMatrix4(this.inverseMenu).sub(localOrigin);
    return menuHitTest(localOrigin, localDirection, CANVAS_WIDTH, CANVAS_HEIGHT, this.activeButtons(), this.menuHitScratch);
  };

  private cancelSpot() {
    this.squeezeSource = null;
    if (this.spotPick) {
      this.spotPick = false;
      this.dirty = true;
    }
    this.spotCache = null;
    this.lastSpot = null;
    this.spotRing.visible = false;
  }

  private isControlBlocked(
    id: XrShowControlId,
    buildStatus = this.page === 'build' ? this.buildTool?.status() ?? null : null,
  ): boolean {
    if (this.blockedButtons.has(id)) return true;
    if (!buildStatus) return false;
    return (
      (id === 'build:undo' && !buildStatus.canUndo)
      || (id === 'build:turn' && !buildStatus.canTurn)
      || (id === 'build:lower' && !buildStatus.canLower)
      || (id === 'build:higher' && !buildStatus.canHigher)
      || (id === 'build:smaller' && !buildStatus.canSmaller)
      || (id === 'build:bigger' && !buildStatus.canBigger)
      || (id === 'build:copy' && !buildStatus.canCopy)
      || (id === 'build:mirror-wing' && !buildStatus.canMirrorWing)
      || (id === 'build:delete' && !buildStatus.canDelete)
    );
  }

  private clearBuildHaptic(source?: XRInputSource) {
    if (!this.buildHapticTimer || (source && this.buildHapticSource !== source)) return;
    window.clearTimeout(this.buildHapticTimer);
    this.buildHapticTimer = 0;
    this.buildHapticSource = null;
  }

  private pulseBuildInvalid(source: XRInputSource | null | undefined) {
    this.lastActivateInvalid = true;
    pulseXrShowHaptic(source, false);
    this.clearBuildHaptic();
    this.buildHapticSource = source ?? null;
    this.buildHapticTimer = window.setTimeout(() => {
      this.buildHapticTimer = 0;
      this.buildHapticSource = null;
      pulseXrShowHaptic(source, false);
    }, 80);
  }

  private buildStickHand(source: XRInputSource) {
    return source.handedness === 'left' ? 1 : source.handedness === 'right' ? 2 : 4;
  }

  private readBuildStick(source: XRInputSource) {
    const pad = source.gamepad;
    const axes = pad?.axes;
    return pad?.mapping === 'xr-standard' && axes && Number.isFinite(axes[2]) && Number.isFinite(axes[3])
      ? axes : null;
  }

  private guardBuildStick(source: XRInputSource | null, missingPose = false) {
    if (source?.targetRayMode === 'tracked-pointer'
        && (missingPose || this.buildStickNeedsCenter || (this.buildStickHadAxes && !this.readBuildStick(source)))) {
      this.buildStickGuard |= this.buildStickHand(source);
    }
  }

  private resetBuildStick() {
    this.buildStickNeedsCenter = false;
    this.buildStickHadAxes = false;
    this.heldStick.latchedX = false;
    this.heldStick.latchedY = false;
  }

  private cancelBuildHold(missingPose = false) {
    if (!this.buildHoldSource) return;
    this.clearBuildHaptic(this.buildHoldSource);
    this.guardBuildStick(this.buildHoldSource, missingPose);
    this.buildHoldSource = null;
    this.buildSelectSource = null;
    this.resetBuildStick();
    this.buildTool?.cancelHold();
    this.dirty = true;
  }

  private readonly handleInputSourcesChange = (event: XRInputSourcesChangeEvent) => {
    for (const removed of event.removed) {
      this.selectDown.delete(removed);
      this.clearBuildHaptic(removed);
    }
    if (this.buildHoldSource && event.removed.includes(this.buildHoldSource)) {
      this.cancelBuildHold(true);
    } else if (this.buildTool && !this.buildHoldSource && event.removed.some((source) => source.targetRayMode === 'tracked-pointer')) {
      if (this.buildTool.status().errorActive) this.buildTool.suspendAim();
      else this.buildTool.cancelHold();
      this.dirty = true;
    }
    if (this.squeezeSource && event.removed.includes(this.squeezeSource)) {
      this.cancelSpot();
    }
  };

  private readonly handleSessionEnd = () => {
    this.cancelSpot();
    this.cancelBuildHold();
  };

  private readonly handleSqueezeStart = (event: XRInputSourceEvent) => {
    if (!this.config.spots || !this.inputEnabled || this.squeezeSource || this.spotPick || this.buildHoldSource) return;
    if (event.inputSource.targetRayMode !== 'tracked-pointer') return;
    this.squeezeSource = event.inputSource;
    this.spotCache = this.config.spots();
  };

  private readonly handleSqueezeEnd = (event: XRInputSourceEvent) => {
    if (event.inputSource !== this.squeezeSource) return;
    const cache = this.spotCache;
    const source = event.inputSource;
    this.cancelSpot();
    if (!this.inputEnabled || !cache) return;
    const pose = event.frame.getPose(source.targetRaySpace, this.referenceSpace)?.transform;
    if (!pose) return;
    const yaw = -flatYaw(this.headDirection, -this.currentViewpoint.yawRad - this.yawOffset);
    const spot = spotFromRay(cache.rig, cache.obstacles, pose.position, xrRayForward(pose.orientation, this.spotRayDirection), yaw, cache.blocks);
    if (spot?.viewpoint) {
      pulseXrShowHaptic(source, true);
      this.yawOffset = 0;
      this.beginSnap(spot.viewpoint);
    } else {
      pulseXrShowHaptic(source, false);
    }
  };

  private updateSpotRing(frame: XRFrame) {
    if (!this.inputEnabled || (!this.squeezeSource && !this.spotPick) || !this.spotCache) {
      this.spotRing.visible = false;
      this.lastSpot = null;
      return;
    }
    let origin: XrPoint3 | null = null;
    let direction: XrPoint3 | null = null;
    const src = this.squeezeSource;
    if (src) {
      const alive = Array.prototype.includes.call(this.session.inputSources, src);
      if (!alive) {
        this.cancelSpot();
        return;
      }
      const pose = frame.getPose(src.targetRaySpace, this.referenceSpace)?.transform;
      if (pose) {
        origin = pose.position;
        direction = xrRayForward(pose.orientation, this.spotRayDirection);
      }
    } else if (this.spotPick) {
      const sources = this.session.inputSources;
      for (let i = 0; i < sources.length; i++) {
        if (sources[i].targetRayMode !== 'tracked-pointer') continue;
        const pose = frame.getPose(sources[i].targetRaySpace, this.referenceSpace)?.transform;
        if (pose) {
          origin = pose.position;
          direction = xrRayForward(pose.orientation, this.spotRayDirection);
          break;
        }
      }
      if (!origin || !direction) {
        origin = this.headOrigin;
        direction = this.headDirection;
      }
    }
    if (!origin || !direction) {
      this.spotRing.visible = false;
      this.lastSpot = null;
      return;
    }
    const yaw = -flatYaw(this.headDirection, -this.currentViewpoint.yawRad - this.yawOffset);
    const spot = spotFromRay(this.spotCache.rig, this.spotCache.obstacles, origin, direction, yaw, this.spotCache.blocks);
    this.lastSpot = spot;
    if (!spot) {
      this.spotRing.visible = false;
      return;
    }
    this.spotRing.position.set(spot.x, spot.y + 0.02, spot.z);
    this.spotRingMaterial.color.setHex(spot.viewpoint ? 0x63ecff : 0xff5a5a);
    this.spotRing.visible = true;
  }

  private readonly handleSelectStart = (event: XRInputSourceEvent) => {
    const source = event.inputSource;
    if (!this.inputEnabled || this.buildHoldSource || this.claimedFrame === this.frameSerial || this.selectDown.has(source)) return;
    this.selectDown.set(source, null);
    const hit = hitTestXrShowPointer(event.frame, source, this.referenceSpace, this.menuRayHit, this.pointerDirection);
    if (!hit) {
      if (this.spotPick) {
        const cache = this.spotCache;
        const pose = event.frame.getPose(source.targetRaySpace, this.referenceSpace)?.transform;
        if (cache && pose) {
          const yaw = -flatYaw(this.headDirection, -this.currentViewpoint.yawRad - this.yawOffset);
          const spot = spotFromRay(cache.rig, cache.obstacles, pose.position, xrRayForward(pose.orientation, this.spotRayDirection), yaw, cache.blocks);
          this.claimedFrame = this.frameSerial;
          this.inputTier = source.targetRayMode === 'tracked-pointer' ? 'tracked-pointer' : 'transient-pointer';
          if (spot?.viewpoint) {
            pulseXrShowHaptic(source, true);
            this.cancelSpot();
            this.yawOffset = 0;
            this.beginSnap(spot.viewpoint);
          } else {
            pulseXrShowHaptic(source, false);
          }
        }
        return;
      }
      if (this.page === 'build' && this.buildTool && !this.squeezeSource) {
        if (source.targetRayMode === 'tracked-pointer' || source.targetRayMode === 'transient-pointer' || source.targetRayMode === 'gaze') {
          const localHit = menuHitTest(this.menuRayOrigin, this.menuRayEnd, CANVAS_WIDTH, CANVAS_HEIGHT, XR_SHOW_BUILD_BOUNDS, this.menuHitScratch);
          if (localHit) return;
          const pose = event.frame.getPose(source.targetRaySpace, this.referenceSpace)?.transform;
          if (!pose) return;
          this.claimedFrame = this.frameSerial;
          this.inputTier = source.targetRayMode === 'tracked-pointer' ? 'tracked-pointer' : 'transient-pointer';
          this.buildTool.press(pose.position, xrRayForward(pose.orientation, this.spotRayDirection));
          if (this.buildTool.status().holding) {
            this.buildHoldSource = source;
            this.buildSelectSource = null;
            this.resetBuildStick();
            this.buildStickHadAxes = this.readBuildStick(source) !== null;
            this.buildStickNeedsCenter = source.targetRayMode === 'tracked-pointer'
              && (this.buildStickGuard & this.buildStickHand(source)) !== 0;
          } else if (this.buildTool.lastOutcome === 'placed') {
            pulseXrShowHaptic(source, true);
          } else if (this.buildTool.lastOutcome === 'invalid') {
            this.pulseBuildInvalid(source);
          }
          this.dirty = true;
        }
        return;
      }
      // A pull or pinch that touches no button opens the quick menu. With a menu open it does nothing.
      if (this.page === 'closed' && (source.targetRayMode === 'tracked-pointer' || source.targetRayMode === 'transient-pointer' || source.targetRayMode === 'gaze')) {
        this.claimedFrame = this.frameSerial;
        this.inputTier = source.targetRayMode === 'tracked-pointer' ? 'tracked-pointer' : 'transient-pointer';
        this.openQuick();
      }
      return;
    }
    const nowMs = performance.now();
    if (this.lastGazeActivation === hit.id && nowMs - this.lastGazeActivationMs < 350) return;
    this.claimedFrame = this.frameSerial;
    this.inputTier = source.targetRayMode === 'tracked-pointer' ? 'tracked-pointer' : 'transient-pointer';
    const id = hit.id as XrShowControlId;
    if (this.isControlBlocked(id)) return;
    finishGazeDwell(this.dwell, hit.id, nowMs);
    if (this.spotPick && id === 'show-hud') {
      this.cancelSpot();
    }
    if (isDeferredAudioControl(id)) {
      pulseXrShowHaptic(source, true);
      // WebXR grants transient user activation on the completed primary action.
      this.selectDown.set(source, { id, page: this.page, tool: this.buildTool, confirm: false, selected: null, revision: 0 });
    } else if (isDeferredConfirmControl(id)) {
      // Wait for completed `select` (and slide-off check) before haptics or destructive commit.
      const bs = this.page === 'build' ? this.buildTool?.status() : null;
      this.selectDown.set(source, {
        id,
        page: this.page,
        tool: this.buildTool,
        confirm: true,
        selected: bs?.selected ?? null,
        revision: bs?.revision ?? 0,
      });
    } else {
      pulseXrShowHaptic(source, true);
      this.lastActivateSource = source;
      this.lastActivateInvalid = false;
      try {
        this.activate(id);
      } finally {
        this.lastActivateSource = null;
      }
    }
  };

  private readonly handleSelect = (event: XRInputSourceEvent) => {
    if (this.buildHoldSource && event.inputSource === this.buildHoldSource) {
      this.buildSelectSource = event.inputSource;
      return;
    }
    const pending = this.selectDown.get(event.inputSource);
    if (!pending || !this.inputEnabled) return;
    this.selectDown.set(event.inputSource, null);
    if (pending.confirm) {
      if (this.buildHoldSource || pending.page !== this.page || pending.tool !== this.buildTool || this.isControlBlocked(pending.id)) {
        return;
      }
      if (this.page === 'build' && pending.tool) {
        const bs = pending.tool.status();
        if (bs.selected !== pending.selected || bs.revision !== pending.revision) return;
      }
      const source = event.inputSource;
      const pose = event.frame?.getPose(source.targetRaySpace, this.referenceSpace)?.transform;
      if (source.targetRayMode === 'tracked-pointer') {
        if (!pose) return;
        const rehit = this.menuRayHit(pose.position, xrRayForward(pose.orientation, this.pointerDirection));
        if (rehit?.id !== pending.id) return;
      } else if (pose) {
        const rehit = this.menuRayHit(pose.position, xrRayForward(pose.orientation, this.pointerDirection));
        if (rehit?.id !== pending.id) return;
      } else if (!this.activeButtons().some(button => button.id === pending.id)) {
        // MOVE can replace the Build controls without changing the current page.
        return;
      }
      this.lastActivateSource = source;
      this.lastActivateInvalid = false;
      try {
        this.activate(pending.id);
      } finally {
        this.lastActivateSource = null;
      }
      if (!this.lastActivateInvalid) pulseXrShowHaptic(source, true);
      return;
    }
    this.lastActivateSource = event.inputSource;
    this.lastActivateInvalid = false;
    try {
      this.activate(pending.id);
    } finally {
      this.lastActivateSource = null;
    }
  };

  private readonly handleSelectEnd = (event: XRInputSourceEvent) => {
    this.selectDown.delete(event.inputSource);
    if (event.inputSource === this.buildHoldSource) {
      const source = event.inputSource;
      const completed = this.buildSelectSource === source;
      const pose = event.frame?.getPose(source.targetRaySpace, this.referenceSpace)?.transform;
      this.guardBuildStick(source, !pose);
      this.buildHoldSource = null;
      this.buildSelectSource = null;
      this.resetBuildStick();
      if (!completed || !pose || !this.inputEnabled || !this.buildTool) {
        this.clearBuildHaptic(source);
        this.buildTool?.cancelHold();
      } else {
        this.buildTool.release(pose.position, xrRayForward(pose.orientation, this.spotRayDirection));
        if (this.buildTool.lastOutcome === 'placed') {
          pulseXrShowHaptic(source, true);
        } else if (this.buildTool.lastOutcome === 'invalid') {
          this.pulseBuildInvalid(source);
        }
      }
      this.dirty = true;
    }
  };

  private applyTeleport(frame: XRFrame): boolean {
    const baseHead = frame.getViewerPose(this.baseReferenceSpace)?.transform;
    if (!baseHead) return false;
    const desired = viewpointHeadPose(this.pendingViewpoint, this.eyeMode, this.yawOffset);
    // Recenter position and yaw while preserving the wearer's physical pitch and roll.
    const halfYaw = flatYaw(xrRayForward(baseHead.orientation, this.pointerDirection), 0) / 2;
    const offset = offsetPoseForDesiredHead({
      position: baseHead.position,
      orientation: { x: 0, y: Math.sin(halfYaw), z: 0, w: Math.cos(halfYaw) },
    }, desired);
    this.referenceSpace = this.baseReferenceSpace.getOffsetReferenceSpace(new XRRigidTransform(offset.position, offset.orientation));
    this.renderer.xr.setReferenceSpace(this.referenceSpace);
    this.invalidateViewerPose();
    this.currentViewpoint = this.pendingViewpoint;
    this.placeMenuForViewpoint();
    this.dirty = true;
    return true;
  }

  private beginSnap(viewpoint = this.currentViewpoint) {
    this.pendingViewpoint = viewpoint;
    this.blinkDestination = viewpoint.id !== this.currentViewpoint.id ? viewpoint.label : null;
    if (this.blinkDestination) this.menu.renderOrder = 10_005;
    this.inputEnabled = false;
    this.blink = 'out';
    this.blinkStarted = NaN;
    this.gazeRig.visible = false;
    this.fade.material.opacity = 0;
    this.fade.visible = true;
    this.dirty = true;
    this.resetDwell();
  }

  private resetDwell() {
    stepGazeDwell(this.dwell, null, performance.now());
    this.gazeRig.visible = false;
  }

  private applyViewpoints(nextViewpoints: readonly XrShowViewpoint[]) {
    this.viewpoints = nextViewpoints;
    this.blockedButtons = new Set(nextViewpoints.filter(view => view.blocked).map(view => `seat:${view.id}`));
    this.openControls = this.allControls.filter(button => !this.blockedButtons.has(button.id));
    this.openControlsWithRetry = [...this.openControls, retryControl];
    this.openControlsWithSpatialHint = [...this.openControls, spatialHintEnableControl, spatialHintDismissControl];
    this.openControlsWithCrowdBed = [...this.openControls, crowdBedControl];
  }

  /**
   * Fade the headset smoothly to black with a concert intermission card, invoke `onBlackout`
   * once fully dark so the caller can swap venues + load audio, then hold until `finishIntermission`.
   */
  public beginIntermission(kicker: string, title: string, subtitle: string, onBlackout: () => void) {
    this.selectDown = new WeakMap();
    this.cancelSpot();
    this.cancelBuildHold();
    this.blink = null;
    this.blinkDestination = null;
    this.inputEnabled = false;
    this.resetDwell();
    this.gazeRig.visible = false;
    const preservedOpacity = this.intermission ? this.fade.material.opacity : 0;
    this.intermission = {
      phase: preservedOpacity >= 0.99 ? 'hold' : 'out',
      startedAt: NaN,
      kicker,
      title,
      subtitle,
      onBlackout,
      readyToReveal: false,
    };
    this.menu.renderOrder = 10_005;
    this.fade.material.opacity = preservedOpacity;
    this.fade.visible = true;
    this.dirty = true;
    if (this.intermission.phase === 'hold') {
      const cb = this.intermission.onBlackout;
      this.intermission.onBlackout = null;
      try {
        cb?.();
      } catch {
        if (this.intermission) this.intermission.readyToReveal = true;
      }
    }
  }

  /**
   * Complete an active intermission: install the new venue's clear viewpoints, preserve the
   * wearer's chosen seat slot (falling back to FOH if blocked), reset facing yaw to 0, and fade back in.
   */
  public finishIntermission(
    nextViewpoints: readonly XrShowViewpoint[],
    subtitle?: string,
    preferredSeatId?: string,
  ): XrShowViewpoint {
    this.applyViewpoints(nextViewpoints);
    const targetId = preferredSeatId ?? this.currentViewpoint.id;
    const preserved = pickPreservedViewpoint(nextViewpoints, targetId) ?? this.currentViewpoint;
    this.pendingViewpoint = preserved;
    this.yawOffset = 0;
    if (this.intermission) {
      if (subtitle !== undefined) this.intermission.subtitle = subtitle;
      this.intermission.readyToReveal = true;
      this.dirty = true;
    } else {
      this.beginSnap(preserved);
    }
    return preserved;
  }

  public cancelIntermission() {
    if (!this.intermission) return;
    this.intermission = null;
    this.fade.visible = false;
    this.fade.material.opacity = 0;
    this.menu.renderOrder = 9_990;
    this.placeMenuForViewpoint();
    this.dirty = true;
  }

  /** The quick menu opens in front of where the wearer is looking, at the height of the full menu. */
  private openQuick() {
    hintSpent = true;
    this.page = 'quick';
    this.positionMenu(this.headOrigin, flatYaw(this.headDirection, this.tabYaw));
    this.resetDwell();
    this.dirty = true;
  }

  private closeMenu() {
    if (this.page === 'build') return;
    this.page = 'closed';
    this.resetDwell();
    this.dirty = true;
  }

  private nextSeat(): XrShowViewpoint | null {
    return nextClearXrViewpoint(this.viewpoints, this.currentViewpoint.id);
  }

  /** Wearer's current yaw relative to the current seat, positive to the right (matches yawOffset). */
  private currentHeadYawOffset(): number {
    const threeYaw = flatYaw(this.headDirection, -this.currentViewpoint.yawRad - this.yawOffset);
    return -threeYaw - this.currentViewpoint.yawRad;
  }

  private applyPad(bits: number) {
    if (bits & XR_SHOW_PAD_LEFT) this.activate('snap:left');
    else if (bits & XR_SHOW_PAD_RIGHT) this.activate('snap:right');
    if (bits & XR_SHOW_PAD_MENU && this.inputEnabled) {
      if (this.spotPick) {
        this.cancelSpot();
        if (this.page === 'build') {
          this.tabYaw = flatYaw(this.headDirection, this.tabYaw);
          this.positionMenu(this.headOrigin, this.tabYaw, XR_SHOW_CLOSED_OFFSET_Y_M);
        } else {
          this.openQuick();
        }
      } else if (this.page === 'build') {
        this.tabYaw = flatYaw(this.headDirection, this.tabYaw);
        this.positionMenu(this.headOrigin, this.tabYaw, XR_SHOW_CLOSED_OFFSET_Y_M);
        this.dirty = true;
      } else if (this.page === 'closed') this.openQuick();
      else this.closeMenu();
    }
    if (bits & XR_SHOW_PAD_PLAY && this.inputEnabled) this.activate('play-pause');
  }

  private activate(id: XrShowControlId) {
    if (id === 'seat:next') {
      const view = this.nextSeat();
      if (view) {
        this.yawOffset = 0;
        this.beginSnap(view);
      }
      return;
    }
    if (id.startsWith('seat:')) {
      const viewpointId = id.slice(5);
      const view = this.viewpoints.find(viewpoint => viewpoint.id === viewpointId && !viewpoint.blocked);
      if (view) {
        this.yawOffset = 0;
        this.beginSnap(view);
      }
      return;
    }
    if (id.startsWith('act:')) {
      const actNum = Number(id.slice(4));
      if (Number.isInteger(actNum) && actNum >= 1 && actNum <= 7) {
        this.config.actions.jumpToAct?.(actNum - 1);
      }
      this.dirty = true;
      return;
    }
    if (id.startsWith('build:')) {
      const tool = this.buildTool;
      const st = tool?.status();
      if (id === 'build:start') {
        if (!this.buildDisabled) this.config.actions.onBuildStart?.();
      } else if (id === 'build:done') {
        this.config.actions.onBuildDone?.();
      } else if (id === 'build:cancel') {
        this.config.actions.onBuildCancel?.();
      } else if (id.startsWith('build:add-')) {
        const letter = id.slice(10) as EasyPieceKind;
        this.buildTool?.arm(letter);
      } else if (tool && st) {
        let ok: boolean | null = null;
        if (id === 'build:undo' && st.canUndo) ok = tool.undo();
        else if (id === 'build:turn' && st.canTurn) ok = tool.turn();
        else if (id === 'build:lower' && st.canLower) ok = tool.lower();
        else if (id === 'build:higher' && st.canHigher) ok = tool.higher();
        else if (id === 'build:smaller' && st.canSmaller) ok = tool.smaller();
        else if (id === 'build:bigger' && st.canBigger) ok = tool.bigger();
        else if (id === 'build:copy' && st.canCopy) ok = tool.copy();
        else if (id === 'build:mirror-wing' && st.canMirrorWing) ok = tool.mirrorWing();
        else if (id === 'build:delete' && st.canDelete) ok = tool.remove();
        if (ok === false) this.pulseBuildInvalid(this.lastActivateSource);
      }
      this.dirty = true;
      return;
    }
    const actions = this.config.actions;
    switch (id) {
      case 'snap:left': this.yawOffset = snapYaw(this.currentHeadYawOffset(), -1); this.beginSnap(); break;
      case 'snap:right': this.yawOffset = snapYaw(this.currentHeadYawOffset(), 1); this.beginSnap(); break;
      case 'reset': this.yawOffset = 0; this.beginSnap(); break;
      case 'vignette': this.vignette.visible = !this.vignette.visible; break;
      case 'eye:seated': this.eyeMode = 'seated'; this.beginSnap(); break;
      case 'eye:standing': this.eyeMode = 'standing'; this.beginSnap(); break;
      case 'prev-section': actions.prevSection?.(); break;
      case 'play-pause': actions.playPause(); break;
      case 'next-section': actions.nextSection(); break;
      case 'seek:-15': actions.seekBySeconds?.(-15); break;
      case 'seek:+15': actions.seekBySeconds?.(15); break;
      case 'prev-look': actions.prevLook(); break;
      case 'next-look': actions.nextLook(); break;
      case 'crowd-dance': actions.cycleCrowdDance(); break;
      case 'prev-act': actions.prevAct?.(); break;
      case 'next-act': {
        actions.nextAct?.();
        const status = actions.getStatus();
        // The intermission card follows, so the menu goes away. On the last act nothing follows.
        if (status.actNumber === undefined || status.actCount === undefined || status.actNumber < status.actCount) this.closeMenu();
        break;
      }
      case 'restart': actions.restart(); break;
      case 'mute': actions.mute(); break;
      case 'retry-audio': actions.retryAudio(); break;
      case 'spatial-audio': actions.toggleSpatialAudio?.(); break;
      case 'crowd-bed': actions.toggleCrowdBed?.(); break;
      case 'dismiss-spatial-hint': actions.dismissSpatialHint?.(); break;
      case 'hide-hud': this.closeMenu(); break;
      case 'show-hud':
        this.cancelSpot();
        if (this.page === 'build') {
          this.tabYaw = flatYaw(this.headDirection, this.tabYaw);
          this.positionMenu(this.headOrigin, this.tabYaw, XR_SHOW_CLOSED_OFFSET_Y_M);
        } else {
          this.openQuick();
        }
        break;
      case 'spot:pick':
        if (this.config.spots) {
          this.buildTool?.disarm();
          this.spotCache = this.config.spots();
          this.spotPick = true;
          if (this.page !== 'build') this.closeMenu();
        }
        break;
      case 'menu:more': this.page = 'full'; this.resetDwell(); break;
      case 'menu:back': this.page = 'quick'; this.resetDwell(); break;
      case 'exit': actions.requestExit(); break;
    }
    this.dirty = true;
  }

  private drawButton(
    button: XrShowButton,
    status: Readonly<XrShowHudStatus>,
    buildStatus: XrStageBuildStatus | null = null,
  ) {
    const ctx = this.context;
    const armedKind = buildStatus?.armed ?? null;
    const selected = button.id === `seat:${this.currentViewpoint.id}` || button.id === `eye:${this.eyeMode}`
      || button.id === 'vignette' && this.vignette.visible
      || button.id === 'spatial-audio' && Boolean(status.spatialAudioEnabled)
      || button.id === 'crowd-bed' && Boolean(status.crowdBedEnabled)
      || (Boolean(armedKind) && button.id === `build:add-${armedKind}`)
      || (button.id.startsWith('act:') && status.actNumber !== undefined && button.id === `act:${status.actNumber}`);
    const blocked = this.isControlBlocked(button.id, buildStatus);
    const retry = button.id === 'retry-audio';
    const label = button.quick ? quickButtonLabel(button, status, this.seatLabel())
      : button.id === 'play-pause' ? (status.playing ? 'PAUSE' : 'PLAY')
      : button.id === 'mute' && status.muted ? 'UNMUTE'
      : button.id === 'crowd-dance' ? `CROWD: ${status.crowdDanceLabel.toUpperCase()}`
      : button.id === 'crowd-bed'
        ? (status.crowdBedEnabled ? 'CROWD BED: ON (≤−14 dB)' : 'CROWD BED: OFF')
      : button.id === 'spatial-audio' && button !== spatialHintEnableControl
        ? (status.spatialAudioEnabled ? 'SPATIAL: ON' : 'SPATIAL: OFF')
      : button.label;
    ctx.fillStyle = retry ? '#503a1c' : selected ? '#144b61' : '#182535';
    ctx.strokeStyle = retry ? '#e8bd70' : selected ? '#66e4f4' : '#557485';
    ctx.lineWidth = selected ? 3 : 2;
    ctx.fillRect(button.x, button.y, button.width, button.height);
    ctx.strokeRect(button.x, button.y, button.width, button.height);
    ctx.fillStyle = blocked ? '#a2aab2' : '#f1faff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `bold ${button.font ?? 22}px sans-serif`;
    ctx.fillText(label, button.x + button.width / 2, button.y + button.height / 2, button.width - 16);
  }

  private seatLabel(): string {
    const next = this.nextSeat();
    return next ? `SEAT: ${next.label.toUpperCase()}` : 'SEAT: NONE';
  }

  private drawPanelFrame(x: number, y: number, width: number, height: number, inset: number) {
    const ctx = this.context;
    ctx.fillStyle = 'rgba(5, 12, 23, 0.94)';
    ctx.fillRect(x, y, width, height);
    ctx.strokeStyle = '#448a9c';
    ctx.lineWidth = 2;
    ctx.strokeRect(x + inset, y + inset, width - inset * 2, height - inset * 2);
  }

  /** Nothing is drawn while closed, except the first-use hint, TAP FOR SOUND and the look-down MENU button. */
  private drawClosed(status: Readonly<XrShowHudStatus>, hint: boolean) {
    const ctx = this.context;
    const retry = status.audioRetryNeeded;
    const showHint = hint || this.spotPick;
    if (showHint) {
      const r = XR_SHOW_HINT_RECT;
      ctx.fillStyle = 'rgba(5, 12, 23, 0.9)';
      ctx.fillRect(r.x, r.y, r.width, r.height);
      ctx.strokeStyle = '#66e4f4';
      ctx.lineWidth = 2;
      ctx.strokeRect(r.x, r.y, r.width, r.height);
      ctx.fillStyle = '#dffbff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = LOOK_HINT_FONT;
      ctx.fillText(this.spotPick ? XR_SHOW_SPOT_HINT_LABEL : XR_SHOW_HINT_LABEL, r.x + r.width / 2, r.y + r.height / 2, r.width - 24);
    }
    const buttons = XR_SHOW_CLOSED_SETS[(retry ? 1 : 0) | (this.lookDown ? 2 : 0)];
    for (let index = 0; index < buttons.length; index++) this.drawButton(buttons[index], status);
    this.menu.visible = showHint || buttons.length > 0;
  }

  private drawQuick(status: Readonly<XrShowHudStatus>) {
    const ctx = this.context;
    const panel = XR_SHOW_QUICK_PANEL;
    this.drawPanelFrame(panel.x, panel.y, panel.width, panel.height, 0);
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#f1faff';
    ctx.font = 'bold 38px sans-serif';
    const title = status.lookIndex > 0 && status.lookLabel
      ? status.lookLabel
      : status.concertActive && status.actNumber && status.actCount
        ? `Act ${status.actNumber}/${status.actCount} · ${status.actTitle ?? status.sectionLabel}`
        : status.sectionLabel;
    ctx.fillText(title, 28, 74, 640);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#a3e7d1';
    ctx.font = 'bold 22px sans-serif';
    ctx.fillText(XR_SHOW_SAFETY_LABEL, 996, 68);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#b7cad8';
    ctx.font = '28px sans-serif';
    ctx.fillText(status.concertActive && status.venueLabel ? status.venueLabel : this.currentViewpoint.label, 28, 122, 968);
    const buttons = this.activeButtons();
    for (let index = 0; index < buttons.length; index++) this.drawButton(buttons[index], status);
  }

  private drawMenu(status: Readonly<XrShowHudStatus>, nowMs: number, buildStatus: XrStageBuildStatus | null = null) {
    this.drawnBuildStatus = null;
    const ctx = this.context;
    ctx.clearRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
    this.menu.visible = true;
    if (this.intermission !== null) {
      // Reuse the single HUD canvas/plane above the blackout fade during multi-act stage changes.
      const boxW = 760;
      const boxH = 210;
      const boxX = (CANVAS_WIDTH - boxW) / 2;
      const boxY = (CANVAS_HEIGHT - boxH) / 2;
      ctx.fillStyle = 'rgba(5, 12, 23, 0.96)';
      ctx.fillRect(boxX, boxY, boxW, boxH);
      ctx.strokeStyle = '#66e4f4';
      ctx.lineWidth = 3;
      ctx.strokeRect(boxX, boxY, boxW, boxH);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#8af0ee';
      ctx.font = 'bold 22px sans-serif';
      ctx.fillText(this.intermission.kicker, CANVAS_WIDTH / 2, boxY + 46, boxW - 48);
      ctx.fillStyle = '#f1faff';
      ctx.font = 'bold 42px sans-serif';
      ctx.fillText(this.intermission.title, CANVAS_WIDTH / 2, boxY + 106, boxW - 48);
      ctx.fillStyle = '#b7cad8';
      ctx.font = '24px sans-serif';
      ctx.fillText(this.intermission.subtitle, CANVAS_WIDTH / 2, boxY + 162, boxW - 48);
      this.texture.needsUpdate = true;
      this.lastStatusDrawMs = nowMs;
      this.dirty = false;
      return;
    }
    if (this.blink !== null && this.blinkDestination) {
      // Reuse the single HUD canvas/plane above the fade during viewpoint blinks (zero extra draws/textures).
      const boxW = 620;
      const boxH = 128;
      const boxX = (CANVAS_WIDTH - boxW) / 2;
      const boxY = (CANVAS_HEIGHT - boxH) / 2;
      ctx.fillStyle = 'rgba(5, 12, 23, 0.94)';
      ctx.fillRect(boxX, boxY, boxW, boxH);
      ctx.strokeStyle = '#66e4f4';
      ctx.lineWidth = 3;
      ctx.strokeRect(boxX, boxY, boxW, boxH);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#8af0ee';
      ctx.font = 'bold 22px sans-serif';
      ctx.fillText('MOVING TO VIEWPOINT', CANVAS_WIDTH / 2, boxY + 42, boxW - 36);
      ctx.fillStyle = '#f1faff';
      ctx.font = 'bold 40px sans-serif';
      ctx.fillText(this.blinkDestination, CANVAS_WIDTH / 2, boxY + 88, boxW - 36);
      this.texture.needsUpdate = true;
      this.lastStatusDrawMs = nowMs;
      this.dirty = false;
      return;
    }
    if (this.page === 'closed') {
      const hint = this.hintVisible(nowMs / 1000);
      this.closedSignature = this.closedSig(status, hint);
      this.drawClosed(status, hint);
    } else if (this.page === 'build') {
      if (this.spotPick) {
        const hint = this.hintVisible(nowMs / 1000);
        this.closedSignature = this.closedSig(status, hint);
        this.drawClosed(status, hint);
      } else {
        this.drawPanelFrame(12, 300, 1000, 378, 0);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#dffbff';
        ctx.font = 'bold 24px sans-serif';
        this.drawnBuildStatus = buildStatus;
        ctx.fillText(buildStatus?.hint ?? 'Build your stage', CANVAS_WIDTH / 2, 330, 960);
        for (let i = 0; i < this.buildControls.length; i++) this.drawButton(this.buildControls[i], status, buildStatus);
        ctx.fillStyle = '#a3e7d1';
        ctx.font = 'bold 18px sans-serif';
        ctx.fillText(XR_SHOW_SAFETY_LABEL, CANVAS_WIDTH / 2, 656, 940);
      }
    } else if (this.page === 'quick') {
      this.drawQuick(status);
    } else {
      this.drawPanelFrame(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT, 12);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = '#f1faff';
      ctx.font = 'bold 38px sans-serif';
      const headerTitle = status.lookIndex > 0 && status.lookLabel
        ? status.lookLabel
        : status.concertActive && status.actNumber && status.actCount
          ? `Act ${status.actNumber}/${status.actCount} · ${status.actTitle ?? status.sectionLabel}`
          : status.sectionLabel;
      ctx.fillText(headerTitle, 28, 62, 625);
      ctx.textAlign = 'right';
      ctx.fillStyle = '#a3e7d1';
      ctx.font = 'bold 22px sans-serif';
      ctx.fillText(XR_SHOW_SAFETY_LABEL, 996, 58);
      ctx.textAlign = 'left';
      ctx.fillStyle = '#b7cad8';
      ctx.font = '24px sans-serif';
      const seconds = Math.floor(status.timeSeconds);
      const time = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
      const audio = status.audioRetryNeeded ? 'Audio retry needed' : status.muted ? 'Muted' : status.audioState;
      const venuePrefix = status.concertActive && status.venueLabel ? `${status.venueLabel}  ·  ` : '';
      ctx.fillText(`${venuePrefix}${this.currentViewpoint.label}  ·  Bar ${status.bar}/${status.totalBars}  ·  ${time}  ·  ${audio}`, 28, 111, 968);
      ctx.fillStyle = '#223340';
      ctx.fillRect(28, 134, 968, 5);
      ctx.fillStyle = '#70e1f4';
      ctx.fillRect(28, 134, 968 * status.sectionProgress, 5);
      for (let index = 0; index < this.allControls.length; index++) this.drawButton(this.allControls[index], status);
      if (status.audioRetryNeeded) {
        this.drawButton(retryControl, status);
      } else if (status.spatialAudioEnabled) {
        this.drawButton(crowdBedControl, status);
      } else if (status.spatialAudioNotice) {
        ctx.fillStyle = '#2c1e12';
        ctx.strokeStyle = '#ffd6a6';
        ctx.lineWidth = 2;
        ctx.fillRect(28, 594, 968, 64);
        ctx.strokeRect(28, 594, 968, 64);
        ctx.fillStyle = '#ffd6a6';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.font = 'bold 23px sans-serif';
        ctx.fillText(status.spatialAudioNotice, 48, 626, 928);
      } else if (!status.spatialHintDismissed) {
        ctx.fillStyle = '#0f2839';
        ctx.strokeStyle = '#66e4f4';
        ctx.lineWidth = 2;
        ctx.fillRect(28, 594, 968, 64);
        ctx.strokeRect(28, 594, 968, 64);
        ctx.fillStyle = '#dffbff';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.font = 'bold 23px sans-serif';
        ctx.fillText(XR_SHOW_SPATIAL_HINT_LABEL, 48, 626, 590);
        this.drawButton(spatialHintEnableControl, status);
        this.drawButton(spatialHintDismissControl, status);
      }
    }
    this.texture.needsUpdate = true;
    this.lastStatusDrawMs = nowMs;
    this.dirty = false;
  }

  private buildStatusChanged(current: XrStageBuildStatus | null): boolean {
    const drawn = this.drawnBuildStatus;
    if (!drawn || !current) return drawn !== current;
    return drawn.hint !== current.hint
      || drawn.armed !== current.armed
      || drawn.selected !== current.selected
      || drawn.holding !== current.holding
      || drawn.canUndo !== current.canUndo
      || drawn.canTurn !== current.canTurn
      || drawn.canLower !== current.canLower
      || drawn.canHigher !== current.canHigher
      || drawn.canSmaller !== current.canSmaller
      || drawn.canBigger !== current.canBigger
      || drawn.canCopy !== current.canCopy
      || drawn.canMirrorWing !== current.canMirrorWing
      || drawn.canDelete !== current.canDelete;
  }

  private hintVisible(timeSeconds: number): boolean {
    if (hintSpent || this.page !== 'closed' || !Number.isFinite(this.hintStart)) return false;
    if (timeSeconds - this.hintStart >= XR_SHOW_HINT_SECONDS) {
      hintSpent = true;
      return false;
    }
    return true;
  }

  /** What the closed view shows, as a number, so a change is cheap to spot: hint 1, sound button 2, MENU button 4, MOVE 8. */
  private closedSig(status: Readonly<XrShowHudStatus>, hint: boolean): number {
    return (hint ? 1 : 0) | (status.audioRetryNeeded ? 2 : 0) | (this.lookDown ? 4 : 0) | (this.spotPick ? 8 : 0);
  }

  private updateTrackedRays(frame: XRFrame): boolean {
    let visualIndex = 0;
    let aiming = false;
    const sources = this.session.inputSources;
    if (this.inputEnabled) {
      for (let index = 0; index < sources.length && visualIndex < this.rayVisuals.length; index++) {
        const source = sources[index];
        if (source.targetRayMode !== 'tracked-pointer') continue;
        const pose = frame.getPose(source.targetRaySpace, this.referenceSpace)?.transform;
        if (!pose) {
          this.clearBuildHaptic(source);
          continue;
        }
        const { group, ray, reticle } = this.rayVisuals[visualIndex++];
        group.visible = true;
        group.position.copy(pose.position);
        group.quaternion.copy(pose.orientation);
        const hit = this.menuRayHit(pose.position, xrRayForward(pose.orientation, this.pointerDirection));
        reticle.visible = hit !== null;
        const hitId = hit ? hit.id : null;
        if (hitId !== this.rayHover[visualIndex - 1]) {
          this.rayHover[visualIndex - 1] = hitId;
          if (hitId && (!this.buildHoldSource || this.buildHoldSource === source)) pulseXrShowHaptic(source, false);
        }
        // A controller pointed between buttons still takes precedence over head dwell.
        const hudBounds = this.page === 'build' ? XR_SHOW_BUILD_BOUNDS : this.page === 'quick' ? quickBounds : panelBounds;
        const hudHit = hit ?? (this.menuOpen ? menuHitTest(this.menuRayOrigin, this.menuRayEnd,
          CANVAS_WIDTH, CANVAS_HEIGHT, hudBounds, this.menuHitScratch) : null);
        aiming ||= hudHit !== null;
        const spotRay = this.squeezeSource === source || this.spotPick || this.page === 'build';
        ray.visible = this.menuOpen || reticle.visible || spotRay;
        ray.scale.z = hudHit?.distance ?? (spotRay ? 12 : 2.5);
        if (hit) reticle.position.z = -hit.distance + 0.009;
      }
    }
    for (; visualIndex < this.rayVisuals.length; visualIndex++) {
      this.rayVisuals[visualIndex].group.visible = false;
      this.rayHover[visualIndex] = null;
    }
    return aiming;
  }

  private hasTrackedPointer(): boolean {
    const sources = this.session.inputSources;
    for (let i = 0; i < sources.length; i++) {
      if (sources[i].targetRayMode === 'tracked-pointer') return true;
    }
    return false;
  }

  private advanceDwell(hit: XrMenuHit | null, nowMs: number) {
    // On the Build page, don't let a glance press destructive controls, or any button while a controller is connected.
    const buildControllerMode = this.page === 'build' && !this.spotPick && this.hasTrackedPointer();
    const hitId = hit?.id as XrShowControlId | undefined;
    const hitSuppressed = !buildControllerMode && Boolean(hitId && (
      this.blockedButtons.has(hitId)
      || (this.page === 'build' && !this.spotPick && (
        isDwellBlockedBuildControl(hitId)
        || (hitId.startsWith('build:') && this.isControlBlocked(hitId))
      ))
    ));
    const target = buildControllerMode || hitSuppressed ? null : (hitId ?? null);
    const action = stepGazeDwell(this.dwell, target, nowMs, this.trackedPointerAiming || buildControllerMode || hitSuppressed);
    if (this.trackedPointerAiming) this.inputTier = 'tracked-pointer';
    this.gazeRig.visible = Boolean(hit) && !this.trackedPointerAiming && !buildControllerMode && !hitSuppressed;
    if (hit && this.gazeRig.visible) {
      this.gazeRig.position.copy(this.headOrigin).addScaledVector(this.headDirection, hit.distance - 0.009);
      this.gazeRig.quaternion.copy(this.menu.quaternion);
      this.gazeArcGeometry.setDrawRange(0, Math.floor(this.dwell.progress * RING_SEGMENTS) * 6);
      if (!this.dwell.fired || action) this.inputTier = 'gaze-dwell';
    }
    if (action && this.claimedFrame !== this.frameSerial) {
      this.claimedFrame = this.frameSerial;
      this.lastGazeActivation = action;
      this.lastGazeActivationMs = performance.now();
      this.activate(action as XrShowControlId);
    }
  }

  private invalidateViewerPose() {
    this.viewerPoseValid = false;
    this.inputEnabled = false;
    this.buildTool?.invalidateHeadPosition();
  }

  public setVisible(visible: boolean) {
    this.visible = visible;
    this.root.visible = visible;
    if (!visible) {
      this.inputEnabled = false;
      this.selectDown = new WeakMap();
      this.cancelSpot();
      this.cancelBuildHold();
      this.invalidateViewerPose();
      this.resetDwell();
      this.pacing.pause();
    }
  }

  public update(frame: XRFrame | undefined, timeSeconds: number) {
    this.frameSerial++;
    if (!this.visible) return;
    // Use the viewer center supplied for this frame. Three's array camera is the first
    // eye and can keep its previous pose when the runtime loses tracking.
    const head = frame?.getViewerPose(this.referenceSpace)?.transform;
    if (!frame || !head) {
      this.pacing.pause();
      this.selectDown = new WeakMap();
      this.inputEnabled = false;
      this.cancelSpot();
      this.cancelBuildHold(true);
      this.invalidateViewerPose();
      this.resetDwell();
      this.trackedPointerAiming = frame ? this.updateTrackedRays(frame) : false;
      return;
    }
    this.headOrigin.copy(head.position);
    this.viewerPoseValid = true;
    this.buildTool?.setHeadPosition(head.position.x, head.position.z);
    xrRayForward(head.orientation, this.headDirection);
    xrRayUp(head.orientation, this.headUp);
    this.config.actions.onHeadPose?.(this.headOrigin, this.headDirection, this.headUp, timeSeconds);
    this.overlayPosition.copy(this.headOrigin).addScaledVector(this.headDirection, COMFORT_PLANE_M);
    this.fade.position.copy(this.overlayPosition);
    this.fade.quaternion.copy(head.orientation);
    this.vignette.position.copy(this.overlayPosition);
    this.vignette.quaternion.copy(head.orientation);

    const status = this.config.actions.getStatus();
    if (!this.orientationStarted) {
      if (this.applyTeleport(frame)) {
        this.orientationStarted = true;
        this.config.actions.onOrientationStart?.();
      }
      return;
    }
    if (!this.orientationFadeComplete) {
      this.fade.material.opacity = 1 - status.orientationFadeProgress;
      this.orientationFadeComplete = status.orientationFadeComplete;
      this.fade.visible = !this.orientationFadeComplete;
      if (this.orientationFadeComplete) {
        this.hintStart = timeSeconds;
        this.dirty = true;
      }
    } else if (this.intermission) {
      if (!Number.isFinite(this.intermission.startedAt)) this.intermission.startedAt = timeSeconds;
      if (this.intermission.phase === 'out') {
        const p = THREE.MathUtils.clamp((timeSeconds - this.intermission.startedAt) * 1000 / XR_SHOW_INTERMISSION_FADE_MS, 0, 1);
        this.fade.material.opacity = Math.max(this.fade.material.opacity, p);
        this.fade.visible = true;
        if (p >= 1) {
          this.intermission.phase = 'hold';
          this.intermission.startedAt = timeSeconds;
          const callback = this.intermission.onBlackout;
          this.intermission.onBlackout = null;
          try {
            callback?.();
          } catch {
            if (this.intermission) this.intermission.readyToReveal = true;
          }
        }
      } else if (this.intermission.phase === 'hold') {
        this.fade.material.opacity = 1;
        this.fade.visible = true;
        const heldMs = (timeSeconds - this.intermission.startedAt) * 1000;
        if (heldMs >= XR_SHOW_INTERMISSION_WATCHDOG_MS) {
          this.intermission.readyToReveal = true;
        }
        if (this.intermission.readyToReveal && this.applyTeleport(frame)) {
          this.intermission.phase = 'in';
          this.intermission.startedAt = timeSeconds;
          this.dirty = true;
        }
      } else {
        const p = THREE.MathUtils.clamp((timeSeconds - this.intermission.startedAt) * 1000 / XR_SHOW_INTERMISSION_FADE_MS, 0, 1);
        this.fade.material.opacity = 1 - p;
        if (p >= 1) {
          this.intermission = null;
          this.fade.visible = false;
          this.menu.renderOrder = 9_990;
          this.placeMenuForViewpoint();
          this.dirty = true;
        }
      }
    } else if (this.blink) {
      if (!Number.isFinite(this.blinkStarted)) this.blinkStarted = timeSeconds;
      const p = THREE.MathUtils.clamp((timeSeconds - this.blinkStarted) * 1000 / XR_SHOW_SNAP_FADE_MS, 0, 1);
      this.fade.material.opacity = this.blink === 'out' ? p : 1 - p;
      if (p >= 1) {
        if (this.blink === 'out' && this.applyTeleport(frame)) {
          this.blink = 'in';
          this.blinkStarted = timeSeconds;
        } else if (this.blink === 'in') {
          this.blink = null;
          this.blinkDestination = null;
          this.fade.visible = false;
          this.menu.renderOrder = 9_990;
          this.placeMenuForViewpoint();
          this.dirty = true;
        }
      }
    }

    this.inputEnabled = this.viewerPoseValid && this.orientationFadeComplete && this.blink === null && this.intermission === null;
    const lookDown = this.lookDown ? this.headDirection.y < -XR_SHOW_LOOK_DOWN_OFF : this.headDirection.y < -XR_SHOW_LOOK_DOWN_ON;
    this.lookDown = lookDown;
    const inputSources = this.session.inputSources;
    if (this.buildStickGuard !== 0 && !this.buildHoldSource) {
      for (let i = 0; i < inputSources.length && i < 8; i++) {
        const source = inputSources[i];
        if (source.targetRayMode !== 'tracked-pointer') continue;
        const hand = this.buildStickHand(source);
        if ((this.buildStickGuard & hand) === 0) continue;
        const axes = this.readBuildStick(source);
        // Match the stick release threshold. An untracked neutral sample cannot clear this guard.
        if (axes && Math.abs(axes[2]) <= 0.35 && Math.abs(axes[3]) <= 0.35
            && frame.getPose(source.targetRaySpace, this.referenceSpace)) {
          this.buildStickGuard &= ~hand;
        } else {
          this.pad.latched |= 1 << i;
        }
      }
    }
    const padBits = stepXrShowPad(this.pad, inputSources, this.inputEnabled && !this.buildHoldSource);
    if (padBits !== 0) this.applyPad(padBits);
    if ((this.page === 'closed' || (this.page === 'build' && this.spotPick)) && !this.dirty && this.inputEnabled &&
      this.closedSig(status, this.hintVisible(timeSeconds)) !== this.closedSignature) this.dirty = true;
    if (this.intermission !== null || (this.blink !== null && this.blinkDestination)) {
      this.menu.renderOrder = 10_005;
      this.positionMenu(this.headOrigin, flatYaw(this.headDirection, this.tabYaw));
    } else if (!this.menuOpen) {
      this.menu.renderOrder = 9_990;
      this.tabYaw = flatYaw(this.headDirection, this.tabYaw);
      this.positionMenu(this.headOrigin, this.tabYaw, XR_SHOW_CLOSED_OFFSET_Y_M);
    } else {
      this.menu.renderOrder = 9_990;
    }
    this.trackedPointerAiming = this.updateTrackedRays(frame);
    this.updateSpotRing(frame);
    if (this.buildTool && this.page === 'build' && !this.spotPick && this.inputEnabled) {

      if (this.buildHoldSource) {
        const hs = this.buildHoldSource;
        const sourceMissing = hs.targetRayMode === 'tracked-pointer' && !Array.prototype.includes.call(inputSources, hs);
        if (!this.buildTool.status().holding || sourceMissing) {
          this.cancelBuildHold(sourceMissing);
        } else {
          const pose = frame.getPose(hs.targetRaySpace, this.referenceSpace)?.transform;
          if (!pose) {
            this.clearBuildHaptic(hs);
            this.buildTool.suspendAim();
            this.buildStickNeedsCenter = true;
          } else {
            this.buildTool.aim(pose.position, xrRayForward(pose.orientation, this.spotRayDirection));
            const axes = this.readBuildStick(hs);
            if (axes) this.buildStickHadAxes = true;
            else if (hs.targetRayMode === 'tracked-pointer' && this.buildStickHadAxes) this.buildStickNeedsCenter = true;
            if (this.buildStickNeedsCenter) {
              if (axes) {
                // Keep both axes latched until genuine centered axes arrive on a posed frame.
                this.heldStick.latchedX = true;
                this.heldStick.latchedY = true;
                stepXrHeldStick(this.heldStick, hs);
                this.buildStickNeedsCenter = this.heldStick.latchedX || this.heldStick.latchedY;
                if (!this.buildStickNeedsCenter && hs.targetRayMode === 'tracked-pointer') {
                  this.buildStickGuard &= ~this.buildStickHand(hs);
                }
              }
            } else {
              const { turn, lift } = stepXrHeldStick(this.heldStick, hs);
              if (turn !== 0 || lift !== 0) {
                const ok = this.buildTool.nudgeHeld(turn, lift);
                if (!ok) this.pulseBuildInvalid(hs);
                this.dirty = true;
              }
            }
          }
        }
      } else {
        const bStatus = this.buildTool.status();
        const sources = this.session.inputSources;
        let hoverFound: number | null = null;
        let armedAimMissing = false;
        for (let i = 0; i < sources.length; i++) {
          if (sources[i].targetRayMode !== 'tracked-pointer') continue;
          const pose = frame.getPose(sources[i].targetRaySpace, this.referenceSpace)?.transform;
          if (!pose) {
            armedAimMissing = true;
            continue;
          }
          const dir = xrRayForward(pose.orientation, this.spotRayDirection);
          if (bStatus.armed) {
            armedAimMissing = false;
            this.buildTool.aim(pose.position, dir);
            break;
          }
          const localHit = this.menuRayHit(pose.position, dir);
          if (!localHit) {
            const hitId = this.buildTool.hover(pose.position, dir);
            if (hitId !== null) {
              hoverFound = hitId;
              if (hitId !== this.lastBuildHoverId) {
                pulseXrShowHaptic(sources[i], false);
              }
              break;
            }
          }
        }
        if (bStatus.armed && armedAimMissing) this.buildTool.suspendAim();
        this.lastBuildHoverId = hoverFound;
        // Look-away auto-follow after > 60 deg for >= 1 s (never during a hold)
        const fwdLen = Math.hypot(this.headDirection.x, this.headDirection.z);
        if (fwdLen > 0.001) {
          const dot = (this.headDirection.x * -Math.sin(this.tabYaw) + this.headDirection.z * -Math.cos(this.tabYaw)) / fwdLen;
          if (dot < 0.5) {
            if (!Number.isFinite(this.buildLookAwaySince)) this.buildLookAwaySince = timeSeconds;
            else if (timeSeconds - this.buildLookAwaySince >= 1.0) {
              this.tabYaw = flatYaw(this.headDirection, this.tabYaw);
              this.positionMenu(this.headOrigin, this.tabYaw, XR_SHOW_CLOSED_OFFSET_Y_M);
              this.buildLookAwaySince = NaN;
            }
          } else {
            this.buildLookAwaySince = NaN;
          }
        }
      }
    }
    const nowMs = timeSeconds * 1000;
    const hit = this.inputEnabled && !this.buildHoldSource ? this.menuRayHit(this.headOrigin, this.headDirection) : null;
    this.advanceDwell(hit, nowMs);
    const buildStatus = this.page === 'build' && !this.spotPick && !this.intermission && !(this.blink && this.blinkDestination)
      ? this.buildTool?.status() ?? null
      : null;
    if (this.dirty || this.buildStatusChanged(buildStatus)
        || this.menuOpen && nowMs - this.lastStatusDrawMs >= 250) {
      this.drawMenu(status, nowMs, buildStatus);
    }
  }

  /** Test hook only: bring up the page that holds `id`, so a test can press it without clicking through the menu. */
  private showPageForTest(id: string) {
    if (this.activeButtons().some(control => control.id === id)) return;
    hintSpent = true;
    if (id === 'show-hud') {
      this.page = 'closed';
      this.lookDown = true;
    } else {
      const status = this.config.actions.getStatus();
      const quick = this.quickControls[status.audioRetryNeeded ? 1 : 0];
      const page: XrShowPage = quick.some(control => control.id === id) ? 'quick' : 'full';
      if (this.page === 'closed') this.positionMenu(this.headOrigin, flatYaw(this.headDirection, this.tabYaw));
      this.page = page;
    }
    this.dirty = true;
  }

  public activateForTest(id: string) {
    this.showPageForTest(id);
    const button = this.activeButtons().find(control => control.id === id);
    if (!button) throw new Error(`Unknown or unavailable XR Show control ${id}`);
    if (this.inputEnabled) this.activate(button.id);
  }

  private testRay(id: XrShowControlId) {
    this.showPageForTest(id);
    const button = this.activeButtons().find(control => control.id === id);
    if (!button) throw new Error(`Unknown or unavailable XR Show control ${id}`);
    const position = this.menu.localToWorld(new THREE.Vector3(
      (button.x + button.width / 2) / CANVAS_WIDTH - 0.5,
      0.5 - (button.y + button.height / 2) / CANVAS_HEIGHT,
      HUD_DISTANCE_M,
    ));
    return new XRRigidTransform(position, this.menu.quaternion);
  }

  public gazeForTest(id: XrShowControlId | null, nowMs: number) {
    if (!this.inputEnabled) return this.dwell.progress;
    const transform = id && this.testRay(id);
    const hit = transform ? this.menuRayHit(transform.position, xrRayForward(transform.orientation, this.pointerDirection)) : null;
    this.advanceDwell(hit, nowMs);
    return this.dwell.progress;
  }

  private testTransient: {
    inputSource: XRInputSource;
    frame: XRFrame;
  } | null = null;

  public transientPointerForTest(
    id: XrShowControlId,
    mode: 'transient-pointer' | 'tracked-pointer' | 'gaze' = 'transient-pointer',
    options?: {
      cancel?: boolean;
      releaseId?: XrShowControlId;
      releaseOffMenu?: boolean;
      gamepadIndex?: number;
      hold?: boolean;
      finishHold?: boolean;
    },
  ) {
    if (options?.finishHold) {
      const held = this.testTransient;
      this.testTransient = null;
      if (!held) return;
      this.session.dispatchEvent(Object.assign(new Event('select'), { inputSource: held.inputSource, frame: held.frame }));
      this.session.dispatchEvent(Object.assign(new Event('selectend'), { inputSource: held.inputSource, frame: held.frame }));
      return;
    }
    const startTransform = this.testRay(id);
    const releaseTransform = options?.releaseOffMenu
      ? new XRRigidTransform(
          this.menu.localToWorld(new THREE.Vector3(2, 2, HUD_DISTANCE_M)),
          this.menu.quaternion,
        )
      : options?.releaseId ? this.testRay(options.releaseId) : startTransform;
    let currentTransform = startTransform;
    const targetRaySpace = {};
    const srcGamepad = options?.gamepadIndex !== undefined ? this.session.inputSources[options.gamepadIndex]?.gamepad : undefined;
    const inputSource = { targetRayMode: mode, targetRaySpace, ...(srcGamepad ? { gamepad: srcGamepad } : {}) };
    const frame = {
      getPose: (space: XRSpace, referenceSpace: XRReferenceSpace) =>
        space === targetRaySpace && referenceSpace === this.referenceSpace ? { transform: currentTransform } : null,
    };
    this.session.dispatchEvent(Object.assign(new Event('selectstart'), { inputSource, frame }));
    if (options?.hold) {
      this.testTransient = {
        inputSource: inputSource as unknown as XRInputSource,
        frame: frame as unknown as XRFrame,
      };
      return;
    }
    if (!options?.cancel) {
      currentTransform = releaseTransform;
      this.session.dispatchEvent(Object.assign(new Event('select'), { inputSource, frame }));
    }
    this.session.dispatchEvent(Object.assign(new Event('selectend'), { inputSource, frame }));
  }

  public get currentSeat(): XrShowViewpoint {
    return this.currentViewpoint;
  }

  public diagnostics() {
    return {
      currentViewpoint: this.currentViewpoint.id,
      menuOpen: this.menuOpen,
      menuPage: this.page,
      menuVisible: this.menu.visible,
      lookDown: this.lookDown,
      hintVisible: this.page === 'closed' && Number.isFinite(this.hintStart) && !hintSpent,
      eyeMode: this.eyeMode,
      yawOffsetDeg: Math.round(this.yawOffset * 180 / Math.PI),
      vignette: this.vignette.visible,
      inputEnabled: this.inputEnabled,
      inputTier: this.inputTier,
      trackedPointerAiming: this.trackedPointerAiming,
      gazeDwellProgress: this.dwell.progress,
      orientationFadeComplete: this.orientationFadeComplete,
      blink: this.blink,
      intermission: this.intermission?.phase ?? null,
      destinationLabel: this.blinkDestination,
      menuRenderOrder: this.menu.renderOrder,
      ownedTextures: 1,
      controllerCount: this.rayVisuals.length,
      smoothLocomotion: false,
      spotActive: this.spotRing.visible,
      spotPick: this.spotPick,
      spotValid: Boolean(this.lastSpot?.viewpoint),
      spotPos: this.lastSpot ? { x: this.lastSpot.x, y: this.lastSpot.y, z: this.lastSpot.z } : null,
      buildHoldActive: Boolean(this.buildHoldSource),
      buildToolStatus: this.buildTool?.status() ?? null,
      safetyLabel: XR_SHOW_SAFETY_LABEL,
      buttons: this.activeButtons().map(button => button.id),
      menuRects: this.activeButtons().map(button => ({ ...button })),
      menuWidth: HUD_WIDTH_M,
      menuHeight: HUD_HEIGHT_M,
      canvasWidth: CANVAS_WIDTH,
      canvasHeight: CANVAS_HEIGHT,
      menuPose: {
        position: { x: this.menu.position.x, y: this.menu.position.y, z: this.menu.position.z },
        orientation: { x: this.menu.quaternion.x, y: this.menu.quaternion.y, z: this.menu.quaternion.z, w: this.menu.quaternion.w },
      },
    };
  }

  public dispose() {
    this.selectDown = new WeakMap();
    this.testTransient = null;
    this.clearBuildHaptic();
    this.cancelSpot();
    this.cancelBuildHold();
    this.buildTool?.root.removeFromParent();
    this.buildTool = null;
    this.session.removeEventListener('selectstart', this.handleSelectStart);
    this.session.removeEventListener('select', this.handleSelect);
    this.session.removeEventListener('selectend', this.handleSelectEnd);
    this.session.removeEventListener('squeezestart', this.handleSqueezeStart);
    this.session.removeEventListener('squeezeend', this.handleSqueezeEnd);
    this.session.removeEventListener('inputsourceschange', this.handleInputSourcesChange);
    this.session.removeEventListener('end', this.handleSessionEnd);
    this.root.removeFromParent();
    this.menu.geometry.dispose();
    this.menu.material.dispose();
    this.texture.dispose();
    this.fade.geometry.dispose();
    this.fade.material.dispose();
    this.vignette.geometry.dispose();
    this.vignette.material.dispose();
    this.rayGeometry.dispose();
    this.rayMaterial.dispose();
    this.ringGeometry.dispose();
    this.ringMaterial.dispose();
    this.spotRingGeometry.dispose();
    this.spotRingMaterial.dispose();
    this.gazeArcGeometry.dispose();
    this.gazeArcMaterial.dispose();
    this.gazeRingMaterial.dispose();
  }
}
