import { VENUE_TYPES, type RigConfig } from '../types/show';
import { CATALOG_ID_PATTERN, getCatalogEntry, getCatalogMode, type HardwareType } from './equipmentCatalog';
import { CIRCUIT_GROUP_PATTERN } from './rigCatalog';
import { MAX_ANGLE, MAX_LUMENS, MIN_ANGLE } from './fixtureOptics';
import { FIXTURE_CATALOG, FLOOR_FX_CATALOG } from './presets';
import { SPEAKER_PROFILES } from './speakerProfiles';
import { requestedWallSize } from './stageEquipment';
import { isStageProp } from './stageProps';
import { MAX_PLATFORMS, MAX_PATH_POINTS, MAX_RIG_COORDINATE, MIN_TRUSS_SPAN, normalizeDesign } from './stageDesign';
import { hasExtendedDmx, MAX_LOGICAL_DMX_UNIVERSE, MAX_RIG_FIXTURE_UNITS } from './dmxUniverses';
import { FIXTURE_UUID_PATTERN } from './dmxPatch';
import { hasFixtureUnitOverrides } from './fixturePlacement';

export const MAX_RIG_JSON_BYTES = 32 * 1024 * 1024;
const MAX_TRUSS_PODS = 256;
const MAX_PROPS = 256;
const MAX_DIM = 1000;
const UNSAFE_ID = /^(?:__proto__|prototype|constructor)$/;

type Fields = Record<string, unknown>;
type Check = (value: unknown) => boolean;

const text: Check = (value) => typeof value === 'string' && value.length <= 1024 && value.trim().length > 0 && [...value].length <= 512;
const safeId: Check = (value) => typeof value === 'string' && value.length <= 512 && value.trim().length > 0 && [...value].length <= 256 && !UNSAFE_ID.test(value);
const bool: Check = (value) => typeof value === 'boolean';
const number = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const coord: Check = (value) => number(value) && Math.abs(value) <= MAX_RIG_COORDINATE;
const dim: Check = (value) => number(value) && value > 0 && value <= MAX_DIM;
const integer =
  (min: number, max = Number.MAX_SAFE_INTEGER): Check =>
  (value) =>
    number(value) && Number.isSafeInteger(value) && value >= min && value <= max;
const catalogKey =
  (catalog: object): Check =>
  (value) =>
    typeof value === 'string' && Object.hasOwn(catalog, value);
const optional =
  (check: Check): Check =>
  (value) =>
    value === undefined || check(value);

function checkFields(value: unknown, path: string, rules: Record<string, Check>): asserts value is Fields {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error(`Expected an object at ${path}.`);
  const fields = value as Fields;
  for (const [key, valid] of Object.entries(rules)) {
    if (!valid(fields[key])) throw new Error(`Missing or invalid ${path}.${key}.`);
  }
}

function checkList(value: unknown, path: string, checkItem: (entry: Fields, path: string) => void, maxItems?: number) {
  if (!Array.isArray(value)) throw new Error(`Expected a list at ${path}.`);
  if (maxItems !== undefined && value.length > maxItems) {
    throw new Error(`${path} can contain up to ${maxItems} entries.`);
  }
  const ids = new Set<string>();
  value.forEach((entry: unknown, i) => {
    const itemPath = `${path}[${i}]`;
    checkFields(entry, itemPath, { id: safeId });
    const id = entry.id as string;
    if (ids.has(id)) throw new Error(`Duplicate ID at ${itemPath}.id.`);
    ids.add(id);
    checkItem(entry, itemPath);
  });
}

const catalogIdCheck: Check = (value) =>
  typeof value === 'string' && value.length <= 64 && CATALOG_ID_PATTERN.test(value);
const dmxModeCheck: Check = (value) =>
  typeof value === 'string' && value.length <= 128 && value.trim().length > 0 && [...value].length <= 64 && !/[\u0000-\u001f\u007f]/.test(value);
const circuitGroupCheck: Check = (value) =>
  typeof value === 'string' && value.length <= 32 && value.trim().length > 0 && CIRCUIT_GROUP_PATTERN.test(value);
const phaseCheck: Check = (value) => value === 'L1' || value === 'L2' || value === 'L3';
const powerSystemCheck: Check = (value) =>
  value === 'us_208_3p' || value === 'eu_400_3p' || value === 'us_120_1p' || value === 'eu_230_1p';
const powerPinTargetCheck: Check = (value) =>
  value === 'ledWall' || value === 'audio' || value === 'foh' || value === 'hoists';

