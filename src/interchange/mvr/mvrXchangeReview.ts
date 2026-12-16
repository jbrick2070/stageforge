import { gdtfSpecKey, sha256 } from '../../data/bundleAssets';
import { crowdLayoutResizeError, type CrowdLayout } from '../../data/crowdPlacement';
import { laserProjectors } from '../../data/laserProjectors';
import { normalizeInterchange, parseDesignContent, parseInterchange, type MvrFixtureSpec, type NativeStage, type ShowInterchange, type ShowTimeline } from '../../data/showFile';
import { getPlatforms, normalizeDesign } from '../../data/stageDesign';
import { orderedOrganizationEntries, organizationObjects, type StageOrganization } from '../../data/stageOrganization';
import { effectiveHangs, planWalls } from '../../data/stagePlan';
import { placeFixtures } from '../../data/fixturePlacement';
import { hasStageAvContent, hasV30StageContent, hasV30WallFields, hasV31StageContent, hasVenueV5Content, resolveStudioGeometry } from '../../data/studioGeometry';
import { allowsNegativeAmount, HAZE_MIN_ATTACK_MS, HAZE_MIN_RELEASE_MS, isValidAudioTargetParam } from '../../engine/audioModulation';
import { focusMarks } from '../../engine/focusAim';
import type { AudioTargetGroup, AudioTargetParam, RigConfig, ScreenRef, ShowCue, ShowState } from '../../types/show';
import type { CableBookDocument } from '../../types/cableBookTypes';
import { fixtureKey, resolveUuid, UUID_CANONICAL } from './exportMvr';
import { importMvr, type MvrFinding, type MvrImport, type MvrImportReport } from './importMvr';
import { MAX_MVR_BYTES } from './mvrXchangeProtocol';

export interface MvrXchangeProposalSource {
  showId: string;
  localDocumentRevision: number;
  peerSessionId: string;
  commitUuid: string;
  fileName: string;
  comment: string;
  fileSize: number;
  digestSha256?: string;
}

export interface MvrXchangeDesk {
  rig: RigConfig;
  stage?: NativeStage;
  crowd?: CrowdLayout;
  interchange?: ShowInterchange;
  cues: ShowCue[];
  timeline?: ShowTimeline;
  look?: ShowState;
  screen?: ScreenRef;
  cableBook?: CableBookDocument;
  resourceNames?: readonly string[];
}

type TargetKind = 'wall' | 'main-wall' | 'projector' | 'motor' | 'focus' | 'audio';
type Remaps = Readonly<Record<string, string>>;
type Target = { id: string; label: string; uuid: string };

export interface MvrXchangeConflict {
  id: string;
  kind: TargetKind;
  target: string;
  label: string;
  references: readonly string[];
  referenceCount: number;
  options: readonly { value: string; label: string }[];
}

export interface MvrXchangeProposal extends Omit<MvrXchangeProposalSource, 'digestSha256'> {
  proposalId: string;
  digestSha256: string;
  report: MvrImportReport;
  changes: { added: number; updated: number; removed: number; matched: number };
  conflicts: readonly MvrXchangeConflict[];
  resources?: Map<string, Uint8Array>;
  candidate: MvrXchangeDesk;
  /** Local source references stay here until the operator chooses how to map them. */
  local: MvrXchangeDesk;
}

type SceneDesk = Pick<MvrXchangeDesk, 'rig' | 'stage' | 'interchange'>;

function organizationIdentity(key: string, interchange?: ShowInterchange): string {
  const separator = key.indexOf(':');
  if (separator < 0) return key;
  const kind = key.slice(0, separator);
  const id = key.slice(separator + 1);
  const uuid = /^(fixture|prop|hang|span)$/.test(kind) ? id : resolveUuid(key, interchange);
  return `${kind}:${uuid}`;
}

function organizationSignature(organization: StageOrganization) {
  return JSON.stringify({
    layers: orderedOrganizationEntries(organization.layers).map(({ id, name, parentId }) => [id, name, parentId]),
    classes: orderedOrganizationEntries(organization.classes).map(({ id, name }) => [id, name]),
    members: [...organization.members].sort((a, b) => a.object.localeCompare(b.object)).map(({ object, layerId, classIds, fields }) =>
      [object, layerId, classIds ?? [], Object.entries(fields ?? {}).sort(([a], [b]) => a.localeCompare(b))]),
  });
}

