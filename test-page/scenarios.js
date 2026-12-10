// The five test scenarios (spec §6): realistic, densely packed layouts.
// Every clickable target has data-ps-target="<scenario>:<name>".
// `habit` is the simulated user's preferred target in that scenario (see makeTrials' primary).
// The visible context (heading + task line) is what the LLM sees as page context.

const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const btn = (sc, name, label, cls = '') =>
  `<button type="button" class="t ${cls}" data-ps-target="${sc}:${name}">${esc(label)}</button>`;
const link = (sc, name, label, cls = '') =>
  `<a href="#" class="t ${cls}" data-ps-target="${sc}:${name}">${esc(label)}</a>`;
const check = (sc, name, label, type = 'checkbox', group = '') =>
  `<label class="t choice" for="${sc}-${name}" data-ps-target="${sc}:${name}">` +
  `<input type="${type}" id="${sc}-${name}" ${group ? `name="${group}"` : ''}> ${esc(label)}</label>`;
const toggle = (sc, name, label, on = false) =>
  `<div class="setting"><span>${esc(label)}</span>` +
  `<button type="button" class="t switch" role="switch" aria-checked="${on}" aria-label="${esc(label)}" ` +
  `data-ps-target="${sc}:${name}"></button></div>`;

export const SCENARIOS = [
  {
    id: 'email',
    name: 'Email toolbar',
    habit: 'reply-all',
    html: () => `
      <h3>Re: Slides for Friday's review</h3>
      <p class="meta">From Alex Chen · to you, Priya Raman, Sam Ortiz</p>
      <p class="task">Task: respond to this email.</p>
      <div class="toolbar">
        ${btn('email', 'reply', 'Reply')}${btn('email', 'reply-all', 'Reply all')}${btn('email', 'forward', 'Forward')}
        ${btn('email', 'archive', 'Archive')}${btn('email', 'delete', 'Delete', 'danger')}
      </div>
      <p class="body">Hi all, could someone send me the final slides before Friday? Thanks, Alex</p>`,
  },
  {
    id: 'shop',
    name: 'Shopping row',
    habit: 'add-to-cart',
    html: () => `
      <h3>Wireless Headphones — $59.99</h3>
      <p class="meta">In stock · Free delivery Thursday</p>
      <p class="task">Task: buy these headphones.</p>
      <div class="toolbar">
        ${btn('shop', 'qty-minus', '−', 'square')}<span class="qty">1</span>${btn('shop', 'qty-plus', '+', 'square')}
        ${btn('shop', 'add-to-cart', 'Add to cart', 'primary')}${btn('shop', 'wishlist', '♡ Wishlist')}${btn('shop', 'compare', 'Compare')}
      </div>`,
  },
  {
    id: 'form',
    name: 'Checkout form',
    habit: 'submit',
    html: () => `
      <h3>Checkout — shipping and updates</h3>
      <p class="task">Task: finish checking out.</p>
      <form class="stack" onsubmit="return false">
        ${check('form', 'newsletter', 'Email me deals')}
        ${check('form', 'remember', 'Remember me')}
        <div class="toolbar">
          ${check('form', 'standard', 'Standard', 'radio', 'ship')}${check('form', 'express', 'Express', 'radio', 'ship')}
        </div>
        <div class="toolbar">
          ${btn('form', 'submit', 'Place order', 'primary')}${btn('form', 'cancel', 'Cancel')}
        </div>
      </form>`,
  },
  {
    id: 'nav',
    name: 'Nav and pagination',
    habit: 'next',
    html: () => `
      <nav class="toolbar" aria-label="Main">
        ${link('nav', 'home', 'Home')}${link('nav', 'products', 'Products')}${link('nav', 'pricing', 'Pricing')}
        ${link('nav', 'docs', 'Docs')}${link('nav', 'blog', 'Blog')}
      </nav>
      <h3>Search results — page 2 of 5</h3>
      <p class="task">Task: see more results.</p>
      <nav class="toolbar" aria-label="Pagination">
        ${link('nav', 'prev', '‹ Prev')}${['1', '2', '3', '4', '5'].map((n) => link('nav', `p${n}`, n, 'square')).join('')}
        ${link('nav', 'next', 'Next ›')}
      </nav>`,
  },
  {
    id: 'settings',
    name: 'Settings toggles',
    habit: 'dnd',
    html: () => `
      <h3>Quick settings</h3>
      <p class="task">Task: silence notifications for a meeting.</p>
      <div class="stack">
        ${toggle('settings', 'wifi', 'Wi-Fi', true)}${toggle('settings', 'bluetooth', 'Bluetooth', true)}
        ${toggle('settings', 'airplane', 'Airplane mode')}${toggle('settings', 'dnd', 'Do not disturb')}
        ${toggle('settings', 'location', 'Location', true)}
      </div>`,
  },
];

export const SIZES = {
  small: { target: 24, gap: 4 },
  medium: { target: 32, gap: 8 },
  large: { target: 44, gap: 12 },
};

/** Render a scenario into `stage` at the given size; returns its target ids. */
export function renderScenario(stage, id, size = 'small') {
  const sc = SCENARIOS.find((s) => s.id === id);
  const { target, gap } = SIZES[size];
  stage.style.setProperty('--t', `${target}px`);
  stage.style.setProperty('--gap', `${gap}px`);
  stage.dataset.size = size;
  stage.innerHTML = `<section class="scenario" aria-label="${esc(sc.name)}">${sc.html()}</section>`;
  return [...stage.querySelectorAll('[data-ps-target]')].map((el) => el.dataset.psTarget);
}

/**
 * Record every activation of a target in window.__psClicks (real or via PointerSense).
 * A click on a <label> also fires a click on its <input>; that echo is ignored.
 */
export function captureClicks(stage) {
  window.__psClicks = [];
  let last = { target: null, at: 0 };
  stage.addEventListener('click', (e) => {
    const el = e.target.closest('[data-ps-target]');
    if (!el) return;
    if (el.tagName === 'A') e.preventDefault();
    if (el.getAttribute('role') === 'switch') {
      el.setAttribute('aria-checked', String(el.getAttribute('aria-checked') !== 'true'));
    }
    const now = performance.now();
    if (el.dataset.psTarget === last.target && now - last.at < 50) return;
    last = { target: el.dataset.psTarget, at: now };
    window.__psClicks.push({ target: el.dataset.psTarget, trusted: e.isTrusted, at: now });
  });
}
