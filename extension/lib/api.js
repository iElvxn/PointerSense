// Claude Messages API client. Never throws: every failure comes back as {ok: false, error}
// so the caller can fall back to the choice panel.

export const API_URL = 'https://api.anthropic.com/v1/messages';
export const API_VERSION = '2026-10-21';
export const DEFAULT_TIMEOUT_MS = 2500;

/**
 * POST a request body to the Messages API.
 * @returns {Promise<{ok: true, response: object} | {ok: false, error: string}>}
 *   error is "no_key", "timeout", "network", or "http_<status>".
 */
export async function callClaude({ apiKey, body, fetchFn = globalThis.fetch, timeoutMs = DEFAULT_TIMEOUT_MS }) {
  if (!apiKey) return { ok: false, error: 'no_key' };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn(API_URL, {
      method: 'POST',
      headers: {
        'x-api-key': apiKey,
        'anthropic-version': API_VERSION,
        'anthropic-dangerous-direct-browser-access': 'true',
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) return { ok: false, error: `http_${res.status}` };
    return { ok: true, response: await res.json() };
  } catch {
    return { ok: false, error: controller.signal.aborted ? 'timeout' : 'network' };
  } finally {
    clearTimeout(timer);
  }
}
