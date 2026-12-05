import { descriptorText } from './descriptor.js';

const STOPWORDS = new Set(['the', 'a', 'an', 'to', 'of', 'and', 'or', 'in', 'on', 'for', 'with', 'this', 'that', 'is']);
const MONTH_MS = 30 * 24 * 60 * 60 * 1000;

export function tokenize(s) {
    const lowercase = s.toLowerCase();
    const words = lowercase.split(/[^a-z0-9]+/);
    return words.filter((word) => word.length >= 2 && !STOPWORDS.has(word))
}

/** New array with `c` appended; oldest entries dropped beyond `cap`. */
export function addCorrection(list, c, cap = 200) {
    return [...list, c].slice(-cap);
}

// Word -> how many times it appears.
function countWords(tokens) {
    const counts = new Map();
    for (const t of tokens) counts.set(t, (counts.get(t) ?? 0) + 1);
    return counts;
}

// The text a past correction is indexed by.
function correctionText(c) {
    return [
        descriptorText(c.chosen),
        c.rejected.map(descriptorText).join(' '),
        c.heading || '',
        c.path || '',
    ].join(' ');
}

function vectorLength(vec) {
    return Math.hypot(...vec.values());
}

function cosine(a, b) {
    const lengths = vectorLength(a) * vectorLength(b);
    if (lengths === 0) return 0;
    let dot = 0;
    for (const [word, weight] of a) dot += weight * (b.get(word) ?? 0);
    return dot / lengths;
}

/**
 * Top-k past corrections most similar to the current candidates (TF-IDF cosine),
 * with implicit corrections down-weighted and a small recency boost.
 */
export function rankCorrections(list, candidates, opts = {}) {
    const k = opts.k ?? 5;
    const now = opts.now ?? Date.now();
    if (list.length === 0) return [];

    const docs = list.map((c) => countWords(tokenize(correctionText(c))));

    // df: how many documents contain each word.
    const df = new Map();
    for (const doc of docs) {
        for (const word of doc.keys()) df.set(word, (df.get(word) ?? 0) + 1);
    }
    const N = docs.length;
    const idf = (word) => Math.log((N + 1) / ((df.get(word) ?? 0) + 1)) + 1;

    const toVector = (counts) => {
        const vec = new Map();
        for (const [word, tf] of counts) vec.set(word, tf * idf(word));
        return vec;
    };

    const query = toVector(countWords(tokenize(candidates.map(descriptorText).join(' '))));

    return list
        .map((c, i) => {
            const sim = cosine(toVector(docs[i]), query);
            const score = sim > 0
                ? sim * (c.implicit ? 0.5 : 1) + 0.1 * Math.exp(-(now - c.ts) / MONTH_MS)
                : 0;
            return { c, score };
        })
        .filter((r) => r.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, k)
        .map((r) => r.c);
}

/** One line for the LLM prompt, e.g. chose "Reply" over "Reply all" (Inbox). */
export function formatCorrection(c) {
    const rejected = c.rejected.map((r) => r.label).join(', ');
    const line = `chose "${c.chosen.label}" over "${rejected}" (${c.heading || c.path})`;
    return c.implicit ? `(confirmed) ${line}` : line;
}