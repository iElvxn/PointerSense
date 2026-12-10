// Test bench controller: runs simulated (or manual) trials under each condition,
// scores them, and renders/exports the results.
//
// Conditions (same seeded click points for each):
//   baseline     the page clicks whatever is under the point (no correction)
//   geometric    PointerSense Tier 1 only (ambiguous → nearest)
//   full-nopers  full pipeline, past corrections not used
//   full         full pipeline after a warm-up block that builds corrections
import { SCENARIOS, renderScenario, captureClicks } from './scenarios.js';
import { makeTrials } from './simulator.js';
import { summarize, rowsToCSV } from './metrics.js';

const $ = (id) => document.getElementById(id);
const stage = $('stage');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TRIAL_GAP_MS = 120; // let highlights/toasts clear between trials
const HOOK_TIMEOUT_MS = 20000;

let rows = [];
let running = false;
let stopRequested = false;

// ---------- setup ----------

for (const s of SCENARIOS) $('scenario').add(new Option(s.name, s.id));
$('scenario').value = 'email';
captureClicks(stage);
renderScenario(stage, 'email', $('size').value);
for (const id of ['scenario', 'size']) {
  $(id).addEventListener('change', () => {
    if (!running) renderScenario(stage, $('scenario').value === 'all' ? 'email' : $('scenario').value, $('size').value);
  });
}

const hookReady = () => document.documentElement.dataset.pointersense === 'ready';
function renderHookStatus() {
  $('hook').textContent = hookReady() ? 'Extension connected' : 'Extension not detected';
  $('hook').className = hookReady() ? 'pill ok' : 'pill';
}
renderHookStatus();
setInterval(renderHookStatus, 1000);

function readConfig() {
  const num = (id) => Number($(id).value);
  return {
    scenarios: $('scenario').value === 'all' ? SCENARIOS.map((s) => s.id) : [$('scenario').value],
    size: $('size').value,
    sigma: num('sigma'),
    tremorAmp: num('tremorAmp'),
    habitRate: Math.min(1, Math.max(0, num('habitRate'))),
    trials: Math.max(1, Math.round(num('trials'))),
    warmup: Math.max(0, Math.round(num('warmup'))),
    seed: Math.round(num('seed')),
    conditions: [...document.querySelectorAll('input[name=cond]:checked')].map((c) => c.value),
    showMarkers: $('showMarkers').checked,
  };
}

const status = (text) => { $('status').textContent = text; };

// ---------- talking to the extension (test hook) ----------

const emit = (type, detail) => window.dispatchEvent(new CustomEvent(type, { detail: JSON.stringify(detail) }));
const parse = (d) => (typeof d === 'string' ? JSON.parse(d) : d ?? {});

/**
 * Send one simulated click to PointerSense and play the simulated user:
 * panel → pick the intended target if offered, else "None";
 * confident auto-click on the wrong target → "Wrong?" and pick the intended one.
 */
function simulateViaExtension({ x, y, trialId, mode, intended }) {
  return new Promise((resolve) => {
    let result = null;
    const finish = (value) => {
      clearTimeout(timer);
      window.removeEventListener('pointersense:result', onResult);
      window.removeEventListener('pointersense:resolved', onResolved);
      resolve(value);
    };
    const onResult = (e) => {
      const d = parse(e.detail);
      if (d.trialId !== trialId) return;
      if (d.error) return finish({ error: d.error });
      result = d;
      if (d.path === 'auto') {
        emit('pointersense:resolve', { trialId, pick: d.chosenTarget === intended ? null : intended });
      } else if (d.path === 'panel') {
        emit('pointersense:resolve', { trialId, pick: d.options.includes(intended) ? intended : null });
      } else {
        finish({ ...d, finalTarget: d.chosenTarget });
      }
    };
    const onResolved = (e) => {
      const d = parse(e.detail);
      if (d.trialId === trialId) finish({ ...result, finalTarget: d.finalTarget });
    };
    const timer = setTimeout(() => finish({ error: 'timeout waiting for the extension' }), HOOK_TIMEOUT_MS);
    window.addEventListener('pointersense:result', onResult);
    window.addEventListener('pointersense:resolved', onResolved);
    emit('pointersense:simulate', { x, y, trialId, mode });
  });
}

