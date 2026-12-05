import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MODEL, DECISION_SCHEMA, SYSTEM_PROMPT, buildRequestBody, parseDecision } from '../extension/lib/prompt.js';

const D = (id, label, distancePx) => ({
  id, tag: 'button', role: null, label, hrefPath: null, name: null, type: null,
  distancePx, direction: `${distancePx}px left`, size: '48x20', heading: null, landmark: null,
});

const page = { title: 'Inbox', origin: 'https://mail.example', heading: 'Inbox', recentLabels: ['Compose'] };

const correction = {
  chosen: D('c0', 'Reply', 0),
  rejected: [D('c1', 'Reply all', 0)],
  pageTitle: 'Inbox', path: '/mail', heading: 'Inbox', ts: 0, implicit: false,
};

const userContent = (body) => JSON.parse(body.messages[0].content);

// --- buildRequestBody ---

test('buildRequestBody: model, limits, thinking, effort and schema', () => {
  const body = buildRequestBody({ candidates: [D('c0', 'Reply', 3)], page, corrections: [] });
  assert.equal(body.model, 'claude-haiku-5-5');
  assert.equal(MODEL, 'claude-haiku-5-5');
  assert.equal(body.max_tokens, 300);
  assert.deepEqual(body.thinking, { type: 'disabled' });
  assert.equal(body.output_config.effort, 'low');
  assert.deepEqual(body.output_config.format, { type: 'json_schema', schema: DECISION_SCHEMA });
  assert.equal(body.messages.length, 1);
  assert.equal(body.messages[0].role, 'user');
});

test('buildRequestBody: no sampling parameters', () => {
  const body = buildRequestBody({ candidates: [D('c0', 'Reply', 3)], page, corrections: [] });
  for (const key of ['temperature', 'top_p', 'top_k']) assert.equal(key in body, false, key);
});

test('buildRequestBody: 8 candidates are cut to the 6 nearest', () => {
  const distances = [30, 5, 25, 0, 40, 10, 35, 15];
  const candidates = distances.map((d, i) => D(`c${i}`, `B${i}`, d));
  const sent = userContent(buildRequestBody({ candidates, page, corrections: [] })).candidates;
  assert.equal(sent.length, 6);
  assert.deepEqual(sent.map((c) => c.distancePx), [0, 5, 10, 15, 25, 30]);
});

test('buildRequestBody: does not reorder the caller\'s candidates array', () => {
  const candidates = [D('c0', 'A', 9), D('c1', 'B', 1)];
  buildRequestBody({ candidates, page, corrections: [] });
  assert.deepEqual(candidates.map((c) => c.id), ['c0', 'c1']);
});

test('buildRequestBody: page and formatted corrections in the user content', () => {
  const content = userContent(buildRequestBody({ candidates: [D('c0', 'Reply', 3)], page, corrections: [correction] }));
  assert.deepEqual(content.page, page);
  assert.deepEqual(content.past_corrections, ['chose "Reply" over "Reply all" (Inbox)']);
});

test('buildRequestBody: system prompt is the same constant on every call (cache-stable)', () => {
  const a = buildRequestBody({ candidates: [D('c0', 'Reply', 3)], page, corrections: [] });
  const b = buildRequestBody({ candidates: [D('c9', 'Forward', 7)], page: { ...page, title: 'Other' }, corrections: [correction] });
  assert.equal(a.system, SYSTEM_PROMPT);
  assert.equal(b.system, SYSTEM_PROMPT);
  assert.equal(typeof SYSTEM_PROMPT, 'string');
  assert.ok(SYSTEM_PROMPT.length > 100);
});

test('DECISION_SCHEMA: strict object with the four required fields', () => {
  assert.equal(DECISION_SCHEMA.type, 'object');
  assert.equal(DECISION_SCHEMA.additionalProperties, false);
  assert.deepEqual([...DECISION_SCHEMA.required].sort(), ['choice_id', 'confidence', 'ranking', 'reason']);
  assert.equal(DECISION_SCHEMA.properties.choice_id.type, 'string');
  assert.equal(DECISION_SCHEMA.properties.confidence.type, 'number');
  assert.equal(DECISION_SCHEMA.properties.ranking.type, 'array');
  assert.equal(DECISION_SCHEMA.properties.ranking.items.type, 'string');
  assert.equal(DECISION_SCHEMA.properties.reason.type, 'string');
});

// --- parseDecision ---

const ids = ['c0', 'c1', 'c2'];
const response = (decision, stop_reason = 'end_turn') => ({
  stop_reason,
  content: [{ type: 'text', text: typeof decision === 'string' ? decision : JSON.stringify(decision) }],
});
const good = { choice_id: 'c1', confidence: 0.82, ranking: ['c1', 'c0', 'c2'], reason: 'Reply matches the open email.' };

test('parseDecision: happy path', () => {
  assert.deepEqual(parseDecision(response(good), ids), {
    choiceId: 'c1', confidence: 0.82, ranking: ['c1', 'c0', 'c2'], reason: 'Reply matches the open email.',
  });
});

test('parseDecision: null when stop_reason is max_tokens', () => {
  assert.equal(parseDecision(response(good, 'max_tokens'), ids), null);
});

test('parseDecision: null when stop_reason is refusal', () => {
  assert.equal(parseDecision(response(good, 'refusal'), ids), null);
});

test('parseDecision: null when there is no text block', () => {
  assert.equal(parseDecision({ stop_reason: 'end_turn', content: [] }, ids), null);
});

test('parseDecision: null for non-JSON text', () => {
  assert.equal(parseDecision(response('I think c1.'), ids), null);
});

test('parseDecision: null for an unknown choice_id', () => {
  assert.equal(parseDecision(response({ ...good, choice_id: 'c7' }), ids), null);
});

test('parseDecision: null for confidence 1.4', () => {
  assert.equal(parseDecision(response({ ...good, confidence: 1.4 }), ids), null);
});

test('parseDecision: null for confidence "high"', () => {
  assert.equal(parseDecision(response({ ...good, confidence: 'high' }), ids), null);
});

test('parseDecision: unknown ids are dropped from ranking', () => {
  const d = parseDecision(response({ ...good, ranking: ['c1', 'c9', 'c0'] }), ids);
  assert.deepEqual(d.ranking, ['c1', 'c0']);
});

test('parseDecision: choiceId is moved to the front of ranking', () => {
  const d = parseDecision(response({ ...good, choice_id: 'c2', ranking: ['c0', 'c2', 'c1'] }), ids);
  assert.deepEqual(d.ranking, ['c2', 'c0', 'c1']);
});

test('parseDecision: choiceId is added when ranking omits it', () => {
  const d = parseDecision(response({ ...good, ranking: ['c0'] }), ids);
  assert.deepEqual(d.ranking, ['c1', 'c0']);
});

test('parseDecision: null for a null or malformed response', () => {
  assert.equal(parseDecision(null, ids), null);
  assert.equal(parseDecision({ stop_reason: 'end_turn' }, ids), null);
});
