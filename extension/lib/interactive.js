// Rules for which elements count as clickable and which clicks to intercept.
// Pure functions: tested in Node with fake element objects; used by content/dom.js.

/** Elements treated as interactive (spec §5.1). `cursor: pointer` elements are added in dom.js. */
export const INTERACTIVE_SELECTOR = [
  'a[href]',
  'button',
  'input:not([type="hidden" i])',
  'select',
  'textarea',
  'label[for]',
  'summary',
  '[role="button"]', '[role="link"]', '[role="checkbox"]', '[role="radio"]',
  '[role="tab"]', '[role="menuitem"]', '[role="option"]', '[role="switch"]',
  '[onclick]',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

/**
 * Replace each node's element with its outermost interactive ancestor (itself included),
 * then drop duplicates. A <span> inside a <button> becomes the button.
 * @param {Array<{el}>} nodes  elements reachable upward through el.parentElement
 * @param {(el) => boolean} isInteractive
 */
export function collapseNested(nodes, isInteractive) {
  const seen = new Set();
  const out = [];
  for (const node of nodes) {
    let outer = node.el;
    for (let cur = node.el; cur; cur = cur.parentElement) {
      if (isInteractive(cur)) outer = cur;
    }
    if (seen.has(outer)) continue;
    seen.add(outer);
    out.push({ ...node, el: outer });
  }
  return out;
}

/**
 * Should PointerSense look at this click at all? Only real (trusted) primary-button
 * clicks without modifier keys, not on a text field, and not while selecting text.
 */
export function shouldIntercept(evt, target, selectionActive) {
  if (!evt.isTrusted || evt.button !== 0) return false;
  if (evt.ctrlKey || evt.metaKey || evt.shiftKey || evt.altKey) return false;
  if (target.isTextEntry || selectionActive) return false;
  return true;
}

// Input types that are not text fields. Any other type (or none, or an invalid one)
// is a text field, matching how browsers treat unknown types.
const NON_TEXT_INPUT_TYPES = new Set([
  'checkbox', 'radio', 'button', 'submit', 'reset', 'file', 'image', 'color', 'range', 'hidden',
]);

/** True for textarea, contenteditable, and text-like inputs (text, email, password, date, …). */
export function isTextEntryLike({ tag, type, isContentEditable }) {
  if (isContentEditable) return true;
  const t = String(tag || '').toLowerCase();
  if (t === 'textarea') return true;
  if (t !== 'input') return false;
  return !NON_TEXT_INPUT_TYPES.has(String(type || '').toLowerCase());
}