function reconcileOrganization(local: SceneDesk, remote: SceneDesk): { organization?: StageOrganization; organizationFinding?: MvrFinding } {
  const authored = local.stage?.organization;
  const received = remote.stage?.organization;
  if (!authored) {
    return { organization: received, ...(received && { organizationFinding: {
      severity: 'info', code: 'organization-change', count: 1,
      message: 'This revision adds the remote stage organization to the local show.',
    } }) };
  }
  const block = (message: string) => ({ organization: authored, organizationFinding: {
    severity: 'block', code: 'organization-change', count: 1, message,
  } } as const);
  const members: StageOrganization['members'] = [];
  if (authored.members.length) {
    const keys = new Map<string, string | null>();
    for (const { key } of organizationObjects(remote.rig, remote.stage)) {
      const identity = organizationIdentity(key, remote.interchange);
      keys.set(identity, keys.has(identity) ? null : key);
    }
    const claimed = new Set<string>();
    for (const member of authored.members) {
      const object = keys.get(organizationIdentity(member.object, local.interchange));
      if (!object || claimed.has(object)) {
        return block('This revision cannot uniquely match a locally organized object. Keep its durable identity or remove its assignment before requesting the revision again.');
      }
      claimed.add(object);
      members.push(object === member.object ? member : { ...member, object });
    }
  }
  const organization = { ...authored, members };
  if (received && organizationSignature(received) !== organizationSignature(organization)) {
    return block('This revision conflicts with the local layers, classes or assignments. Reconcile the stage organization before requesting the revision again.');
  }
  return { organization };
}

