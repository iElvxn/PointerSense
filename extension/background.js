// Service worker: owns storage, the API key, Claude calls, retrieval and logging.
// Content scripts talk to it with chrome.runtime.sendMessage({type, ...}).
import { callClaude } from './lib/api.js';
import { mergeSettings } from './lib/settings.js';
import { buildRequestBody, parseDecision } from './lib/prompt.js';
import { rankCorrections, addCorrection } from './lib/retrieval.js';
import { appendLog, updateLog } from './lib/log.js';

const store = chrome.storage.local;
const correctionsKey = (origin) => `corrections:${origin}`;

async function read(key, fallback) {
  const got = await store.get(key);
  return got[key] ?? fallback;
}

// Read-modify-write calls for the same key run one at a time, so two corrections
// or log records arriving together can't overwrite each other.
const chains = new Map();
function update(key, fallback, fn) {
  const prev = chains.get(key) ?? Promise.resolve();
  const next = prev.catch(() => {}).then(async () => {
    await store.set({ [key]: fn(await read(key, fallback)) });
  });
  chains.set(key, next);
  return next;
}

const getSettings = async () => mergeSettings(await read('settings', undefined));

async function disambiguate({ origin, candidates, page, personalization }) {
  const start = performance.now();
  const settings = await getSettings();
  const elapsed = () => Math.round(performance.now() - start);

  if (!settings.llmEnabled) {
    return { decision: null, error: 'llm_disabled', latencyMs: elapsed(), correctionsUsed: 0 };
  }

  // The test page may override personalization per trial; otherwise use the setting.
  const usePersonal = personalization ?? settings.personalization;
  const corrections = usePersonal
    ? rankCorrections(await read(correctionsKey(origin), []), candidates, { k: 5 })
    : [];

  const body = buildRequestBody({ candidates, page, corrections });
  const result = await callClaude({ apiKey: await read('apiKey', null), body, timeoutMs: settings.timeoutMs });

  let decision = null;
  let error = null;
  if (result.ok) {
    decision = parseDecision(result.response, candidates.map((c) => c.id));
    if (!decision) error = 'bad_response';
  } else {
    error = result.error;
  }
  return { decision, error, latencyMs: elapsed(), correctionsUsed: corrections.length };
}

const handlers = {
  getSettings: () => getSettings(),
  disambiguate: (msg) => disambiguate(msg),
  recordCorrection: async ({ origin, correction }) => {
    await update(correctionsKey(origin), [], (list) => addCorrection(list, correction));
    return { ok: true };
  },
  log: async ({ record }) => {
    await update('logs', [], (logs) => appendLog(logs, record));
    return { ok: true };
  },
  updateLog: async ({ ts, patch }) => {
    await update('logs', [], (logs) => updateLog(logs, ts, patch));
    return { ok: true };
  },
  resetSite: async ({ origin }) => {
    await store.remove(correctionsKey(origin));
    return { ok: true };
  },
};

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const handler = handlers[msg?.type];
  if (!handler) return false;
  handler(msg, sender)
    .then(sendResponse)
    .catch((err) => sendResponse({ error: String(err?.message ?? err) }));
  return true; // keep the channel open for the async response
});
