import { estimateDisplayCells, normalizeQuery } from '@kaori/contract/text';
import { COPY, detectInitialLocale, isLocale, type ChannelId, type Locale } from './i18n.js';
import {
  DEFAULT_LIMIT,
  KaoriSearchClient,
  sendCopyTelemetry,
  type DisplayItem,
  type SearchViewState,
} from './search-client.js';

const LANG_KEY = 'kaori-lang';
/** Show the searching overlay only once a request has been on the wire this long; it fades out (CSS) instead of being held. */
const PENDING_DELAY_MS = 140;
const STAGGER_MS = 28;
const RISE_MS = 340;
const FACES = ['(=´ω`*=)♥', '(ﾉ´ з `)ノ♡', '(✿◠‿◠)', '✧(´∀`*)✧', '|•ω•`)っ'] as const;
const RELEASED: Record<ChannelId, boolean> = { cli: false, api: true, ray: false };
const REPO_URL = 'https://github.com/skt-t1-byungi/kaori';
const CHANNEL_DOCS: Record<ChannelId, string> = {
  cli: `${REPO_URL}#cli`,
  api: `${REPO_URL}#http-api`,
  ray: `${REPO_URL}#raycast`,
};
const RAYCAST_STORE_URL = 'https://www.raycast.com/store';

/** Category → card tone: the shadow and label dot say the mood family at a glance. */
const CATEGORY_TONE: Record<string, string> = {
  happy: 'y', playful: 'y', grateful: 'm', begging: 'm', love: 'p', shy: 's', blank: 's', surprised: 'o',
  work: 'o', resolute: 'o', ironic: 'c', angry: 'c', frustrated: 'c', tired: 'l', sad: 'l', conflicted: 'l',
};

const CONFETTI_BG = `url("data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 260 136'>
    <rect x='18' y='16' width='10' height='4' rx='2' transform='rotate(-24 18 16)' fill='#f9a8c0'/>
    <rect x='56' y='12' width='10' height='4' rx='2' transform='rotate(44 56 12)' fill='#c6aaf6'/>
    <circle cx='34' cy='44' r='3' fill='#ffd97d'/>
    <circle cx='20' cy='74' r='4' fill='#98e8cb' opacity='.7'/>
    <rect x='70' y='112' width='10' height='4' rx='2' transform='rotate(-34 70 112)' fill='#9ecefc'/>
    <rect x='196' y='112' width='9' height='4' rx='2' transform='rotate(-20 196 112)' fill='#f9a8c0'/>
    <circle cx='236' cy='54' r='3.4' fill='#ffd97d'/>
    <rect x='196' y='24' width='9' height='4' rx='2' transform='rotate(-40 196 24)' fill='#ff9f7f'/>
    <path d='M238 30l1.9 4.5 4.8.4-3.6 3.2 1.1 4.7-4.2-2.4-4.2 2.4 1.1-4.7-3.6-3.2 4.8-.4Z' fill='#c6aaf6'/>
  </svg>`,
)}")`;

const SVG_NS = 'http://www.w3.org/2000/svg';
const ICONS = {
  copy: '<rect x="6.5" y="6.5" width="10" height="10" rx="2.5"/><path d="M13.5 6.5V5a1.5 1.5 0 0 0-1.5-1.5H5A1.5 1.5 0 0 0 3.5 5v7A1.5 1.5 0 0 0 5 13.5h1.5"/>',
  check: '<path d="m4.5 10.5 3.5 3.5 7.5-8"/>',
  link: '<path d="M7 13 13.5 6.5M8 6.5h5.5V12"/>',
  cli: '<path d="m4.5 6.5 4.2 3.5-4.2 3.5"/><path d="M10.5 14h5"/>',
  api: '<circle cx="10" cy="10" r="7.2"/><path d="M2.8 10h14.4"/><path d="M10 2.8a11 11 0 0 1 0 14.4 11 11 0 0 1 0-14.4Z"/>',
  ray: '<path d="M7.5 7.5V5.2a2.2 2.2 0 1 0-2.2 2.3H14.7a2.2 2.2 0 1 0-2.2-2.3v9.6a2.2 2.2 0 1 0 2.2-2.3H5.3a2.2 2.2 0 1 0 2.2 2.3V7.5Z"/>',
} as const;

