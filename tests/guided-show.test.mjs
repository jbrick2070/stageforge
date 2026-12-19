import test from 'node:test';
import assert from 'node:assert/strict';
import { GUIDED_SHOW_KEY, markGuidedShowDone, shouldShowGuidedShow } from '../src/data/guidedShow.ts';

test('shouldShowGuidedShow respects ?coach=1, ?probe, webdriver, viewer, and stored flag', () => {
  assert.equal(shouldShowGuidedShow('?coach=1', { webdriver: true, viewer: false, stored: '1' }), true);
  assert.equal(shouldShowGuidedShow('?coach=1', { webdriver: false, viewer: true, stored: null }), false);
  assert.equal(shouldShowGuidedShow('?probe', { webdriver: false, viewer: false, stored: null }), false);
  assert.equal(shouldShowGuidedShow('', { webdriver: false, viewer: false, stored: null }), true);
  assert.equal(shouldShowGuidedShow('', { webdriver: false, viewer: false, stored: '1' }), false);
  assert.equal(shouldShowGuidedShow('', { webdriver: true, viewer: false, stored: null }), false);
  assert.equal(shouldShowGuidedShow('', { webdriver: false, viewer: true, stored: null }), false);
});

test('markGuidedShowDone persists key and tolerates throwing storage', () => {
  const mem = new Map();
  markGuidedShowDone({ setItem: (k, v) => mem.set(k, v) });
  assert.equal(mem.get(GUIDED_SHOW_KEY), '1');
  markGuidedShowDone({ setItem: () => { throw new Error('quota'); } });
  markGuidedShowDone(null);
});
