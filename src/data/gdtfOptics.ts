import { unzipSync, strFromU8 } from 'fflate';
import type { BeamProfile } from '../types/show';
import { MAX_ANGLE, MAX_LUMENS, MIN_ANGLE } from './fixtureOptics';
import { stripXmlBomAndTrailingNuls } from '../interchange/mvr/xml';

const MAX_GDTF_OPTICS_BYTES = 128 * 1024 * 1024;
const MAX_GDTF_EXPANDED_BYTES = 128 * 1024 * 1024;
const MAX_DESCRIPTION_BYTES = 8 * 1024 * 1024;
const MAX_GDTF_ENTRIES = 4096;
const MAX_OPTICS_PROFILES = 256;

class GdtfOpticsError extends Error {}

export type OpticsProvenance = 'imported-gdtf' | 'curated-override' | 'estimated-fallback';

/**
 * Extended optics inspection metadata kept strictly outside serialized `show-v21` `BeamProfile`
 * (`show-v21.schema.json` enforces `additionalProperties: false` on `fixtureOptics.profile`).
 */
export interface DetailedGdtfOpticsProfile {
  /** Schema-clean BeamProfile safe to persist verbatim into `FixtureOptics.profile`. */
  readonly profile: BeamProfile;
  readonly fieldAngle?: number;
  readonly colorTemperature?: number;
  readonly provenance: OpticsProvenance;
  readonly opticsWarnings?: readonly string[];
}

export interface CuratedOpticsOverride {
  readonly beamAngle?: number;
  readonly fieldAngle?: number;
  readonly lumens?: number;
  readonly colorTemperature?: number;
  readonly sourceNote: string;
}

/**
 * Bounded GDTF XML optics extraction returning both the show-v21-safe `BeamProfile`
 * and extended inspection metadata (`FieldAngle`, `ColorTemperature`, warnings, provenance).
 */
export async function readDetailedGdtfOptics(file: File): Promise<DetailedGdtfOpticsProfile[]> {
  if (file.size > MAX_GDTF_OPTICS_BYTES) throw new Error('Choose a GDTF file smaller than 128 MB.');
  let xml: Uint8Array | undefined;
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    let count = 0;
    let compressed = 0;
    let expanded = 0;
    let description: { name: string; size: number } | undefined;
    // unzipSync extracts immediately after each accepted entry. Inspect the whole directory first.
    unzipSync(bytes, { filter(entry) {
      if (++count > MAX_GDTF_ENTRIES) {
        throw new GdtfOpticsError(`Cannot read this GDTF archive: more than ${MAX_GDTF_ENTRIES} entries.`);
      }
      if (entry.compression === 0 && entry.size !== entry.originalSize) {
        throw new GdtfOpticsError('Cannot read this GDTF archive: corrupt entry size.');
      }
      compressed += entry.size;
      expanded += entry.originalSize;
      if (compressed > bytes.length) {
        throw new GdtfOpticsError('Cannot read this GDTF archive: overlapping entries.');
      }
      if (expanded > MAX_GDTF_EXPANDED_BYTES) {
        throw new GdtfOpticsError('Cannot read this GDTF archive: expanded contents exceed 128 MB.');
      }
      if (entry.name.toLowerCase() === 'description.xml') {
        if (description) throw new GdtfOpticsError('Cannot read this GDTF archive: duplicate root description.xml.');
        if (entry.originalSize > MAX_DESCRIPTION_BYTES) {
          throw new GdtfOpticsError('Cannot read this GDTF archive: description.xml exceeds 8 MB.');
        }
        description = { name: entry.name, size: entry.originalSize };
      }
      return false;
    } });
    if (!description) throw new GdtfOpticsError('The GDTF archive needs a root description.xml.');
    const selected = description;
    xml = unzipSync(bytes, { filter: (entry) => entry.name === selected.name })[selected.name];
    if (xml?.byteLength !== selected.size) throw new GdtfOpticsError('Cannot read this GDTF archive: corrupt description.xml size.');
  } catch (error) {
    if (error instanceof GdtfOpticsError) throw new Error(error.message);
    throw new Error('Cannot read this GDTF archive.');
  }
  const source = stripXmlBomAndTrailingNuls(strFromU8(xml));
  if (/<!(DOCTYPE|ENTITY)/i.test(source)) throw new Error('GDTF descriptions with a DTD are unsupported.');
  const doc = new DOMParser().parseFromString(source, 'application/xml');
  const fixture = doc.querySelector('GDTF > FixtureType');
  if (!fixture || doc.querySelector('parsererror')) throw new Error('Invalid GDTF fixture description.');
  const fixtureName = fixture.getAttribute('Name')?.trim();
  const manufacturer = fixture.getAttribute('Manufacturer')?.trim();
  if (!fixtureName || !manufacturer || [...fixtureName].length > 512 || [...manufacturer].length > 512)
    throw new Error('The GDTF fixture needs a name and manufacturer of up to 512 characters each.');
  const detailed: DetailedGdtfOpticsProfile[] = [];
  for (const beam of fixture.querySelectorAll(':scope > Geometries Beam')) {
    if (detailed.length >= MAX_OPTICS_PROFILES) break;
    // Object definitions can describe lamps, pixels and projection surfaces too.
    const type = beam.getAttribute('BeamType') ?? 'Wash';
    if (!['Wash', 'Spot', 'PC', 'Fresnel'].includes(type)) continue;
    const geometry = beam.getAttribute('Name')?.trim();
    if (!geometry || [...geometry].length > 512) continue;
    const read = (key: string, min: number, max: number) => {
      const raw = beam.getAttribute(key)?.trim();
      if (!raw) return undefined;
      const n = Number(raw);
      return Number.isFinite(n) && n >= min && n <= max ? n : undefined;
    };
    const lumens = read('LuminousFlux', 0, MAX_LUMENS);
    const beamAngle = read('BeamAngle', MIN_ANGLE, MAX_ANGLE);
    const fieldAngle = read('FieldAngle', MIN_ANGLE, MAX_ANGLE);
    const colorTemperature = read('ColorTemperature', 1000, 20000);
    if (lumens !== undefined || beamAngle !== undefined) {
      const warnings: string[] = [];
      let provenance: OpticsProvenance = 'imported-gdtf';
      if (beamAngle !== undefined && fieldAngle !== undefined && fieldAngle <= beamAngle + 1e-3) {
        warnings.push('equal-beam-and-field-angle');
        provenance = 'estimated-fallback';
      }
      const profile: BeamProfile = { manufacturer, fixture: fixtureName, geometry, lumens, beamAngle };
      detailed.push({
        profile,
        ...(fieldAngle !== undefined ? { fieldAngle } : {}),
        ...(colorTemperature !== undefined ? { colorTemperature } : {}),
        provenance,
        ...(warnings.length ? { opticsWarnings: warnings } : {}),
      });
    }
  }
  if (!detailed.length) throw new Error('No supported beam with a declared luminous flux or beam angle.');
  return detailed;
}

