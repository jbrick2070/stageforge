'use strict';

const { readFile } = require('node:fs/promises');
const path = require('node:path');
const { writeFileAtomic } = require('./document-files.cjs');

const DEFAULT_WIDTH = 1440;
const DEFAULT_HEIGHT = 900;
const MIN_WIDTH = 540;
const MIN_HEIGHT = 420;
const MIN_VISIBLE_OVERLAP = 80;

/**
 * Clamp saved window bounds to the current display workAreas so unplugging an external monitor
 * never spawns StageForge off-screen (DL17).
 */
function clampWindowBounds(saved, displays) {
  const validDisplays = Array.isArray(displays)
    ? displays.filter((d) => d && d.workArea && d.workArea.width > 0 && d.workArea.height > 0)
    : [];

  if (!saved || typeof saved !== 'object') {
    const primary = validDisplays[0]?.workArea;
    if (!primary) return { width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT, maximized: false };
    const width = Math.max(MIN_WIDTH, Math.min(DEFAULT_WIDTH, primary.width));
    const height = Math.max(MIN_HEIGHT, Math.min(DEFAULT_HEIGHT, primary.height));
    return { width, height, maximized: false };
  }

  let width = Number.isFinite(saved.width) ? Math.round(saved.width) : DEFAULT_WIDTH;
  let height = Number.isFinite(saved.height) ? Math.round(saved.height) : DEFAULT_HEIGHT;
  width = Math.max(MIN_WIDTH, width);
  height = Math.max(MIN_HEIGHT, height);
  const maximized = Boolean(saved.maximized);

  if (!validDisplays.length) {
    return {
      width,
      height,
      ...(Number.isFinite(saved.x) && Number.isFinite(saved.y)
        ? { x: Math.round(saved.x), y: Math.round(saved.y) }
        : {}),
      maximized,
    };
  }

  const hasPos = Number.isFinite(saved.x) && Number.isFinite(saved.y);
  let targetArea = validDisplays[0].workArea;
  if (hasPos) {
    const sx = Math.round(saved.x);
    const sy = Math.round(saved.y);
    let bestOverlap = 0;
    for (const d of validDisplays) {
      const a = d.workArea;
      const overlapX = Math.max(0, Math.min(sx + width, a.x + a.width) - Math.max(sx, a.x));
      const overlapY = Math.max(0, Math.min(sy + height, a.y + a.height) - Math.max(sy, a.y));
      const area = overlapX * overlapY;
      if (overlapX >= MIN_VISIBLE_OVERLAP && overlapY >= MIN_VISIBLE_OVERLAP && area > bestOverlap) {
        bestOverlap = area;
        targetArea = a;
      }
    }
    const clampedW = Math.max(MIN_WIDTH, Math.min(width, targetArea.width));
    const clampedH = Math.max(MIN_HEIGHT, Math.min(height, targetArea.height));
    if (bestOverlap > 0) {
      const clampedX = Math.max(targetArea.x, Math.min(sx, targetArea.x + targetArea.width - clampedW));
      const clampedY = Math.max(targetArea.y, Math.min(sy, targetArea.y + targetArea.height - clampedH));
      return { x: clampedX, y: clampedY, width: clampedW, height: clampedH, maximized };
    }
    // Saved coordinates were on an unplugged monitor: center cleanly on primary display.
    return {
      x: targetArea.x + Math.max(0, Math.floor((targetArea.width - clampedW) / 2)),
      y: targetArea.y + Math.max(0, Math.floor((targetArea.height - clampedH) / 2)),
      width: clampedW,
      height: clampedH,
      maximized,
    };
  }

  return {
    width: Math.max(MIN_WIDTH, Math.min(width, targetArea.width)),
    height: Math.max(MIN_HEIGHT, Math.min(height, targetArea.height)),
    maximized,
  };
}

async function loadWindowBounds(userDataDir, displays) {
  if (!userDataDir) return clampWindowBounds(null, displays);
  try {
    const raw = await readFile(path.join(userDataDir, 'window-state.json'), 'utf8');
    return clampWindowBounds(JSON.parse(raw), displays);
  } catch {
    return clampWindowBounds(null, displays);
  }
}

async function saveWindowBounds(userDataDir, bounds) {
  if (!userDataDir || !bounds || typeof bounds !== 'object') return;
  try {
    const payload = {
      x: Number.isFinite(bounds.x) ? Math.round(bounds.x) : undefined,
      y: Number.isFinite(bounds.y) ? Math.round(bounds.y) : undefined,
      width: Number.isFinite(bounds.width) ? Math.max(MIN_WIDTH, Math.round(bounds.width)) : DEFAULT_WIDTH,
      height: Number.isFinite(bounds.height) ? Math.max(MIN_HEIGHT, Math.round(bounds.height)) : DEFAULT_HEIGHT,
      maximized: Boolean(bounds.maximized),
    };
    await writeFileAtomic(path.join(userDataDir, 'window-state.json'), JSON.stringify(payload, null, 2) + '\n');
  } catch {
    // Non-fatal persistence failure.
  }
}

module.exports = {
  DEFAULT_WIDTH,
  DEFAULT_HEIGHT,
  MIN_WIDTH,
  MIN_HEIGHT,
  clampWindowBounds,
  loadWindowBounds,
  saveWindowBounds,
};
