// Resolve the desktop release lane from the triggering event. The only parser for release tags:
// the workflow reads its inputs from the environment and never interpolates a ref into a script.
//
//   stable  v1.6.1                 -> signed-release (must equal package.json version)
//   preview v1.6.1-preview[.N]     -> preview (unsigned internal build)
//   anything else on a tag push    -> rejected, so nothing reaches the signed lane by accident
//
// Manual dispatch is a separate path: the lane is the explicit input and no tag is consulted.
import { appendFileSync, readFileSync } from 'node:fs';

const NUMBER = '(0|[1-9]\\d*)';
const TAG = new RegExp(`^v${NUMBER}\\.${NUMBER}\\.${NUMBER}(?:-(preview)(?:\\.${NUMBER})?)?$`);
const MIN_MAJOR = 1;
const MIN_MINOR = 3;
const LANES = new Set(['preview', 'signed-release']);

export function parseReleaseTag(ref) {
  const match = typeof ref === 'string' ? TAG.exec(ref) : null;
  if (!match) return null;
  const [, major, minor, patch, suffix, preview] = match;
  return {
    version: `${major}.${minor}.${patch}`,
    kind: suffix ? 'preview' : 'stable',
    previewNumber: preview === undefined ? null : Number(preview),
  };
}

function versionFloor(version) {
  const [major, minor] = version.split('.').map(Number);
  return major > MIN_MAJOR || (major === MIN_MAJOR && minor >= MIN_MINOR);
}

/** Returns `{ lane, signed, version }` or throws an Error whose message is safe to print. */
export function resolveRelease({ eventName, refType, refName, inputLane, packageVersion }) {
  if (!versionFloor(packageVersion)) {
    throw new Error(`package.json version regressed below ${MIN_MAJOR}.${MIN_MINOR}.0: ${packageVersion}`);
  }
  if (eventName === 'workflow_dispatch') {
    if (!LANES.has(inputLane)) throw new Error(`Unknown manual lane: ${JSON.stringify(inputLane)}`);
    return { lane: inputLane, signed: inputLane === 'signed-release' ? '1' : '0', version: packageVersion };
  }
  if (eventName !== 'push' || refType !== 'tag') {
    throw new Error(`Releases only build from a tag push or manual dispatch (event=${eventName}, ref_type=${refType}).`);
  }
  const tag = parseReleaseTag(refName);
  if (!tag) {
    throw new Error(`Tag ${JSON.stringify(refName)} is not vX.Y.Z or vX.Y.Z-preview[.N]; refusing to choose a lane.`);
  }
  if (tag.version !== packageVersion) {
    throw new Error(`Tag ${refName} does not match package.json version ${packageVersion}.`);
  }
  return tag.kind === 'preview'
    ? { lane: 'preview', signed: '0', version: tag.version }
    : { lane: 'signed-release', signed: '1', version: tag.version };
}

if (process.argv[1]?.endsWith('release-tag.mjs')) {
  try {
    const packageVersion = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
    const result = resolveRelease({
      eventName: process.env.EVENT_NAME,
      refType: process.env.REF_TYPE,
      refName: process.env.REF_NAME,
      inputLane: process.env.INPUT_LANE,
      packageVersion,
    });
    console.log(`lane=${result.lane} signed=${result.signed} version=${result.version}`);
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `lane=${result.lane}\nsigned=${result.signed}\n`);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
