// On-page UI: spinner, element highlight, "Wrong?" toast, and choice panel.
// Everything lives in a Shadow DOM under #pointersense-root so page CSS can't affect it
// (and ours can't affect the page). Page text is only ever inserted with textContent.

const HOST_ID = 'pointersense-root';
const MARGIN = 8; // keep UI this far from viewport edges
const OFFSET = 18; // distance of toast/panel from the click point
const MIN_RESUME_MS = 1500; // time left on the toast after the pointer leaves it

const CSS = `
* { box-sizing: border-box; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
.spinwrap { position: fixed; width: 0; height: 0; pointer-events: none; }
.spinner {
  position: absolute; left: 0; top: 0; width: 28px; height: 28px; margin: -14px 0 0 -14px;
  border: 3px solid rgba(37, 99, 235, 0.25); border-top-color: #2563eb; border-radius: 50%;
  animation: spin 0.8s linear infinite;
}
.spinlabel {
  position: absolute; left: 22px; top: -11px; padding: 2px 8px; border-radius: 999px;
  background: #111827; color: #fff; font-size: 13px; white-space: nowrap;
}
@keyframes spin { to { transform: rotate(360deg); } }
@keyframes shrink { from { transform: scaleX(1); } to { transform: scaleX(0); } }
.box {
  position: fixed; pointer-events: none; border: 3px solid #2563eb; border-radius: 6px;
  box-shadow: 0 0 0 3px rgba(255, 255, 255, 0.85), 0 0 12px rgba(37, 99, 235, 0.5);
}
.box.fade { transition: opacity 0.25s; opacity: 0; }
button {
  min-width: 48px; min-height: 48px; font: inherit; font-size: 16px; border-radius: 10px; cursor: pointer;
}
button:focus-visible { outline: 3px solid #f59e0b; outline-offset: 2px; }
.toast {
  position: fixed; display: flex; align-items: center; gap: 12px; max-width: 380px; overflow: hidden;
  padding: 6px 6px 9px 16px; border-radius: 14px; background: #111827; color: #fff; font-size: 16px;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.3);
}
.toast .bar {
  position: absolute; left: 0; right: 0; bottom: 0; height: 3px; background: #fbbf24;
  transform-origin: left center; animation: shrink linear forwards;
}
.toast .text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.toast button { border: none; padding: 0 18px; background: #fbbf24; color: #111827; font-weight: 700; }
.panel {
  position: fixed; width: 300px; display: flex; flex-direction: column; gap: 8px; padding: 12px;
  border: 1px solid #d1d5db; border-radius: 16px; background: #fff; color: #111827;
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.28);
}
.panel .title { margin: 2px 4px 2px; font-size: 14px; color: #4b5563; }
.panel button { display: flex; align-items: center; gap: 12px; padding: 8px 12px; text-align: left; }
.panel .opt { border: 2px solid #bfdbfe; background: #eff6ff; color: #111827; }
.panel .opt:hover { border-color: #2563eb; background: #dbeafe; }
.panel .opt .label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.panel .none { border: 2px solid #e5e7eb; background: #f3f4f6; color: #374151; }
.key {
  flex: none; display: inline-flex; align-items: center; justify-content: center;
  width: 30px; height: 30px; border-radius: 8px; background: #2563eb; color: #fff; font-weight: 700;
}
.none .key { background: #6b7280; }
@media (prefers-reduced-motion: reduce) {
  .spinner { animation-duration: 2.5s; }
  .box.fade { transition: none; }
}
`;

let host = null;
let root = null;
let closeToast = null; // dismiss function of the visible toast, if any
let closePanel = null; // close function of the visible panel, if any

function ensureRoot() {
  if (root && host.isConnected) return root;
  host = document.createElement('div');
  host.id = HOST_ID;
  host.style.cssText = 'all: initial; position: fixed; top: 0; left: 0; width: 0; height: 0; z-index: 2147483647;';
  root = host.attachShadow({ mode: 'open' });
  // Keep our clicks from reaching page handlers (e.g. "click outside closes the menu").
  for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
    host.addEventListener(type, (e) => e.stopPropagation());
  }
  const style = document.createElement('style');
  style.textContent = CSS;
  root.append(style);
  document.documentElement.append(host);
  return root;
}

function make(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text != null) el.textContent = text;
  return el;
}

// Put `el` near `point`: below-right by default, flipped/clamped to stay on screen.
function placeNear(el, point) {
  const { width, height } = el.getBoundingClientRect();
  const maxLeft = window.innerWidth - width - MARGIN;
  const maxTop = window.innerHeight - height - MARGIN;
  let left = point.x + OFFSET;
  let top = point.y + OFFSET;
  if (left > maxLeft) left = point.x - width - OFFSET;
  if (top > maxTop) top = point.y - height - OFFSET;
  el.style.left = `${Math.max(MARGIN, Math.min(left, maxLeft))}px`;
  el.style.top = `${Math.max(MARGIN, Math.min(top, maxTop))}px`;
}

// Mount hidden, measure, place, then show (avoids a flash at 0,0).
function mountNear(el, point) {
  el.style.visibility = 'hidden';
  ensureRoot().append(el);
  placeNear(el, point ?? { x: window.innerWidth / 2, y: window.innerHeight - 120 });
  el.style.visibility = '';
}

function outlineBox(target) {
  const r = target.getBoundingClientRect();
  const box = make('div', 'box');
  Object.assign(box.style, {
    left: `${r.left - 4}px`, top: `${r.top - 4}px`, width: `${r.width + 8}px`, height: `${r.height + 8}px`,
  });
  ensureRoot().append(box);
  return box;
}

