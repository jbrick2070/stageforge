import { readFile } from 'node:fs/promises';

export async function detailedHumanShow() {
  const template = new URL('../../public/examples/steamboat-willie.stageforge.show.json', import.meta.url);
  const show = JSON.parse(await readFile(template, 'utf8'));
  show.rig.name = 'Detailed human test stage';
  show.rig.props = [];
  show.rig.trussPods = show.rig.trussPods.slice(0, 1);
  // Hold the truss and heads at their rebuild poses so frustum culling
  // and lazy beam-pool uploads stay comparable across memory snapshots.
  show.rig.trussPods[0].motorized = false;
  show.rig.floorFx = [];
  show.rig.audioRig.crowdDensity = 0;
  show.look.laser.enabled = false;
  show.look.autoDirector = false;
  show.look.audioReactive = false;
  show.look.blackout = false;
  show.look.strobeRate = 0;
  show.look.motors.podTargets = {};
  show.look.movementMode = 'manual';
  show.look.manualPan = 0;
  show.look.manualTilt = 0;
  show.look.blinderLevel = 0.45;
  show.look.masterDimmer = 0.7;
  show.crowd = {
    generatorVersion: 2, seed: 3, zones: [], exclusions: [],
    placements: Array.from({ length: 16 }, (_, index) => ({
      id: `spectator-${index}`,
      modelId: index === 15 ? 'stageforge-robot-v1' : 'stageforge-human-v1',
      pose: 'standing', yaw: 180,
      position: { x: ((index % 8) - 3.5) * 1.65, y: 0, z: 13 + 5 * Math.floor(index / 8) },
    })),
  };
  return show;
}
