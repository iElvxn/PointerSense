// Geometric click classification (Tier 1).
// Pure functions: no DOM access, so they run in both the browser and Node tests.

// Per-axis gap from the point to the rect (0 on an axis where the point is within the rect's span).
function gaps(point, rect) {
  const dx = point.x < rect.left ? rect.left - point.x : point.x > rect.right ? point.x - rect.right : 0;
  const dy = point.y < rect.top ? rect.top - point.y : point.y > rect.bottom ? point.y - rect.bottom : 0;
  return { dx, dy };
}

/** Distance from the point to the nearest point of the rect; 0 when inside. */
export function rectDistance(point, rect) {
  const { dx, dy } = gaps(point, rect);
  return Math.hypot(dx, dy);
}

/**
 * Where the element sits relative to the click, e.g. "12px left" or "8px above-right".
 * Returns "inside" when the click is within the element.
 */
export function directionFrom(point, rect) {
  const { dx, dy } = gaps(point, rect);
  if (dx === 0 && dy === 0) return 'inside';
  const vertical = dy === 0 ? '' : point.y < rect.top ? 'below' : 'above';
  const horizontal = dx === 0 ? '' : point.x < rect.left ? 'right' : 'left';
  const dir = [vertical, horizontal].filter(Boolean).join('-');
  return `${Math.round(Math.hypot(dx, dy))}px ${dir}`;
}

/**
 * Classify a click against nearby candidates.
 * - none:      no candidates
 * - inside:    one clear winner and the click is already on it (let it through)
 * - redirect:  one clear winner but the click missed it (activate the winner)
 * - ambiguous: two or more candidates within `margin` px of each other
 */
export function classify(point, candidates, opts = {}) {
  const margin = opts.margin ?? 12;
  const ranked = candidates
    .map((c) => ({ id: c.id, distance: rectDistance(point, c.rect) }))
    .sort((a, b) => a.distance - b.distance);

  if (ranked.length === 0) return { kind: 'none', winner: null, ranked };

  const clear = ranked.length === 1 || ranked[1].distance - ranked[0].distance >= margin;
  if (!clear) return { kind: 'ambiguous', winner: null, ranked };

  return { kind: ranked[0].distance === 0 ? 'inside' : 'redirect', winner: ranked[0].id, ranked };
}