const byId = <T extends HTMLElement>(id: string): T => {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing #${id}`);
  return node as T;
};

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, ...children: Array<Node | string>): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (children.length) node.append(...children);
  return node;
}

function icon(name: keyof typeof ICONS, size = 16): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.9');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = ICONS[name];
  return svg;
}

const storage = {
  get: (k: string): string | null => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set: (k: string, v: string): void => {
    try {
      localStorage.setItem(k, v);
    } catch {
      // Storage may be blocked; the default locale still works.
    }
  },
};

const brandResetBtn = byId<HTMLButtonElement>('brand-reset');
const navLink = byId<HTMLAnchorElement>('nav-link');
const langSelect = byId<HTMLSelectElement>('lang-select');
const heroTitleEl = byId<HTMLHeadingElement>('hero-title');
const heroSubEl = byId<HTMLParagraphElement>('hero-sub');
const searchForm = byId<HTMLFormElement>('search-form');
const searchSticker = byId<HTMLButtonElement>('search-sticker');
const searchInput = byId<HTMLInputElement>('search-input');
const clearBtn = byId<HTMLButtonElement>('clear-btn');
const searchSubmit = byId<HTMLButtonElement>('search-submit');
const chipsRow = byId<HTMLDivElement>('chips-row');
const resultsSection = byId<HTMLElement>('results');
const statusEl = byId<HTMLParagraphElement>('status');
const statusReset = byId<HTMLButtonElement>('status-reset');
const hintEl = byId<HTMLParagraphElement>('kbd-hint');
const cardsGrid = byId<HTMLDivElement>('cards-grid');
const emptyCard = byId<HTMLDivElement>('empty-card');
const emptyTitle = byId<HTMLParagraphElement>('empty-title');
const emptyHint = byId<HTMLParagraphElement>('empty-hint');
const emptyActions = byId<HTMLDivElement>('empty-actions');
const anyTitleEl = byId<HTMLHeadingElement>('any-title');
const anySubEl = byId<HTMLParagraphElement>('any-sub');
const anyCols = byId<HTMLDivElement>('any-cols');
const termBody = byId<HTMLDivElement>('term-body');
const jsonBody = byId<HTMLDivElement>('json-body');
const rayQuery = byId<HTMLSpanElement>('ray-query');
const rayRows = byId<HTMLDivElement>('ray-rows');
const rayPaste = byId<HTMLSpanElement>('ray-paste');
const rayCopy = byId<HTMLSpanElement>('ray-copy');
const footerData = byId<HTMLSpanElement>('footer-data');
const footerStatus = byId<HTMLAnchorElement>('footer-status');
const srLive = byId<HTMLParagraphElement>('sr-live');
const toastEl = byId<HTMLDivElement>('toast');

let locale: Locale = detectInitialLocale(storage.get(LANG_KEY));
let faceIndex = 0;
let state: SearchViewState = { query: '', normalizedQuery: '', mode: 'default', items: [], isPending: true, inFlight: false, offline: false };
let shownIds = '';
let selectedIndex = 0;
let keyboardActive = false;
let pendingTimer: number | null = null;
let showPending = false;
/** Last finished status line, restored while the user types again so no stale "searching" line lingers. */
let settled = { text: '', reset: false, fallback: false };
let animTimer: number | null = null;
let toastTimer: number | null = null;
let fitRaf: number | null = null;
let health: { count: number; version: string } | null = null;
const copiedTimers = new WeakMap<HTMLElement, number>();
const chipButtons = new Map<string, HTMLButtonElement>();
const t = () => COPY[locale];

document.documentElement.style.setProperty('--confetti-bg', CONFETTI_BG);

/* ---- Card pool: 12 stationary frames whose contents are swapped in place ---- */

interface CardParts {
  btn: HTMLButtonElement;
  glyph: HTMLSpanElement;
  cat: HTMLSpanElement;
  tags: HTMLSpanElement;
  tip: HTMLSpanElement;
  pill: HTMLSpanElement;
  hintText: HTMLSpanElement;
}

