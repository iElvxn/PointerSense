import { test } from 'node:test';
import assert from 'node:assert/strict';
import { callClaude, API_URL } from '../extension/lib/api.js';

const body = { model: 'claude-haiku-5-5', max_tokens: 300, messages: [] };

// Fake fetch that records its calls and answers with the given status/JSON.
function fakeFetch(status, json = {}) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init });
    return { ok: status >= 200 && status < 300, status, json: async () => json };
  };
  fn.calls = calls;
  return fn;
}

test('no key: returns no_key without calling fetch', async () => {
  const fetchFn = fakeFetch(200);
  assert.deepEqual(await callClaude({ apiKey: null, body, fetchFn }), { ok: false, error: 'no_key' });
  assert.deepEqual(await callClaude({ apiKey: '', body, fetchFn }), { ok: false, error: 'no_key' });
  assert.equal(fetchFn.calls.length, 0);
});

test('200: returns ok with the parsed JSON', async () => {
  const json = { stop_reason: 'end_turn', content: [] };
  const result = await callClaude({ apiKey: 'k', body, fetchFn: fakeFetch(200, json) });
  assert.deepEqual(result, { ok: true, response: json });
});

test('401: returns http_401', async () => {
  assert.deepEqual(await callClaude({ apiKey: 'k', body, fetchFn: fakeFetch(401) }), { ok: false, error: 'http_401' });
});

test('429: returns http_429', async () => {
  assert.deepEqual(await callClaude({ apiKey: 'k', body, fetchFn: fakeFetch(429) }), { ok: false, error: 'http_429' });
});

test('fetch rejects: returns network', async () => {
  const fetchFn = async () => { throw new TypeError('Failed to fetch'); };
  assert.deepEqual(await callClaude({ apiKey: 'k', body, fetchFn }), { ok: false, error: 'network' });
});

test('200 with unparseable body: returns network', async () => {
  const fetchFn = async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError('bad'); } });
  assert.deepEqual(await callClaude({ apiKey: 'k', body, fetchFn }), { ok: false, error: 'network' });
});

test('slow fetch: aborted and returns timeout', async () => {
  // Never resolves on its own; rejects only when aborted, like real fetch.
  const fetchFn = (url, init) => new Promise((_, reject) => {
    init.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
  });
  const start = Date.now();
  const result = await callClaude({ apiKey: 'k', body, fetchFn, timeoutMs: 20 });
  assert.deepEqual(result, { ok: false, error: 'timeout' });
  assert.ok(Date.now() - start < 1000);
});

test('request: POST to the Messages API with the four headers and JSON body', async () => {
  const fetchFn = fakeFetch(200);
  await callClaude({ apiKey: 'sk-test', body, fetchFn });
  const { url, init } = fetchFn.calls[0];
  assert.equal(url, API_URL);
  assert.equal(url, 'https://api.anthropic.com/v1/messages');
  assert.equal(init.method, 'POST');
  assert.deepEqual(init.headers, {
    'x-api-key': 'sk-test',
    'anthropic-version': '2026-10-21',
    'anthropic-dangerous-direct-browser-access': 'true',
    'content-type': 'application/json',
  });
  assert.deepEqual(JSON.parse(init.body), body);
  assert.ok(init.signal instanceof AbortSignal);
});