function resetCorrections() {
  return new Promise((resolve) => {
    const done = () => {
      window.removeEventListener('pointersense:reset-done', done);
      resolve();
    };
    window.addEventListener('pointersense:reset-done', done);
    emit('pointersense:reset', {});
    setTimeout(done, 3000);
  });
}

// No correction: activate whatever target is under the point, like a plain click.
function baselineClick(x, y) {
  const t0 = performance.now();
  const el = document.elementFromPoint(x, y)?.closest('[data-ps-target]');
  el?.click();
  const target = el?.dataset.psTarget ?? null;
  return { tier: 'none', path: 'none', confidence: null, chosenTarget: target, finalTarget: target, latencyMs: Math.round(performance.now() - t0) };
}

function showMarker(x, y) {
  const m = document.createElement('div');
  m.className = 'marker';
  m.style.left = `${x}px`;
  m.style.top = `${y}px`;
  document.body.append(m);
  setTimeout(() => m.remove(), 700);
}

function pointFor(trial) {
  const el = stage.querySelector(`[data-ps-target="${CSS.escape(trial.target)}"]`);
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2 + trial.offset.dx, y: r.top + r.height / 2 + trial.offset.dy };
}

// ---------- simulation ----------

function trialsFor(scenario, cfg, seed, n) {
  const sc = SCENARIOS.find((s) => s.id === scenario);
  const targets = renderScenario(stage, scenario, cfg.size);
  return makeTrials({
    targets, n, seed, sigma: cfg.sigma, tremorAmp: cfg.tremorAmp,
    primary: `${scenario}:${sc.habit}`, primaryRate: cfg.habitRate,
  });
}

async function runTrial(trial, condition, scenario, cfg, record = true) {
  const { x, y } = pointFor(trial);
  if (cfg.showMarkers) showMarker(x, y);
  const r = condition === 'baseline'
    ? baselineClick(x, y)
    : await simulateViaExtension({ x, y, trialId: `${scenario}:${condition}:${trial.trialId}`, mode: condition, intended: trial.target });
  if (r.error) status(`Warning: ${r.error}`);
  if (record) {
    rows.push({
      condition, trialId: trial.trialId, scenario, intended: trial.target,
      firstTarget: r.chosenTarget ?? null, finalTarget: r.finalTarget ?? null,
      tier: r.error ? 'error' : r.tier, path: r.path ?? null, confidence: r.confidence ?? null,
      latencyMs: r.latencyMs ?? null, size: cfg.size, sigma: cfg.sigma, tremorAmp: cfg.tremorAmp, seed: cfg.seed,
    });
  }
  await sleep(TRIAL_GAP_MS);
}

async function runSimulation() {
  const cfg = readConfig();
  if (cfg.conditions.length === 0) return status('Pick at least one condition.');
  const needsHook = cfg.conditions.some((c) => c !== 'baseline');
  if (needsHook && !hookReady()) {
    return status('Extension not detected: load PointerSense, then reload this page (or run Baseline only).');
  }
  setRunning(true);
  stage.scrollIntoView({ block: 'center' });
  try {
    for (const scenario of cfg.scenarios) {
      const trials = trialsFor(scenario, cfg, cfg.seed, cfg.trials);
      for (const condition of cfg.conditions) {
        if (condition === 'full') {
          await resetCorrections();
          // Warm-up: different click points, same habits; builds this user's corrections.
          const warm = trialsFor(scenario, cfg, cfg.seed + 1000, cfg.warmup);
          for (const [i, trial] of warm.entries()) {
            if (stopRequested) return;
            status(`${scenario} · full · warm-up ${i + 1}/${warm.length}`);
            await runTrial(trial, 'full', scenario, cfg, false);
          }
        }
        for (const [i, trial] of trials.entries()) {
          if (stopRequested) return;
          status(`${scenario} · ${condition} · trial ${i + 1}/${trials.length}`);
          await runTrial(trial, condition, scenario, cfg);
        }
        renderResults();
      }
    }
    status(`Done: ${rows.length} trials recorded.`);
  } finally {
    if (stopRequested) status('Stopped.');
    setRunning(false);
    renderResults();
  }
}

// ---------- manual mode: a real person clicks the highlighted target ----------

function pointerSenseUI() {
  const root = document.getElementById('pointersense-root')?.shadowRoot;
  return { panel: !!root?.querySelector('.panel'), toast: !!root?.querySelector('.toast') };
}