const cards: CardParts[] = Array.from({ length: DEFAULT_LIMIT }, (_, i) => {
  const glyph = el('span', 'kao-glyph');
  const cat = el('span', 'kao-cat');
  const tags = el('span', 'kao-tags');
  const tip = el('span', 'kao-tip');
  tip.id = `kao-tip-${i}`;
  tip.setAttribute('role', 'tooltip');
  const pill = el('span', 'copied-pill');
  const hintText = el('span');
  const hint = el('span', 'copy-hint', icon('copy', 15), hintText);
  const confetti = el('span', 'kao-confetti');
  const rule = el('span', 'kao-rule');
  const skel = el('span', 'kao-skel', el('i'), el('i'));
  const shim = el('span', 'kao-shim');
  for (const deco of [pill, hint, confetti, rule, skel, shim]) deco.setAttribute('aria-hidden', 'true');
  const wrap = el('span', 'kao-glyph-wrap', glyph);
  const meta = el('span', 'kao-meta', cat, tags);
  wrap.style.setProperty('--i', String(i));
  meta.style.setProperty('--i', String(i));
  const btn = el('button', 'kao-card', el('span', 'kao-surface', confetti, pill, tip, hint, wrap, rule, meta, skel, shim));
  btn.type = 'button';
  btn.hidden = true;
  btn.style.setProperty('--tilt', i % 2 ? '0.6deg' : '-0.6deg');
  btn.addEventListener('click', () => void copyCard(i));
  return { btn, glyph, cat, tags, tip, pill, hintText };
});
cardsGrid.prepend(...cards.map((c) => c.btn));

function classifyLen(text: string): 'normal' | 'medium' | 'long' | 'xlong' {
  const cells = estimateDisplayCells(text);
  return cells <= 9 ? 'normal' : cells <= 13 ? 'medium' : cells <= 17 ? 'long' : 'xlong';
}

function cardTags(item: DisplayItem): string {
  const q = state.normalizedQuery;
  return item.tags.filter((tag) => normalizeQuery(tag) !== q).slice(0, 2).join(' · ');
}

function fillCard(parts: CardParts, item: DisplayItem): void {
  const c = t();
  const tone = CATEGORY_TONE[item.category] ?? 'o';
  for (const cls of [...parts.btn.classList]) if (cls.startsWith('tone-')) parts.btn.classList.remove(cls);
  parts.btn.classList.add(`tone-${tone}`);
  parts.glyph.textContent = item.text;
  parts.glyph.dataset.len = classifyLen(item.text);
  parts.cat.textContent = c.categories[item.category] ?? item.category;
  const tags = cardTags(item);
  parts.tags.textContent = tags;
  parts.tip.textContent = item.caption;
  parts.tip.hidden = !item.caption;
  if (item.caption) parts.btn.setAttribute('aria-describedby', parts.tip.id);
  else parts.btn.removeAttribute('aria-describedby');
  parts.btn.setAttribute('aria-label', `${item.text} ${c.copyLabel} · ${parts.cat.textContent}${tags ? `, ${tags}` : ''}`);
  parts.pill.textContent = c.copiedBadge;
  parts.hintText.textContent = c.copyHint;
  parts.btn.hidden = false;
}

/** Scale down only glyphs wider than their slot, measured before paint so cards never bounce. */
function fitGlyphs(): void {
  for (const { btn, glyph } of cards) {
    if (btn.hidden) continue;
    glyph.style.transform = '';
    const wrap = glyph.parentElement!;
    const cs = getComputedStyle(wrap);
    const avail = wrap.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    if (avail > 0 && glyph.scrollWidth > avail) glyph.style.transform = `scale(${Math.max(0.55, avail / glyph.scrollWidth).toFixed(3)})`;
  }
}

/** First-row tooltips open downward so they never cover the status line above the grid. */
function markFirstRow(): void {
  const cols = gridCols();
  visibleCards().forEach((btn, i) => btn.classList.toggle('row-first', i < cols));
}

function playEnter(): void {
  if (animTimer !== null) clearTimeout(animTimer);
  delete cardsGrid.dataset.anim;
  void cardsGrid.offsetWidth; // restart the CSS animation on the same nodes
  cardsGrid.dataset.anim = 'enter';
  animTimer = window.setTimeout(() => {
    delete cardsGrid.dataset.anim;
    animTimer = null;
  }, RISE_MS + STAGGER_MS * DEFAULT_LIMIT + 60);
}

