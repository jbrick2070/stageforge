import * as THREE from 'three';

export interface XrRoomTintInput {
  readonly dt: number;
  readonly dark: boolean;
  readonly power: number;
  readonly led: number;
  readonly blinder: number;
  readonly primary: THREE.Color;
  readonly accent: THREE.Color;
}

const clamp01 = (v: number) => (!Number.isFinite(v) || v <= 0 ? 0 : v >= 1 ? 1 : v);

/**
 * Headset-only room tint driven by the live show palette. Zero per-frame allocations.
 * Instant black on dark/blackout; smoothed colour transitions so chases never flicker the room.
 */
export class XrRoomTint {
  public level = 0;
  public lift = 1;
  public readonly sky = new THREE.Color();
  public readonly ground = new THREE.Color();
  private readonly heldPrimary = new THREE.Color();
  private readonly heldAccent = new THREE.Color();
  private readonly norm = new THREE.Color();
  private hasPrimary = false;
  private hasAccent = false;

  public reset(): void {
    this.level = 0;
    this.lift = 1;
    this.hasPrimary = false;
    this.hasAccent = false;
  }

  private updateColor(src: THREE.Color, held: THREE.Color, has: boolean, alpha: number): boolean {
    const peak = Math.max(src.r, src.g, src.b);
    if (!Number.isFinite(peak) || peak < 0.001) return has;
    this.norm.setRGB(src.r / peak, src.g / peak, src.b / peak);
    if (!has) held.copy(this.norm);
    else held.lerp(this.norm, alpha);
    return true;
  }

  public step(input: XrRoomTintInput, baseSky: THREE.Color, baseGround: THREE.Color): void {
    const dt = Number.isFinite(input.dt) ? Math.max(0, Math.min(0.25, input.dt)) : 0;
    if (input.dark) {
      this.level = 0;
    } else {
      const target = clamp01(
        Math.max(0, input.power) * 0.85 + Math.max(0, input.led) * 0.55 + Math.max(0, input.blinder) * 0.65,
      );
      const rate = target > this.level ? 4.5 : 14;
      this.level = clamp01(this.level + (target - this.level) * (1 - Math.exp(-dt * rate)));
    }

    const colorAlpha = 1 - Math.exp(-dt * 3);
    this.hasPrimary = this.updateColor(input.primary, this.heldPrimary, this.hasPrimary, colorAlpha);
    this.hasAccent = this.updateColor(input.accent, this.heldAccent, this.hasAccent, colorAlpha);

    this.sky.copy(baseSky);
    if (this.hasPrimary) this.sky.lerp(this.heldPrimary, 0.55 * this.level);
    this.ground.copy(baseGround);
    if (this.hasAccent) this.ground.lerp(this.heldAccent, 0.35 * this.level);
    this.lift = 1 + 0.9 * this.level;
  }
}
