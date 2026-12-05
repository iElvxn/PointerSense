import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toDescriptor, descriptorText } from '../extension/lib/descriptor.js';
import { rectDistance, directionFrom } from '../extension/lib/geometry.js';

// DOMRect-like rect from left, top, width, height.
const R = (left, top, width, height) => ({
  left, top, width, height, right: left + width, bottom: top + height,
});

// ElementInfo with every field null except the ones overridden.
const info = (overrides = {}) => ({
  tag: 'button', role: null, text: null, ariaLabel: null, title: null, alt: null,
  value: null, placeholder: null, href: null, name: null, type: null,
  rect: R(100, 100, 48, 20), heading: null, landmark: null,
  ...overrides,
});

const P = { x: 90, y: 110 };

test('label: ariaLabel beats text', () => {
  const d = toDescriptor(info({ ariaLabel: 'Close dialog', text: 'X' }), P, 'c0');
  assert.equal(d.label, 'Close dialog');
});

test('label: falls through priority order to first non-empty field', () => {
  assert.equal(toDescriptor(info({ text: 'Buy', title: 'T' }), P, 'c0').label, 'Buy');
  assert.equal(toDescriptor(info({ title: 'T', alt: 'A' }), P, 'c0').label, 'T');
  assert.equal(toDescriptor(info({ alt: 'Logo', value: 'v' }), P, 'c0').label, 'Logo');
  assert.equal(toDescriptor(info({ value: 'Submit', placeholder: 'p' }), P, 'c0').label, 'Submit');
  assert.equal(toDescriptor(info({ placeholder: 'Search' }), P, 'c0').label, 'Search');
});

test('label: empty and whitespace-only fields are skipped', () => {
  const d = toDescriptor(info({ ariaLabel: '', text: '   \n\t ', title: 'Help' }), P, 'c0');
  assert.equal(d.label, 'Help');
});

test('label: null when every label field is empty', () => {
  assert.equal(toDescriptor(info(), P, 'c0').label, null);
});

test('label: whitespace collapsed and trimmed', () => {
  const d = toDescriptor(info({ text: '  Add\n   to \t cart  ' }), P, 'c0');
  assert.equal(d.label, 'Add to cart');
});

test('label: truncated to 80 chars', () => {
  const d = toDescriptor(info({ text: 'a'.repeat(200) }), P, 'c0');
  assert.equal(d.label.length, 80);
  assert.equal(d.label, 'a'.repeat(80));
});

test('hrefPath: absolute URL keeps only the pathname', () => {
  const d = toDescriptor(info({ href: 'https://shop.com/cart/add?id=5#x' }), P, 'c0');
  assert.equal(d.hrefPath, '/cart/add');
});

test('hrefPath: relative URL keeps only the pathname', () => {
  const d = toDescriptor(info({ href: '/a?b=1' }), P, 'c0');
  assert.equal(d.hrefPath, '/a');
});

test('hrefPath: null when href is missing or invalid', () => {
  assert.equal(toDescriptor(info(), P, 'c0').hrefPath, null);
  assert.equal(toDescriptor(info({ href: 'http://[bad' }), P, 'c0').hrefPath, null);
});

test('distancePx and direction match geometry.js', () => {
  const rect = R(100, 100, 48, 20);
  const point = { x: 90.4, y: 125 };
  const d = toDescriptor(info({ rect }), point, 'c0');
  assert.equal(d.distancePx, Math.round(rectDistance(point, rect)));
  assert.equal(d.direction, directionFrom(point, rect));
  assert.ok(Number.isInteger(d.distancePx));
});

test('size is rounded "WxH"', () => {
  assert.equal(toDescriptor(info({ rect: R(0, 0, 48, 20) }), P, 'c0').size, '48x20');
  assert.equal(toDescriptor(info({ rect: R(0, 0, 47.6, 19.5) }), P, 'c0').size, '48x20');
});

test('passes through id, tag, role, name, type, heading, landmark', () => {
  const d = toDescriptor(
    info({ tag: 'input', role: 'checkbox', name: 'agree', type: 'checkbox', heading: 'Terms', landmark: 'main' }),
    P,
    'c3',
  );
  assert.equal(d.id, 'c3');
  assert.equal(d.tag, 'input');
  assert.equal(d.role, 'checkbox');
  assert.equal(d.name, 'agree');
  assert.equal(d.type, 'checkbox');
  assert.equal(d.heading, 'Terms');
  assert.equal(d.landmark, 'main');
});

test('descriptorText joins label role tag hrefPath heading landmark', () => {
  const d = {
    id: 'c0', tag: 'a', role: 'link', label: 'Checkout', hrefPath: '/checkout',
    name: null, type: null, distancePx: 3, direction: '3px left', size: '80x24',
    heading: 'Your cart', landmark: 'main',
  };
  assert.equal(descriptorText(d), 'Checkout link a /checkout Your cart main');
});

test('descriptorText omits null parts', () => {
  const d = {
    id: 'c0', tag: 'button', role: null, label: 'Save', hrefPath: null,
    name: null, type: null, distancePx: 0, direction: 'inside', size: '48x20',
    heading: null, landmark: null,
  };
  assert.equal(descriptorText(d), 'Save button');
});
