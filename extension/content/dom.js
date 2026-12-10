// Browser-only: find clickable elements near a click and describe them.
// The pure rules live in lib/interactive.js; this file does the DOM work.
import { INTERACTIVE_SELECTOR, collapseNested, isTextEntryLike } from '../lib/interactive.js';
import { rectDistance } from '../lib/geometry.js';

const ROOT_ID = 'pointersense-root';
const GRID = 9; // elementsFromPoint samples per axis over the radius box
const MAX_TEXT = 200; // descriptor.js trims labels further, to 80
const MAX_HEADING = 80;

const HEADING_SELECTOR = 'h1, h2, h3, h4, h5, h6, [role="heading"]';
const SECTION_SELECTOR = 'section, article, form, main, nav';
const LANDMARK_SELECTOR = [
  'main', 'nav', 'header', 'footer', 'aside', 'form', 'dialog', 'section[aria-label]',
  '[role="main"]', '[role="navigation"]', '[role="banner"]', '[role="contentinfo"]',
  '[role="complementary"]', '[role="search"]', '[role="form"]', '[role="region"]', '[role="dialog"]',
].join(', ');

// Input types whose value is a button caption, not something the user typed.
const CAPTION_INPUT_TYPES = new Set(['button', 'submit', 'reset']);

const collapse = (s) => (s || '').replace(/\s+/g, ' ').trim();
const clip = (s, n) => {
  const t = collapse(s);
  return t ? t.slice(0, n) : null;
};

function plainRect(el) {
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
}

function intersects(rect, box) {
  return rect.right >= box.left && rect.left <= box.right && rect.bottom >= box.top && rect.top <= box.bottom;
}

function isOwnUI(el) {
  return el.id === ROOT_ID || !!el.closest(`#${ROOT_ID}`);
}

function isInteractive(el) {
  if (!(el instanceof Element) || el === document.body || el === document.documentElement) return false;
  return el.matches(INTERACTIVE_SELECTOR) || getComputedStyle(el).cursor === 'pointer';
}

function isVisible(el) {
  const r = el.getBoundingClientRect();
  if (r.width === 0 || r.height === 0) return false;
  if (typeof el.checkVisibility === 'function') {
    return el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  }
  const s = getComputedStyle(el);
  return s.display !== 'none' && s.visibility !== 'hidden' && s.opacity !== '0';
}

function isEnabled(el) {
  return !el.matches(':disabled') && el.getAttribute('aria-disabled') !== 'true';
}

/**
 * Interactive elements within `radius` px of `point` (viewport coordinates),
 * nearest first, with ids c1..cn.
 * @returns {Array<{id, el, rect, info}>}
 */
export function collectCandidates(point, radius) {
  const box = { left: point.x - radius, top: point.y - radius, right: point.x + radius, bottom: point.y + radius };
  const found = new Set();

  // 1. Sample a grid over the box: catches cursor:pointer elements the selector misses.
  for (let i = 0; i < GRID; i++) {
    for (let j = 0; j < GRID; j++) {
      const x = box.left + (2 * radius * i) / (GRID - 1);
      const y = box.top + (2 * radius * j) / (GRID - 1);
      for (const el of document.elementsFromPoint(x, y)) found.add(el);
    }
  }
  // 2. Selector matches whose box overlaps the radius box (covers gaps between samples).
  for (const el of document.querySelectorAll(INTERACTIVE_SELECTOR)) {
    if (intersects(el.getBoundingClientRect(), box)) found.add(el);
  }

  const nodes = [...found]
    .filter((el) => !isOwnUI(el) && isInteractive(el))
    .map((el) => ({ el }));

  return collapseNested(nodes, isInteractive)
    .map(({ el }) => ({ el, rect: plainRect(el) }))
    .filter(({ el, rect }) => !isOwnUI(el) && isVisible(el) && isEnabled(el) && rectDistance(point, rect) <= radius)
    .map((c) => ({ ...c, distance: rectDistance(point, c.rect) }))
    .sort((a, b) => a.distance - b.distance)
    .map(({ el, rect }, i) => ({ id: `c${i + 1}`, el, rect, info: extractInfo(el, rect) }));
}

const IMPLICIT_ROLES = {
  a: 'link', button: 'button', select: 'combobox', textarea: 'textbox', summary: 'button',
};
const INPUT_ROLES = {
  checkbox: 'checkbox', radio: 'radio', button: 'button', submit: 'button', reset: 'button',
  range: 'slider', search: 'searchbox',
};

function roleOf(el) {
  const explicit = el.getAttribute('role');
  if (explicit) return explicit;
  const tag = el.tagName.toLowerCase();
  if (tag === 'input') return INPUT_ROLES[(el.getAttribute('type') || 'text').toLowerCase()] || 'textbox';
  if (tag === 'a') return el.hasAttribute('href') ? 'link' : null;
  return IMPLICIT_ROLES[tag] || null;
}

function ariaLabelOf(el) {
  const direct = el.getAttribute('aria-label');
  if (direct && direct.trim()) return direct;
  const ids = el.getAttribute('aria-labelledby');
  if (!ids) return null;
  const text = ids.split(/\s+/).map((id) => document.getElementById(id)?.textContent || '').join(' ');
  return text.trim() ? text : null;
}

function headingFor(el) {
  const scope = el.closest(SECTION_SELECTOR) || document.body;
  let last = null;
  for (const h of scope.querySelectorAll(HEADING_SELECTOR)) {
    // Headings before the element in document order; stop at the first one after it.
    if (h.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) last = h;
    else break;
  }
  return last ? clip(last.textContent, MAX_HEADING) : null;
}

function landmarkFor(el) {
  const lm = el.closest(LANDMARK_SELECTOR);
  if (!lm) return null;
  const name = lm.getAttribute('role') || lm.tagName.toLowerCase();
  const label = collapse(lm.getAttribute('aria-label'));
  return label ? `${name} ${label}` : name;
}

/**
 * ElementInfo for descriptor.js. Never includes what the user typed into a field:
 * `value` is only read for button-like inputs.
 */
export function extractInfo(el, rect = plainRect(el)) {
  const tag = el.tagName.toLowerCase();
  const type = el.getAttribute('type');
  const isField = tag === 'input' || tag === 'textarea' || tag === 'select';
  const captionValue = tag === 'input' && CAPTION_INPUT_TYPES.has((type || '').toLowerCase());
  return {
    tag,
    role: roleOf(el),
    text: isField ? null : clip(el.textContent, MAX_TEXT),
    ariaLabel: ariaLabelOf(el),
    title: el.getAttribute('title'),
    alt: el.getAttribute('alt') || el.querySelector?.('img[alt]')?.getAttribute('alt') || null,
    value: captionValue ? el.value : null,
    placeholder: el.getAttribute('placeholder'),
    href: el.getAttribute('href'),
    name: el.getAttribute('name'),
    type,
    rect,
    heading: headingFor(el),
    landmark: landmarkFor(el),
  };
}

/** True when clicking `el` places a caret (text inputs, textarea, contenteditable). */
export function isTextEntry(el) {
  if (!(el instanceof Element)) return false;
  return isTextEntryLike({
    tag: el.tagName,
    type: el.getAttribute('type'),
    isContentEditable: el.isContentEditable,
  });
}
