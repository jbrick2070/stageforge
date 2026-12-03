import {
  faderControlId, isLightsOnly, knobControlId, padControlId, sceneControlId, stopControlId,
  TEMPO_FINE_CONTROL_ID, type ControlId,
} from './controllerPresets';
import type { ApcFader, ApcKnob } from './apc40Pack';

type Address = { status: 0x90 | 0xb0; number: number; videoPage: boolean };

const TRACKS = [
  'beamIntensity', 'washIntensity', 'laser', 'wall', 'haze', 'lift', 'movementSpeed', 'beamZoom',
] as const satisfies readonly ApcFader[];
const KNOBS = [
  'beamSpread', 'washSpread', 'laserTilt', 'wallSpeed', 'smoke', 'liftTilt', 'strobeRate', 'blinder',
  'beamSpeed', 'washSpeed', 'laserSpeed', 'laserRotation', 'laserWidth', 'trussSpeed', 'laserHeight', 'laserStrobe',
  'glow', 'tempo',
] as const satisfies readonly ApcKnob[];

const addresses = (status: Address['status'], start: number, ids: readonly ControlId[], videoPage = false) =>
  ids.map((id, index): [ControlId, Address] => [id, { status, number: start + index, videoPage }]);

// Resolume's mapping follows these fixed control IDs, even if the desk or a hardware preset is reordered.
const ADDRESSES = new Map([
  ...addresses(0x90, 0, Array.from({ length: 40 }, (_, index) => padControlId(index)), true),
  ...addresses(0x90, 40, Array.from({ length: 5 }, (_, index) => sceneControlId(index)), true),
  ...addresses(0x90, 46, TRACKS.map(stopControlId)),
  ...addresses(0x90, 54, TRACKS.map(fader => 'flash:' + fader)),
  ...addresses(0x90, 63, [
    'solo:beamIntensity', 'solo:washIntensity', 'solo:laser', 'solo:wall', 'solo:haze', 'bump:motorDrop', 'hold:movement', 'hold:prism',
  ]),
  ...addresses(0x90, 71, [
    'move:fan', 'move:sweep', 'move:circle', 'move:figure8', 'move:flyout', 'move:wave', 'move:ballyhoo', 'move:crowd_scan',
  ]),
  ...addresses(0x90, 79, [
    'laser:liquid_sky', 'laser:tunnel', 'laser:fan', 'laser:wave', 'laser:matrix', 'laser:starburst', 'laser:horizon', 'laser:dual_cones',
  ]),
  ...addresses(0x90, 87, [
    'split:solid', 'split:alternate', 'split:gradient', 'split:rainbow', 'truss:manual', 'truss:high', 'truss:low', 'truss:wave',
  ]),
  ...addresses(0x90, 95, [
    'bump:blinder', 'bump:strobe', 'bump:co2', 'bump:smoke', 'bump:laser', 'toggle:prism', 'truss:v_tilt', 'truss:breathe',
  ]),
  ...addresses(0x90, 103, ['heads:all', 'heads:beam', 'heads:wash']),
  ...addresses(0x90, 106, [
    'do:play', 'wall:strobe_bars', 'do:autoLd', 'toggle:beatSync', 'do:tapTempo', 'do:halfTime', 'do:doubleTime',
  ]),
  ...addresses(0x90, 113, ['do:prevCue', 'do:nextCue', 'do:prevCamera', 'do:nextCamera', 'hold:all', 'do:firstCue']),
  ...addresses(0xb0, 0, TRACKS.map(faderControlId), true),
  ...addresses(0xb0, 9, KNOBS.map(knobControlId)),
  ...addresses(0xb0, 27, [TEMPO_FINE_CONTROL_ID]),
]);

export const isVideoPageControl = (id: ControlId) => ADDRESSES.get(id)?.videoPage === true;

export function resolumeMidiMessage(id: ControlId, value: number): number[] | null {
  const address = ADDRESSES.get(id);
  if (!address || isLightsOnly(id)) return null;
  if (address.status === 0x90) return value > 0 ? [0x90, address.number, 127] : [0x80, address.number, 0];
  return [0xb0, address.number, Math.round(Math.max(0, Math.min(1, value)) * 127)];
}

/** A virtual port can have an input twin. Binding both ends would feed forwarded MIDI back into the desk. */
export const isControllerOutput = (port: MIDIOutput, input: MIDIInput | null, feedback: MIDIOutput | null) =>
  port.id === feedback?.id || Boolean(input?.name && input.name === port.name);
