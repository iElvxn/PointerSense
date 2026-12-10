// Content script pipeline: intercept imprecise clicks, resolve them, show the UI, log.
// Loaded as a module by loader.js.
//
//   trusted pointerdown ─► collect candidates ─► classify (Tier 1)
//     none / inside ─► let the click through
//     redirect      ─► swallow the gesture, activate the clear winner
//     ambiguous     ─► swallow, ask the background worker (Tier 2: Claude + past corrections)
//        confident  ─► activate + "Wrong?" toast
//        unsure/err ─► choice panel
import { classify } from '../lib/geometry.js';
import { toDescriptor } from '../lib/descriptor.js';
import { shouldIntercept } from '../lib/interactive.js';
import { collectCandidates, isTextEntry } from './dom.js';
import * as ui from './ui.js';

const PANEL_SIZE = 3; // options shown in the choice panel
const TOAST_MS = 4000;
const SWALLOW_SAFETY_MS = 5000; // stop swallowing if the gesture never completes

let settings = null; // null until loaded: nothing is intercepted before then
const recentLabels = []; // last 3 labels activated on this page (task context for the LLM)
let generation = 0; // bumped on each new gesture so stale LLM answers are ignored
let active = null; // the open toast or panel: {settle()} runs its "user moved on" outcome
let lastTs = 0;

// ---------- messaging ----------

// After the extension is reloaded, old content scripts lose their connection; treat that as "no answer".
async function send(msg) {
  try {
    return await chrome.runtime.sendMessage(msg);
  } catch {
    return null;
  }
}

async function loadSettings() {
  const s = await send({ type: 'getSettings' });
  if (s && !s.error) settings = s;
}
loadSettings();
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.settings) loadSettings();
});

const uniqueTs = () => (lastTs = Math.max(Date.now(), lastTs + 1));
const log = (record) => send({ type: 'log', record });
const patchLog = (ts, patch) => send({ type: 'updateLog', ts, patch });

// ---------- helpers ----------

const labelOf = (c) => c.desc.label || c.desc.hrefPath || c.desc.role || c.desc.tag || 'element';

function rememberLabel(label) {
  recentLabels.push(label);
  if (recentLabels.length > 3) recentLabels.shift();
}

// Same effect as a real click on the chosen element (link, checkbox, submit, …).
function activate(c) {
  const { el } = c;
  if (!el.isConnected) return false;
  ui.highlight(el);
  try {
    el.focus({ preventScroll: true });
  } catch {
    /* not focusable */
  }
  // <select> and some inputs open a picker instead of reacting to click().
  if (typeof el.showPicker === 'function' && el.matches('select, input[type="date"], input[type="time"], input[type="color"]')) {
    try {
      el.showPicker();
    } catch {
      el.click();
    }
  } else {
    el.click();
  }
  rememberLabel(labelOf(c));
  return true;
}

function recordCorrection(g, chosen, rejected, implicit) {
  if (!g.learn || rejected.length === 0) return;
  send({
    type: 'recordCorrection',
    origin: location.origin,
    correction: {
      chosen: chosen.desc,
      rejected: rejected.map((r) => r.desc),
      pageTitle: document.title,
      path: location.pathname,
      heading: chosen.desc.heading,
      ts: Date.now(),
      implicit,
    },
  });
}

// ---------- swallowing the original gesture ----------
// Once we take over a click, the page must not see the rest of it (mousedown … click).

let swallowing = false;
let swallowTimer = 0;

function startSwallow() {
  swallowing = true;
  clearTimeout(swallowTimer);
  swallowTimer = setTimeout(stopSwallow, SWALLOW_SAFETY_MS);
}
function stopSwallow() {
  swallowing = false;
  clearTimeout(swallowTimer);
}

