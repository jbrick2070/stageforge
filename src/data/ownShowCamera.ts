import type { DemoPosition } from './demoShow';
import type { CameraPreset, RigConfig } from '../types/show';

/**
 * Picks a camera angle for an Easy Build stage driven by the listener's own song map.
 * Returns only `foh`, `wide_arena`, `stage_side`, or `front_row`.
 */
export function ownShowCamera(position: DemoPosition, rig: RigConfig, still: boolean): CameraPreset {
  if (still || position.beforeDownbeat || position.finished || position.sectionBars < 8) {
    return 'foh';
  }
  const block = Math.floor(position.barInSection / 16);
  if (block % 2 === 1 && position.sectionBars - 16 * block >= 8) {
    return 'foh';
  }
  const intimate = rig.venue === 'club' || rig.venue === 'warehouse';
  let preset: CameraPreset;
  switch (position.sectionId) {
    case 'drop':
    case 'finale':
      preset = 'wide_arena';
      break;
    case 'groove':
    case 'rebuild':
      preset = 'stage_side';
      break;
    case 'build':
      preset = intimate ? 'front_row' : 'foh';
      break;
    case 'breakdown':
      preset = intimate ? 'front_row' : 'stage_side';
      break;
    case 'intro':
    case 'outro':
    default:
      preset = 'foh';
      break;
  }
  if (preset === 'stage_side' && rig.venue === 'festival' && rig.stageWidth > 20) {
    return 'foh';
  }
  if (preset === 'front_row' && rig.stageDepth / 2 > 8.4) {
    return 'foh';
  }
  return preset;
}
