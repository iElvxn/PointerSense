// Element descriptors: compact, serializable summaries of candidate elements.
// Pure functions: no DOM access.
import { rectDistance, directionFrom } from './geometry.js';

const LABEL_FIELDS = ['ariaLabel', 'text', 'title', 'alt', 'value', 'placeholder'];
const MAX_LABEL = 80;

function cleanText(s) {
  if (typeof s !== 'string') return '';
  return s.replace(/\s+/g, ' ').trim();
}

function pickLabel(info) {
  for (const field of LABEL_FIELDS) {
    const text = cleanText(info[field]);
    if (text) return text.slice(0, MAX_LABEL);
  }
  return null;
}

function hrefPathOf(href) {
  if (!href) return null;
  try {
    return new URL(href, 'http://x').pathname;
  } catch {
    return null;
  }
}

/** Turn raw ElementInfo into the Descriptor sent to the LLM and used for retrieval. */
export function toDescriptor(info, point, id) {
  const { rect } = info;
  return {
    id,
    tag: info.tag,
    role: info.role,
    label: pickLabel(info),
    hrefPath: hrefPathOf(info.href),
    name: info.name,
    type: info.type,
    distancePx: Math.round(rectDistance(point, rect)),
    direction: directionFrom(point, rect),
    size: `${Math.round(rect.width)}x${Math.round(rect.height)}`,
    heading: info.heading,
    landmark: info.landmark,
  };
}

/** Text used for TF-IDF retrieval: label role tag hrefPath heading landmark, nulls skipped. */
export function descriptorText(d) {
  return [d.label, d.role, d.tag, d.hrefPath, d.heading, d.landmark]
    .filter((part) => part != null && part !== '')
    .join(' ');
}
