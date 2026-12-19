import { buildRigFromRecipe, easyLookPatch, easyNamePatch, parseEasyRecipe, type EasyRecipe } from './easyBuild';

export const ACT_RECIPES: Readonly<Record<string, EasyRecipe>> = {
  'detroit-act-1': {
    v: 1,
    room: 'club',
    truss: 'straight',
    stage: 'plain',
    heightM: 4,
    widthM: 8,
    rows: ['w.w.b.w.w'],
    floor: '.........',
    crowd: 0.5,
    mood: 3,
    haze: 0.35,
    name: 'Intro',
  },
  'detroit-act-2': {
    v: 1,
    room: 'warehouse',
    truss: 'straight',
    stage: 'plain',
    heightM: 6,
    widthM: 12,
    rows: ['b.b.b.b.b', 's...s...s'],
    floor: 'k...h...k',
    crowd: 0.8,
    mood: 5,
    haze: 0.6,
    name: 'Detroit',
  },
  'detroit-act-3': {
    v: 1,
    room: 'club',
    truss: 'v',
    stage: 'thrust',
    heightM: 4,
    widthM: 9,
    rows: ['b.w.l.w.b'],
    floor: 'f.......f',
    crowd: 0.8,
    mood: 7,
    haze: 0.5,
    name: 'Love for Sale (Jeffrey Mix)',
  },
  'detroit-act-4': {
    v: 1,
    room: 'warehouse',
    truss: 'ring',
    stage: 'thrust',
    heightM: 7,
    widthM: 14,
    rows: ['l.b.l.b.l.b.'],
    floor: 'f.h...h.f',
    crowd: 0.8,
    mood: 4,
    haze: 0.55,
    name: 'Videoland Theme',
  },
  'detroit-act-5': {
    v: 1,
    room: 'festival',
    truss: 'straight',
    stage: 'runway',
    heightM: 10,
    widthM: 20,
    rows: ['b.b.b.b.b', 'w.l.w.l.w'],
    floor: 'f.k.p.k.f',
    crowd: 0.9,
    mood: 1,
    haze: 0.5,
    name: 'Movement',
  },
  'detroit-act-6': {
    v: 1,
    room: 'arena',
    truss: 'straight',
    stage: 'plain',
    heightM: 9,
    widthM: 18,
    rows: ['w.b.w.b.w', 'b.w.b.w.b'],
    floor: 'p...k...p',
    crowd: 0.9,
    mood: 2,
    haze: 0.45,
    name: 'When Love Hits the Floor (Blues Mix)',
  },
  'detroit-act-7': {
    v: 1,
    room: 'warehouse',
    truss: 'ring',
    stage: 'plain',
    heightM: 7,
    widthM: 12,
    rows: ['b.l.b.l.b.l.'],
    floor: '.h.....h.',
    crowd: 0.7,
    mood: 6,
    haze: 0.6,
    name: 'The Trail (Dub Mix)',
  },
};

export function actRecipe(actId: string): EasyRecipe | null {
  const raw = ACT_RECIPES[actId];
  return raw ? parseEasyRecipe(raw) : null;
}

export function buildActVersion(actId: string) {
  const r = actRecipe(actId);
  if (!r) return null;
  return {
    rig: buildRigFromRecipe(r),
    look: easyLookPatch(r),
    haze: r.haze,
    led: easyNamePatch(r.name),
  };
}