for (const type of ['mousedown', 'pointerup', 'mouseup', 'click', 'pointercancel']) {
  window.addEventListener(type, (e) => {
    if (!swallowing || !e.isTrusted) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    // click follows mouseup in the same task; the timeout covers releases that produce no click.
    if (type === 'pointerup' || type === 'pointercancel') setTimeout(stopSwallow, 300);
    if (type === 'click') stopSwallow();
  }, true);
}

// ---------- the pipeline ----------

// `hitPath`: the elements under the pointer, innermost first (the event's composedPath()).
// Defaults to the browser's hit test at `point`, for simulated clicks.
function prepare(point, hitPath = hitPathAt(point)) {
  const t0 = performance.now();
  const found = collectCandidates(point, settings.radius);
  const byId = new Map(found.map((c) => [c.id, { ...c, desc: toDescriptor(c.info, point, c.id) }]));
  const hitId = found.find((c) => hitPath.includes(c.el))?.id ?? null;
  const cls = classify(point, found.map((c) => ({ id: c.id, rect: c.rect })), { margin: settings.margin, hitId });
  debugLog(point, found, hitId, cls);
  return { t0, byId, cls };
}

function hitPathAt(point) {
  const path = [];
  for (let el = document.elementFromPoint(point.x, point.y); el; el = el.parentElement) path.push(el);
  return path;
}

// Diagnostics for real sites: run localStorage.pointersenseDebug = '1' in the page's console.
function debugLog(point, found, hitId, cls) {
  let on = false;
  try {
    on = localStorage.getItem('pointersenseDebug') === '1';
  } catch {
    /* storage blocked */
  }
  if (!on) return;
  console.debug('[PointerSense]', cls.kind, { point, hitId, winner: cls.winner, ranked: cls.ranked,
    candidates: found.map((c) => ({ id: c.id, label: c.info.text?.slice(0, 40) ?? c.info.ariaLabel, el: c.el })) });
}

const needsTakeover = (cls) => cls.kind === 'redirect' || cls.kind === 'ambiguous';

// Close whatever is open and invalidate pending LLM answers: the user has moved on.
function settleActive() {
  generation++;
  active?.settle();
  active = null;
  ui.hideAll();
}

/**
 * Resolve one click at `point` (viewport coordinates).
 * ctx: {simulated, trialId?, mode?: "full" | "geometric" | "full-nopers"} (mode is set by the test page only).
 * @returns {Promise<{tier, chosenEl, confidence, path, latencyMs, options: Element[]}>}
 *   For path "panel", chosenEl is null until the user picks.
 */