function renderCards(): void {
  if (state.isPending && shownIds) return; // keep the old faces under the searching overlay
  if (state.items.length === 0) {
    if (state.isPending) return;
    for (const card of cards) card.btn.hidden = true;
    shownIds = '';
    renderEmpty();
    emptyCard.hidden = false;
    hintEl.hidden = true;
    return;
  }
  emptyCard.hidden = true;
  hintEl.hidden = false;
  const ids = state.items.map((it) => it.id).join(',');
  const changed = ids !== shownIds;
  cards.forEach((parts, i) => {
    const item = state.items[i];
    if (item) fillCard(parts, item);
    else parts.btn.hidden = true;
  });
  fitGlyphs();
  markFirstRow();
  if (changed) {
    shownIds = ids;
    selectedIndex = 0;
    syncKeyboard(false);
    playEnter();
  }
}

function renderEmpty(): void {
  const c = t();
  const offline = state.offline;
  const fallback = !offline && state.mode === 'lexical-fallback';
  emptyTitle.textContent = offline ? c.emptyOffline : c.emptyTitle(state.query.trim());
  emptyHint.textContent = offline ? c.offlineHint : fallback ? c.fallbackHint : c.emptyHint;
  const retry = () => (state.query.trim() ? client.searchImmediate(state.query) : client.resetToDefault());
  emptyActions.replaceChildren(
    ...(offline ? [] : c.chips.slice(0, 2).map((chip) => candyChip(chip.label, chip.tone, () => runChip(chip.label)))),
    ...(fallback ? [candyChip(c.retryLabel, 'plain', retry)] : []),
    candyChip(offline ? c.retryLabel : c.resetLabel, 'plain', offline ? retry : () => resetHome()),
  );
}

/* ---- Status line, pending overlay, search button ---- */

function setPendingVisual(on: boolean): void {
  showPending = on;
  cardsGrid.dataset.pending = String(on);
  searchSubmit.dataset.pending = String(on);
}

function renderStatus(): void {
  const c = t();
  const q = state.query.trim();
  const fallback = !state.offline && !showPending && !state.isPending && Boolean(state.normalizedQuery) && state.mode === 'lexical-fallback';
  if (state.offline) {
    statusReset.hidden = true;
    statusEl.dataset.fallback = 'false';
    statusEl.title = '';
    statusEl.textContent = state.items.length ? c.statusOffline : c.emptyOffline;
    return;
  }
  if (showPending && q) {
    statusReset.hidden = true;
    statusEl.dataset.fallback = 'false';
    statusEl.title = '';
    const dots = el('span', 'status-dots', el('i', undefined, '.'), el('i', undefined, '.'), el('i', undefined, '.'));
    dots.setAttribute('aria-hidden', 'true');
    statusEl.replaceChildren(el('span', 'status-face kao', '( ˘ω˘ )'), c.statusSearching(q), dots);
    return;
  }
  if (state.isPending) {
    // Typing again, or a fast reply is on its way: show the last finished line instead of flashing.
    if (settled.text) {
      statusEl.textContent = settled.text;
      statusEl.dataset.fallback = String(settled.fallback);
      statusEl.title = settled.fallback ? c.fallbackHint : '';
      statusReset.hidden = !settled.reset;
    }
    return;
  }
  const text = state.normalizedQuery
    ? state.items.length
      ? fallback
        ? c.statusFallbackDone(q, state.items.length)
        : c.statusDone(q, state.items.length)
      : fallback
        ? c.statusFallbackNone(q)
        : c.statusNone(q)
    : c.statusIdle;
  settled = { text, reset: Boolean(state.normalizedQuery) && state.items.length > 0, fallback };
  statusEl.textContent = settled.text;
  statusEl.dataset.fallback = String(fallback);
  statusEl.title = fallback ? c.fallbackHint : '';
  statusReset.hidden = !settled.reset;
}

function syncPending(): void {
  if (state.isPending && state.inFlight && state.normalizedQuery && !state.offline) {
    if (showPending || pendingTimer !== null) return; // already scheduled or shown
    pendingTimer = window.setTimeout(() => {
      pendingTimer = null;
      if (!state.isPending) return;
      setPendingVisual(true);
      renderStatus();
    }, PENDING_DELAY_MS);
    return;
  }
  // Settled, or typing again inside the debounce window: nothing is being searched right now.
  if (pendingTimer !== null) {
    clearTimeout(pendingTimer);
    pendingTimer = null;
  }
  setPendingVisual(false);
}

function applyState(next: SearchViewState): void {
  state = next;
  syncPending();
  syncChips();
  renderCards();
  renderStatus();
}

