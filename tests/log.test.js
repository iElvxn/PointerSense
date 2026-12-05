import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LOG_FIELDS, appendLog, updateLog, toCSV } from '../extension/lib/log.js';

// Minimal RFC 4180 parser, used to check that toCSV output round-trips.
function parseCSV(text) {
  const rows = [];
  let row = [], field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else field += ch;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows;
}

const rec = (ts, extra = {}) => ({ ts, origin: 'https://a.com', tier: 'llm', outcome: 'pending', ...extra });

// --- appendLog ---

test('appendLog: appends without mutating the input', () => {
  const logs = [rec(1)];
  const next = appendLog(logs, rec(2));
  assert.equal(logs.length, 1);
  assert.deepEqual(next.map((r) => r.ts), [1, 2]);
});

test('appendLog: caps the list and keeps the newest', () => {
  let logs = [];
  for (let ts = 1; ts <= 5; ts++) logs = appendLog(logs, rec(ts), 3);
  assert.deepEqual(logs.map((r) => r.ts), [3, 4, 5]);
});

// --- updateLog ---

test('updateLog: patches only the record with the matching ts', () => {
  const logs = [rec(1), rec(2), rec(3)];
  const next = updateLog(logs, 2, { outcome: 'corrected', chosenLabel: 'Reply' });
  assert.equal(next[1].outcome, 'corrected');
  assert.equal(next[1].chosenLabel, 'Reply');
  assert.equal(next[1].tier, 'llm');
  assert.equal(next[0].outcome, 'pending');
  assert.equal(next[2].outcome, 'pending');
});

test('updateLog: does not mutate the input', () => {
  const logs = [rec(1)];
  updateLog(logs, 1, { outcome: 'accepted' });
  assert.equal(logs[0].outcome, 'pending');
});

test('updateLog: unknown ts leaves records unchanged', () => {
  const logs = [rec(1), rec(2)];
  assert.deepEqual(updateLog(logs, 99, { outcome: 'accepted' }), logs);
});

// --- toCSV ---

test('toCSV: exact header row', () => {
  assert.equal(
    toCSV([]),
    'ts,origin,tier,candidatesCount,chosenLabel,confidence,path,latencyMs,outcome,correctionsUsed,simulated,trialId,mode\n',
  );
  assert.equal(LOG_FIELDS.length, 13);
});

test('toCSV: fields in LOG_FIELDS order, numbers and booleans as text', () => {
  const r = {
    ts: 1700000000000, origin: 'https://a.com', tier: 'llm', candidatesCount: 3, chosenLabel: 'Reply',
    confidence: 0.82, path: 'auto', latencyMs: 640, outcome: 'accepted', correctionsUsed: 2,
    simulated: true, trialId: 't7', mode: 'full',
  };
  const lines = toCSV([r]).split('\n');
  assert.equal(lines[1], '1700000000000,https://a.com,llm,3,Reply,0.82,auto,640,accepted,2,true,t7,full');
});

test('toCSV: label with quotes, comma and newline round-trips as one field', () => {
  const label = 'He said "hi", ok\nbye';
  const csv = toCSV([rec(1, { chosenLabel: label })]);
  assert.ok(csv.includes('"He said ""hi"", ok\nbye"'));
  const rows = parseCSV(csv);
  assert.equal(rows.length, 2);
  assert.equal(rows[1].length, LOG_FIELDS.length);
  assert.equal(rows[1][LOG_FIELDS.indexOf('chosenLabel')], label);
});

test('toCSV: missing, null and undefined fields are empty', () => {
  const rows = parseCSV(toCSV([{ ts: 5, confidence: null, chosenLabel: undefined }]));
  assert.equal(rows[1].length, LOG_FIELDS.length);
  assert.equal(rows[1][0], '5');
  assert.deepEqual(rows[1].slice(1), Array(LOG_FIELDS.length - 1).fill(''));
});

test('toCSV: 0 and false are written, not blanked', () => {
  const rows = parseCSV(toCSV([{ ts: 1, confidence: 0, simulated: false }]));
  assert.equal(rows[1][LOG_FIELDS.indexOf('confidence')], '0');
  assert.equal(rows[1][LOG_FIELDS.indexOf('simulated')], 'false');
});

test('toCSV: extra fields not in LOG_FIELDS are left out', () => {
  const rows = parseCSV(toCSV([{ ts: 1, secret: 'x' }]));
  assert.equal(rows[1].length, LOG_FIELDS.length);
  assert.ok(!rows[1].includes('x'));
});
