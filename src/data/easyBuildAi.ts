import { EASY_KITS, easyPiecesLost, parseEasyRecipe, type EasyRecipe } from './easyBuild';
import { parsePieceTuples, type EasyPieceTuple } from './easyPieces';

const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;
const MAX_WISH_CHARS = 500;
const MAX_PROMPT_CHARS = 4000;
const FORBIDDEN_KEYS = ['__proto__', 'constructor', 'prototype'] as const;
export const AI_RECIPE_PARSE_ERROR = "The AI's answer wasn't a stage recipe.";

export function cleanAiWish(raw: string): string {
  return raw.replace(CONTROL_AND_BIDI_RE, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_WISH_CHARS);
}

export function buildAiRecipePrompt(wish: string, current: EasyRecipe | null): string {
  const cleanedWish = cleanAiWish(wish);
  const seed = current ? parseEasyRecipe(current) : EASY_KITS.club;
  const currentLabel = current ? 'Current stage recipe JSON:' : 'Starting stage recipe JSON:';

  const wishLine = `Wish: ${cleanedWish || 'balanced concert stage'}`;
  const exampleLine = 'Example pieces: [[1,"w",-1200,0,400,200,0],[2,"r",0,60,600,300,40],[3,"s",-1200,0,100,0,0]]';
  const baseLines = [
    'Design a StageForge Easy Build concert stage recipe JSON matching the wish below.',
    'Answer with the JSON only (one JSON object, no commentary, only the keys listed below).',
    'Required JSON fields:',
    '- "v": 1 or 2',
    '- "room": "club" (widthM 6..10, heightM 3.5..5.5) | "warehouse" (widthM 8..16, heightM 3.5..8.5) | "arena" (widthM 10..22, heightM 3.5..12) | "festival" (widthM 14..26, heightM 3.5..12)',
    '- "truss": "straight" (9 slots/row, 1..3 rows) | "v" (9 slots/row, 1..3 rows) | "ring" (12 slots/row, 1 row only)',
    '- "stage": "plain" | "runway" | "thrust"',
    '- "heightM": number in 0.5 steps within the room limits',
    '- "widthM": integer within the room limits',
    '- "rows": array of truss row strings using only "." (empty), "b" (moving beam), "w" (wash), "l" (laser), "s" (strobe)',
    '- "floor": 9-character string using only "." (empty), "f" (floor laser), "k" (smoke jet), "h" (hazer), "p" (floor beam)',
    '- "crowd": 0 to 1 in 0.05 steps',
    '- "mood": integer -1 (keep look) or 0..7 (0 Steel & amber, 1 Jade, 2 Ember, 3 Tungsten, 4 Ultraviolet, 5 Crimson, 6 Tidal, 7 Afterglow)',
    '- "haze": 0 to 1 in 0.05 steps (use >= 0.45 when beams or lasers are present)',
    '- "name": LED screen headline up to 40 characters (use " // " for a second line, or "" for none)',
    '- "pieces": optional array (max 12) of [id, kind, x, z, a, b, up] in whole cm; kinds: "b" Floor block, "w" Wing, "c" Catwalk, "r" DJ riser (decks: a=width, b=depth, up=height above deck), "m" Marquee, "a" Arch, "s" Star, "t" Tentacle (scenery: a=size%, b=turn deg, up=0); x right, z audience, 0,0 deck centre',
    '- "sides": true (optional extra side screens; arena and festival only)',
    '- leave out "pieces" and "sides" to keep the ones on the stage',
    exampleLine,
    currentLabel,
    JSON.stringify(seed),
  ];

  const sanitize = (s: string) => s.replace(CONTROL_AND_BIDI_RE, (ch) => (ch === '\n' ? '\n' : ' '));
  const safeWish = sanitize(wishLine);
  let body = sanitize(baseLines.join('\n'));
  if (body.length + 1 + safeWish.length > MAX_PROMPT_CHARS) {
    body = sanitize(baseLines.filter((l) => l !== exampleLine).join('\n'));
  }
  if (body.length + 1 + safeWish.length > MAX_PROMPT_CHARS) {
    const tail = sanitize(`${currentLabel}\n${JSON.stringify(seed)}`);
    const headerLines = baseLines.slice(0, baseLines.indexOf(exampleLine));
    const budget = Math.max(0, MAX_PROMPT_CHARS - safeWish.length - tail.length - 2);
    const header = budget > 0 ? sanitize(headerLines.join('\n')).slice(0, budget) : '';
    body = header ? `${header}\n${tail}` : tail;
  }
  if (body.length + 1 + safeWish.length > MAX_PROMPT_CHARS) {
    body = body.slice(0, Math.max(0, MAX_PROMPT_CHARS - safeWish.length - 1));
  }
  return `${body}\n${safeWish}`;
}

