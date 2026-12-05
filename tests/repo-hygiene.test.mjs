import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const TEXT_CODE_EXT = /\.(?:ts|tsx|js|mjs|cjs|json|html|css|md|yml|yaml|txt)$/i;
const SOURCE_CODE_EXT = /\.(?:ts|tsx|js|mjs|cjs|json|html|css)$/i;
const FORBIDDEN_STANDALONE = new RegExp(`\\b${'dum'}${'my'}\\b`, 'i');

function listRepoFiles() {
  const tracked = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean);
  const untracked = execFileSync('git', ['ls-files', '--others', '--exclude-standard', '-z'], { encoding: 'utf8' })
    .split('\0')
    .filter(Boolean);
  return [...new Set([...tracked, ...untracked])];
}

test('tracked and untracked text and code files are UTF-8 without BOM', () => {
  const withBom = [];
  for (const relPath of listRepoFiles()) {
    if (!TEXT_CODE_EXT.test(relPath)) continue;
    const absPath = resolve(relPath);
    if (!existsSync(absPath)) continue;
    const buf = readFileSync(absPath);
    if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
      withBom.push(relPath);
    }
  }
  assert.deepEqual(withBom, [], `Unexpected UTF-8 BOM in repo files: ${withBom.join(', ')}`);
});

test('tracked and untracked source files contain no forbidden standalone placeholder token', () => {
  const offending = [];
  for (const relPath of listRepoFiles()) {
    if (!SOURCE_CODE_EXT.test(relPath)) continue;
    const absPath = resolve(relPath);
    if (!existsSync(absPath)) continue;
    const text = readFileSync(absPath, 'utf8');
    if (FORBIDDEN_STANDALONE.test(text)) {
      offending.push(relPath);
    }
  }
  assert.deepEqual(offending, [], `Forbidden standalone placeholder token found in: ${offending.join(', ')}`);
});