function candidateScene(result: MvrImport, local: SceneDesk): SceneDesk & { organizationFinding?: MvrFinding; avPreservedFinding?: MvrFinding } {
  const uuids = { ...result.interchange?.mvr?.uuids };
  const native = result.report.source === 'stageforge';
  const source = native ? result.rig : {
    ...local.rig,
    name: result.rig.name,
    trussPods: result.rig.trussPods,
    floorFx: result.rig.floorFx,
  };
  const priorPods = new Map(local.rig.trussPods.map(pod => [resolveUuid('truss:' + pod.id, local.interchange), pod]));
  const rig = normalizeDesign({
    ...source,
    venue: local.rig.venue,
    power: local.rig.power,
    audioRig: { ...source.audioRig, crowdDensity: local.rig.audioRig.crowdDensity },
    trussPods: source.trussPods.map(pod => {
      const prior = priorPods.get(resolveUuid('truss:' + pod.id, result.interchange));
      // A remote placement may move a pod. The operator's motor limits and rigging equipment remain local.
      return prior ? {
        ...pod, motorized: prior.motorized, motorMinY: prior.motorMinY, motorMaxY: prior.motorMaxY,
        trussProfileId: prior.trussProfileId, hoistId: prior.hoistId, hoistCount: prior.hoistCount,
      } : pod;
    }),
  });
  let stage = result.stage && { ...result.stage, screenEvents: [] };
  if (!native) {
    const localMain = local.stage?.walls.find(wall => wall.id === 'main-led');
    const mainUuid = resolveUuid('wall:main-led', local.interchange);
    let matchedMain = false;
    const renamedToMain: string[] = [];
    const localSupportById = new Map((local.stage?.walls ?? []).flatMap((w) => w.support ? [[w.id, w.support] as const] : []));
    const walls = (stage?.walls ?? []).map(wall => {
      const key = 'wall:' + wall.id;
      if (uuids[key] !== mainUuid) {
        const prevSupport = localSupportById.get(wall.id);
        return prevSupport && !wall.support ? { ...wall, support: prevSupport } : wall;
      }
      delete uuids[key];
      matchedMain = true;
      renamedToMain.push(wall.id);
      const mainSupport = localSupportById.get('main-led');
      return { ...wall, id: 'main-led', ...(mainSupport && !wall.support ? { support: mainSupport } : {}) };
    });
    if (localMain && !matchedMain) walls.unshift(localMain);
    const localHangs = effectiveHangs(local.rig, local.stage);
    const retainedSceneObjects = new Set([
      ...getPlatforms(local.rig).map(deck => resolveUuid('deck:' + deck.id, local.interchange)),
      ...(local.rig.props ?? []).map(prop => resolveUuid('scenery:' + prop.id, local.interchange)),
      ...localHangs.hangs.map((hang, index) => hang.id ?? resolveUuid('hang:' + index, local.interchange,
        localHangs.authored ? undefined : 'hang:rig:' + index)),
    ]);
    const props = stage?.layout?.props?.filter(prop => {
      // Foreign import represents every SceneObject as a prop. Keep known desks, scenery and arrays in their local types.
      if (!prop.id || !retainedSceneObjects.has(prop.id)) return true;
      delete uuids['prop:' + prop.id];
      return false;
    });
    const hangs = local.stage?.layout?.hangs;
    const venue = local.stage?.venue;
    const renamedSet = new Set(renamedToMain);
    const av = local.stage?.av ? {
      ...(local.stage.av.projectors ? {
        projectors: local.stage.av.projectors.map(p =>
          p.targetWallId && renamedSet.has(p.targetWallId) ? { ...p, targetWallId: 'main-led' } : p,
        ),
      } : {}),
      ...(local.stage.av.videoMappings ? {
        videoMappings: local.stage.av.videoMappings.map(m => ({
          ...m,
          receivers: m.receivers.map(r => renamedSet.has(r.wallId) ? { ...r, wallId: 'main-led' } : r),
        })),
      } : {}),
      ...(local.stage.av.pixelMaps ? { pixelMaps: local.stage.av.pixelMaps } : {}),
    } : undefined;
    if (walls.length || hangs !== undefined || props?.length || venue !== undefined || hasStageAvContent(av)) {
      stage = { format: 'stageforge-native-stage', version: 1, walls, screenEvents: [],
        ...((hangs !== undefined || props?.length) && { layout: { hangs, props: props?.length ? props : undefined } }),
        ...(venue !== undefined ? { venue } : {}),
        ...(hasStageAvContent(av) ? { av } : {}),
      };
    } else stage = undefined;
    for (const [key, uuid] of Object.entries(local.interchange?.mvr?.uuids ?? {})) {
      if (key === 'wall:main-led' || /^(?:deck|focus|scenery|hang):/.test(key)) uuids[key] = uuid;
    }
    if (matchedMain) uuids['wall:main-led'] = mainUuid;
  } else {
    if (!stage?.venue && local.stage?.venue) {
      // Preserve local authored venue architecture when accepting a StageForge peer revision that has none.
      stage = {
        ...(stage ?? { format: 'stageforge-native-stage', version: 1, walls: [], screenEvents: [] }),
        venue: local.stage.venue,
      };
    } else if (stage?.venue && !hasVenueV5Content(stage.venue) && hasVenueV5Content(local.stage?.venue)) {
      // Preserve local V5 fields when accepting an older v7 V4-only StageForge peer revision.
      const lv = local.stage!.venue!;
      stage = {
        ...stage,
        venue: {
          ...stage.venue,
          ...(lv.sightlines !== undefined ? { sightlines: lv.sightlines } : {}),
          ...(lv.replaceAutoAccess ? { replaceAutoAccess: true } : {}),
          ...(lv.stairs !== undefined ? { stairs: lv.stairs } : {}),
          ...(lv.ramps !== undefined ? { ramps: lv.ramps } : {}),
          ...(lv.drapes !== undefined ? { drapes: lv.drapes } : {}),
        },
      };
    }
    // Preserve local Wave N/O stage.av and wall pitch/roll/support when accepting an older StageForge peer revision.
    let avPreservedFinding: MvrFinding | undefined;
    const peerVer = result.report.payloadVersion ?? 0;
    if (!hasStageAvContent(stage?.av) && hasStageAvContent(local.stage?.av)) {
      stage = {
        ...(stage ?? { format: 'stageforge-native-stage', version: 1, walls: [], screenEvents: [] }),
        av: local.stage!.av,
      };
      if (peerVer < 10 && hasV31StageContent(local.stage)) {
        const count =
          (local.stage!.av?.pixelMaps?.length ?? 0) +
          (local.stage!.av?.videoMappings?.filter(m => m.livePlaceholder !== undefined).length ?? 0);
        avPreservedFinding = {
          severity: 'warn',
          code: 'av-preserved',
          count: Math.max(1, count),
          message: 'Kept local live-capture placeholders and pixel maps because the remote MVR used payload v9 or earlier.',
        };
      }
    } else if (peerVer < 10 && stage?.av && !hasV31StageContent(stage) && hasV31StageContent(local.stage)) {
      const localPlaceholders = new Map(
        (local.stage?.av?.videoMappings ?? [])
          .filter(m => m.livePlaceholder !== undefined)
          .map(m => [m.id, m.livePlaceholder!]),
      );
      let restoredCount = 0;
      const nextMappings = stage.av.videoMappings?.map((m) => {
        const ph = localPlaceholders.get(m.id);
        if (!ph || m.livePlaceholder !== undefined) return m;
        restoredCount += 1;
        return { ...m, livePlaceholder: ph };
      });
      const localPixelMaps = local.stage?.av?.pixelMaps;
      if (localPixelMaps?.length) restoredCount += localPixelMaps.length;
      if (restoredCount > 0) {
        stage = {
          ...stage,
          av: {
            ...stage.av,
            ...(nextMappings ? { videoMappings: nextMappings } : {}),
            ...(localPixelMaps?.length ? { pixelMaps: localPixelMaps } : {}),
          },
        };
        avPreservedFinding = {
          severity: 'warn',
          code: 'av-preserved',
          count: restoredCount,
          message: 'Kept local live-capture placeholders and pixel maps because the remote MVR used payload v9 or earlier.',
        };
      }
    }
    if (stage && !hasV30WallFields(stage.walls) && hasV30WallFields(local.stage?.walls)) {
      const localById = new Map((local.stage?.walls ?? []).map((w) => [w.id, w]));
      stage = {
        ...stage,
        walls: stage.walls.map((w) => {
          const prev = localById.get(w.id);
          if (!prev) return w;
          return {
            ...w,
            ...(prev.pitch ? { pitch: prev.pitch } : {}),
            ...(prev.roll ? { roll: prev.roll } : {}),
            ...(prev.support ? { support: prev.support } : {}),
          };
        }),
      };
    }
    const interchange = normalizeInterchange({ mvr: { ...result.interchange?.mvr, uuids } });
    const { organization, organizationFinding } = reconcileOrganization(local, { rig, stage, interchange });
    if (organization) {
      stage = { ...stage ?? { format: 'stageforge-native-stage', version: 1, walls: [], screenEvents: [] }, organization };
    }
    return { rig, stage, interchange, organizationFinding, avPreservedFinding };
  }
  const interchange = normalizeInterchange({ mvr: { ...result.interchange?.mvr, uuids } });
  const { organization, organizationFinding } = reconcileOrganization(local, { rig, stage, interchange });
  if (organization) {
    stage = { ...stage ?? { format: 'stageforge-native-stage', version: 1, walls: [], screenEvents: [] }, organization };
  }
  return { rig, stage, interchange, organizationFinding, avPreservedFinding: undefined };
}

