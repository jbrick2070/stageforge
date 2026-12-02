import { readFile, readdir, stat } from 'node:fs/promises';
import { MAX_HUMAN_DIRECTORY_BYTES, humanAssetIdentity, parseHumanAsset } from '../src/data/detailedCrowdModels.ts';
import { humanSha256, inspectHumanGlb } from '../src/data/detailedHumanGlb.ts';

const folder = new URL('../public/models/humans/', import.meta.url);
const evidenceFile = new URL('../assets-src/humans/provenance.json', import.meta.url);
const missing = 'Detailed human GLB assets not built';
const hashPattern = /^[a-f0-9]{64}$/;

function requireAsset(condition, message) {
  if (!condition) throw new Error(message);
}

try {
  const manifestBytes = await readFile(new URL('manifest.json', folder)).catch(error => {
    if (error.code === 'ENOENT') throw new Error(missing);
    throw error;
  });
  const document = JSON.parse(manifestBytes);
  const entries = document.variants;
  requireAsset(Array.isArray(entries), missing);
  const listedPairs = new Map();
  for (const item of entries) {
    const identity = humanAssetIdentity(item);
    if (!identity) continue;
    const levels = listedPairs.get(identity.key) ?? new Set();
    levels.add(identity.lod);
    listedPairs.set(identity.key, levels);
  }
  requireAsset([...listedPairs.values()].filter(levels => levels.size === 2).length >= 4, missing);
  requireAsset(entries.length >= 8 && entries.length <= 12 && entries.length % 2 === 0, 'Expected four to six near/far variant pairs');
  const provenance = JSON.parse(await readFile(evidenceFile));
  requireAsset(provenance.dedication?.date === '2026-11-30' && provenance.dedication?.words === 'Yes, CC0' &&
    provenance.blender?.version === '5.3.0' && provenance.blender?.hash === '02f0899d78e3' &&
    provenance.generation?.bakeEngine === 'Cycles' && provenance.generation?.bakeDevice === 'CPU' &&
    provenance.mpfb?.version === '2.0.18' && provenance.mpfb?.build === '20261010' &&
    Object.keys(provenance.core ?? {}).some(input => input.endsWith('.target.gz')) &&
    Object.values(provenance.core).every(hash => hashPattern.test(hash)), 'Pinned MPFB provenance is incomplete');
  const files = new Set(['manifest.json']);
  const pairs = new Map();
  const characterPoses = new Map();
  const failures = [];
  for (const item of entries) {
    try {
      const asset = parseHumanAsset(item);
      requireAsset(asset && !files.has(asset.file), 'Invalid or repeated detailed human manifest entry');
      files.add(asset.file);
      const inputs = Object.values(provenance.characters?.[asset.characterId] ?? {});
      requireAsset(inputs.length >= 8 && inputs.every(hash => hashPattern.test(hash)) &&
        provenance.exports?.[asset.id] === asset.sha256, 'GLB lacks matching MPFB export provenance');
      const url = new URL(asset.file, folder);
      const rawSize = await stat(url).then(result => result.size, error => {
        if (error.code === 'ENOENT') throw new Error(missing);
        throw error;
      });
      requireAsset(rawSize === asset.byteLength, `Length mismatch in ${asset.file}`);
      const bytes = await readFile(url);
      requireAsset(await humanSha256(bytes) === asset.sha256, `Digest mismatch in ${asset.file}`);
      const { imageBytes } = inspectHumanGlb(bytes, asset);
      const key = humanAssetIdentity(asset).key;
      const pair = pairs.get(key) ?? {};
      pairs.set(key, pair);
      pair[asset.lod] = await humanSha256(imageBytes);
      const poses = characterPoses.get(asset.characterId) ?? new Set();
      characterPoses.set(asset.characterId, poses);
      poses.add(asset.poseId);
    } catch (error) {
      failures.push(error.message);
    }
  }
  const validPairs = [...pairs.values()].filter(pair => pair.near && pair.near === pair.far).length;
  requireAsset(validPairs >= 4, [missing, ...new Set(failures)].join('\n'));
  requireAsset(!failures.length, [...new Set(failures)].join('\n'));
  requireAsset(characterPoses.size >= 2 && characterPoses.size <= 3 &&
    [...characterPoses.values()].every(poses => poses.size === 2), 'Expected two poses per character');
  for (const [key, pair] of pairs) requireAsset(pair.near && pair.near === pair.far, `Atlas differs across levels for ${key}`);
  const directory = await readdir(folder, { withFileTypes: true });
  requireAsset(directory.length === files.size && directory.every(file => file.isFile() && files.has(file.name)),
    'Detailed human directory contains unexpected files');
  const bytes = manifestBytes.length + entries.reduce((sum, asset) => sum + asset.byteLength, 0);
  requireAsset(bytes <= MAX_HUMAN_DIRECTORY_BYTES, 'Detailed human directory exceeds 20 MiB');
  console.log(`Verified ${pairs.size} MPFB variants, ${entries.length} GLBs and ${bytes.toLocaleString('en-US')} total bytes.`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
