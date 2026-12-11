import type { PsnInfoTracker, PsnPacket, PsnVector3 } from './psnProtocol';

export const PSN_METERS_PER_UNIT = Object.freeze({ m: 1, cm: 0.01, mm: 0.001, ft: 0.3048, in: 0.0254 });
export type PsnUnits = keyof typeof PSN_METERS_PER_UNIT;
type Axis = keyof PsnVector3;
export type PsnAxisChannel = Axis | `-${Axis}`;
export type PsnAxisMap = Record<Axis, PsnAxisChannel>;

export const PSN_AXIS_PRESETS = {
  'psn-yup': { x: 'x', y: 'y', z: 'z' },
  'psn-zup': { x: 'x', y: 'z', z: '-y' },
} as const satisfies Record<string, PsnAxisMap>;

export interface PsnCalibration {
  units: PsnUnits;
  axisMap: PsnAxisMap;
  originOffsetM: PsnVector3;
  orientationOffsetDeg: { rx: number; ry: number; rz: number };
  orientationMode: 'euler-rad' | 'euler-deg' | 'ignore';
  timebaseMode: 'packet-timestamp' | 'local-receive';
  staleTimeoutMs: number;
}

export const PSN_MIN_STALE_MS = 200;
export const PSN_MAX_STALE_MS = 10_000;
const DEFAULT_STALE_MS = 1_000;
const MAX_DISCOVERED_TRACKERS = 512;

export const createPsnCalibration = (): PsnCalibration => ({
  units: 'm', axisMap: { ...PSN_AXIS_PRESETS['psn-yup'] }, originOffsetM: { x: 0, y: 0, z: 0 },
  // The v2.03 wire field describes an axis-angle vector. Only opt in to interpreting Euler feeds.
  orientationOffsetDeg: { rx: 0, ry: 0, rz: 0 }, orientationMode: 'ignore',
  timebaseMode: 'packet-timestamp', staleTimeoutMs: DEFAULT_STALE_MS,
});

export interface PsnResolvedPose {
  position: PsnVector3;
  /** The snapshot is immutable and shared across reads until the next sample or calibration change. */
  rotationDeg: Readonly<PsnVector3> | null;
}

export type PsnTrackingStatus = 'off' | 'listening' | 'tracking' | 'tracking-lost';

export interface PsnPreviewDiagnostics {
  status: PsnTrackingStatus;
  propId: string | null;
  trackerId: number | null;
  trackers: readonly Readonly<PsnInfoTracker>[];
  accepted: number;
  droppedReordered: number;
  droppedExpired: number;
  lastTimestampUs: string | null;
}

const sourceAxis = (axis: PsnAxisChannel) => axis.replace('-', '');

function mapChannel(value: PsnVector3, channel: PsnAxisChannel): number {
  if (channel[0] === '-') return -value[channel[1] as Axis];
  return value[channel as Axis];
}

function remap(value: PsnVector3, axes: PsnAxisMap, scale: number): PsnVector3 {
  return {
    x: mapChannel(value, axes.x) * scale,
    y: mapChannel(value, axes.y) * scale,
    z: mapChannel(value, axes.z) * scale,
  };
}

function finiteVector(value: PsnVector3): boolean {
  return Number.isFinite(value.x) && Number.isFinite(value.y) && Number.isFinite(value.z);
}

function normalizeCalibration(value: PsnCalibration): PsnCalibration | null {
  const { units, axisMap, originOffsetM, orientationOffsetDeg, orientationMode, timebaseMode, staleTimeoutMs } = value;
  const axes = [axisMap.x, axisMap.y, axisMap.z];
  if (!Object.hasOwn(PSN_METERS_PER_UNIT, units) || !axes.every(axis => /^-?[xyz]$/.test(axis)) ||
      new Set(axes.map(sourceAxis)).size !== 3 || !finiteVector(originOffsetM) ||
      ![orientationOffsetDeg.rx, orientationOffsetDeg.ry, orientationOffsetDeg.rz, staleTimeoutMs].every(Number.isFinite) ||
      !['euler-rad', 'euler-deg', 'ignore'].includes(orientationMode) ||
      !['packet-timestamp', 'local-receive'].includes(timebaseMode)) return null;
  return { units, axisMap: { ...axisMap }, originOffsetM: { ...originOffsetM }, orientationOffsetDeg: { ...orientationOffsetDeg },
    orientationMode, timebaseMode, staleTimeoutMs: Math.min(PSN_MAX_STALE_MS, Math.max(PSN_MIN_STALE_MS, staleTimeoutMs)) };
}

