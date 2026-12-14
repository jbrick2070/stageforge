import { readFile, readdir, stat } from 'node:fs/promises';
import { MAX_HUMAN_DIRECTORY_BYTES, MAX_HUMAN_MANIFEST_BYTES, MAX_HUMAN_MANIFEST_ENTRIES, humanAssetIdentity, parseHumanAsset } from '../src/data/detailedCrowdModels.ts';
import { ADDITIONAL_CROWD_CHARACTER_IDS } from '../src/data/crowdCharacterIds.ts';
import { humanSha256, inspectHumanGlb } from '../src/data/detailedHumanGlb.ts';

const folder = new URL('../public/models/humans/', import.meta.url);
const configFile = new URL('../assets-src/humans/variants.json', import.meta.url);
const modelledSource = new URL('../assets-src/humans/modelled_parts.py', import.meta.url);
const evidenceFile = new URL('../assets-src/humans/provenance.json', import.meta.url);
const rebuildEvidenceFile = new URL('rebuild-provenance.json', evidenceFile);
const missing = 'Detailed human GLB assets not built';
const hashPattern = /^[a-f0-9]{64}$/;
const taskPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const nonempty = text => typeof text === 'string' && text.trim().length > 0;

function requireAsset(condition, message) {
  if (!condition) throw new Error(message);
}

// shrink.py stores the original Meshy packet in an uncompressed PNG iTXt chunk.
const xmpHeader = Buffer.from('XML:com.adobe.xmp\0\0\0\0\0');
function meshLabel(png, task) {
  for (let offset = 8; offset + 12 <= png.length;) {
    const end = offset + 8 + png.readUInt32BE(offset);
    if (end + 4 > png.length) return false;
    if (png.toString('ascii', offset + 4, offset + 8) === 'iTXt' &&
      png.subarray(offset + 8, end).subarray(0, xmpHeader.length).equals(xmpHeader)) {
      const packet = png.toString('utf8', offset + 8 + xmpHeader.length, end);
      return packet.includes('meshy:AIGenerated="true"') && packet.includes(`meshy:ContentID="${task}"`);
    }
    offset = end + 4;
  }
  return false;
}

function validRebuildSource(source, characters, mouseScriptSha) {
  switch (source?.type) {
    case 'meshy':
      return taskPattern.test(source.genTaskId) && taskPattern.test(source.rigTaskId) &&
        (source.remeshTaskId === undefined || taskPattern.test(source.remeshTaskId)) &&
        (source.drawTaskId === undefined || taskPattern.test(source.drawTaskId)) &&
        hashPattern.test(source.sourcePictureSha256) && nonempty(source.prompt);
    case 'derived':
      return Object.hasOwn(characters, source.base) && characters[source.base].source?.type === 'meshy' &&
        nonempty(source.description);
    case 'modelled':
      return source.script === 'mouse.py' && source.scriptSha256 === mouseScriptSha &&
        taskPattern.test(source.drawTaskId) && nonempty(source.prompt) &&
        (source.sourcePictureSha256 === undefined || hashPattern.test(source.sourcePictureSha256));
    default:
      return false;
  }
}

