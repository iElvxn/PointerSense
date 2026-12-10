// User settings: defaults and validation of what was stored.

export const DEFAULT_SETTINGS = Object.freeze({
  enabled: true,
  llmEnabled: true,
  personalization: true,
  threshold: 0.75, // minimum LLM confidence to auto-redirect
  radius: 40, // px around the click to look for candidates
  margin: 12, // px gap between the two nearest candidates for a "clear" click
  timeoutMs: 2500, // LLM call timeout
  disabledSites: [], // origins where PointerSense is off
});

const RANGES = {
  threshold: [0, 1],
  radius: [10, 120],
  margin: [0, 60],
  timeoutMs: [500, 10000],
};

const clamp = (n, [min, max]) => Math.min(max, Math.max(min, n));

/**
 * Defaults overlaid with stored values. Unknown keys and values of the wrong type
 * are ignored; numbers are clamped to safe ranges.
 */
export function mergeSettings(stored) {
  const out = { ...DEFAULT_SETTINGS, disabledSites: [...DEFAULT_SETTINGS.disabledSites] };
  if (!stored || typeof stored !== 'object') return out;

  for (const [key, def] of Object.entries(DEFAULT_SETTINGS)) {
    const value = stored[key];
    if (Array.isArray(def)) {
      if (Array.isArray(value)) out[key] = value.filter((v) => typeof v === 'string');
    } else if (typeof def === 'number') {
      if (typeof value === 'number' && Number.isFinite(value)) out[key] = clamp(value, RANGES[key]);
    } else if (typeof value === typeof def) {
      out[key] = value;
    }
  }
  return out;
}
