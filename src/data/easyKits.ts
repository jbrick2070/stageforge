import type { EasyRecipe } from './easyBuild';

export interface EasyMoreKit {
  readonly id: 'catwalk' | 'towers' | 'deep-sea' | 'gate';
  readonly title: string;
  readonly desc: string;
  readonly recipe: EasyRecipe;
}

export const EASY_MORE_KITS: readonly EasyMoreKit[] = [
  {
    id: 'catwalk',
    title: 'Catwalk',
    desc: 'A long walkway into the crowd',
    recipe: {
      v: 2,
      room: 'arena',
      truss: 'straight',
      stage: 'plain',
      heightM: 9,
      widthM: 18,
      rows: ['b.w.b.w.b', 'w.l.w.l.w'],
      floor: 'k.f...f.k',
      crowd: 0.85,
      mood: 6,
      haze: 0.55,
      name: '',
      pieces: [
        [1, 'c', 0, 650, 200, 400, 0],
        [2, 'b', 0, 950, 400, 200, 0],
        [3, 's', -700, -200, 100, 0, 0],
        [4, 's', 700, -200, 100, 0, 0],
      ],
    },
  },
  {
    id: 'towers',
    title: 'Twin towers',
    desc: 'Raised wings with marquee towers',
    recipe: {
      v: 2,
      room: 'warehouse',
      truss: 'v',
      stage: 'plain',
      heightM: 8,
      widthM: 12,
      rows: ['b.w.b.w.b'],
      floor: 'k...h...k',
      crowd: 0.8,
      mood: 0,
      haze: 0.5,
      name: '',
      pieces: [
        [1, 'w', -800, 0, 400, 200, 40],
        [2, 'w', 800, 0, 400, 200, 40],
        [3, 'r', 0, 60, 600, 300, 40],
        [4, 'm', -800, 0, 100, 0, 0],
        [5, 'm', 800, 0, 100, 0, 0],
      ],
    },
  },
  {
    id: 'deep-sea',
    title: 'Deep sea',
    desc: 'Giant tentacles around the DJ',
    recipe: {
      v: 2,
      room: 'festival',
      truss: 'straight',
      stage: 'thrust',
      heightM: 11,
      widthM: 20,
      rows: ['w.b.w.b.w', 'l.w.l.w.l'],
      floor: 'k.p.k.p.k',
      crowd: 0.9,
      mood: 6,
      haze: 0.65,
      name: '',
      pieces: [
        [1, 'r', 0, 60, 600, 300, 40],
        [2, 't', -750, 150, 130, 0, 0],
        [3, 't', 750, 150, 130, 0, 0],
        [4, 't', -850, -250, 100, 45, 0],
        [5, 't', 850, -250, 100, 315, 0],
      ],
    },
  },
  {
    id: 'gate',
    title: 'Star gate',
    desc: 'A big arch and a stepped front',
    recipe: {
      v: 2,
      room: 'arena',
      truss: 'ring',
      stage: 'thrust',
      heightM: 10,
      widthM: 16,
      rows: ['b.l.b.l.b.l.'],
      floor: 'f.k...k.f',
      crowd: 0.85,
      mood: 4,
      haze: 0.6,
      name: '',
      pieces: [
        [1, 'b', -600, 250, 200, 200, 60],
        [2, 'b', 600, 250, 200, 200, 60],
        [3, 'a', 0, -260, 120, 0, 0],
      ],
    },
  },
];
