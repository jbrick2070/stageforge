import { EASY_KITS, parseEasyRecipe, type EasyRecipe } from './easyBuild';

const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;
const MAX_WISH_CHARS = 500;
const MAX_PROMPT_CHARS = 4000;
export const AI_RECIPE_PARSE_ERROR = "The AI's answer wasn't a stage recipe.";

export function cleanAiWish(raw: string): string {
  return raw.replace(CONTROL_AND_BIDI_RE, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_WISH_CHARS);
}

export function buildAiRecipePrompt(wish: string, current: EasyRecipe | null): string {
  const cleanedWish = cleanAiWish(wish);
  const seed = current ? parseEasyRecipe(current) : EASY_KITS.club;
  const currentLabel = current ? 'Current stage recipe JSON:' : 'Starting stage recipe JSON:';

  const lines = [
    'Design a StageForge Easy Build concert stage recipe JSON matching the wish below.',
    'Answer with the JSON only (one JSON object, no commentary, no extra keys).',
    'Required JSON fields:',
    '- "v": 1',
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
    currentLabel,
    JSON.stringify(seed),
    `Wish: ${cleanedWish || 'balanced concert stage'}`,
  ];

  const prompt = lines.join('\n').replace(CONTROL_AND_BIDI_RE, (ch) => (ch === '\n' ? '\n' : ' '));
  return prompt.slice(0, MAX_PROMPT_CHARS);
}

export function extractRecipeFromAiReply(text: string): EasyRecipe {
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
  try {
    return parseEasyRecipe(parsed);
  } catch {
    throw new Error(AI_RECIPE_PARSE_ERROR);
  }
}
