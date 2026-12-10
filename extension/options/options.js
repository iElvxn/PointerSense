import { DEFAULT_SETTINGS, mergeSettings } from '../lib/settings.js';
import { toCSV } from '../lib/log.js';
import { callClaude } from '../lib/api.js';
import { MODEL } from '../lib/prompt.js';

const store = chrome.storage.local;
const $ = (id) => document.getElementById(id);
const NUMBER_FIELDS = ['threshold', 'radius', 'margin', 'timeoutMs'];
const BOOL_FIELDS = ['llmEnabled', 'personalization'];

function flash(el, text, kind = 'ok', ms = 4000) {
  el.textContent = text;
  el.className = `msg ${kind}`;
  clearTimeout(el._timer);
  el._timer = setTimeout(() => { el.textContent = ''; }, ms);
}

// ---------- API key ----------

async function renderKeyStatus() {
  const { apiKey } = await store.get('apiKey');
  $('keyStatus').textContent = apiKey ? `Saved key ending in …${apiKey.slice(-4)}` : 'No key saved.';
  $('testKey').disabled = !apiKey;
  $('removeKey').disabled = !apiKey;
}

$('saveKey').addEventListener('click', async () => {
  const key = $('apiKey').value.trim();
  if (!key) return flash($('keyMsg'), 'Paste a key first.', 'err');
  await store.set({ apiKey: key });
  $('apiKey').value = '';
  await renderKeyStatus();
  flash($('keyMsg'), 'Saved.');
});

$('testKey').addEventListener('click', async () => {
  const { apiKey } = await store.get('apiKey');
  flash($('keyMsg'), 'Testing…', 'muted', 15000);
  const result = await callClaude({
    apiKey,
    body: { model: MODEL, max_tokens: 16, messages: [{ role: 'user', content: 'Reply with OK.' }] },
    timeoutMs: 10000,
  });
  if (result.ok) flash($('keyMsg'), `OK: ${MODEL} answered.`);
  else flash($('keyMsg'), `Failed: ${explain(result.error)}`, 'err', 10000);
});

function explain(error) {
  const reasons = {
    no_key: 'no key saved',
    timeout: 'timed out (network slow or blocked)',
    network: 'network error (offline?)',
    http_400: 'HTTP 400 (bad request, or no credit on the account)',
    http_401: 'HTTP 401 (key is wrong or revoked)',
    http_403: 'HTTP 403 (key lacks permission)',
    http_404: 'HTTP 404 (model not available to this key)',
    http_429: 'HTTP 429 (rate limited, or out of credit)',
    http_529: 'HTTP 529 (API overloaded, try again)',
  };
  return reasons[error] ?? error;
}

$('removeKey').addEventListener('click', async () => {
  await store.remove('apiKey');
  await renderKeyStatus();
  flash($('keyMsg'), 'Key removed.');
});

// ---------- settings ----------

async function loadSettings() {
  return mergeSettings((await store.get('settings')).settings);
}

function renderSettings(s) {
  for (const f of NUMBER_FIELDS) $(f).value = s[f];
  for (const f of BOOL_FIELDS) $(f).checked = s[f];
}

async function saveFromForm() {
  const current = await loadSettings();
  const patch = {};
  for (const f of NUMBER_FIELDS) {
    const n = $(f).valueAsNumber;
    if (Number.isFinite(n)) patch[f] = n;
  }
  for (const f of BOOL_FIELDS) patch[f] = $(f).checked;
  const settings = mergeSettings({ ...current, ...patch });
  await store.set({ settings });
  renderSettings(settings); // shows clamped values
  flash($('settingsMsg'), 'Saved.');
}

for (const f of [...NUMBER_FIELDS, ...BOOL_FIELDS]) $(f).addEventListener('change', saveFromForm);

$('resetSettings').addEventListener('click', async () => {
  const current = await loadSettings();
  // Keep on/off and per-site choices; restore the tuning values.
  const settings = mergeSettings({ ...DEFAULT_SETTINGS, enabled: current.enabled, disabledSites: current.disabledSites });
  await store.set({ settings });
  renderSettings(settings);
  flash($('settingsMsg'), 'Defaults restored.');
});

// ---------- data ----------

async function renderDataSummary() {
  const all = await store.get(null);
  const logs = all.logs ?? [];
  const sites = Object.keys(all).filter((k) => k.startsWith('corrections:'));
  const corrections = sites.reduce((n, k) => n + all[k].length, 0);
  $('dataSummary').textContent =
    `${logs.length} logged click${logs.length === 1 ? '' : 's'}; ` +
    `${corrections} stored correction${corrections === 1 ? '' : 's'} across ${sites.length} site${sites.length === 1 ? '' : 's'}.`;
}

function download(filename, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const today = () => new Date().toISOString().slice(0, 10);

$('exportCsv').addEventListener('click', async () => {
  const { logs = [] } = await store.get('logs');
  download(`pointersense-logs-${today()}.csv`, toCSV(logs), 'text/csv');
});

$('exportJson').addEventListener('click', async () => {
  const { logs = [] } = await store.get('logs');
  download(`pointersense-logs-${today()}.json`, JSON.stringify(logs, null, 2), 'application/json');
});

// Destructive buttons need a second click within 4 s.
function confirmTwice(button, action) {
  const label = button.textContent;
  let armed = false;
  let timer = 0;
  const disarm = () => {
    armed = false;
    button.textContent = label;
    button.classList.remove('confirm');
  };
  button.addEventListener('click', async () => {
    if (!armed) {
      armed = true;
      button.textContent = 'Click again to confirm';
      button.classList.add('confirm');
      timer = setTimeout(disarm, 4000);
      return;
    }
    clearTimeout(timer);
    disarm();
    await action();
    await renderDataSummary();
  });
}

confirmTwice($('clearLogs'), async () => {
  await store.remove('logs');
  flash($('dataMsg'), 'Logs cleared.');
});

confirmTwice($('clearCorrections'), async () => {
  const keys = Object.keys(await store.get(null)).filter((k) => k.startsWith('corrections:'));
  await store.remove(keys);
  flash($('dataMsg'), 'Corrections cleared.');
});

// ---------- start ----------

renderKeyStatus();
loadSettings().then(renderSettings);
renderDataSummary();
store.onChanged.addListener(renderDataSummary);