function sceneItems({ rig, stage, interchange }: SceneDesk) {
  const uuid = (key: string, id?: string, seed?: string) =>
    id && UUID_CANONICAL.test(id.toUpperCase()) ? id.toUpperCase() : resolveUuid(key, interchange, seed);
  const items = new Map<string, unknown>();
  const fixtures = new Map<string, { key: string; type: string; modelName: string; footprint: number }>();
  const insert = (kind: string, id: string, value: unknown) => {
    const key = kind + ':' + id;
    if (items.has(key)) throw new Error('The MVR-xchange revision contains ambiguous scene identities.');
    items.set(key, value);
  };
  for (const pod of rig.trussPods) {
    const { id, fixtures: _groups, ...values } = pod;
    insert('truss', uuid('truss:' + id), values);
  }
  for (const unit of placeFixtures(rig)) {
    const key = fixtureKey(unit);
    const id = uuid(key, unit.unitId);
    const { type, modelName } = unit.group;
    const description = { type, modelName, footprint: unit.footprint };
    fixtures.set(id, { key, ...description });
    insert('fixture', id, {
      ...description, position: unit.position, yaw: unit.yaw, universe: unit.universe, address: unit.address,
      label: unit.label, fixtureId: unit.fixtureId, focusMarkId: unit.focusMarkId, dmxMode: unit.group.dmxMode,
    });
  }
  for (const { id, ...deck } of getPlatforms(rig)) insert('deck', uuid('deck:' + id), deck);
  for (const { id, ...prop } of rig.props ?? []) insert('scenery', uuid('scenery:' + id), prop);
  for (const { wall: { id, label }, frame } of planWalls(rig, stage)) {
    const { x, y, z, yaw, width, height } = frame;
    insert('wall', uuid('wall:' + id), { label, x, y, z, yaw, width, height });
  }
  const resolvedTrusses = resolveStudioGeometry(rig, stage?.layout).rig.trussPods.filter(pod => !rig.trussPods.includes(pod));
  stage?.layout?.trusses?.forEach(({ id, ...truss }, index) => {
    const pod = resolvedTrusses[index];
    if (pod) insert('truss', uuid('truss:' + pod.id, id), truss);
  });
  stage?.layout?.props?.forEach(({ id, ...prop }, index) => insert('prop', uuid('prop:' + (id ?? index), id), prop));
  const { hangs, authored } = effectiveHangs(rig, stage);
  hangs.forEach(({ id, ...hang }, index) => insert('hang', uuid('hang:' + (id ?? index), id, authored ? undefined : 'hang:rig:' + index), hang));
  if (stage?.venue) {
    const { shell, seating, sightlines, replaceAutoAccess, stairs, ramps, drapes } = stage.venue;
    for (const wall of shell?.walls ?? []) insert('venue-wall', wall.id.toUpperCase(), wall);
    if (shell?.ceiling) insert('venue-ceiling', 'ceiling', shell.ceiling);
    if (shell?.replaceProcedural) insert('venue-flag', 'shell-replace', true);
    for (const block of seating?.blocks ?? []) insert('venue-seating', block.id.toUpperCase(), block);
    if (seating?.replaceProcedural) insert('venue-flag', 'seating-replace', true);
    if (sightlines?.units !== undefined || sightlines?.criteria !== undefined) {
      insert('venue-sightlines-meta', 'criteria', { units: sightlines.units, criteria: sightlines.criteria });
    }
    for (const target of sightlines?.targets ?? []) insert('venue-sightline-target', target.id.toUpperCase(), target);
    for (const vp of sightlines?.viewpoints ?? []) insert('venue-sightline-viewpoint', vp.id.toUpperCase(), vp);
    if (replaceAutoAccess) insert('venue-flag', 'access-replace', true);
    for (const stair of stairs ?? []) insert('venue-stair', stair.id.toUpperCase(), stair);
    for (const ramp of ramps ?? []) insert('venue-ramp', ramp.id.toUpperCase(), ramp);
    for (const drape of drapes ?? []) insert('venue-drape', drape.id.toUpperCase(), drape);
  }
  return { items, fixtures };
}

