// Scoring for simulated and manual trials. Pure functions, unit-tested in Node.
//
// Row: {condition, trialId, scenario, intended, firstTarget, finalTarget, tier, path, confidence, latencyMs}
//   firstTarget: element activated first (null = nothing); finalTarget: element active at the end.

export const CSV_COLUMNS = [
  'condition', 'trialId', 'scenario', 'intended', 'firstTarget', 'finalTarget',
  'tier', 'path', 'confidence', 'latencyMs', 'size', 'sigma', 'tremorAmp', 'seed',
];

/** Nearest-rank percentile (p in 0–100) of a list of numbers; null when empty. */
export function percentile(values, p) {
  const xs = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (xs.length === 0) return null;
  const rank = Math.max(1, Math.ceil((p / 100) * xs.length));
  return xs[rank - 1];
}

/**
 * Per-condition metrics, in first-seen condition order.
 * - accuracy:            finalTarget === intended
 * - extraStepRate:       the choice panel was shown (path "panel")
 * - wrongActivationRate: something other than the intended target was activated first
 * - llmCallRate:         tier "llm" or "fallback" (the click went to Tier 2)
 */
export function summarize(rows) {
  const groups = new Map();
  for (const r of rows) {
    if (!groups.has(r.condition)) groups.set(r.condition, []);
    groups.get(r.condition).push(r);
  }
  return [...groups].map(([condition, rs]) => {
    const n = rs.length;
    const rate = (pred) => rs.filter(pred).length / n;
    const latencies = rs.map((r) => r.latencyMs);
    return {
      condition,
      n,
      accuracy: rate((r) => r.finalTarget === r.intended),
      extraStepRate: rate((r) => r.path === 'panel'),
      wrongActivationRate: rate((r) => r.firstTarget != null && r.firstTarget !== r.intended),
      llmCallRate: rate((r) => r.tier === 'llm' || r.tier === 'fallback'),
      medianLatencyMs: percentile(latencies, 50),
      p90LatencyMs: percentile(latencies, 90),
    };
  });
}

function csvField(value) {
  if (value === null || value === undefined) return '';
  const s = String(value);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** CSV with a CSV_COLUMNS header and one row per trial. */
export function rowsToCSV(rows) {
  const lines = [CSV_COLUMNS.join(',')];
  for (const r of rows) lines.push(CSV_COLUMNS.map((c) => csvField(r[c])).join(','));
  return lines.join('\n') + '\n';
}