const equipment = {
  modelName: text,
  catalogId: optional(catalogIdCheck),
  dmxMode: optional(dmxModeCheck),
  dmxChannels: optional(integer(1, 512)),
  circuitGroup: optional(circuitGroupCheck),
  phase: optional(phaseCheck),
  count: integer(1, 512),
  dmxStartChannel: integer(1, 512),
};

function checkCatalogMetadata(item: Fields, path: string) {
  const catalogId = item.catalogId as string | undefined;
  const dmxMode = item.dmxMode as string | undefined;
  const dmxChannels = item.dmxChannels as number | undefined;
  if (catalogId !== undefined) {
    if (dmxMode === undefined || dmxChannels === undefined) {
      throw new Error(`${path} with catalogId must also specify dmxMode and dmxChannels.`);
    }
    const entry = getCatalogEntry(catalogId);
    if (entry) {
      if (!(entry.renderTypes as readonly HardwareType[]).includes(item.type as HardwareType)) {
        throw new Error(`${path}.catalogId (${catalogId}) is not compatible with fixture type "${String(item.type)}".`);
      }
      if (!getCatalogMode(entry, dmxMode)) {
        throw new Error(`${path}.dmxMode ("${dmxMode}") is not a valid DMX mode for ${entry.manufacturer} ${entry.model}.`);
      }
    }
    // Unknown catalogId values and differing dmxChannels counts are preserved for forward compatibility.
  }
}

function checkOptics(item: Fields, path: string) {
  if (item.optics === undefined) return;
  if (item.type !== 'beam' && item.type !== 'wash' && item.type !== 'floor_beam')
    throw new Error(`Unsupported fixture optics at ${path}.`);
  const limits = {
    lumens: optional(v => number(v) && v >= 0 && v <= MAX_LUMENS),
    beamAngle: optional(v => number(v) && v >= MIN_ANGLE && v <= MAX_ANGLE),
  };
  checkFields(item.optics, path + '.optics', limits);
  if (item.optics.profile !== undefined) {
    const name: Check = v => typeof v === 'string' && !!v.trim() && [...v].length <= 512;
    checkFields(item.optics.profile, path + '.optics.profile', {
      ...limits, manufacturer: name, fixture: name, geometry: name, source: optional(v => v === 'datasheet'),
    });
  }
}

const unitText = (max: number): Check => v => typeof v === 'string' && v.length <= max * 2 &&
  [...v].length <= max && v.trim().length > 0 && !/[\u0000-\u001f\u007f]/.test(v);

function checkUnitOverrides(group: Fields, path: string, level: number, maxUniverse: number, ids: Set<string>) {
  const entries = group.unitOverrides;
  if (entries === undefined) return;
  const field = path + '.unitOverrides';
  if (!level) throw new Error(`${field} requires a newer show or MVR format.`);
  if (!Array.isArray(entries) || !entries.length || entries.length > Number(group.count)) {
    throw new Error(`Invalid list at ${field}.`);
  }
  const seen = new Set<number>();
  entries.forEach((entry: unknown, i) => {
    const at = `${field}[${i}]`;
    const fields = {
      index: integer(0, Number(group.count) - 1),
      fixtureId: optional(unitText(256)),
      pose: optional(v => typeof v === 'object' && v !== null),
      ...(level >= 2 ? {
        unitId: optional(v => typeof v === 'string' && v.length === 36 && FIXTURE_UUID_PATTERN.test(v)),
        label: optional(unitText(256)),
        focusMarkId: optional(unitText(265)),
        dmxUniverse: optional(integer(1, maxUniverse)),
        dmxStartChannel: optional(integer(1, 512)),
      } : {}),
    };
    checkFields(entry, at, fields);
    if (typeof entry.unitId === 'string') {
      const id = entry.unitId.toUpperCase();
      if (ids.has(id)) throw new Error(`Duplicate fixture unit UUID at ${at}.unitId.`);
      ids.add(id);
    }
    const index = Number(entry.index);
    if (seen.has(index)) throw new Error(`Duplicate fixture unit index at ${at}.`);
    seen.add(index);
    if (Object.keys(entry).some(key => !Object.hasOwn(fields, key)) || Object.keys(entry).length < 2) {
      throw new Error(`Invalid fixture unit override at ${at}.`);
    }
    if (entry.pose !== undefined) {
      checkFields(entry.pose, at + '.pose', { x: coord, y: coord, z: coord, yaw: v => number(v) && Math.abs(v) <= Math.PI });
      if (Object.keys(entry.pose).some(key => !['x', 'y', 'z', 'yaw'].includes(key))) {
        throw new Error(`Unknown fixture pose field at ${at}.pose.`);
      }
    }
  });
}

