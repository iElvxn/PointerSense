// Tier 2: build the Claude request for an ambiguous click and validate the answer.
// Pure functions: no network or DOM access.
import { formatCorrection } from './retrieval.js';

export const MODEL = 'claude-haiku-5-5';
const MAX_CANDIDATES = 6;

export const DECISION_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['choice_id', 'confidence', 'ranking', 'reason'],
  properties: {
    choice_id: { type: 'string', description: 'id of the most likely intended candidate' },
    confidence: { type: 'number', description: 'probability from 0 to 1 that choice_id is correct' },
    ranking: { type: 'array', items: { type: 'string' }, description: 'all candidate ids, most likely first' },
    reason: { type: 'string', description: 'one sentence explaining the choice' },
  },
};

// Kept constant across calls so the API can cache it.
export const SYSTEM_PROMPT = `You help a person with a motor impairment (hand tremor) use web pages.

Their click landed near, but not on, the control they meant to activate. You receive:
- page: the page title, origin, nearest section heading, and labels of the controls they clicked recently.
- candidates: interactive elements near the click. Each has an id, its label, role, tag, link path, size, its distance in pixels from the click point, and its direction from the click point.
- past_corrections: earlier cases on this site where this person was shown a choice and picked one control over others. "(confirmed)" marks cases where they accepted an automatic choice instead of picking it themselves, which is weaker evidence.

Decide which candidate they most likely meant. Weigh, together:
1. Proximity: closer is more likely, but tremor errors of 10 to 40 pixels are normal, so a small difference in distance is weak evidence on its own.
2. Task context: what the page and section are for, and what a person would plausibly do next given their recent clicks.
3. This person's past corrections: they are the strongest evidence when they involve the same or similar controls.

Avoid controls with destructive or hard-to-undo effects (delete, send, purchase, log out) unless the evidence clearly favors them.

Return:
- choice_id: the id of the most likely candidate.
- confidence: your honest probability (0 to 1) that choice_id is right. Use a low value (below 0.6) when two or more candidates are genuinely plausible; the person will then be asked to choose, which is better than a wrong guess.
- ranking: every candidate id, most likely first.
- reason: one short sentence.`;

/** The request body for POST /v1/messages. Sends at most the 6 nearest candidates. */
export function buildRequestBody({ candidates, page, corrections }) {
  const nearest = [...candidates].sort((a, b) => a.distancePx - b.distancePx).slice(0, MAX_CANDIDATES);
  const content = JSON.stringify({
    page,
    candidates: nearest,
    past_corrections: corrections.map(formatCorrection),
  });
  return {
    model: MODEL,
    max_tokens: 300,
    thinking: { type: 'disabled' },
    output_config: { effort: 'low', format: { type: 'json_schema', schema: DECISION_SCHEMA } },
    system: SYSTEM_PROMPT,
    messages: [{ role: 'user', content }],
  };
}

/**
 * Validate the API response. Returns null whenever the answer can't be trusted,
 * so the caller falls back to the choice panel instead of redirecting.
 */
export function parseDecision(response, candidateIds) {
  if (!response || response.stop_reason !== 'end_turn' || !Array.isArray(response.content)) return null;

  const block = response.content.find((b) => b.type === 'text');
  if (!block) return null

  let data;
  try {
    data = JSON.parse(block.text);
  } catch {
    return null;
  }
  if (!data || typeof data !== 'object') return null;

  const { choice_id, confidence, ranking, reason } = data;
  if (!candidateIds.includes(choice_id)) return null;
  if (typeof confidence !== 'number' || !Number.isFinite(confidence) || confidence < 0 || confidence > 1) return null;

  const known = (Array.isArray(ranking) ? ranking : []).filter((id) => candidateIds.includes(id) && id !== choice_id);
  return {
    choiceId: choice_id,
    confidence,
    ranking: [choice_id, ...new Set(known)],
    reason: typeof reason === 'string' ? reason : '',
  };
}