function changeSummary(before: Map<string, unknown>, after: Map<string, unknown>): MvrXchangeProposal['changes'] {
  const changes = { added: 0, updated: 0, removed: 0, matched: 0 };
  for (const [id, item] of after) {
    if (!before.has(id)) changes.added++;
    else {
      changes.matched++;
      if (JSON.stringify(before.get(id)) !== JSON.stringify(item)) changes.updated++;
    }
  }
  for (const id of before.keys()) if (!after.has(id)) changes.removed++;
  return changes;
}

function targets({ rig, stage, interchange }: SceneDesk): Record<TargetKind, Target[]> {
  const walls = planWalls(rig, stage).map(({ wall }) => ({
    id: wall.id, label: wall.label ?? (wall.id === 'main-led' ? 'Main LED wall' : wall.id), uuid: resolveUuid('wall:' + wall.id, interchange),
  }));
  const projectorUuids = new Map<string, string>();
  const fixtureTypes = new Set<string>();
  for (const unit of placeFixtures(rig)) {
    fixtureTypes.add(unit.group.type);
    if (unit.group.type === 'laser' || unit.group.type === 'floor_laser') {
      const ordinal = JSON.stringify([unit.podId ?? null, unit.group.id, unit.index + 1]);
      const uuid = UUID_CANONICAL.test(unit.unitId) ? unit.unitId : resolveUuid(fixtureKey(unit), interchange);
      projectorUuids.set(ordinal, uuid);
    }
  }
  const audioGroups: AudioTargetGroup[] = [];
  if (fixtureTypes.has('beam') || fixtureTypes.has('floor_beam')) audioGroups.push('beam');
  if (fixtureTypes.has('wash')) audioGroups.push('wash');
  if (fixtureTypes.has('blinder')) audioGroups.push('blinder');
  if (fixtureTypes.has('strobe')) audioGroups.push('strobe');
  if (walls.some(({ id }) => id === 'main-led')) audioGroups.push('ledWall');
  if (projectorUuids.size) audioGroups.push('laser');
  // Haze is a scene-wide effect even if the rig has no hazer.
  audioGroups.push('haze');
  return {
    wall: [
      ...walls.filter(({ id }) => id !== 'main-led'),
      ...(stage?.av?.videoMappings ?? []).map(({ id, label }) => ({ id, label, uuid: `av-mapping:${id}` })),
    ],
    'main-wall': walls.filter(({ id }) => id === 'main-led'),
    projector: laserProjectors(rig).flatMap(({ key, ordinalKey, label }) => {
      const uuid = projectorUuids.get(ordinalKey)!;
      return key === ordinalKey ? [{ id: key, label, uuid }] : [{ id: key, label, uuid }, { id: ordinalKey, label, uuid }];
    }),
    motor: rig.trussPods.map(({ id, name }) => ({ id, label: name, uuid: resolveUuid('truss:' + id, interchange) })),
    focus: focusMarks(rig).map(({ id, name }) => ({ id, label: name, uuid: resolveUuid('focus:' + id, interchange) })),
    audio: audioGroups.map(id => ({ id, label: id, uuid: id })),
  };
}

type ResolveRef = (kind: TargetKind, target: string, reference: string) => string;

