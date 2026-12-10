import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rectDistance, directionFrom, classify } from '../extension/lib/geometry.js';

const R = (l, t, w, h) => ({ left: l, top: t, right: l + w, bottom: t + h });

test('rectDistance inside is 0, outside is edge distance', () => {
  assert.equal(rectDistance({ x: 5, y: 5 }, R(0, 0, 10, 10)), 0);
  assert.equal(rectDistance({ x: 13, y: 5 }, R(0, 0, 10, 10)), 3);
  assert.equal(rectDistance({ x: 13, y: 14 }, R(0, 0, 10, 10)), 5);
});

test('directionFrom', () => {
  assert.equal(directionFrom({ x: 5, y: 5 }, R(0, 0, 10, 10)), 'inside');
  assert.equal(directionFrom({ x: 22, y: 5 }, R(0, 0, 10, 10)), '12px left');
  assert.equal(directionFrom({ x: 5, y: -8 }, R(0, 0, 10, 10)), '8px below');
});

test('no candidates -> none', () => {
  assert.deepEqual(classify({ x: 0, y: 0 }, []), { kind: 'none', winner: null, ranked: [] });
});

test('single candidate, click inside -> inside', () => {
  assert.equal(classify({ x: 5, y: 5 }, [{ id: 'a', rect: R(0, 0, 10, 10) }]).kind, 'inside');
});

test('single candidate, near miss -> redirect to it', () => {
  const r = classify({ x: 20, y: 5 }, [{ id: 'a', rect: R(0, 0, 10, 10) }]);
  assert.equal(r.kind, 'redirect');
  assert.equal(r.winner, 'a');
});

test('inside one, other beyond margin -> inside', () => {
  const r = classify({ x: 5, y: 5 }, [{ id: 'a', rect: R(0, 0, 10, 10) }, { id: 'b', rect: R(30, 0, 10, 10) }]);
  assert.equal(r.kind, 'inside');
  assert.equal(r.winner, 'a');
});

test('inside one, other within margin -> ambiguous', () => {
  const r = classify({ x: 9, y: 5 }, [{ id: 'a', rect: R(0, 0, 10, 10) }, { id: 'b', rect: R(14, 0, 10, 10) }]);
  assert.equal(r.kind, 'ambiguous');
  assert.deepEqual(r.ranked.map((c) => c.id), ['a', 'b']);
});

test('between two, gap >= margin -> redirect to closer', () => {
  const r = classify({ x: 12, y: 5 }, [{ id: 'a', rect: R(0, 0, 10, 10) }, { id: 'b', rect: R(40, 0, 10, 10) }]);
  assert.equal(r.kind, 'redirect');
  assert.equal(r.winner, 'a');
});

test('between two, gap < margin -> ambiguous', () => {
  const r = classify({ x: 15, y: 5 }, [{ id: 'a', rect: R(0, 0, 10, 10) }, { id: 'b', rect: R(20, 0, 10, 10) }]);
  assert.equal(r.kind, 'ambiguous');
  assert.equal(r.winner, null);
});

test('custom margin respected', () => {
  const c = [{ id: 'a', rect: R(0, 0, 10, 10) }, { id: 'b', rect: R(20, 0, 10, 10) }];
  assert.equal(classify({ x: 12, y: 5 }, c, { margin: 4 }).kind, 'redirect');
});

// --- hit-test tie-break for overlapping candidates ---

const thumb = { id: 'thumb', rect: R(0, 0, 200, 120) };
const overlay = { id: 'overlay', rect: R(0, 0, 200, 120) }; // same box, stacked on top
const p = { x: 100, y: 60 };

test('classify: overlapping candidates with no hit info are ambiguous', () => {
  assert.equal(classify(p, [thumb, overlay]).kind, 'ambiguous');
});

test('classify: overlapping candidates resolve to the hit-tested one', () => {
  const r = classify(p, [thumb, overlay], { hitId: 'overlay' });
  assert.equal(r.kind, 'inside');
  assert.equal(r.winner, 'overlay');
  assert.deepEqual(r.ranked.map((x) => x.id), ['overlay']);
});

test('classify: hit info does not hide a close neighbour outside the hit element', () => {
  const a = { id: 'a', rect: R(0, 0, 30, 20) };
  const b = { id: 'b', rect: R(34, 0, 30, 20) };
  const r = classify({ x: 28, y: 10 }, [a, b], { hitId: 'a' }); // 2px inside a, 6px from b
  assert.equal(r.kind, 'ambiguous');
  assert.deepEqual(r.ranked.map((x) => x.id), ['a', 'b']);
});

test('classify: hitId is ignored when the click is not inside that candidate', () => {
  const a = { id: 'a', rect: R(0, 0, 30, 20) };
  const b = { id: 'b', rect: R(34, 0, 30, 20) };
  const r = classify({ x: 32, y: 10 }, [a, b], { hitId: 'a' });
  assert.equal(r.kind, 'ambiguous');
});

// --- signed depth: how far inside a button the click is counts toward "clear" ---

// Two 48px player-style buttons touching edge to edge (no gap), like YouTube's control bar.
const left = { id: 'left', rect: R(0, 0, 48, 48) };
const right = { id: 'right', rect: R(48, 0, 48, 48) };

test('classify: click deep inside one of two touching buttons is inside', () => {
  const r = classify({ x: 30, y: 24 }, [left, right]); // 18px inside left, 18px from right
  assert.equal(r.kind, 'inside');
  assert.equal(r.winner, 'left');
});

test('classify: click right at the shared edge of touching buttons is ambiguous', () => {
  const r = classify({ x: 45, y: 24 }, [left, right]); // 3px inside left, 3px from right
  assert.equal(r.kind, 'ambiguous');
  assert.deepEqual(r.ranked.map((x) => x.id), ['left', 'right']);
});

test('classify: inside is clear once depth + neighbour distance reaches the margin', () => {
  assert.equal(classify({ x: 42, y: 24 }, [left, right]).kind, 'inside'); // 6 + 6 = 12
  assert.equal(classify({ x: 43, y: 24 }, [left, right]).kind, 'ambiguous'); // 5 + 5 = 10
});

test('classify: ranked entries keep the plain edge distance', () => {
  const r = classify({ x: 30, y: 24 }, [left, right]);
  assert.deepEqual(r.ranked.map((x) => x.distance), [0, 18]);
});
