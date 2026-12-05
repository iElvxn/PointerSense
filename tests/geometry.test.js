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
