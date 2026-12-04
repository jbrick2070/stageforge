import { isLogicalDmxUniverse } from '../data/dmxUniverses';

export const ARTNET_PREVIEW_TIMEOUT_MS = 3000;
export const SACN_PREVIEW_TIMEOUT_MS = 2500;
export type PreviewLevelSource = 'desk' | 'external';
type PreviewTiming = 'pending' | 'ready' | 'unavailable';

export interface ExternalLevelSample {
  sequence: number;
  acceptedAtLower: number;
  deadline: number;
  data: Uint8Array;
  slotSampleAtMs?: Float64Array;
}

const equalAuthority = (a: DmxAuthorityBridge | null, b: DmxAuthorityBridge) =>
  a !== null && a.revision === b.revision && a.generation === b.generation;

/** Renderer-only monitor metadata admitted for visual use. No authored or output buffers. */
export class ArtNetPreviewLevels {
  source: PreviewLevelSource = 'desk';
  timing: PreviewTiming = 'pending';
  documentEpoch = 0;
  authority: DmxAuthorityBridge | null = null;
  private sacn = false;
  private requestedAt = 0;
  private anchorMs = 0;
  private offsetLower = 0;
  private lastSentAt = -Infinity;
  private readonly mappings = new Map<number, ArtNetInputMappingBridge>();
  private readonly seen = new Float64Array(17);
  private readonly sampleTimes = new Float64Array(17);
  private readonly samples: (ExternalLevelSample | null)[] = Array(17).fill(null);

  begin(authority: DmxAuthorityBridge, mappings: readonly ArtNetInputMappingBridge[], requestedAt: number, protocol?: 'sacn'): void {
    this.end();
    this.authority = authority;
    this.sacn = protocol === 'sacn';
    this.requestedAt = requestedAt;
    for (const mapping of mappings) this.mappings.set(mapping.universe, mapping);
  }

  acceptAnchor(authority: DmxAuthorityBridge, anchorMs: number, now: number): void {
    if (!equalAuthority(this.authority, authority) || this.timing !== 'pending') return;
    const transit = now - this.requestedAt;
    const offset = this.requestedAt - anchorMs;
    if (!Number.isFinite(anchorMs) || anchorMs < 0 || !Number.isFinite(transit) || !Number.isFinite(offset) ||
        transit < 0 || transit >= this.timeoutMs) {
      this.timing = 'unavailable';
      return;
    }
    this.anchorMs = anchorMs;
    this.offsetLower = offset;
    this.timing = 'ready';
  }

  acceptBatch(batch: ArtNetInputBatchBridge, now: number): void {
    if (this.timing !== 'ready' || !equalAuthority(this.authority, batch.authority)) return;
    const sentAt = batch.sentAtMs;
    if (!Number.isFinite(now) || !Number.isFinite(sentAt) || sentAt < this.anchorMs || sentAt < this.lastSentAt ||
        sentAt + this.offsetLower > now || batch.rows.length > 16) {
      this.samples.fill(null);
      return;
    }
    this.lastSentAt = sentAt;
    for (const row of batch.rows) {
      const universe = row.universe;
      const mapping = this.mappings.get(universe);
      if (!isLogicalDmxUniverse(universe) || !mapping || row.sender !== mapping.sender ||
          row.portAddress !== mapping.portAddress) continue;
      const sequence = row.sampleSeq;
      if (sequence === null) {
        this.seen[universe] = Infinity; // this generation exhausted its sequence representation
        this.samples[universe] = null;
        continue;
      }
      if (!Number.isSafeInteger(sequence) || sequence < 0) {
        this.samples[universe] = null;
        continue;
      }
      const last = this.seen[universe];
      if (sequence < last) continue;
      if (row.state !== 'active') {
        this.seen[universe] = sequence;
        this.samples[universe] = null;
        continue;
      }
      if (sequence === 0 || sequence === last) continue; // repeated rows never refresh a deadline
      this.seen[universe] = sequence;
      this.samples[universe] = null;
      // An sACN fallback retains its original timestamp.
      const { ageMs, sampleAtMs, slotSampleAtMs } = row;
      if (ageMs === null || sampleAtMs === null || !Number.isFinite(ageMs) || ageMs < 0 ||
          !Number.isFinite(sampleAtMs) || sampleAtMs < this.anchorMs || sampleAtMs > sentAt ||
          (!this.sacn && sampleAtMs < this.sampleTimes[universe]) || ageMs !== Math.floor(sentAt - sampleAtMs) ||
          row.data.byteLength !== 512 || (this.sacn && slotSampleAtMs?.length !== 512)) continue;
      this.sampleTimes[universe] = sampleAtMs;
      const acceptedAtLower = sampleAtMs + this.offsetLower;
      const deadline = Math.min(now - ageMs, acceptedAtLower) + this.timeoutMs;
      if (Number.isFinite(deadline) && now < deadline) {
        this.samples[universe] = { sequence, acceptedAtLower, deadline, data: row.data,
          slotSampleAtMs: this.sacn ? slotSampleAtMs : undefined };
      }
    }
  }

  private get timeoutMs(): number {
    return this.sacn ? SACN_PREVIEW_TIMEOUT_MS : ARTNET_PREVIEW_TIMEOUT_MS;
  }

  latestSequence(universe: number): number { return this.seen[universe] ?? 0; }

  read(universe: number, now: number): ExternalLevelSample | null {
    const sample = this.samples[universe];
    return sample && Number.isFinite(now) && now < sample.deadline ? sample : null;
  }

  slotAcceptedAt(sample: ExternalLevelSample, slot: number, now: number): number {
    if (!sample.slotSampleAtMs || sample.data[slot] === 0) return sample.acceptedAtLower;
    // A newer source on another slot cannot refresh this level or clear its repatch guard.
    return this.sacnSlotAcceptedAt(sample, slot, now);
  }

  private sacnSlotAcceptedAt(sample: ExternalLevelSample, slot: number, now: number): number {
    const timestamp = sample.slotSampleAtMs![slot];
    const acceptedAt = timestamp + this.offsetLower;
    return Number.isFinite(timestamp) && timestamp >= this.anchorMs && acceptedAt <= sample.acceptedAtLower &&
      now < acceptedAt + SACN_PREVIEW_TIMEOUT_MS ? acceptedAt : -Infinity;
  }

  /** Admit a fixture's entire span, including zero-valued position/fine slots. */
  fixtureFrame(universe: number, baseSlot: number, width: number, now: number, changedAt: number,
    priorAuthority: DmxAuthorityBridge | null, priorSequence: number): Uint8Array | null {
    const sample = this.read(universe, now);
    if (!sample || baseSlot < 0 || width < 1 || baseSlot + width > sample.data.length ||
        sample.acceptedAtLower <= changedAt ||
        (this.authority && equalAuthority(priorAuthority, this.authority) && sample.sequence <= priorSequence)) return null;
    if (sample.slotSampleAtMs) {
      for (let slot = baseSlot; slot < baseSlot + width; slot++) {
        if (this.sacnSlotAcceptedAt(sample, slot, now) <= changedAt) return null;
      }
    }
    return sample.data;
  }

  end(): void {
    this.authority = null;
    this.lastSentAt = -Infinity;
    this.timing = 'pending';
    this.mappings.clear();
    this.seen.fill(0);
    this.sampleTimes.fill(0);
    this.samples.fill(null);
  }

  resetDocument(): void {
    this.source = 'desk';
    this.documentEpoch++;
    this.end();
  }
}