function checkRig(value: unknown, maxUniverse: number, unitOverrideLevel: number): asserts value is RigConfig {
  let fixtureCount = 0;
  const unitIds = new Set<string>();
  const patchFields = { ...equipment, dmxUniverse: integer(1, maxUniverse) };
  checkFields(value, 'rig', {
    schemaVersion: optional((v) => v === 1),
    name: text,
    venue: (v) => (VENUE_TYPES as readonly unknown[]).includes(v),
    stageWidth: dim,
    stageDepth: dim,
    stageHeight: dim,
  });
  if (value.platforms !== undefined) {
    if (!Array.isArray(value.platforms) || value.platforms.length > MAX_PLATFORMS)
      throw new Error('A design can contain up to 24 deck modules.');
    checkList(value.platforms, 'platforms', (platform, path) => {
      checkFields(platform, path, {
        name: text,
        x: coord,
        z: coord,
        width: dim,
        depth: dim,
        height: dim,
      });
    });
  }
  checkFields(value.ledWall, 'ledWall', {
    enabled: bool,
    width: dim,
    height: dim,
    curved: bool,
    sideWings: bool,
  });
  if (value.ledWall.cabinets !== undefined) {
    checkFields(value.ledWall.cabinets, 'ledWall.cabinets', {
      cabinetId: optional(catalogIdCheck),
      columns: integer(1, 256), rows: integer(1, 256),
      widthMm: integer(50, 2000), heightMm: integer(50, 2000),
      pixelsWide: integer(1, 4096), pixelsHigh: integer(1, 4096),
    });
    const cabId = (value.ledWall.cabinets as Fields).cabinetId as string | undefined;
    if (cabId !== undefined) {
      const panelEntry = getCatalogEntry(cabId);
      if (panelEntry && panelEntry.category !== 'led_panel') {
        throw new Error(`ledWall.cabinets.cabinetId (${cabId}) is not an LED panel entry.`);
      }
    }
  }
  checkFields(value.audioRig, 'audioRig', {
    lineArrays: bool,
    subWall: bool,
    djBooth: bool,
    subCount: integer(0, 16),
    crowdDensity: (v) => number(v) && v >= 0 && v <= 1,
    speakerProfile: optional(catalogKey(SPEAKER_PROFILES)),
    boxesPerSide: optional(integer(4, 12)),
    monitorCount: optional(integer(0, 8)),
  });
  checkList(value.trussPods, 'trussPods', (pod, path) => {
    checkFields(pod, path, {
      name: text,
      shape: (v) => v === 'box' || v === 'circle' || v === 'chevron' || v === 'path',
      width: dim,
      x: coord,
      baseY: coord,
      z: coord,
      rotationY: number,
      motorized: bool,
      motorMinY: coord,
      motorMaxY: coord,
      trussProfileId: optional(catalogIdCheck),
      hoistId: optional(catalogIdCheck),
      hoistCount: optional(integer(2, 4)),
    });
    if (pod.hoistCount !== undefined && pod.shape !== 'box') {
      throw new Error(`${path}.hoistCount is only supported on box trusses.`);
    }
    if (Number(pod.motorMinY) > Number(pod.motorMaxY))
      throw new Error(`Motor height limits are reversed at ${path}.`);
    if (pod.shape === 'path') {
      if (!Array.isArray(pod.path) || pod.path.length < 2 || pod.path.length > MAX_PATH_POINTS) {
        throw new Error(`Expected 2–64 vertices at ${path}.path.`);
      }
      let last: { x: number; z: number } | undefined;
      pod.path.forEach((point: unknown, i: number) => {
        checkFields(point, `${path}.path[${i}]`, { x: coord, z: coord });
        const x = Number(point.x),
          z = Number(point.z);
        if (last && Math.hypot(last.x - x, last.z - z) < MIN_TRUSS_SPAN)
          throw new Error(`Truss segment ${i} is shorter than 0.25 m at ${path}.`);
        last = { x, z };
      });
    }
    checkList(pod.fixtures, `${path}.fixtures`, (fixture, fixturePath) => {
      checkFields(fixture, fixturePath, { ...patchFields, type: catalogKey(FIXTURE_CATALOG) });
      checkCatalogMetadata(fixture, fixturePath);
      checkOptics(fixture, fixturePath);
      checkUnitOverrides(fixture, fixturePath, unitOverrideLevel, maxUniverse, unitIds);
      fixtureCount += Number(fixture.count);
    }, MAX_RIG_FIXTURE_UNITS);
  }, MAX_TRUSS_PODS);
  checkList(value.floorFx, 'floorFx', (unit, path) => {
    checkFields(unit, path, {
      ...patchFields,
      type: catalogKey(FLOOR_FX_CATALOG),
      x: coord,
      z: coord,
      spread: (v) => number(v) && v >= 0 && v <= MAX_DIM,
    });
    checkCatalogMetadata(unit, path);
    checkOptics(unit, path);
    checkUnitOverrides(unit, path, unitOverrideLevel, maxUniverse, unitIds);
    fixtureCount += Number(unit.count);
  }, MAX_RIG_FIXTURE_UNITS);
  if (fixtureCount > MAX_RIG_FIXTURE_UNITS)
    throw new Error('This rig exceeds the 1,024 fixture limit.');
  if (value.props !== undefined) {
    checkList(value.props, 'props', (prop, path) => {
      if (!isStageProp(prop)) throw new Error(`Invalid scenery settings at ${path}.`);
    }, MAX_PROPS);
  }
  if (value.power !== undefined) {
    checkFields(value.power, 'rig.power', {
      system: powerSystemCheck,
      feederA: optional(integer(10, 4000)),
    });
    const powerObj = value.power as Fields;
    for (const key of Object.keys(powerObj)) {
      if (key !== 'system' && key !== 'feederA' && key !== 'pins') {
        throw new Error(`Unknown property rig.power.${key}.`);
      }
    }
    if (powerObj.pins !== undefined) {
      if (!Array.isArray(powerObj.pins) || powerObj.pins.length > 8) {
        throw new Error('rig.power.pins must be a list of at most 8 phase pins.');
      }
      const targets = new Set<string>();
      powerObj.pins.forEach((pin: unknown, i: number) => {
        const pinPath = `rig.power.pins[${i}]`;
        checkFields(pin, pinPath, { target: powerPinTargetCheck, phase: phaseCheck });
        for (const key of Object.keys(pin)) {
          if (key !== 'target' && key !== 'phase') {
            throw new Error(`Unknown property ${pinPath}.${key}.`);
          }
        }
        const target = pin.target as string;
        if (targets.has(target)) throw new Error(`Duplicate target "${target}" in rig.power.pins.`);
        targets.add(target);
      });
    }
  }
}

