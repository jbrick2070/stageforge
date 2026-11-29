import type { MotorMode, TrussPodConfig } from '../types/show';

export const hasHoistTravel = (pod: TrussPodConfig) => pod.motorMaxY > pod.motorMinY;
export const canMoveHoistHeight = (pod: TrussPodConfig) => pod.motorized && hasHoistTravel(pod);

export const usesMotorPatternSpeed = (mode: MotorMode) =>
  mode === 'v_tilt' || mode === 'wave' || mode === 'breathe';

export function toggleTrussMotor(pod: TrussPodConfig): Partial<TrussPodConfig> {
  if (pod.motorized || hasHoistTravel(pod)) return { motorized: !pod.motorized };

  // Give a fixed-height truss up to one metre of travel below its current trim.
  return {
    motorized: true,
    motorMinY: Math.max(0, pod.baseY - 1),
    motorMaxY: pod.baseY > 0 ? pod.baseY : 1,
  };
}