function restorePieceIds(replyPieces: EasyPieceTuple[], currentPieces: readonly EasyPieceTuple[]): EasyPieceTuple[] {
  const sameBody = (a: EasyPieceTuple, b: EasyPieceTuple) =>
    a[1] === b[1] && a[2] === b[2] && a[3] === b[3] && a[4] === b[4] && a[5] === b[5] && a[6] === b[6];
  const matchedOld = new Set<number>();
  const reserved = new Set<number>();
  const assigned: Array<number | null> = replyPieces.map((p) => {
    for (const old of currentPieces) {
      if (matchedOld.has(old[0])) continue;
      if (sameBody(p, old)) {
        matchedOld.add(old[0]);
        reserved.add(old[0]);
        return old[0];
      }
    }
    return null;
  });
  return replyPieces.map((p, idx) => {
    const fixed = assigned[idx];
    if (fixed !== null) return [fixed, p[1], p[2], p[3], p[4], p[5], p[6]];
    let nextId = p[0];
    if (reserved.has(nextId)) {
      nextId = 1;
      while (reserved.has(nextId)) nextId++;
    }
    reserved.add(nextId);
    return [nextId, p[1], p[2], p[3], p[4], p[5], p[6]];
  });
}

export function extractRecipeFromAiReply(text: string, current?: EasyRecipe | null): EasyRecipe {
  if (typeof text !== 'string' || !text.trim()) {
    throw new Error(AI_RECIPE_PARSE_ERROR);
  }
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const candidateSource = fenced ? fenced[1] : text;
  const firstBrace = candidateSource.indexOf('{');
  const lastBrace = candidateSource.lastIndexOf('}');
  if (firstBrace < 0 || lastBrace <= firstBrace) {
    throw new Error(AI_RECIPE_PARSE_ERROR);
  }
  const jsonSlice = candidateSource.slice(firstBrace, lastBrace + 1);
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonSlice);
  } catch {
    throw new Error(AI_RECIPE_PARSE_ERROR);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(AI_RECIPE_PARSE_ERROR);
  }
  const obj = parsed as Record<string, unknown>;
  for (const key of FORBIDDEN_KEYS) {
    if (Object.prototype.hasOwnProperty.call(obj, key)) {
      throw new Error(AI_RECIPE_PARSE_ERROR);
    }
  }
  const hasPieces = Object.prototype.hasOwnProperty.call(obj, 'pieces');
  const hasSides = Object.prototype.hasOwnProperty.call(obj, 'sides');
  const candidate: Record<string, unknown> = { ...obj };
  if (!hasSides && current?.sides) {
    candidate.sides = true;
  }
  if (!hasPieces && current?.pieces?.length) {
    try {
      parseEasyRecipe({ ...candidate, pieces: undefined });
    } catch {
      throw new Error(AI_RECIPE_PARSE_ERROR);
    }
    const inherited = current.pieces.map((p): EasyPieceTuple => [...p]);
    candidate.pieces = inherited;
    const lost = easyPiecesLost(candidate as unknown as EasyRecipe);
    if (lost > 0) {
      throw new Error(`That design has no room for ${lost} of your pieces. Remove them first, or ask again.`);
    }
  } else if (hasPieces && Array.isArray(obj.pieces) && current?.pieces?.length) {
    let tuples: EasyPieceTuple[];
    try {
      tuples = parsePieceTuples(obj.pieces);
    } catch {
      throw new Error(AI_RECIPE_PARSE_ERROR);
    }
    candidate.pieces = restorePieceIds(tuples, current.pieces);
  }
  try {
    return parseEasyRecipe(candidate);
  } catch {
    throw new Error(AI_RECIPE_PARSE_ERROR);
  }
}