/** Rebuild only the records whose reference changes, retaining the local authored values. */
function mapReferences(desk: MvrXchangeDesk, localStage: NativeStage | undefined, resolve: ResolveRef): MvrXchangeDesk {
  const sameMap = <T,>(list: T[], map: (item: T, i: number) => T) => {
    const result = list.map(map);
    return result.every((value, index) => value === list[index]) ? list : result;
  };
  const rekey = <T,>(entries: Record<string, T>, kind: 'projector' | 'motor', reference: string) => {
    const keys = Object.keys(entries);
    const mapped = keys.map(key => [resolve(kind, key, reference), entries[key]] as const);
    if (mapped.every(([key], index) => keys[index] === key)) return entries;
    if (new Set(mapped.map(([key]) => key)).size !== mapped.length) {
      throw new Error(`Choose different replacement targets for the ${kind} settings in ${reference}.`);
    }
    return Object.fromEntries(mapped);
  };
  const look = <T extends Partial<ShowState>>(state: T, reference: string): T => {
    let next = state;
    if (state.focusMarkId) {
      const focusMarkId = resolve('focus', state.focusMarkId, reference);
      if (focusMarkId !== state.focusMarkId) next = { ...next, focusMarkId };
    }
    for (const kind of ['beam', 'wash'] as const) {
      const group = state.movingGroups?.[kind];
      if (!group?.focusMarkId) continue;
      const focusMarkId = resolve('focus', group.focusMarkId, reference);
      if (focusMarkId !== group.focusMarkId) {
        next = { ...next, movingGroups: { ...next.movingGroups, [kind]: { ...group, focusMarkId } } };
      }
    }
    if (state.motors) {
      const podTargets = rekey(state.motors.podTargets, 'motor', reference);
      if (podTargets !== state.motors.podTargets) next = { ...next, motors: { ...state.motors, podTargets } };
    }
    if (state.laser?.projectors) {
      const projectors = rekey(state.laser.projectors, 'projector', reference);
      if (projectors !== state.laser.projectors) next = { ...next, laser: { ...state.laser, projectors } };
    }
    if (state.audioMap) {
      const mappings = sameMap(state.audioMap.mappings, mapping => {
        const { target } = mapping;
        if (target.projectorKey) {
          const projectorKey = resolve('projector', target.projectorKey, `${reference} audio mapping ${mapping.name}`);
          return projectorKey === target.projectorKey ? mapping : { ...mapping, target: { ...target, projectorKey } };
        }
        const key = `${target.group}.${target.param}`;
        const replacement = resolve('audio', key, `${reference} audio mapping ${mapping.name}`);
        if (replacement === key) return mapping;
        const group = replacement.split('.')[0] as AudioTargetGroup;
        if ((!allowsNegativeAmount(group, target.param) && mapping.amount < 0) ||
            (group === 'haze' && (mapping.attackMs < HAZE_MIN_ATTACK_MS || mapping.releaseMs < HAZE_MIN_RELEASE_MS))) {
          throw new Error(`The replacement target is incompatible with the audio mapping "${mapping.name}".`);
        }
        return { ...mapping, target: { ...target, group } };
      });
      if (mappings !== state.audioMap.mappings) next = { ...next, audioMap: { ...state.audioMap, mappings } };
    }
    return next;
  };
  const checkScreen = (screen: ScreenRef | undefined, reference: string) => {
    if (screen && screen.kind !== 'none') resolve('main-wall', screen.target, reference);
  };
  checkScreen(desk.screen, 'Desk screen media');
  const cues = sameMap(desk.cues, cue => {
    const reference = 'Cue ' + cue.name;
    checkScreen(cue.screen, reference);
    const state = look(cue.state, reference);
    return state === cue.state ? cue : { ...cue, state };
  });
  let timeline = desk.timeline;
  if (timeline) {
    const events = sameMap(timeline.events, event => {
      const reference = `Recorded action at ${event.atMs} ms`;
      checkScreen(event.screen, reference);
      const state = event.look && look(event.look, reference);
      return state === event.look ? event : { ...event, look: state };
    });
    if (events !== timeline.events) timeline = { ...timeline, events };
  }
  const previousEvents = localStage?.screenEvents ?? [];
  const originalWallTargets = new Map<string, string>();
  const screenEvents = sameMap(previousEvents, event => {
    const target = resolve('wall', event.target, `Wall cue at ${event.atMs} ms`);
    const key = JSON.stringify([target, event.atMs]);
    const original = originalWallTargets.get(key);
    if (original && original !== event.target) throw new Error('Concurrent wall cues must keep distinct wall targets.');
    originalWallTargets.set(key, event.target);
    return target === event.target ? event : { ...event, target };
  });
  const stage = desk.stage && { ...desk.stage, screenEvents };
  return { ...desk, cues, timeline, stage, look: desk.look && look(desk.look, 'Desk look') };
}

function referenceResolver(local: MvrXchangeDesk, candidate: MvrXchangeDesk, onConflict: (conflict: MvrXchangeConflict) => string): ResolveRef {
  const before = targets(local);
  const after = targets(candidate);
  const byOldId = Object.fromEntries(Object.entries(before).map(([kind, values]) => [kind, new Map(values.map(value => [value.id, value]))]));
  const byNewUuid = Object.fromEntries(Object.entries(after).map(([kind, values]) => {
    const indexed = new Map<string, Target>();
    for (const value of values) if (!indexed.has(value.uuid)) indexed.set(value.uuid, value);
    return [kind, indexed];
  }));
  const resolved = new Map<string, string>();
  return (kind, id, reference) => {
    const conflictId = JSON.stringify([kind, id]);
    const cached = resolved.get(conflictId);
    if (cached !== undefined) return cached;
    const [group, param] = kind === 'audio' ? id.split('.') : [id, undefined];
    const original = byOldId[kind].get(group);
    const surviving = original && byNewUuid[kind].get(original.uuid);
    // A pre-existing absent group is a valid desk assignment. Check removals introduced by this revision.
    if (surviving || (kind === 'audio' && !original)) {
      const value = kind === 'audio' ? id : surviving!.id;
      resolved.set(conflictId, value);
      return value;
    }
    const options = [...byNewUuid[kind].values()].filter(target => kind !== 'audio' ||
      isValidAudioTargetParam(target.id as AudioTargetGroup, param as AudioTargetParam))
      .map(target => ({
        value: kind === 'audio' ? `${target.id}.${param}` : target.id,
        label: target.label,
      }));
    return onConflict({
      id: conflictId, kind, target: id, label: original?.label ?? id, references: [reference], referenceCount: 1, options,
    });
  };
}