/* ---- Copy ---- */

function markCopied(host: HTMLElement, ms = 1500): void {
  const prev = copiedTimers.get(host);
  if (prev !== undefined) clearTimeout(prev);
  host.classList.add('is-copied');
  copiedTimers.set(host, window.setTimeout(() => {
    host.classList.remove('is-copied');
    copiedTimers.delete(host);
  }, ms));
}

function showToast(text: string): void {
  toastEl.textContent = text;
  toastEl.dataset.visible = 'true';
  if (toastTimer !== null) clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastEl.dataset.visible = 'false';
    toastTimer = null;
  }, 1600);
}

function announce(text: string): void {
  srLive.textContent = '';
  window.setTimeout(() => {
    srLive.textContent = text;
  }, 30);
}

async function writeClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Fall back for browsers that block the async clipboard API.
  }
  const prev = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const ta = el('textarea');
  ta.value = text;
  ta.readOnly = true;
  ta.style.cssText = 'position:fixed;top:0;left:-9999px;opacity:0';
  document.body.append(ta);
  ta.select();
  try {
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    ta.remove();
    if (prev?.isConnected) prev.focus({ preventScroll: true });
  }
}

async function copyCard(index: number): Promise<void> {
  const item = state.items[index];
  const parts = cards[index];
  if (!item || !parts) return;
  selectedIndex = index;
  if (await writeClipboard(item.text)) {
    markCopied(parts.btn);
    announce(t().srCopied(item.text));
    sendCopyTelemetry({ query: state.query, item, rank: index + 1, mode: state.mode });
  } else {
    showToast(t().copyFailed);
  }
}

/* ---- Chips, locale, "use it anywhere" ---- */

function candyChip(label: string, tone: string, onClick: () => void): HTMLButtonElement {
  const btn = el('button', `candy-chip tone-${tone}`, el('span', 'candy-face', label));
  btn.type = 'button';
  btn.addEventListener('click', onClick);
  return btn;
}

function runChip(label: string): void {
  keyboardActive = false;
  searchInput.value = label;
  updateClearBtn();
  client.searchImmediate(label);
}

function renderChips(): void {
  chipButtons.clear();
  chipsRow.replaceChildren(
    ...t().chips.map((chip) => {
      const btn = candyChip(chip.label, chip.tone, () => {
        if (normalizeQuery(chip.label) === state.normalizedQuery) resetHome();
        else runChip(chip.label);
      });
      btn.setAttribute('aria-pressed', 'false');
      chipButtons.set(chip.id, btn);
      return btn;
    }),
  );
}

function syncChips(): void {
  for (const chip of t().chips) {
    const on = Boolean(state.normalizedQuery) && normalizeQuery(chip.label) === state.normalizedQuery;
    chipButtons.get(chip.id)?.setAttribute('aria-pressed', String(on));
  }
}

/** Fill the three example windows with this locale's real sessions (`COPY[locale].demo`). */
function renderDemo(): void {
  const { demo, apiQuery, termNote } = t();
  const { top, next } = demo.api;
  const span = (className: string | undefined, text: string) => el('span', className, text);
  const kaori = (className: string | undefined, args: string, flags: string) =>
    el('div', className, span('p', '$'), ` kaori ${args} `, span('f', flags));
  termBody.replaceChildren(
    kaori(undefined, demo.cli.query, demo.cli.flags),
    ...demo.cli.rows.map((hit, i) =>
      el('div', 'row', span('d', `${i + 1}.`), span('k', hit.text), el('span', undefined, span('c', `[${hit.category}]`), ' ', span('m', hit.tags.join(' · ')))),
    ),
    kaori('gap', `"${demo.cli.oneQuery}"`, '-1'),
    el('div', undefined, span('k', demo.cli.one)),
    kaori('gap', apiQuery, '-1 | pbcopy'),
    el('div', 'd', span(undefined, termNote), ' → ', span('k', top.text)),
    el('div', 'gap', span('p', '$'), ' ', el('span', 'cursor')),
  );
  const x = (text: string) => span('x', text);
  const key = (name: string) => span('k', JSON.stringify(name));
  const str = (value: string, className = 's') => span(className, JSON.stringify(value));
  const indent = (n: number) => '\u00a0'.repeat(n);
  const query = `/v1/search?q=${apiQuery}&limit=2${demo.api.lang ? `&lang=${demo.api.lang}` : ''}`;
  jsonBody.replaceChildren(
    el('div', 'req', span('get', 'GET'), span(undefined, query), span('ok', '200 OK')),
    el('div', undefined, x('{'), ' ', key('mode'), x(':'), ' ', str('semantic'), x(',')),
    el('div', undefined, indent(2), key('results'), x(': [')),
    el('div', undefined, indent(4), x('{'), ' ', key('text'), x(':'), ' ', str(top.text, 's kao'), x(','), ' ', key('category'), x(':'), ' ', str(top.category), x(',')),
    el('div', undefined, indent(6), key('tags'), x(': ['), ...top.tags.flatMap((tag, i) => (i ? [x(','), ' ', str(tag)] : [str(tag)])), x('] },')),
    el('div', undefined, indent(4), x('{'), ' ', key('text'), x(':'), ' ', str(next.text, 's kao'), x(','), ' ', key('score'), x(':'), ' ', span('n', next.score.toFixed(3)), x(', … }')),
    el('div', undefined, x('] }')),
  );
  rayQuery.textContent = demo.ray.query;
  rayRows.replaceChildren(
    ...demo.ray.rows.map((hit, i) => el('div', i ? 'lrow' : 'lrow sel', span('kao', hit.text), span('tags', hit.tags.join(' · ')), span('acc', hit.category))),
  );
}

