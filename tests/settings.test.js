import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS, mergeSettings } from '../extension/lib/settings.js';

test('defaults match the design', () => {
  assert.deepEqual({ ...DEFAULT_SETTINGS }, {
    enabled: true, llmEnabled: true, personalization: true, threshold: 0.75,
    radius: 40, margin: 12, timeoutMs: 2500, disabledSites: [],
  });
});

test('undefined or non-object gives the defaults', () => {
  assert.deepEqual(mergeSettings(undefined), { ...DEFAULT_SETTINGS });
  assert.deepEqual(mergeSettings(null), { ...DEFAULT_SETTINGS });
  assert.deepEqual(mergeSettings('x'), { ...DEFAULT_SETTINGS });
});

test('stored values override defaults', () => {
  const s = mergeSettings({ llmEnabled: false, threshold: 0.6, disabledSites: ['https://a.com'] });
  assert.equal(s.llmEnabled, false);
  assert.equal(s.threshold, 0.6);
  assert.deepEqual(s.disabledSites, ['https://a.com']);
  assert.equal(s.radius, 40);
});

test('numbers are clamped to their ranges', () => {
  assert.equal(mergeSettings({ threshold: 2 }).threshold, 1);
  assert.equal(mergeSettings({ threshold: -1 }).threshold, 0);
  assert.equal(mergeSettings({ radius: 5 }).radius, 10);
  assert.equal(mergeSettings({ radius: 500 }).radius, 120);
  assert.equal(mergeSettings({ margin: 99 }).margin, 60);
  assert.equal(mergeSettings({ timeoutMs: 100 }).timeoutMs, 500);
  assert.equal(mergeSettings({ timeoutMs: 60000 }).timeoutMs, 10000);
});

test('wrong types are ignored', () => {
  const s = mergeSettings({ radius: 'x', enabled: 'yes', threshold: NaN, disabledSites: 'a.com' });
  assert.equal(s.radius, 40);
  assert.equal(s.enabled, true);
  assert.equal(s.threshold, 0.75);
  assert.deepEqual(s.disabledSites, []);
});

test('unknown keys are dropped', () => {
  const s = mergeSettings({ foo: 1, apiKey: 'secret' });
  assert.equal('foo' in s, false);
  assert.equal('apiKey' in s, false);
});

test('non-string entries are dropped from disabledSites', () => {
  assert.deepEqual(mergeSettings({ disabledSites: ['https://a.com', 3, null] }).disabledSites, ['https://a.com']);
});

test('result does not share the defaults array', () => {
  const s = mergeSettings(undefined);
  s.disabledSites.push('https://x.com');
  assert.deepEqual(DEFAULT_SETTINGS.disabledSites, []);
  assert.deepEqual(mergeSettings(undefined).disabledSites, []);
});