const blockingCodes = new Set(['fixture-dropped', 'object-dropped', 'uuid-changed', 'matrix-unreadable', 'payload-damaged']);

export function isProposalStale(proposal: MvrXchangeProposalSource, currentShowId: string, currentDocRevision: number): boolean {
  return proposal.showId !== currentShowId || proposal.localDocumentRevision !== currentDocRevision;
}

export async function createMvrXchangeProposal(
  bytes: Uint8Array, source: MvrXchangeProposalSource, local: MvrXchangeDesk,
): Promise<MvrXchangeProposal> {
  if (!bytes.byteLength || bytes.byteLength > MAX_MVR_BYTES || bytes.byteLength !== source.fileSize) {
    throw new Error('MVR-xchange transfer size does not match its bounded offer.');
  }
  const result = importMvr(bytes, { strictRemote: true });
  const digestSha256 = await sha256(bytes);
  if (source.digestSha256 !== undefined && source.digestSha256.toLowerCase() !== digestSha256) {
    throw new Error('MVR-xchange transfer SHA-256 does not match.');
  }
  const { organizationFinding, avPreservedFinding, ...scene } = candidateScene(result, local);
  const before = sceneItems(local);
  const after = sceneItems(scene);
  const localNames = new Set(local.resourceNames?.map(name => name.toLowerCase()));
  const localGdtfs = new Set(local.resourceNames?.filter(name => /\.gdtf$/i.test(name)).map(gdtfSpecKey));
  const resources = new Map([...result.resources ?? []].filter(([name]) => !localNames.has(name.toLowerCase()) &&
    (!/\.gdtf$/i.test(name) || !localGdtfs.has(gdtfSpecKey(name)))));
  const receivedGdtfs = new Set([...resources.keys()].filter(name => /\.gdtf$/i.test(name)).map(gdtfSpecKey));
  const fixtureSpecs: Record<string, MvrFixtureSpec> = {};
  let skippedSpecs = 0;
  for (const [id, fixture] of after.fixtures) {
    const spec = result.interchange?.mvr?.fixtureSpecs?.[fixture.key];
    if (spec && receivedGdtfs.has(gdtfSpecKey(spec.spec))) {
      fixtureSpecs[fixture.key] = spec;
      continue;
    }
    if (spec) skippedSpecs++;
    const previous = before.fixtures.get(id);
    const localSpec = previous && local.interchange?.mvr?.fixtureSpecs?.[previous.key];
    if (localSpec && previous?.type === fixture.type && previous.modelName === fixture.modelName && previous.footprint === fixture.footprint) {
      fixtureSpecs[fixture.key] = localSpec;
    }
  }
  const interchange = normalizeInterchange({ mvr: { ...scene.interchange?.mvr, fixtureSpecs } });
  const candidate = { ...local, ...scene, interchange };
  const conflicts = new Map<string, MvrXchangeConflict>();
  const inspect = referenceResolver(local, candidate, conflict => {
    const existing = conflicts.get(conflict.id);
    if (!existing) conflicts.set(conflict.id, conflict);
    else {
      existing.referenceCount++;
      if (existing.references.length < 6 && !existing.references.includes(conflict.references[0])) {
        existing.references = [...existing.references, conflict.references[0]];
      }
    }
    return conflict.target;
  });
  mapReferences(candidate, local.stage, (kind, id, reference) => {
    inspect(kind, id, reference);
    return id;
  });
  const findings: MvrFinding[] = result.report.findings.map(finding => blockingCodes.has(finding.code) ? { ...finding, severity: 'block' } : finding);
  if (organizationFinding) findings.push(organizationFinding);
  if (avPreservedFinding) findings.push(avPreservedFinding);
  const skipped = (result.resources?.size ?? 0) - resources.size;
  if (skipped || skippedSpecs) findings.push({
    severity: 'warn', code: 'resource-dropped', count: skipped + skippedSpecs,
    message: 'Remote resources or fixture profiles with a conflicting local name or missing bytes were left out.',
  });
  return {
    ...source, proposalId: globalThis.crypto.randomUUID(), digestSha256,
    report: { ...result.report, findings, notes: findings.map(finding => finding.message) },
    changes: changeSummary(before.items, after.items), conflicts: [...conflicts.values()],
    ...(resources.size ? { resources } : {}), candidate, local,
  };
}

