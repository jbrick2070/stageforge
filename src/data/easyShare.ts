import { buildRigFromRecipe, easyLookPatch, easyNamePatch, parseEasyRecipe, type EasyRecipe } from './easyBuild';
import { isLocalHost, type PageAddress } from '../xr/questShowUrl';

export const EASY_SHARE_MAX = 2048;
export const PUBLIC_STUDIO_URL = 'https://jbrick2070.github.io/stageforge/';

const BROKEN_SHARE_MESSAGE = 'That share link is broken or too long.';
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;
const FORBIDDEN_OWN_KEYS = ['__proto__', 'constructor', 'prototype'] as const;

function orderedEasyRecipe(recipe: EasyRecipe): EasyRecipe {
  const clean = parseEasyRecipe(recipe);
  const out: EasyRecipe = {
    v: clean.v,
    room: clean.room,
    truss: clean.truss,
    stage: clean.stage,
    heightM: clean.heightM,
    widthM: clean.widthM,
    rows: [...clean.rows],
    floor: clean.floor,
    crowd: clean.crowd,
    mood: clean.mood,
    haze: clean.haze,
    name: clean.name,
  };
  if (clean.pieces?.length) out.pieces = clean.pieces;
  if (clean.sides) out.sides = true;
  return out;
}

export function encodeEasyRecipe(recipe: EasyRecipe): string {
  const ordered = orderedEasyRecipe(recipe);
  const bytes = new TextEncoder().encode(JSON.stringify(ordered));
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  const encoded = btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  if (encoded.length > EASY_SHARE_MAX) {
    throw new Error(BROKEN_SHARE_MESSAGE);
  }
  return encoded;
}

export function decodeEasyRecipe(param: string): EasyRecipe {
  if (
    typeof param !== 'string'
    || param.length === 0
    || param.length > EASY_SHARE_MAX
    || param.length % 4 === 1
    || !BASE64URL_RE.test(param)
  ) {
    throw new Error(BROKEN_SHARE_MESSAGE);
  }

  let bytes: Uint8Array;
  try {
    const base64 = param.replace(/-/g, '+').replace(/_/g, '/');
    const padLen = (4 - (base64.length % 4)) % 4;
    const bin = atob(base64 + '='.repeat(padLen));
    bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
  } catch {
    throw new Error(BROKEN_SHARE_MESSAGE);
  }

  let json: string;
  try {
    json = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new Error(BROKEN_SHARE_MESSAGE);
  }

  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new Error(BROKEN_SHARE_MESSAGE);
  }

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(BROKEN_SHARE_MESSAGE);
  }
  for (const key of FORBIDDEN_OWN_KEYS) {
    if (Object.prototype.hasOwnProperty.call(raw, key)) {
      throw new Error(BROKEN_SHARE_MESSAGE);
    }
  }

  try {
    return parseEasyRecipe(raw);
  } catch {
    throw new Error(BROKEN_SHARE_MESSAGE);
  }
}

export function easyShareUrl(recipe: EasyRecipe, location: PageAddress): string {
  const base =
    location.protocol === 'https:' && !isLocalHost(location.hostname)
      ? location.origin + location.pathname
      : PUBLIC_STUDIO_URL;
  return `${base}?build=${encodeEasyRecipe(recipe)}`;
}

export const SHARED_OPENED_MSG = 'Opened a shared stage. Press Remix to make it yours.';
export const SHARED_CONFIRM_MSG = 'Open the shared stage? It replaces yours, and Undo brings yours back.';
export const SHARED_CONFIRM_LABEL = 'Open it';

export function prepareSharedBuild(raw: string) {
  const recipe = decodeEasyRecipe(raw);
  return {
    rig: buildRigFromRecipe(recipe),
    look: easyLookPatch(recipe),
    haze: recipe.haze,
    led: recipe.name ? easyNamePatch(recipe.name) : null,
  };
}