function renderAnywhere(): void {
  const c = t();
  const install = 'npm i -g @byungi/kaori';
  const curl = `curl -sG "${location.origin}/v1/search" --data-urlencode "q=${c.apiQuery}"`;
  const column = (id: ChannelId, shown: string, shell: boolean, onAct: (btn: HTMLButtonElement) => void, actIcon: 'copy' | 'link') => {
    const ch = c.channels[id];
    const live = RELEASED[id];
    const status = el('span', live ? 'badge-live' : 'badge-soon', live ? c.live : c.soon);
    const head = el('div', 'any-col-head', el('span', 'any-icon', icon(id, 17)), el('span', 'any-name', ch.name), el('span', 'any-status', status));
    const code = el('code');
    if (shell) code.append(el('span', 'shell', '$ '));
    code.append(shown);
    const btn = el('button', 'cmd-btn', icon(actIcon));
    btn.type = 'button';
    btn.disabled = !live;
    btn.setAttribute('aria-label', live ? ch.action : `${ch.action} · ${c.soon}`);
    btn.title = live ? ch.action : `${ch.action} · ${c.soon}`;
    btn.addEventListener('click', () => onAct(btn));
    const cmd = el('div', 'cmd', code, btn);
    cmd.dataset.soon = String(!live);
    const col = el('div', 'any-col', head, el('p', 'any-line', ch.line), cmd);
    if (!live) {
      const sourceLink = el('a', 'any-source', c.installFromSource);
      sourceLink.href = CHANNEL_DOCS[id];
      sourceLink.target = '_blank';
      sourceLink.rel = 'noopener noreferrer';
      col.append(sourceLink);
    }
    col.style.setProperty('--win-tone', `var(--${id === 'cli' ? 'mint' : id === 'api' ? 'sky' : 'coral'})`);
    return col;
  };
  const copyCmd = (text: string) => async (btn: HTMLButtonElement) => {
    if (!(await writeClipboard(text))) return showToast(c.copyFailed);
    btn.dataset.done = 'true';
    btn.replaceChildren(icon('check'));
    showToast(c.copiedToast);
    window.setTimeout(() => {
      delete btn.dataset.done;
      btn.replaceChildren(icon('copy'));
    }, 1500);
  };
  anyCols.replaceChildren(
    column('cli', install, true, copyCmd(install), 'copy'),
    column('api', `curl …/search?q=${c.apiQuery}`, true, copyCmd(curl), 'copy'),
    column('ray', c.rayChip, false, () => window.open(RAYCAST_STORE_URL, '_blank', 'noopener'), 'link'),
  );
}

function renderFooter(): void {
  footerData.textContent = health ? t().footerData(health.count, health.version) : '';
  footerData.hidden = !health;
}

