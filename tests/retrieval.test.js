import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tokenize, addCorrection, rankCorrections, formatCorrection } from '../extension/lib/retrieval.js';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 5);

// Descriptor with sensible defaults; override any field.
const D = (label, overrides = {}) => ({
  id: 'c0', tag: 'button', role: null, label, hrefPath: null, name: null, type: null,
  distancePx: 0, direction: 'inside', size: '48x20', heading: null, landmark: null,
  ...overrides,
});

// Correction with sensible defaults; override any field.
const C = (chosen, rejected, overrides = {}) => ({
  chosen: D(chosen),
  rejected: rejected.map((label) => D(label)),
  pageTitle: 'Mail',
  path: '/mail',
  heading: 'Inbox',
  ts: NOW,
  implicit: false,
  ...overrides,
});

// --- tokenize ---

test('tokenize: lowercases, splits on non-alphanumerics, drops stopwords', () => {
  assert.deepEqual(tokenize('Reply-all to THE email'), ['reply', 'all', 'email']);
});

test('tokenize: drops tokens shorter than 2 chars', () => {
  assert.deepEqual(tokenize('a b go x/y ok'), ['go', 'ok']);
});

test('tokenize: empty string gives []', () => {
  assert.deepEqual(tokenize(''), []);
});

// --- addCorrection ---

test('addCorrection: appends without mutating the input', () => {
  const list = [C('A1', [])];
  const next = addCorrection(list, C('A2', []));
  assert.equal(list.length, 1);
  assert.equal(next.length, 2);
  assert.equal(next[1].chosen.label, 'A2');
});

test('addCorrection: caps the list and keeps the newest', () => {
  let list = [];
  for (const label of ['one', 'two', 'three', 'four', 'five']) {
    list = addCorrection(list, C(label, []), 3);
  }
  assert.deepEqual(list.map((c) => c.chosen.label), ['three', 'four', 'five']);
});

// --- rankCorrections ---

const replyCorrection = C('Reply', ['Reply all']);
const cartCorrection = {
  chosen: D('Add to cart', { tag: 'a', role: 'link' }),
  rejected: [D('Buy now', { tag: 'a', role: 'link' })],
  pageTitle: 'Shop',
  path: '/item',
  heading: 'Product',
  ts: NOW,
  implicit: false,
};
const mailCandidates = [D('Reply', { id: 'c0' }), D('Reply all', { id: 'c1' }), D('Forward', { id: 'c2' })];

test('rankCorrections: relevant correction ranks first, unrelated one excluded', () => {
  const ranked = rankCorrections([cartCorrection, replyCorrection], mailCandidates, { now: NOW });
  assert.equal(ranked.length, 1);
  assert.equal(ranked[0], replyCorrection);
});

test('rankCorrections: explicit outranks an otherwise identical implicit correction', () => {
  const implicit = C('Reply', ['Reply all'], { implicit: true });
  const explicit = C('Reply', ['Reply all'], { implicit: false });
  const ranked = rankCorrections([implicit, explicit], mailCandidates, { now: NOW });
  assert.deepEqual(ranked, [explicit, implicit]);
});

test('rankCorrections: with equal content, newer outranks older', () => {
  const older = C('Reply', ['Reply all'], { ts: NOW - 60 * DAY });
  const newer = C('Reply', ['Reply all'], { ts: NOW - 1 * DAY });
  const ranked = rankCorrections([older, newer], mailCandidates, { now: NOW });
  assert.deepEqual(ranked, [newer, older]);
});

test('rankCorrections: returns at most k results', () => {
  const list = [1, 2, 3, 4, 5, 6, 7].map((i) => C('Reply', ['Reply all'], { ts: NOW - i * DAY }));
  assert.equal(rankCorrections(list, mailCandidates, { now: NOW }).length, 5);
  assert.equal(rankCorrections(list, mailCandidates, { now: NOW, k: 2 }).length, 2);
});

test('rankCorrections: empty list gives []', () => {
  assert.deepEqual(rankCorrections([], mailCandidates, { now: NOW }), []);
});

test('rankCorrections: does not mutate the input list', () => {
  const list = [cartCorrection, replyCorrection];
  rankCorrections(list, mailCandidates, { now: NOW });
  assert.deepEqual(list, [cartCorrection, replyCorrection]);
});

// --- formatCorrection ---

test('formatCorrection: explicit correction uses the heading', () => {
  assert.equal(
    formatCorrection(C('Reply', ['Reply all'])),
    'chose "Reply" over "Reply all" (Inbox)',
  );
});

test('formatCorrection: implicit correction is prefixed and falls back to path', () => {
  assert.equal(
    formatCorrection(C('Reply', ['Reply all', 'Forward'], { implicit: true, heading: null })),
    '(confirmed) chose "Reply" over "Reply all, Forward" (/mail)',
  );
});