export function parseRigJson(source: string, maxUniverse: 2 | typeof MAX_LOGICAL_DMX_UNIVERSE = 2, unitOverrideLevel = 0): RigConfig {
  const clean = source.charCodeAt(0) === 0xfeff ? source.slice(1) : source;
  if (clean.length > MAX_RIG_JSON_BYTES || new TextEncoder().encode(clean).length > MAX_RIG_JSON_BYTES) {
    throw new Error('This rig JSON file exceeds the 32 MiB limit.');
  }
  let rig: unknown;
  try {
    rig = JSON.parse(clean);
  } catch {
    throw new Error('Choose a valid JSON file.');
  }
  checkRig(rig, maxUniverse, unitOverrideLevel);
  if (rig.ledWall.cabinets) Object.assign(rig.ledWall, requestedWallSize(rig.ledWall.cabinets));
  return rig.platforms !== undefined || rig.trussPods.some((pod) => pod.shape === 'path')
    ? normalizeDesign(rig)
    : rig;
}

export function standaloneRigExportIssue(rig: RigConfig): string | undefined {
  if (hasFixtureUnitOverrides(rig)) return 'This design has fixture unit overrides. Export Show JSON or a Show Bundle to keep them.';
  if (hasExtendedDmx(rig)) return 'This design uses U3–U16. Export Show JSON or a Show Bundle to keep its patch.';
}

export function downloadRig(rig: RigConfig) {
  const issue = standaloneRigExportIssue(rig);
  if (issue) throw new Error(issue);
  downloadStageFile(rig.name, 'stageforge.json', new Blob([JSON.stringify(rig, null, 2)], { type: 'application/json' }));
}

export function stageDownloadFilename(name: string, extension: string) {
  const filename = name.toLowerCase().replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-+|-+$/g, '');
  return `${filename || 'stage'}.${extension}`;
}

export function downloadStageFile(name: string, extension: string, blob: Blob) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = stageDownloadFilename(name, extension);
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