function applyLocale(next: Locale, notifyClient: boolean): void {
  locale = next;
  storage.set(LANG_KEY, next);
  const c = t();
  document.documentElement.lang = next;
  document.title = c.title;
  document.querySelector('meta[name="description"]')?.setAttribute('content', c.description);
  brandResetBtn.setAttribute('aria-label', c.homeLabel);
  navLink.textContent = c.navLabel;
  heroTitleEl.textContent = c.headline;
  heroSubEl.textContent = c.sub;
  searchInput.placeholder = c.placeholder;
  searchInput.setAttribute('aria-label', c.searchLabel);
  searchSubmit.setAttribute('aria-label', c.searchSubmitLabel);
  clearBtn.setAttribute('aria-label', c.clearLabel);
  resultsSection.setAttribute('aria-label', c.resultsLabel);
  statusReset.textContent = c.resetLabel;
  const [a, k1, b, k2] = c.hint;
  hintEl.replaceChildren(a, el('kbd', undefined, k1), b, el('kbd', undefined, k2));
  anyTitleEl.textContent = c.anyTitle;
  anySubEl.textContent = c.anySub;
  renderDemo();
  rayPaste.textContent = c.rayPaste;
  rayCopy.textContent = c.rayCopy;
  footerStatus.textContent = c.footerStatus;
  langSelect.value = next;
  renderChips();
  syncChips();
  renderAnywhere();
  renderFooter();
  // Relabel the cards in place (same ids, so no entrance animation).
  state.items.forEach((item, i) => {
    const parts = cards[i];
    if (parts) fillCard(parts, item);
  });
  if (!emptyCard.hidden) renderEmpty();
  renderStatus();
  if (notifyClient) client.setLang(next);
}

/* ---- Keyboard ---- */

const visibleCards = () => cards.filter((c) => !c.btn.hidden).map((c) => c.btn);

function syncKeyboard(scroll: boolean): void {
  visibleCards().forEach((btn, i) => {
    const on = keyboardActive && i === selectedIndex;
    btn.classList.toggle('is-kbd', on);
    if (on) btn.setAttribute('aria-current', 'true');
    else btn.removeAttribute('aria-current');
  });
  if (scroll && keyboardActive) visibleCards()[selectedIndex]?.scrollIntoView({ block: 'nearest' });
}

function gridCols(): number {
  const list = visibleCards();
  const top = list[0]?.getBoundingClientRect().top;
  if (top === undefined) return 1;
  const idx = list.findIndex((b, i) => i > 0 && Math.abs(b.getBoundingClientRect().top - top) > 8);
  return idx === -1 ? list.length : idx;
}

function focusSearch(select: boolean): void {
  searchForm.scrollIntoView({ block: 'center' });
  searchInput.focus({ preventScroll: true });
  if (select) searchInput.select();
}

function moveIndex(from: number, key: string, count: number, cols: number): number | 'up' {
  if (key === 'ArrowRight') return Math.min(count - 1, from + 1);
  if (key === 'ArrowLeft') return Math.max(0, from - 1);
  if (key === 'ArrowDown') return from + cols < count ? from + cols : from;
  return from < cols ? 'up' : from - cols;
}

/* ---- Wiring ---- */

function updateClearBtn(): void {
  clearBtn.hidden = searchInput.value.length === 0;
}

function resetHome(): void {
  keyboardActive = false;
  searchInput.value = '';
  updateClearBtn();
  client.resetToDefault();
}

const client = new KaoriSearchClient(applyState, locale);

// A mouse pick should not leave the keyboard focus ring on the picker.
let pickedByPointer = false;
langSelect.addEventListener('pointerdown', () => (pickedByPointer = true));
langSelect.addEventListener('keydown', () => (pickedByPointer = false));
langSelect.addEventListener('change', () => {
  if (isLocale(langSelect.value)) applyLocale(langSelect.value, true);
  if (pickedByPointer) langSelect.blur();
});

const cycleFace = () => {
  faceIndex = (faceIndex + 1) % FACES.length;
  searchSticker.textContent = FACES[faceIndex]!;
};
brandResetBtn.addEventListener('click', () => {
  cycleFace();
  resetHome();
});
searchSticker.addEventListener('click', () => {
  cycleFace();
  searchInput.focus({ preventScroll: true });
});
clearBtn.addEventListener('click', () => {
  resetHome();
  searchInput.focus({ preventScroll: true });
});
statusReset.addEventListener('click', () => resetHome());