try {
  const manifestBytes = await readFile(new URL('manifest.json', folder)).catch(error => {
    if (error.code === 'ENOENT') throw new Error(missing);
    throw error;
  });
  const document = JSON.parse(manifestBytes);
  const entries = document.variants;
  requireAsset(Array.isArray(entries), missing);
  requireAsset(manifestBytes.length <= MAX_HUMAN_MANIFEST_BYTES, 'Detailed human manifest exceeds the runtime byte cap');
  const config = JSON.parse(await readFile(configFile));
  const roster = JSON.parse(await readFile(new URL('costumes.json', configFile)));
  const bases = new Map(config.characters.map(character => [character.id, character]));
  requireAsset(roster.every(costume => {
    const base = bases.get(costume.base);
    return base && (base.modelled ?? []).every(piece => piece === 'glasses');
  }), 'Costumes require known bases without modelled headwear');
  const costumes = new Map(roster.map(costume => [`costume-${costume.modelId}`, costume]));
  const rebuilds = JSON.parse(await readFile(rebuildEvidenceFile));
  const rebuilt = rebuilds.characters ?? {};
  requireAsset(rebuilds.dedication?.date === '2026-12-11' && rebuilds.dedication?.words === 'CC0 like today' &&
    rebuilds.dedication?.license === 'CC0-1.0', 'Crowd rebuild CC0 dedication is incomplete');
  const configuredPairs = [
    ...[...bases.keys(), ...ADDITIONAL_CROWD_CHARACTER_IDS].flatMap(id => config.poses.map(pose => `${id}-${pose.id}`)),
    ...[...costumes.keys()].flatMap(id => Object.hasOwn(rebuilt, id)
      ? config.poses.map(pose => `${id}-${pose.id}`)
      : [`${id}-relaxed`]),
  ];
  const expectedPairs = new Set(configuredPairs);
  requireAsset(expectedPairs.size === configuredPairs.length, 'Duplicate configured detailed human variant');
  requireAsset(entries.length <= MAX_HUMAN_MANIFEST_ENTRIES, 'Detailed human manifest exceeds the runtime entry cap');
  requireAsset(expectedPairs.size > 0 && entries.length === expectedPairs.size * 2,
    `${missing}: expected a near and far model for every configured variant`);
  const rebuildRecords = Object.entries(rebuilt);
  const mouseSource = await readFile(new URL('mouse.py', configFile), 'utf8');
  const mouseScriptSha = await humanSha256(new TextEncoder().encode(mouseSource.replaceAll('\r\n', '\n')));
  requireAsset(new Set(rebuildRecords.map(([, record]) => record?.figure)).size === rebuildRecords.length &&
    rebuildRecords.every(([id, record]) => (bases.has(id) || costumes.has(id) || ADDITIONAL_CROWD_CHARACTER_IDS.includes(id)) &&
      nonempty(record?.figure) && validRebuildSource(record.source, rebuilt, mouseScriptSha) &&
      Object.keys(record.exports ?? {}).length === config.poses.length * 2 &&
      config.poses.every(({ id }) => ['near', 'far'].every(lod => hashPattern.test(record.exports?.[`${id}-${lod}`])))),
  'Crowd rebuild provenance is incomplete');
  const provenance = JSON.parse(await readFile(evidenceFile));
  requireAsset(provenance.dedication?.date === '2026-11-30' && provenance.dedication?.words === 'Yes, CC0' &&
    provenance.blender?.version === '5.3.0' && provenance.blender?.hash === '02f0899d78e3' &&
    provenance.generation?.bakeEngine === 'Cycles' && provenance.generation?.bakeDevice === 'CPU' &&
    provenance.mpfb?.version === '2.0.18' && provenance.mpfb?.build === '20261010' &&
    Object.keys(provenance.core ?? {}).some(input => input.endsWith('.target.gz')) &&
    Object.values(provenance.core).every(hash => hashPattern.test(hash)), 'Pinned MPFB provenance is incomplete');
  const modelledText = await readFile(modelledSource, 'utf8');
  const modelledSha = await humanSha256(new TextEncoder().encode(modelledText.replaceAll('\r\n', '\n')));
  const modelled = Object.entries(provenance.modelled ?? {});
  const configuredModelled = config.characters.filter(character => character.modelled?.length);
  requireAsset(modelled.length === configuredModelled.length && configuredModelled.every(character => {
    const records = Object.entries(provenance.modelled?.[character.id] ?? {});
    return records.length === character.modelled.length && new Set(character.modelled).size === records.length &&
      records.every(([name, record]) => character.modelled.includes(name) && record?.author === 'StageForge' &&
        record.license === 'CC0-1.0' && record.source === 'modelled_parts.py' && record.sha256 === modelledSha);
  }), 'StageForge-modelled provenance is incomplete');
  const costumeSource = await readFile(new URL('costume_parts.py', configFile), 'utf8');
  const costumeSha = await humanSha256(new TextEncoder().encode(costumeSource.replaceAll('\r\n', '\n')));
  requireAsset(Object.keys(provenance.costumes ?? {}).length === costumes.size &&
    [...costumes].every(([id, costume]) => {
      const record = provenance.costumes?.[id];
      return record?.modelId === costume.modelId && record.base === costume.base &&
        JSON.stringify(record.sourceReference) === JSON.stringify(costume.sourceReference) &&
        record.author === 'StageForge' && record.license === 'CC0-1.0' &&
        record.source === 'costume_parts.py' && record.sha256 === costumeSha &&
        Number.isInteger(record.triangles) && record.triangles >= 300 && record.triangles <= 900 &&
        record.masked === !['moth', 'ticket-taker'].includes(costume.design) &&
        Array.isArray(record.pieces) && record.pieces.length > 0 &&
        record.pieces.every(piece => typeof piece === 'string' && piece.length > 0);
    }), 'StageForge costume provenance is incomplete');
  const files = new Set(['manifest.json']);
  const pairs = new Map();
  const failures = [];
  for (const item of entries) {
    try {
      const asset = parseHumanAsset(item);
      requireAsset(asset && !files.has(asset.file), 'Invalid or repeated detailed human manifest entry');
      files.add(asset.file);
      const costume = costumes.get(asset.characterId);
      requireAsset(!costume || Math.abs(asset.aabb.max[1] - costume.height) < .025,
        `Costume height mismatch in ${asset.file}`);
      const rebuild = Object.hasOwn(rebuilt, asset.characterId) ? rebuilt[asset.characterId] : undefined;
      if (rebuild) {
        requireAsset(rebuild.exports[`${asset.poseId}-${asset.lod}`] === asset.sha256,
          `GLB lacks matching rebuild export provenance in ${asset.file}`);
      } else {
        const inputs = Object.values(provenance.characters?.[costume?.base ?? asset.characterId] ?? {});
        requireAsset(inputs.length >= 8 && inputs.every(hash => hashPattern.test(hash)) &&
          provenance.exports?.[asset.id] === asset.sha256, 'GLB lacks matching MPFB export provenance');
      }
      const { key } = humanAssetIdentity(asset);
      requireAsset(expectedPairs.has(key), `Unexpected detailed human variant ${key}`);
      const url = new URL(asset.file, folder);
      const rawSize = await stat(url).then(result => result.size, error => {
        if (error.code === 'ENOENT') throw new Error(missing);
        throw error;
      });
      requireAsset(rawSize === asset.byteLength, `Length mismatch in ${asset.file}`);
      const bytes = await readFile(url);
      requireAsset(await humanSha256(bytes) === asset.sha256, `Digest mismatch in ${asset.file}`);
      const { imageBytes } = inspectHumanGlb(bytes, asset);
      const source = rebuild?.source.type === 'derived' ? rebuilt[rebuild.source.base].source : rebuild?.source;
      if (source?.type === 'meshy') {
        requireAsset(meshLabel(imageBytes, source.remeshTaskId ?? source.genTaskId),
          `Missing or mismatched Meshy texture label in ${asset.file}`);
      }
      const pair = pairs.get(key) ?? new Set();
      pair.add(asset.lod);
      pairs.set(key, pair);
    } catch (error) {
      failures.push(error.message);
    }
  }
  const validPairs = [...pairs.values()].filter(pair => pair.size === 2).length;
  requireAsset(validPairs === expectedPairs.size, [missing, ...new Set(failures)].join('\n'));
  requireAsset(!failures.length, [...new Set(failures)].join('\n'));
  const directory = await readdir(folder, { withFileTypes: true });
  requireAsset(directory.length === files.size && directory.every(file => file.isFile() && files.has(file.name)),
    'Detailed human directory contains unexpected files');
  const bytes = manifestBytes.length + entries.reduce((sum, asset) => sum + asset.byteLength, 0);
  requireAsset(bytes <= MAX_HUMAN_DIRECTORY_BYTES,
    `Detailed human directory exceeds ${MAX_HUMAN_DIRECTORY_BYTES / 1024 ** 2} MiB`);
  console.log(`Verified ${pairs.size} pose pairs, ${entries.length} GLBs and ${bytes.toLocaleString('en-US')} total bytes.`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