function reconcileCableBookTargets(
  book: CableBookDocument | undefined,
  local: SceneDesk,
  remote: SceneDesk,
): CableBookDocument | undefined {
  if (!book) return undefined;
  const remoteByIdentity = new Map<string, string | null>();
  for (const { key } of organizationObjects(remote.rig, remote.stage)) {
    const id = organizationIdentity(key, remote.interchange);
    remoteByIdentity.set(id, remoteByIdentity.has(id) ? null : key);
  }
  const remap = (target: string): string => {
    if (target.startsWith('device:')) return target;
    return remoteByIdentity.get(organizationIdentity(target, local.interchange)) ?? target;
  };
  let changed = false;
  const runs = book.runs.map((run) => {
    const fromTarget = run.from ? remap(run.from.target) : undefined;
    const toTarget = run.to ? remap(run.to.target) : undefined;
    if (fromTarget === run.from?.target && toTarget === run.to?.target) return run;
    changed = true;
    return {
      ...run,
      ...(run.from && fromTarget ? { from: { ...run.from, target: fromTarget } } : {}),
      ...(run.to && toTarget ? { to: { ...run.to, target: toTarget } } : {}),
    };
  });
  const unitPorts = book.unitPorts?.map((entry) => {
    const nextTarget = remap(entry.target);
    if (nextTarget === entry.target) return entry;
    changed = true;
    return { ...entry, target: nextTarget };
  });
  return changed ? { ...book, runs, ...(unitPorts ? { unitPorts } : {}) } : book;
}

/** Resolve only reviewed references and keep every other cue, recorded action and media field. */
export function resolveMvrXchangeProposal(
  proposal: MvrXchangeProposal, currentShowId: string, currentDocRevision: number, remaps: Remaps,
  current?: Pick<MvrXchangeDesk, 'look' | 'screen' | 'cableBook'>,
): MvrXchangeDesk {
  if (isProposalStale(proposal, currentShowId, currentDocRevision)) throw new Error('This MVR-xchange proposal is stale.');
  if (proposal.report.findings.some(({ severity }) => severity === 'block')) throw new Error('Resolve the blocking MVR preflight issues before accepting.');
  const crowdError = crowdLayoutResizeError(proposal.local.rig, proposal.candidate.rig, proposal.local.crowd);
  if (crowdError) throw new Error(crowdError);
  const candidate = { ...proposal.candidate, ...current };
  const resolved = mapReferences(candidate, proposal.local.stage, referenceResolver(proposal.local, candidate, conflict => {
    const target = Object.hasOwn(remaps, conflict.id) ? remaps[conflict.id] : undefined;
    if (!target || !conflict.options.some(option => option.value === target) ||
        !proposal.conflicts.some(reviewed => reviewed.id === conflict.id)) {
      throw new Error(`Remap or reject the missing target "${conflict.label}".`);
    }
    return target;
  }));
  if (proposal.local.stage?.screenEvents.length && !resolved.stage) {
    throw new Error('The candidate stage cannot carry the local wall cues.');
  }
  const marks = new Set(focusMarks(resolved.rig).map(mark => mark.id));
  for (const fixture of placeFixtures(resolved.rig)) {
    if (fixture.focusMarkId && !marks.has(fixture.focusMarkId)) {
      throw new Error('A remote fixture references an unknown focus mark.');
    }
  }
  if (resolved.rig.trussPods.some(pod => pod.motorized && (pod.baseY < pod.motorMinY || pod.baseY > pod.motorMaxY))) {
    throw new Error('A remote truss placement exceeds the local motor travel limits.');
  }
  const designPayload = resolved.stage
    ? { rig: resolved.rig, stage: resolved.stage, ...(resolved.stage.venue && proposal.local.crowd ? { crowd: proposal.local.crowd } : {}) }
    : { rig: resolved.rig };
  parseDesignContent(designPayload, {
    schemaVersion: hasV31StageContent(resolved.stage) ? 31 : hasV30StageContent(resolved.stage) ? 30 : hasVenueV5Content(resolved.stage?.venue) ? 29 : resolved.stage?.venue ? 28 : 21,
    unitOverrideLevel: 2,
  });
  if (resolved.interchange) parseInterchange(resolved.interchange);
  const cableBook = reconcileCableBookTargets(current?.cableBook, proposal.local, resolved);
  return cableBook !== undefined ? { ...resolved, cableBook } : resolved;
}

export function mvrXchangeProposalBlock(proposal: MvrXchangeProposal, remaps: Remaps): string | undefined {
  try { resolveMvrXchangeProposal(proposal, proposal.showId, proposal.localDocumentRevision, remaps); }
  catch (error) { return error instanceof Error ? error.message : 'The MVR-xchange proposal could not be applied.'; }
}