export async function handlePoint(point, ctx = { simulated: false }, prepared = prepare(point)) {
  const gen = ++generation;
  const { t0, byId, cls } = prepared;
  const mode = ctx.mode ?? null;
  const g = {
    point,
    ts: uniqueTs(),
    // Store corrections when personalization is in use for this click.
    learn: mode ? mode === 'full' : settings.personalization,
  };
  const elapsed = () => Math.round(performance.now() - t0);
  const base = {
    ts: g.ts, origin: location.origin, candidatesCount: byId.size, correctionsUsed: 0,
    confidence: null, simulated: !!ctx.simulated, trialId: ctx.trialId ?? null, mode,
  };
  const result = (tier, chosen, confidence, path, options = []) => ({
    tier, chosenEl: chosen?.el ?? null, confidence, path, latencyMs: elapsed(), options: options.map((o) => o.el),
  });

  // Not ours to fix: empty space, or a click already on a clear target.
  if (cls.kind === 'none' || cls.kind === 'inside') {
    const tier = cls.kind === 'none' ? 'pass' : 'clear';
    const w = cls.winner ? byId.get(cls.winner) : null;
    if (w) {
      if (ctx.simulated) activate(w); // no real click is coming, so do it ourselves
      else rememberLabel(labelOf(w));
    }
    log({ ...base, tier, chosenLabel: w ? labelOf(w) : null, path: 'none', latencyMs: elapsed(), outcome: 'accepted' });
    return result(tier, w, null, 'none');
  }

  // Near miss with one clear winner (or geometric-only mode): redirect instantly.
  if (cls.kind === 'redirect' || mode === 'geometric') {
    const w = byId.get(cls.winner ?? cls.ranked[0].id);
    activate(w);
    log({ ...base, tier: 'redirect', chosenLabel: labelOf(w), path: 'auto', latencyMs: elapsed(), outcome: 'accepted' });
    return result('redirect', w, null, 'auto');
  }

  // Ambiguous: ask Claude (via the background worker).
  const geoOrder = cls.ranked.map((r) => r.id);
  let decision = null;
  let correctionsUsed = 0;
  let failure = null; // why Claude gave no answer, for the panel's title
  if (settings.llmEnabled) {
    const stopSpinner = ui.showSpinner(point);
    const candidates = geoOrder.map((id) => byId.get(id).desc);
    const res = await send({
      type: 'disambiguate',
      origin: location.origin,
      candidates,
      page: { title: document.title, origin: location.origin, heading: candidates[0].heading, recentLabels: [...recentLabels] },
      personalization: mode ? mode === 'full' : undefined,
    });
    stopSpinner();
    if (gen !== generation) {
      // The user clicked somewhere else while we waited.
      log({ ...base, tier: 'llm', chosenLabel: null, path: 'none', latencyMs: elapsed(), outcome: 'cancelled' });
      return result('llm', null, null, 'none');
    }
    decision = res?.decision ?? null;
    correctionsUsed = res?.correctionsUsed ?? 0;
    if (!decision) failure = res?.error ?? 'unavailable';
  }

  // Confident: act now, offer "Wrong?".
  if (decision && decision.confidence >= settings.threshold) {
    const w = byId.get(decision.choiceId);
    const others = unique([...decision.ranking, ...geoOrder]).filter((id) => id !== w.id).map((id) => byId.get(id));
    activate(w);
    log({
      ...base, tier: 'llm', chosenLabel: labelOf(w), confidence: decision.confidence, path: 'auto',
      latencyMs: elapsed(), outcome: 'pending', correctionsUsed,
    });
    openToast(g, w, others);
    return result('llm', w, decision.confidence, 'auto');
  }

  // Unsure, or the LLM failed / is off: let the user choose.
  const tier = decision ? 'llm' : 'fallback';
  const order = decision ? unique([...decision.ranking, ...geoOrder]) : geoOrder;
  const options = order.slice(0, PANEL_SIZE).map((id) => byId.get(id));
  log({
    ...base, tier, chosenLabel: null, confidence: decision?.confidence ?? null, path: 'panel',
    latencyMs: elapsed(), outcome: 'pending', correctionsUsed,
  });
  openPanel(g, options, null, failureNote(failure));
  return result(tier, null, decision?.confidence ?? null, 'panel', options);
}

const unique = (ids) => [...new Set(ids)];

// A short reason shown in the panel title when Claude could not answer (null = no note).
function failureNote(error) {
  if (!error || error === 'llm_disabled') return null;
  if (error === 'no_key') return 'No API key set.';
  if (error === 'timeout') return 'Claude was too slow.';
  if (error === 'network') return "Couldn't reach Claude.";
  if (error === 'http_401' || error === 'http_403') return 'API key was rejected.';
  if (error === 'http_429') return 'Claude is rate-limited.';
  return "Claude couldn't answer.";
}

// Toast after a confident auto-click. Timing out (or moving on) = implicit confirmation.
function openToast(g, chosen, others) {
  let done = false;
  const once = (fn) => () => {
    if (done) return;
    done = true;
    active = null;
    fn();
  };
  const accept = once(() => {
    dismiss();
    recordCorrection(g, chosen, others.slice(0, 2), true);
    patchLog(g.ts, { outcome: 'accepted' });
  });
  const wrong = once(() => {
    dismiss();
    openPanel(g, others.slice(0, PANEL_SIZE), chosen);
  });
  const dismiss = ui.showToast({ label: labelOf(chosen), onWrong: wrong, onExpire: accept, ms: TOAST_MS, point: g.point });
  active = { kind: 'toast', settle: accept, accept, wrong, chosen };
}

