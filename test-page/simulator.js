// Tremor click simulator. Pure functions (no DOM), so they're unit-tested in Node.
//
// A simulated click = intended target's centre
//                   + 2-D Gaussian scatter (σ px per axis)
//                   + a tremor sinusoid (amplitude A px, 4–6 Hz, random axis and phase).
// Trials are generated from a seed, so every condition is scored on identical click points.

/** Seeded PRNG: returns a function giving floats in [0, 1). Same seed → same sequence. */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Standard normal sample N(0, 1) via Box–Muller. */
export function gaussian(rng) {
  let u = 0;
  while (u === 0) u = rng(); // avoid log(0)
  const v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/**
 * One click point around `center`.
 * @param {{x, y}} center
 * @param {{sigma?, tremorAmp?, tremorHz?, t?}} opts  sigma: Gaussian spread (px);
 *   tremorAmp: sinusoid amplitude (px); tremorHz: frequency; t: time of the click (s)
 * @param {() => number} rng
 */
export function tremorPoint(center, { sigma = 14, tremorAmp = 0, tremorHz = 5, t = 0 } = {}, rng) {
  const dx = sigma * gaussian(rng);
  const dy = sigma * gaussian(rng);
  const axis = rng() * Math.PI; // direction the hand oscillates along
  const phase = rng() * 2 * Math.PI;
  const shake = tremorAmp * Math.sin(2 * Math.PI * tremorHz * t + phase);
  return { x: center.x + dx + shake * Math.cos(axis), y: center.y + dy + shake * Math.sin(axis) };
}

/**
 * Deterministic list of trials.
 * Each trial's intended target is `primary` with probability `primaryRate` (the simulated
 * user's habit), otherwise uniform over `targets`. `offset` is added to the target's centre.
 * @returns {Array<{trialId, target, offset: {dx, dy}}>}
 */
export function makeTrials({ targets, n, seed, sigma = 14, tremorAmp = 0, primary = null, primaryRate = 0 }) {
  const rng = mulberry32(seed);
  const trials = [];
  for (let i = 0; i < n; i++) {
    const habitual = primary && rng() < primaryRate;
    const target = habitual ? primary : targets[Math.floor(rng() * targets.length)];
    const tremorHz = 4 + 2 * rng(); // essential tremor: 4–6 Hz
    const t = rng(); // click time within a second, i.e. a random point in the tremor cycle
    const p = tremorPoint({ x: 0, y: 0 }, { sigma, tremorAmp, tremorHz, t }, rng);
    trials.push({ trialId: `${seed}-${i}`, target, offset: { dx: p.x, dy: p.y } });
  }
  return trials;
}
