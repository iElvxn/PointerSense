import { mergeSettings } from '../lib/settings.js';

const store = chrome.storage.local;
const $ = (id) => document.getElementById(id);

async function loadSettings() {
  return mergeSettings((await store.get('settings')).settings);
}

async function saveSettings(patch) {
  const settings = mergeSettings({ ...(await loadSettings()), ...patch });
  await store.set({ settings });
  return settings;
}

// Origin of the active tab, or null for pages PointerSense can't run on (chrome://, the web store, …).
async function currentOrigin() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  try {
    const url = new URL(tab?.url ?? '');
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.origin : null;
  } catch {
    return null;
  }
}

function renderStatus(settings, hasKey) {
  const status = $('status');
  status.className = '';
  status.replaceChildren();
  if (!settings.enabled) {
    status.textContent = 'Off everywhere.';
  } else if (settings.llmEnabled && !hasKey) {
    status.className = 'warn';
    const link = document.createElement('button');
    link.type = 'button';
    link.className = 'link';
    link.textContent = 'open settings';
    link.addEventListener('click', () => chrome.runtime.openOptionsPage());
    status.append('API key missing — ', link, '. Unclear clicks will always show the choice panel.');
  } else if (!settings.llmEnabled) {
    status.textContent = 'On, geometric correction only (LLM off).';
  } else {
    status.textContent = 'On. Unclear clicks are resolved with Claude.';
  }
}

async function main() {
  const [settings, { apiKey }, origin] = await Promise.all([loadSettings(), store.get('apiKey'), currentOrigin()]);

  const enabled = $('enabled');
  const site = $('site');
  enabled.checked = settings.enabled;
  $('origin').textContent = origin ? new URL(origin).host : 'Not available on this page';
  site.checked = !!origin && !settings.disabledSites.includes(origin);
  site.disabled = !origin || !settings.enabled;
  renderStatus(settings, !!apiKey);

  enabled.addEventListener('change', async () => {
    const s = await saveSettings({ enabled: enabled.checked });
    site.disabled = !origin || !s.enabled;
    renderStatus(s, !!apiKey);
  });

  site.addEventListener('change', async () => {
    const current = await loadSettings();
    const others = current.disabledSites.filter((o) => o !== origin);
    await saveSettings({ disabledSites: site.checked ? others : [...others, origin] });
  });

  $('options').addEventListener('click', () => chrome.runtime.openOptionsPage());
}

main();