// Choice panel. `wrongChoice` is set when it was opened from the toast's "Wrong?".
function openPanel(g, options, wrongChoice = null, note = null) {
  if (options.length === 0) {
    patchLog(g.ts, { outcome: 'cancelled' });
    return;
  }
  let done = false;
  const once = (fn) => (...args) => {
    if (done) return;
    done = true;
    active = null;
    close();
    fn(...args);
  };
  const pick = once((id) => {
    const c = options.find((o) => o.id === id);
    activate(c);
    const rejected = wrongChoice ? [wrongChoice] : options.filter((o) => o !== c);
    recordCorrection(g, c, rejected, false);
    patchLog(g.ts, { outcome: wrongChoice ? 'corrected' : 'accepted', chosenLabel: labelOf(c) });
  });
  const none = once(() => patchLog(g.ts, { outcome: 'cancelled' }));
  const close = ui.showPanel({
    point: g.point,
    options: options.map((o) => ({ id: o.id, label: labelOf(o), el: o.el })),
    onPick: pick,
    onNone: none,
    title: wrongChoice ? 'What did you mean instead?' : note ? `${note} Which did you mean?` : 'Which did you mean?',
  });
  active = { kind: 'panel', settle: none, pick, none, options };
}

/** The open toast/panel, for the test hook: {kind, settle, …} or null. */
export const getActive = () => active;

// ---------- test hook (only on pages with <meta name="pointersense-test" content="1">) ----------
// Pages can't produce trusted clicks, so the test page drives the pipeline with CustomEvents.
// Event details are JSON strings (objects don't reliably cross from the page's JS world into
// the extension's); incoming details may also be plain objects.
//
//   page → pointersense:simulate {x, y, trialId, mode}
//   ext  → pointersense:result   {trialId, tier, chosenTarget, confidence, path, latencyMs, options}
//   page → pointersense:resolve  {trialId, pick}   (only after path "auto" or "panel")
//   ext  → pointersense:resolved {trialId, finalTarget}
//   page → pointersense:reset    → ext → pointersense:reset-done

const RESOLVE_WAIT_MS = 3000;
const targetOf = (el) => el?.dataset?.psTarget ?? null;
const readDetail = (e) => (typeof e.detail === 'string' ? JSON.parse(e.detail) : e.detail ?? {});
const emit = (type, detail) => window.dispatchEvent(new CustomEvent(type, { detail: JSON.stringify(detail) }));

// Wait for the page to say how the simulated user responds to the toast/panel.
function waitForResolve(trialId) {
  return new Promise((resolve) => {
    const onResolve = (e) => {
      const d = readDetail(e);
      if (d.trialId !== trialId) return;
      cleanup();
      resolve(d.pick ?? null);
    };
    const timer = setTimeout(() => {
      cleanup();
      resolve(undefined); // no answer: accept the toast / cancel the panel
    }, RESOLVE_WAIT_MS);
    const cleanup = () => {
      clearTimeout(timer);
      window.removeEventListener('pointersense:resolve', onResolve);
    };
    window.addEventListener('pointersense:resolve', onResolve);
  });
}

// Pick the panel option whose element has data-ps-target === target; otherwise "None".
function pickInPanel(panel, target) {
  const option = target ? panel.options.find((o) => targetOf(o.el) === target) : null;
  if (option) {
    panel.pick(option.id);
    return target;
  }
  panel.none();
  return null;
}