interface PsnSample {
  position: PsnVector3;
  orientation?: PsnVector3;
  localAtMs: number;
  packetAtMs: number;
}

function resolvePose(sample: PsnSample, calibration: PsnCalibration): PsnResolvedPose {
  const { axisMap, units, originOffsetM, orientationMode, orientationOffsetDeg: offset } = calibration;
  const position = remap(sample.position, axisMap, PSN_METERS_PER_UNIT[units]);
  position.x += originOffsetM.x;
  position.y += originOffsetM.y;
  position.z += originOffsetM.z;
  if (!sample.orientation || orientationMode === 'ignore') return { position, rotationDeg: null };
  const rotationDeg = remap(sample.orientation, axisMap, orientationMode === 'euler-rad' ? 180 / Math.PI : 1);
  rotationDeg.x += offset.rx;
  rotationDeg.y += offset.ry;
  rotationDeg.z += offset.rz;
  return { position, rotationDeg: Object.freeze(rotationDeg) };
}

/**
 * A session-only overlay for one authored prop. Wire timestamps are relative to server boot,
 * so the packet clock is mapped onto local monotonic time using the lowest observed receive delay.
 * Packet mode includes transport delay and any time between tracker capture and packet send.
 * Local mode expires using receive time alone. Neither mode accepts a rewind or a replayed
 * sample. A timeout holds the last pose; only an accepted sample or explicit user action moves it.
 */
export class PsnPreviewController {
  private active = false;
  private boundPropId: string | null = null;
  private boundTrackerId: number | null = null;
  private boundAtMs = 0;
  private calibration = createPsnCalibration();
  private clockAnchor: { timestampUs: bigint; atMs: number } | null = null;
  private lastPacket: { timestampUs: bigint; frameId: number } | null = null;
  private lastTrackerTimestampUs: bigint | null = null;
  private sample: PsnSample | null = null;
  private pose: PsnResolvedPose | null = null;
  private readonly discovered = new Map<number, Readonly<PsnInfoTracker>>();
  private trackerList: readonly Readonly<PsnInfoTracker>[] | null = null;
  private accepted = 0;
  private droppedReordered = 0;
  private droppedExpired = 0;

  get propId(): string | null { return this.boundPropId; }

  start(nowMs: number): void {
    this.clearRun();
    this.active = true;
    this.boundAtMs = nowMs;
  }

  stop(): void {
    this.active = false;
    this.clearSample();
  }

  reset(): void {
    this.active = false;
    this.clearRun();
    this.boundPropId = null;
    this.boundTrackerId = null;
    this.calibration = createPsnCalibration();
  }

  bind(propId: string | null, trackerId: number | null, nowMs: number): void {
    if (propId === this.boundPropId && trackerId === this.boundTrackerId) return;
    this.boundPropId = propId;
    this.boundTrackerId = trackerId;
    this.boundAtMs = nowMs;
    this.clearSample();
  }

  setCalibration(calibration: PsnCalibration): boolean {
    const normalized = normalizeCalibration(calibration);
    if (!normalized) return false;
    this.applyCalibration(normalized);
    return true;
  }

  calibrateToStageMarker(marker: PsnVector3, nowMs?: number): PsnCalibration | null {
    if (!this.sample || !finiteVector(marker) || (nowMs !== undefined && this.status(nowMs) !== 'tracking')) return null;
    const { axisMap, units } = this.calibration;
    const position = remap(this.sample.position, axisMap, PSN_METERS_PER_UNIT[units]);
    const originOffsetM = { x: marker.x - position.x, y: marker.y - position.y, z: marker.z - position.z };
    const next = { ...this.calibration, originOffsetM };
    return this.setCalibration(next) ? next : null;
  }