/**
 * Import only the show-v21-valid optics of a chosen physical emitter, independent of its DMX mode.
 * Returns strictly the 5/6 schema-allowed `BeamProfile` keys (`additionalProperties: false`).
 */
export async function readGdtfOptics(file: File): Promise<BeamProfile[]> {
  const detailed = await readDetailedGdtfOptics(file);
  return detailed.map((entry) => entry.profile);
}

/**
 * Resolve imported GDTF optics vs a curated manufacturer override with explicit precedence & provenance.
 * Imported values remain preserved separately; curated override wins only on explicitly supplied fields,
 * and `resolved.profile` stays strictly within `show-v21` `BeamProfile` keys.
 */
export function resolveOpticsWithPrecedence(
  imported: DetailedGdtfOpticsProfile,
  curatedOverride?: CuratedOpticsOverride | null,
): {
  resolved: DetailedGdtfOpticsProfile;
  imported: DetailedGdtfOpticsProfile;
  overrideApplied: boolean;
} {
  if (!curatedOverride) {
    return {
      resolved: { ...imported, profile: { ...imported.profile } },
      imported,
      overrideApplied: false,
    };
  }
  const warnings = [...(imported.opticsWarnings ?? [])];
  const beamAngle = curatedOverride.beamAngle ?? imported.profile.beamAngle;
  const fieldAngle = curatedOverride.fieldAngle ?? imported.fieldAngle;
  const lumens = curatedOverride.lumens ?? imported.profile.lumens;
  const colorTemperature = curatedOverride.colorTemperature ?? imported.colorTemperature;
  if (beamAngle !== undefined && fieldAngle !== undefined && fieldAngle > beamAngle + 1e-3) {
    const idx = warnings.indexOf('equal-beam-and-field-angle');
    if (idx >= 0) warnings.splice(idx, 1);
  }
  const profile: BeamProfile = {
    manufacturer: imported.profile.manufacturer,
    fixture: imported.profile.fixture,
    geometry: imported.profile.geometry,
    ...(imported.profile.source ? { source: imported.profile.source } : {}),
    ...(lumens !== undefined ? { lumens } : {}),
    ...(beamAngle !== undefined ? { beamAngle } : {}),
  };
  const resolved: DetailedGdtfOpticsProfile = {
    profile,
    ...(fieldAngle !== undefined ? { fieldAngle } : {}),
    ...(colorTemperature !== undefined ? { colorTemperature } : {}),
    provenance: 'curated-override',
    ...(warnings.length ? { opticsWarnings: warnings } : {}),
  };
  return { resolved, imported, overrideApplied: true };
}