// Resolve the open toast/panel the way a person would, and report the element finally activated.
function resolveActive(path, result, pick) {
  const current = active;
  if (!current) return path === 'auto' ? targetOf(result.chosenEl) : null;
  if (current.kind === 'toast') {
    if (!pick || pick === targetOf(current.chosen.el)) {
      current.accept();
      return targetOf(current.chosen.el);
    }
    current.wrong(); // opens the "What did you mean instead?" panel
    return active?.kind === 'panel' ? pickInPanel(active, pick) : null;
  }
  return pickInPanel(current, pick);
}

async function runSimulatedTrial({ x, y, trialId = null, mode = 'full' }) {
  if (!settings) await loadSettings();
  if (!settings) throw new Error('settings unavailable (extension reloaded? refresh the page)');
  settleActive();
  const point = { x, y };
  const result = await handlePoint(point, { simulated: true, trialId, mode }, prepare(point));
  const needsAnswer = result.path === 'auto' || result.path === 'panel';
  // Listen before emitting: the page may answer synchronously inside its result handler.
  const answer = needsAnswer ? waitForResolve(trialId) : null;
  emit('pointersense:result', {
    trialId,
    tier: result.tier,
    chosenTarget: targetOf(result.chosenEl),
    confidence: result.confidence,
    path: result.path,
    latencyMs: result.latencyMs,
    options: result.options.map(targetOf),
  });
  if (needsAnswer) {
    const pick = await answer;
    emit('pointersense:resolved', { trialId, finalTarget: resolveActive(result.path, result, pick) });
  }
}

function installTestHook() {
  if (!document.querySelector('meta[name="pointersense-test"][content="1"]')) return;
  window.addEventListener('pointersense:simulate', (e) => {
    let detail;
    try {
      detail = readDetail(e);
    } catch {
      return;
    }
    runSimulatedTrial(detail).catch((err) => {
      console.warn('[PointerSense test hook]', err);
      emit('pointersense:result', { trialId: detail.trialId ?? null, error: String(err?.message ?? err) });
    });
  });
  window.addEventListener('pointersense:reset', async () => {
    await send({ type: 'resetSite', origin: location.origin });
    emit('pointersense:reset-done', { origin: location.origin });
  });
  document.documentElement.dataset.pointersense = 'ready'; // lets the page know the hook is live
}

// The content script runs at document_start, before the <meta> tag exists.
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', installTestHook, { once: true });
else installTestHook();

// ---------- real clicks ----------

// Pressing a scrollbar must never be turned into a click on a nearby control.
function onScrollbar(e, target) {
  const doc = document.documentElement;
  if (e.clientX >= doc.clientWidth || e.clientY >= doc.clientHeight) return true;
  if (!(target instanceof Element) || target.clientWidth === 0) return false;
  return e.offsetX >= target.clientLeft + target.clientWidth || e.offsetY >= target.clientTop + target.clientHeight;
}

function onPointerDown(e) {
  if (!e.isTrusted) return;
  const path = e.composedPath();
  if (path.some((n) => n.id === ui.HOST_ID)) return; // our own UI
  settleActive(); // the user moved on: close the toast/panel, drop any pending LLM answer

  if (!settings || !settings.enabled || settings.disabledSites.includes(location.origin)) return;
  if (e.pointerType && e.pointerType !== 'mouse' && e.pointerType !== 'pen') return;
  const target = path[0] instanceof Element ? path[0] : e.target;
  if (onScrollbar(e, target)) return;
  const sel = window.getSelection();
  const selecting = !!sel && sel.type === 'Range';
  if (!shouldIntercept(e, { isTextEntry: isTextEntry(target) }, selecting)) return;

  const point = { x: e.clientX, y: e.clientY };
  const prepared = prepare(point, path);
  if (needsTakeover(prepared.cls)) {
    e.preventDefault();
    e.stopImmediatePropagation();
    startSwallow();
  }
  handlePoint(point, { simulated: false }, prepared).catch((err) => console.warn('[PointerSense]', err));
}

window.addEventListener('pointerdown', onPointerDown, true);