// Removes an element once; returns the remover.
function remover(el, extra = () => {}) {
  let done = false;
  return () => {
    if (done) return;
    done = true;
    extra();
    el.remove();
  };
}

/** Small spinning ring at the click point while the LLM is thinking. Returns a stop function. */
export function showSpinner(point) {
  const el = make('div', 'spinwrap');
  el.setAttribute('role', 'status');
  el.style.left = `${point.x}px`;
  el.style.top = `${point.y}px`;
  el.append(make('div', 'spinner'), make('span', 'spinlabel', 'Checking…'));
  ensureRoot().append(el);
  return remover(el);
}

/** Briefly outline the element PointerSense is about to activate. */
export function highlight(target, ms = 400) {
  if (!target?.isConnected) return;
  const box = outlineBox(target);
  setTimeout(() => {
    box.classList.add('fade');
    setTimeout(() => box.remove(), 300);
  }, ms);
}

/**
 * "Clicked 'X' · Wrong?" toast near the click.
 * onWrong runs if the user presses Wrong?; onExpire runs if the toast times out.
 * Returns a dismiss function (calls neither callback).
 */
export function showToast({ label, onWrong, onExpire = () => {}, ms = 4000, point }) {
  closeToast?.();
  const el = make('div', 'toast');
  el.setAttribute('role', 'status');
  const text = make('span', 'text', `Clicked “${label}”`);
  const wrong = make('button', null, 'Wrong?');
  // "Wrong?" lets the user choose again; it cannot reverse the click that already happened.
  wrong.setAttribute('aria-label', 'Wrong? Choose a different control');
  wrong.title = 'Choose a different control (the click itself cannot be undone)';
  const bar = make('div', 'bar');
  bar.style.animationDuration = `${ms}ms`;
  el.append(text, wrong, bar);

  // The countdown pauses while the pointer or keyboard focus is on the toast, so a slow
  // user is not timed out mid-reach; after leaving it, at least MIN_RESUME_MS remain.
  let remaining = ms;
  let startedAt = Date.now();
  let timer = null;
  const arm = () => {
    startedAt = Date.now();
    timer = setTimeout(() => {
      dismiss();
      onExpire();
    }, remaining);
  };
  const pause = () => {
    if (timer == null) return;
    clearTimeout(timer);
    timer = null;
    remaining -= Date.now() - startedAt;
    bar.style.animationPlayState = 'paused';
  };
  const resume = () => {
    if (timer != null) return;
    remaining = Math.max(remaining, MIN_RESUME_MS);
    bar.style.animation = 'none';
    void bar.offsetWidth; // restart the bar so it matches the time that is left
    bar.style.animation = `shrink ${remaining}ms linear forwards`;
    arm();
  };
  el.addEventListener('mouseenter', pause);
  el.addEventListener('mouseleave', resume);
  el.addEventListener('focusin', pause);
  el.addEventListener('focusout', resume);
  arm();
  const dismiss = remover(el, () => {
    clearTimeout(timer);
    if (closeToast === dismiss) closeToast = null;
  });
  closeToast = dismiss;
  wrong.addEventListener('click', () => {
    dismiss();
    onWrong();
  });
  mountNear(el, point);
  return dismiss;
}

/**
 * Choice panel with large numbered buttons (keys 1–n pick, Esc = none).
 * Hovering an option outlines its element on the page.
 * @param {{point, options: Array<{id, label, el}>, onPick: (id) => void, onNone: () => void, title?}} args
 * Returns a close function (calls neither callback).
 */
export function showPanel({ point, options, onPick, onNone, title = 'Which did you mean?' }) {
  closePanel?.();
  const el = make('div', 'panel');
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', 'PointerSense: choose the intended control');
  el.append(make('div', 'title', title));

  let hoverBox = null;
  const clearHover = () => {
    hoverBox?.remove();
    hoverBox = null;
  };

  const onKey = (e) => {
    const n = Number(e.key);
    if (Number.isInteger(n) && n >= 1 && n <= options.length) {
      e.preventDefault();
      e.stopImmediatePropagation();
      choose(options[n - 1].id);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation();
      cancel();
    }
  };

  const close = remover(el, () => {
    clearHover();
    window.removeEventListener('keydown', onKey, true);
    if (closePanel === close) closePanel = null;
  });
  closePanel = close;
  const choose = (id) => {
    close();
    onPick(id);
  };
  const cancel = () => {
    close();
    onNone();
  };

  options.forEach((opt, i) => {
    const btn = make('button', 'opt');
    btn.title = opt.label; // full text when the label is cut off
    btn.append(make('span', 'key', String(i + 1)), make('span', 'label', opt.label));
    btn.addEventListener('click', () => choose(opt.id));
    btn.addEventListener('mouseenter', () => {
      clearHover();
      if (opt.el?.isConnected) hoverBox = outlineBox(opt.el);
    });
    btn.addEventListener('mouseleave', clearHover);
    el.append(btn);
  });
  const none = make('button', 'none');
  none.append(make('span', 'key', 'Esc'), make('span', 'label', 'None of these (cancel)'));
  none.querySelector('.key').style.width = 'auto';
  none.querySelector('.key').style.padding = '0 6px';
  none.addEventListener('click', cancel);
  el.append(none);

  window.addEventListener('keydown', onKey, true);
  mountNear(el, point);
  return close;
}

/** Remove every PointerSense UI element (does not run any callbacks). */
export function hideAll() {
  closeToast?.();
  closePanel?.();
  if (!root) return;
  for (const child of [...root.children]) {
    if (child.tagName !== 'STYLE') child.remove();
  }
}

export { HOST_ID };
