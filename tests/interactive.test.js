import { test } from 'node:test';
import assert from 'node:assert/strict';
import { INTERACTIVE_SELECTOR, collapseNested, shouldIntercept, isTextEntryLike } from '../extension/lib/interactive.js';

// Fake element: just a name and a parent pointer.
const el = (name, parentElement = null) => ({ name, parentElement });

// --- INTERACTIVE_SELECTOR ---

test('INTERACTIVE_SELECTOR covers the spec list', () => {
  for (const part of ['a[href]', 'button', 'select', 'textarea', 'label[for]', 'summary',
    '[role="button"]', '[role="switch"]', '[onclick]', '[tabindex]:not([tabindex="-1"])']) {
    assert.ok(INTERACTIVE_SELECTOR.includes(part), part);
  }
  assert.ok(/input:not\(\[type="hidden"/.test(INTERACTIVE_SELECTOR));
});

// --- collapseNested ---

test('collapseNested: span inside button collapses to the button', () => {
  const body = el('body');
  const button = el('button', body);
  const span = el('span', button);
  const interactive = new Set([button, span]); // span counts via cursor:pointer
  const out = collapseNested([{ el: span }], (e) => interactive.has(e));
  assert.deepEqual(out.map((n) => n.el), [button]);
});

test('collapseNested: span and its button de-duplicate to one node', () => {
  const button = el('button', el('body'));
  const span = el('span', button);
  const interactive = new Set([button, span]);
  const out = collapseNested([{ el: span }, { el: button }], (e) => interactive.has(e));
  assert.deepEqual(out.map((n) => n.el), [button]);
});

test('collapseNested: two sibling buttons stay two', () => {
  const div = el('div', el('body'));
  const a = el('a', div);
  const b = el('b', div);
  const interactive = new Set([a, b]);
  const out = collapseNested([{ el: a }, { el: b }], (e) => interactive.has(e));
  assert.deepEqual(out.map((n) => n.el), [a, b]);
});

test('collapseNested: skips non-interactive levels to reach the outermost interactive one', () => {
  const link = el('a', el('body'));
  const div = el('div', link);
  const icon = el('svg', div);
  const interactive = new Set([link, icon]);
  const out = collapseNested([{ el: icon }], (e) => interactive.has(e));
  assert.deepEqual(out.map((n) => n.el), [link]);
});

test('collapseNested: keeps extra node fields', () => {
  const button = el('button', null);
  const out = collapseNested([{ el: button, tag: 'x' }], () => true);
  assert.equal(out[0].tag, 'x');
});

// --- shouldIntercept ---

const click = (overrides = {}) => ({
  isTrusted: true, button: 0, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...overrides,
});
const plain = { isTextEntry: false };

test('shouldIntercept: trusted primary click on a non-text target', () => {
  assert.equal(shouldIntercept(click(), plain, false), true);
});

test('shouldIntercept: false for an untrusted (synthetic) event', () => {
  assert.equal(shouldIntercept(click({ isTrusted: false }), plain, false), false);
});

test('shouldIntercept: false for right or middle button', () => {
  assert.equal(shouldIntercept(click({ button: 2 }), plain, false), false);
  assert.equal(shouldIntercept(click({ button: 1 }), plain, false), false);
});

test('shouldIntercept: false with any modifier key', () => {
  for (const key of ['ctrlKey', 'metaKey', 'shiftKey', 'altKey']) {
    assert.equal(shouldIntercept(click({ [key]: true }), plain, false), false, key);
  }
});

test('shouldIntercept: false on a text-entry target', () => {
  assert.equal(shouldIntercept(click(), { isTextEntry: true }, false), false);
});

test('shouldIntercept: false while text is selected', () => {
  assert.equal(shouldIntercept(click(), plain, true), false);
});

// --- isTextEntryLike ---

test('isTextEntryLike: input with no type is a text field', () => {
  assert.equal(isTextEntryLike({ tag: 'input', type: null }), true);
});

test('isTextEntryLike: checkbox is not', () => {
  assert.equal(isTextEntryLike({ tag: 'input', type: 'checkbox' }), false);
});

test('isTextEntryLike: text-like input types', () => {
  for (const type of ['text', 'email', 'password', 'search', 'tel', 'url', 'number',
    'date', 'datetime-local', 'month', 'week', 'time', 'TEXT', 'bogus']) {
    assert.equal(isTextEntryLike({ tag: 'input', type }), true, type);
  }
});

test('isTextEntryLike: non-text input types', () => {
  for (const type of ['radio', 'button', 'submit', 'reset', 'file', 'image', 'color', 'range']) {
    assert.equal(isTextEntryLike({ tag: 'input', type }), false, type);
  }
});

test('isTextEntryLike: textarea and contenteditable yes; button and select no', () => {
  assert.equal(isTextEntryLike({ tag: 'TEXTAREA' }), true);
  assert.equal(isTextEntryLike({ tag: 'div', isContentEditable: true }), true);
  assert.equal(isTextEntryLike({ tag: 'button' }), false);
  assert.equal(isTextEntryLike({ tag: 'select' }), false);
});
