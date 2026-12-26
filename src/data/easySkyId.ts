import type { SpectacleDocument } from '../types/spectacleTypes';

const cache = new WeakMap<SpectacleDocument, boolean>();

const canon = (v: unknown, top = false): string => {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map((x) => canon(x)).join(',') + ']';
  const o = v as Record<string, unknown>;
  return '{' + Object.keys(o).filter((k) => !(top && k === 'seed') && o[k] !== undefined).sort()
    .map((k) => JSON.stringify(k) + ':' + canon(o[k])).join(',') + '}';
};

export function easySkySeed(doc: SpectacleDocument): number {
  const s = canon(doc, true);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h >>> 0;
}

export function isEasySky(doc: SpectacleDocument | null | undefined): doc is SpectacleDocument {
  if (!doc || typeof doc !== 'object') return false;
  const hit = cache.get(doc);
  if (hit !== undefined) return hit;
  const p = doc.programs;
  const ok = Array.isArray(p) && p.length > 0 && p.every((x) => typeof x?.id === 'string' && x.id.startsWith('easy-sky-')) && doc.seed === easySkySeed(doc);
  cache.set(doc, ok);
  return ok;
}
