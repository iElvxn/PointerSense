import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mulberry32, gaussian, tremorPoint, makeTrials } from '../test-page/simulator.js';
import { percentile, summarize, rowsToCSV, CSV_COLUMNS } from '../test-page/metrics.js';

// --- simulator ---

test('mulberry32: same seed gives the same sequence in two instances', () => {
  const a = mulberry32(1);
  const b = mulberry32(1);
  const xs = Array.from({ length: 10 }, () => a());
  assert.deepEqual(Array.from({ length: 10 }, () => b()), xs);
  assert.ok(xs.every((x) => x >= 0 && x < 1));
});

test('mulberry32: different seeds give different sequences', () => {
  assert.notEqual(mulberry32(1)(), mulberry32(2)());
});

test('gaussian: 5000 draws have mean ≈ 0 and std ≈ 1', () => {
  const rng = mulberry32(7);
  const xs = Array.from({ length: 5000 }, () => gaussian(rng));
  const mean = xs.reduce((s, x) => s + x, 0) / xs.length;
  const std = Math.sqrt(xs.reduce((s, x) => s + (x - mean) ** 2, 0) / xs.length);
  assert.ok(Math.abs(mean) < 0.05, `mean ${mean}`);
  assert.ok(Math.abs(std - 1) < 0.05, `std ${std}`);
});

test('tremorPoint: sigma 0 and no tremor returns the centre', () => {
  assert.deepEqual(tremorPoint({ x: 50, y: 80 }, { sigma: 0, tremorAmp: 0 }, mulberry32(3)), { x: 50, y: 80 });
});

test('tremorPoint: pure tremor stays within its amplitude', () => {
  const rng = mulberry32(4);
  for (let i = 0; i < 200; i++) {
    const p = tremorPoint({ x: 0, y: 0 }, { sigma: 0, tremorAmp: 10, t: rng() }, rng);
    assert.ok(Math.hypot(p.x, p.y) <= 10 + 1e-9);
  }
});

const opts = { targets: ['a', 'b', 'c'], n: 30, sigma: 14, tremorAmp: 6 };

test('makeTrials: same seed gives identical trials', () => {
  assert.deepEqual(makeTrials({ ...opts, seed: 42 }), makeTrials({ ...opts, seed: 42 }));
});

test('makeTrials: different seed gives different trials', () => {
  assert.notDeepEqual(makeTrials({ ...opts, seed: 42 }), makeTrials({ ...opts, seed: 43 }));
});

test('makeTrials: n trials with unique ids and targets from the list', () => {
  const trials = makeTrials({ ...opts, seed: 1 });
  assert.equal(trials.length, 30);
  assert.equal(new Set(trials.map((t) => t.trialId)).size, 30);
  assert.ok(trials.every((t) => opts.targets.includes(t.target)));
  assert.ok(trials.every((t) => Number.isFinite(t.offset.dx) && Number.isFinite(t.offset.dy)));
});

test('makeTrials: primaryRate 1 always picks the habit target', () => {
  const trials = makeTrials({ ...opts, seed: 5, primary: 'b', primaryRate: 1 });
  assert.ok(trials.every((t) => t.target === 'b'));
});

test('makeTrials: primaryRate 0 covers every target', () => {
  const trials = makeTrials({ ...opts, n: 300, seed: 6, primary: 'b', primaryRate: 0 });
  for (const target of opts.targets) {
    const share = trials.filter((t) => t.target === target).length / 300;
    assert.ok(share > 0.2 && share < 0.47, `${target}: ${share}`);
  }
});

test('makeTrials: offsets scatter with roughly the requested sigma', () => {
  const trials = makeTrials({ targets: ['a'], n: 2000, seed: 9, sigma: 14, tremorAmp: 0 });
  const std = Math.sqrt(trials.reduce((s, t) => s + t.offset.dx ** 2, 0) / trials.length);
  assert.ok(Math.abs(std - 14) < 1, `std ${std}`);
});

// --- metrics ---

test('percentile: nearest rank; ignores non-numbers; null when empty', () => {
  assert.equal(percentile([5, 1, 3, 2, 4], 50), 3);
  assert.equal(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 90), 9);
  assert.equal(percentile([null, 7, undefined], 50), 7);
  assert.equal(percentile([], 50), null);
});

const row = (condition, intended, firstTarget, finalTarget, tier, path, latencyMs) =>
  ({ condition, trialId: 't', scenario: 's', intended, firstTarget, finalTarget, tier, path, confidence: null, latencyMs });

test('summarize: per-condition rates and latency, in first-seen order', () => {
  const rows = [
    row('baseline', 'a', 'a', 'a', 'none', 'none', 0),
    row('baseline', 'a', 'b', 'b', 'none', 'none', 0),
    row('baseline', 'a', null, null, 'none', 'none', 0),
    row('baseline', 'a', 'a', 'a', 'none', 'none', 0),
    row('full', 'a', 'a', 'a', 'llm', 'auto', 800),
    row('full', 'a', 'b', 'a', 'llm', 'auto', 900), // wrong, then corrected via "Wrong?"
    row('full', 'a', 'a', 'a', 'fallback', 'panel', 2500), // picked from panel
    row('full', 'a', 'a', 'a', 'redirect', 'auto', 2),
  ];
  const [baseline, full] = summarize(rows);
  assert.equal(baseline.condition, 'baseline');
  assert.equal(baseline.n, 4);
  assert.equal(baseline.accuracy, 0.5);
  assert.equal(baseline.wrongActivationRate, 0.25); // null (missed everything) is not a wrong activation
  assert.equal(baseline.extraStepRate, 0);
  assert.equal(baseline.llmCallRate, 0);
  assert.equal(full.accuracy, 1);
  assert.equal(full.wrongActivationRate, 0.25);
  assert.equal(full.extraStepRate, 0.25);
  assert.equal(full.llmCallRate, 0.75);
  assert.equal(full.medianLatencyMs, 800);
  assert.equal(full.p90LatencyMs, 2500);
});

test('rowsToCSV: header and quoting', () => {
  const csv = rowsToCSV([{ condition: 'full', trialId: '42-0', intended: 'email:reply-all', confidence: 0.9, scenario: 'a,b' }]);
  const [header, line] = csv.trim().split('\n');
  assert.equal(header, CSV_COLUMNS.join(','));
  assert.ok(line.startsWith('full,42-0,"a,b",email:reply-all,'));
});