searchForm.addEventListener('submit', (e) => {
  e.preventDefault();
  if (client.composing) return;
  keyboardActive = false;
  if (!searchInput.value.trim()) return resetHome();
  client.searchImmediate(searchInput.value);
});
searchInput.addEventListener('compositionstart', () => client.setComposing(true));
searchInput.addEventListener('compositionupdate', (e) => client.setComposing(true, e.data));
searchInput.addEventListener('compositionend', () => {
  keyboardActive = false;
  updateClearBtn();
  client.onCompositionEnd(searchInput.value);
});
searchInput.addEventListener('input', () => {
  keyboardActive = false;
  updateClearBtn();
  client.onInput(searchInput.value);
});

addEventListener('resize', () => {
  if (fitRaf !== null) cancelAnimationFrame(fitRaf);
  fitRaf = requestAnimationFrame(() => {
    fitRaf = null;
    fitGlyphs();
    markFirstRow();
  });
}, { passive: true });

addEventListener('pointerdown', () => {
  if (!keyboardActive) return;
  keyboardActive = false;
  syncKeyboard(false);
});

// A card focused with Tab owns the highlight; drop the virtual (search-box) selection.
cardsGrid.addEventListener('focusin', (e) => {
  if (!(e.target instanceof HTMLElement) || !e.target.classList.contains('kao-card') || !keyboardActive) return;
  keyboardActive = false;
  syncKeyboard(false);
});

document.addEventListener('keydown', (e) => {
  if (e.isComposing || client.composing || e.keyCode === 229) return;
  const mod = e.metaKey || e.ctrlKey;
  const editable = e.target instanceof HTMLElement && (/^(INPUT|TEXTAREA)$/.test(e.target.tagName) || e.target.isContentEditable);
  if ((mod && e.key.toLowerCase() === 'k') || (e.key === '/' && !mod && !e.altKey && !editable)) {
    e.preventDefault();
    focusSearch(true);
    return;
  }
  if (e.key === 'Escape') {
    if (searchInput.value) {
      e.preventDefault();
      resetHome();
    } else if (keyboardActive) {
      keyboardActive = false;
      syncKeyboard(false);
    }
    return;
  }
  if (e.target === langSelect) return; // arrows, Space and Enter pick a language natively
  const list = visibleCards();
  if (mod || e.altKey || e.shiftKey || list.length === 0) return;
  const active = document.activeElement;

  // Real focus on a card: arrows move focus itself; Enter/Space stay native button clicks.
  const focused = list.findIndex((b) => b === active);
  if (focused >= 0) {
    if (!e.key.startsWith('Arrow')) return;
    e.preventDefault();
    const next = moveIndex(focused, e.key, list.length, gridCols());
    if (next === 'up') focusSearch(false);
    else list[next]?.focus();
    return;
  }

  // Virtual selection while the search box keeps focus (command-palette style).
  if (keyboardActive && e.key === 'Enter' && (active === searchInput || active === document.body)) {
    e.preventDefault();
    void copyCard(selectedIndex);
    return;
  }
  if (!e.key.startsWith('Arrow')) return;
  const inSearch = active === searchInput;
  if (inSearch && !keyboardActive && e.key !== 'ArrowDown') return; // let the caret move
  e.preventDefault();
  if (!keyboardActive) {
    keyboardActive = true;
    selectedIndex = 0;
  } else {
    const next = moveIndex(selectedIndex, e.key, list.length, gridCols());
    if (next === 'up') {
      keyboardActive = false;
      focusSearch(false);
    } else selectedIndex = next;
  }
  syncKeyboard(true);
});

async function loadHealth(): Promise<void> {
  try {
    const res = await fetch('/v1/health');
    if (!res.ok) return;
    const data = (await res.json()) as { count?: unknown; bundle_version?: unknown };
    if (typeof data.count === 'number' && typeof data.bundle_version === 'string') {
      health = { count: data.count, version: data.bundle_version };
      renderFooter();
    }
  } catch {
    // The footer line is optional.
  }
}

applyLocale(locale, false);
updateClearBtn();
settled = { text: t().statusIdle, reset: false, fallback: false };
statusEl.textContent = settled.text;
// First paint: 12 skeleton frames under the shimmer until the default picks arrive.
for (const card of cards) card.btn.hidden = false;
cardsGrid.dataset.pending = 'true';
void client.boot();
void loadHealth();