// Wait until the person has activated something and PointerSense's toast/panel is gone.
async function waitForManualTrial() {
  let sawPanel = false;
  for (;;) {
    if (stopRequested) return null;
    const ui = pointerSenseUI();
    sawPanel ||= ui.panel;
    const clicks = window.__psClicks;
    const quiet = clicks.length > 0 && performance.now() - clicks[clicks.length - 1].at > 700;
    if (quiet && !ui.panel && !ui.toast) return { clicks: [...clicks], sawPanel };
    await sleep(100);
  }
}

async function runManual() {
  const cfg = readConfig();
  setRunning(true);
  stage.scrollIntoView({ block: 'center' });
  try {
    for (const scenario of cfg.scenarios) {
      const trials = trialsFor(scenario, cfg, cfg.seed, cfg.trials);
      for (const [i, trial] of trials.entries()) {
        const el = stage.querySelector(`[data-ps-target="${CSS.escape(trial.target)}"]`);
        el.classList.add('intended');
        status(`Manual · ${scenario} · ${i + 1}/${trials.length}: click the highlighted control (Stop to end).`);
        window.__psClicks.length = 0;
        const start = performance.now();
        const got = await waitForManualTrial();
        el.classList.remove('intended');
        if (!got) return;
        const first = got.clicks[0];
        const last = got.clicks[got.clicks.length - 1];
        rows.push({
          condition: hookReady() ? 'manual-extension' : 'manual-no-extension', trialId: trial.trialId, scenario,
          intended: trial.target, firstTarget: first.target, finalTarget: last.target,
          tier: 'manual', path: got.sawPanel ? 'panel' : 'none', confidence: null,
          latencyMs: Math.round(last.at - start), size: cfg.size, sigma: null, tremorAmp: null, seed: cfg.seed,
        });
        renderResults();
        await sleep(400);
      }
    }
    status('Manual run done.');
  } finally {
    if (stopRequested) status('Stopped.');
    setRunning(false);
  }
}

// ---------- results ----------

const pct = (x) => `${Math.round(x * 100)}%`;
const ms = (x) => (x == null ? '—' : `${Math.round(x)} ms`);

function table(summary, keyLabel) {
  const head = ['', keyLabel, 'n', 'Accuracy', 'Wrong activation', 'Extra step (panel)', 'Sent to LLM', 'Median latency', 'p90 latency'];
  const body = summary.map((s) => {
    const [scenario, condition] = s.condition.includes(' · ') ? s.condition.split(' · ') : ['', s.condition];
    return `<tr><td>${scenario}</td><td>${condition}</td><td>${s.n}</td><td>${pct(s.accuracy)}</td>` +
      `<td>${pct(s.wrongActivationRate)}</td><td>${pct(s.extraStepRate)}</td><td>${pct(s.llmCallRate)}</td>` +
      `<td>${ms(s.medianLatencyMs)}</td><td>${ms(s.p90LatencyMs)}</td></tr>`;
  });
  return `<table><thead><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${body.join('')}</tbody></table>`;
}

function renderResults() {
  $('csv').disabled = rows.length === 0;
  $('clear').disabled = rows.length === 0 || running;
  if (rows.length === 0) {
    $('table').innerHTML = '<p class="muted">No results yet.</p>';
    return;
  }
  const overall = summarize(rows);
  const scenarios = new Set(rows.map((r) => r.scenario));
  let html = `<h3 class="muted">All scenarios</h3>${table(overall, 'Condition')}`;
  if (scenarios.size > 1) {
    const byScenario = summarize(rows.map((r) => ({ ...r, condition: `${r.scenario} · ${r.condition}` })));
    html += `<h3 class="muted">By scenario</h3>${table(byScenario, 'Condition')}`;
  }
  $('table').innerHTML = html;
}

function download(filename, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------- controls ----------

function setRunning(on) {
  running = on;
  stopRequested = false;
  $('run').disabled = on;
  $('manual').disabled = on;
  $('stop').disabled = !on;
  for (const el of $('controls').querySelectorAll('input, select')) el.disabled = on;
  renderResults();
}

$('run').addEventListener('click', () => runSimulation());
$('manual').addEventListener('click', () => runManual());
$('stop').addEventListener('click', () => { stopRequested = true; });
$('csv').addEventListener('click', () => {
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  download(`pointersense-results-${stamp}.csv`, rowsToCSV(rows));
});
$('clear').addEventListener('click', () => {
  rows = [];
  renderResults();
  status('Results cleared.');
});