  receive(packet: PsnPacket, receivedAtMs: number, nowMs = receivedAtMs): void {
    if (!this.active) return;
    if (packet.kind === 'info') {
      for (const tracker of packet.trackers) this.discover(tracker.id, tracker.name);
      return;
    }
    for (const tracker of packet.trackers) this.discover(tracker.id);
    if (this.boundPropId === null || this.boundTrackerId === null) return;
    const tracker = packet.trackers.find(row => row.id === this.boundTrackerId);
    if (!tracker?.position || tracker.validity === 0) return;

    const { timestampUs, frameId } = packet;
    const trackerTimestampUs = tracker.timestampUs ?? timestampUs;
    if (typeof timestampUs !== 'bigint' || typeof trackerTimestampUs !== 'bigint' ||
        timestampUs < 0n || trackerTimestampUs < 0n || trackerTimestampUs > timestampUs ||
        !Number.isFinite(nowMs) || !Number.isFinite(receivedAtMs) || receivedAtMs > nowMs || receivedAtMs < this.boundAtMs) {
      this.droppedExpired++;
      return;
    }

    // Tracker rows are self-contained, including rows from split frames. Only packets carrying
    // the selected row advance its sequence. A repeated tracker timestamp cannot renew it.
    if (this.lastPacket) {
      const delta = (frameId - this.lastPacket.frameId) & 255;
      if (timestampUs < this.lastPacket.timestampUs ||
          (timestampUs === this.lastPacket.timestampUs && (delta === 0 || delta > 127)) ||
          (this.lastTrackerTimestampUs !== null && (trackerTimestampUs < this.lastTrackerTimestampUs ||
            (tracker.timestampUs !== undefined && trackerTimestampUs === this.lastTrackerTimestampUs)))) {
        this.droppedReordered++;
        return;
      }
    }

    const estimatedSentAtMs = this.clockAnchor
      ? this.clockAnchor.atMs + Number(timestampUs - this.clockAnchor.timestampUs) / 1000
      : receivedAtMs;
    const packetAtMs = Math.min(estimatedSentAtMs, receivedAtMs) - Number(timestampUs - trackerTimestampUs) / 1000;
    const freshnessAt = this.calibration.timebaseMode === 'local-receive' ? receivedAtMs : packetAtMs;
    if (nowMs - freshnessAt >= this.calibration.staleTimeoutMs) {
      this.droppedExpired++;
      return;
    }
    if (!this.clockAnchor || estimatedSentAtMs > receivedAtMs) this.clockAnchor = { timestampUs, atMs: receivedAtMs };

    this.accepted++;
    this.lastPacket = { timestampUs, frameId };
    this.lastTrackerTimestampUs = trackerTimestampUs;
    this.sample = { position: { ...tracker.position }, orientation: tracker.orientation && { ...tracker.orientation },
      localAtMs: receivedAtMs, packetAtMs };
    this.pose = resolvePose(this.sample, this.calibration);
  }

  /** Caller owns the output position. Even on tracking loss this lookup allocates nothing. */
  samplePropPose(propId: string, nowMs: number, outPose: PsnResolvedPose): boolean {
    if (!this.active || !this.pose || propId !== this.boundPropId || !Number.isFinite(nowMs)) return false;
    outPose.position.x = this.pose.position.x;
    outPose.position.y = this.pose.position.y;
    outPose.position.z = this.pose.position.z;
    outPose.rotationDeg = this.pose.rotationDeg;
    return true;
  }

  diagnostics(nowMs: number): PsnPreviewDiagnostics {
    this.trackerList ??= Object.freeze([...this.discovered.values()].sort((a, b) => a.id - b.id));
    return { status: this.status(nowMs), propId: this.boundPropId, trackerId: this.boundTrackerId,
      trackers: this.trackerList, accepted: this.accepted, droppedReordered: this.droppedReordered,
      droppedExpired: this.droppedExpired, lastTimestampUs: this.lastPacket?.timestampUs.toString() ?? null };
  }

  private applyCalibration(calibration: PsnCalibration): void {
    this.calibration = calibration;
    if (this.sample) this.pose = resolvePose(this.sample, calibration);
  }

  private status(nowMs: number): PsnTrackingStatus {
    if (!this.active) return 'off';
    if (this.boundPropId === null || this.boundTrackerId === null) return 'listening';
    const sampleAtMs = this.calibration.timebaseMode === 'local-receive' ? this.sample?.localAtMs : this.sample?.packetAtMs;
    if (nowMs - (sampleAtMs ?? this.boundAtMs) >= this.calibration.staleTimeoutMs) return 'tracking-lost';
    return this.pose ? 'tracking' : 'listening';
  }

  private discover(id: number, name?: string): void {
    const prior = this.discovered.get(id);
    if (prior ? name === undefined || name === prior.name : this.discovered.size >= MAX_DISCOVERED_TRACKERS) return;
    this.discovered.set(id, Object.freeze(name === undefined ? { id } : { id, name }));
    this.trackerList = null;
  }

  private clearSample(): void {
    this.pose = null;
    this.sample = null;
    this.clockAnchor = null;
    this.lastPacket = null;
    this.lastTrackerTimestampUs = null;
  }

  private clearRun(): void {
    this.clearSample();
    this.discovered.clear();
    this.trackerList = null;
    this.accepted = 0;
    this.droppedReordered = 0;
    this.droppedExpired = 0;
  }
}
