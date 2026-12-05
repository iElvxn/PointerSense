// Decision log: one record per intercepted click, exportable as CSV for evaluation.
// Pure functions: storage is handled by the background worker.

/**
 * Columns, in CSV order.
 * tier:    pass | clear | redirect | llm | fallback
 * path:    none | auto | panel
 * outcome: accepted | corrected | cancelled | pending
 */
export const LOG_FIELDS = [
  'ts', 'origin', 'tier', 'candidatesCount', 'chosenLabel', 'confidence', 'path',
  'latencyMs', 'outcome', 'correctionsUsed', 'simulated', 'trialId', 'mode',
];

/** New array with `record` appended; oldest records dropped beyond `cap`. */
export function appendLog(logs, record, cap = 5000) {
  return [...logs, record].slice(-cap);
}

/** New array where the record with timestamp `ts` has `patch` merged in (e.g. its final outcome). */
export function updateLog(logs, ts, patch) {
  return logs.map((r) => (r.ts === ts ? {...r, ...patch} : r));
}

// RFC 4180: quote a field containing a comma, quote, CR or LF, and double any inner quotes.
function csvField(value) {
  if (value === null || value === undefined) return '';
  const s = String(value);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/** CSV text: header row of LOG_FIELDS, then one row per record, "\n" line endings. */
export function toCSV(records) {
  const rows = [LOG_FIELDS.join(',')];
  for (const r of records) rows.push(LOG_FIELDS.map((f) => csvField(r[f])).join(','));
  return rows.join('\n') + '\n';
}
