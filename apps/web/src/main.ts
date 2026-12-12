import type { DisplayItem } from '@kaori/contract/client';
import { estimateDisplayCells, normalizeQuery, scrubTelemetryQuery } from '@kaori/contract/text';
import { SEARCH, languages, localePath, type Locale } from './i18n.js';
import {
  DEFAULT_LIMIT,
  KaoriSearchClient,
  sendCopyTelemetry,
  type SearchViewState,
} from './search-client.js';

/** Show the searching overlay only once a request has been on the wire this long; it fades out (CSS) instead of being held. */
const PENDING_DELAY_MS = 140;
const STAGGER_MS = 28;
const RISE_MS = 340;
const FACES = ['(=´ω`*=)♥', '(ﾉ´ з `)ノ♡', '(✿◠‿◠)', '✧(´∀`*)✧', '|•ω•`)っ'] as const;

/** Category → card tone: the shadow and label dot say the mood family at a glance. */
const CATEGORY_TONE: Record<string, string> = {
  happy: 'y', playful: 'y', grateful: 'm', begging: 'm', love: 'p', shy: 's', blank: 's', surprised: 'o',
  work: 'o', resolute: 'o', ironic: 'c', angry: 'c', frustrated: 'c', tired: 'l', sad: 'l', conflicted: 'l',
};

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

const brandResetBtn = byId<HTMLAnchorElement>('brand-reset');
const langSelect = byId<HTMLSelectElement>('lang-select');
const searchForm = byId<HTMLFormElement>('search-form');
const searchSticker = byId<HTMLButtonElement>('search-sticker');
const searchInput = byId<HTMLInputElement>('search-input');
const clearBtn = byId<HTMLButtonElement>('clear-btn');
const searchSubmit = byId<HTMLButtonElement>('search-submit');
const statusEl = byId<HTMLParagraphElement>('status');
const statusReset = byId<HTMLButtonElement>('status-reset');
const hintEl = byId<HTMLParagraphElement>('kbd-hint');
const cardsGrid = byId<HTMLDivElement>('cards-grid');
const emptyCard = byId<HTMLDivElement>('empty-card');
const emptyTitle = byId<HTMLParagraphElement>('empty-title');
const emptyHint = byId<HTMLParagraphElement>('empty-hint');
const emptyActions = byId<HTMLDivElement>('empty-actions');
const footerData = byId<HTMLSpanElement>('footer-data');
const srLive = byId<HTMLParagraphElement>('sr-live');
const toastEl = byId<HTMLDivElement>('toast');

const locale = document.documentElement.lang as Locale;
const messages = SEARCH[locale];
const chips = Array.from(document.querySelectorAll<HTMLButtonElement>('.chips-row button'));
const copyIcon = byId<HTMLTemplateElement>('copy-icon');
const copyCommand = byId<HTMLButtonElement>('copy-command');
let faceIndex = 0;
let state: SearchViewState = { query: '', normalizedQuery: '', mode: 'default', items: [], isPending: true, inFlight: false, offline: false };
let shownIds = '';
let selectedIndex = 0;
let keyboardActive = false;
let pendingTimer: number | null = null;
let showPending = false;
/** Last finished status line, restored while the user types again so no stale "searching" line lingers. */
let settled = { text: messages.statusIdle, reset: false, fallback: false };
let animTimer: number | null = null;
let toastTimer: number | null = null;
let fitRaf: number | null = null;
const copiedTimers = new WeakMap<HTMLElement, number>();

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
  const hint = el('span', 'copy-hint', copyIcon.content.cloneNode(true), hintText);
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
cardsGrid.prepend(...cards.map((card) => card.btn));

function classifyLen(text: string): 'normal' | 'medium' | 'long' | 'xlong' {
  const cells = estimateDisplayCells(text);
  return cells <= 9 ? 'normal' : cells <= 13 ? 'medium' : cells <= 17 ? 'long' : 'xlong';
}

function cardTags(item: DisplayItem): string {
  const q = state.normalizedQuery;
  return item.tags.filter((tag) => normalizeQuery(tag) !== q).slice(0, 2).join(' · ');
}

function fillCard(parts: CardParts, item: DisplayItem): void {
  const tone = CATEGORY_TONE[item.category] ?? 'o';
  for (const cls of [...parts.btn.classList]) if (cls.startsWith('tone-')) parts.btn.classList.remove(cls);
  parts.btn.classList.add(`tone-${tone}`);
  parts.glyph.textContent = item.text;
  parts.glyph.dataset.len = classifyLen(item.text);
  parts.cat.textContent = messages.categories[item.category] ?? item.category;
  const tags = cardTags(item);
  parts.tags.textContent = tags;
  parts.tip.textContent = item.caption;
  parts.tip.hidden = !item.caption;
  if (item.caption) parts.btn.setAttribute('aria-describedby', parts.tip.id);
  else parts.btn.removeAttribute('aria-describedby');
  parts.btn.setAttribute('aria-label', `${item.text} ${messages.copyLabel} · ${parts.cat.textContent}${tags ? `, ${tags}` : ''}`);
  parts.pill.textContent = messages.copiedBadge;
  parts.hintText.textContent = messages.copyHint;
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
    if (avail > 0 && glyph.scrollWidth > avail) glyph.style.transform = `scale(${(avail / glyph.scrollWidth).toFixed(3)})`;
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
  const offline = state.offline;
  const fallback = !offline && state.mode === 'lexical-fallback';
  emptyTitle.textContent = offline ? messages.emptyOffline : messages.emptyTitle(state.query.trim());
  emptyHint.textContent = offline ? messages.offlineHint : fallback ? messages.fallbackHint : messages.emptyHint;
  const retry = () => (state.query.trim() ? client.searchImmediate(state.query) : client.resetToDefault());
  emptyActions.replaceChildren(
    ...(offline ? [] : chips.slice(0, 2).map((chip) => candyChip(chip.textContent, () => runChip(chip.textContent), chip.className))),
    ...(fallback ? [candyChip(messages.retryLabel, retry)] : []),
    candyChip(offline ? messages.retryLabel : messages.resetLabel, offline ? retry : resetHome),
  );
}

/* ---- Status line, pending overlay, search button ---- */

function setPendingVisual(on: boolean): void {
  showPending = on;
  cardsGrid.dataset.pending = String(on);
  searchSubmit.dataset.pending = String(on);
}

function renderStatus(): void {
  const q = state.query.trim();
  const fallback = !state.offline && !showPending && !state.isPending && Boolean(state.normalizedQuery) && state.mode === 'lexical-fallback';
  if (state.offline) {
    statusReset.hidden = true;
    statusEl.dataset.fallback = 'false';
    statusEl.title = '';
    statusEl.textContent = state.items.length ? messages.statusOffline : messages.emptyOffline;
    return;
  }
  if (showPending && q) {
    statusReset.hidden = true;
    statusEl.dataset.fallback = 'false';
    statusEl.title = '';
    const dots = el('span', 'status-dots', el('i', undefined, '.'), el('i', undefined, '.'), el('i', undefined, '.'));
    dots.setAttribute('aria-hidden', 'true');
    statusEl.replaceChildren(el('span', 'status-face kao', '( ˘ω˘ )'), messages.statusSearching(q), dots);
    return;
  }
  if (state.isPending) {
    // Typing again, or a fast reply is on its way: show the last finished line instead of flashing.
    if (settled.text) {
      statusEl.textContent = settled.text;
      statusEl.dataset.fallback = String(settled.fallback);
      statusEl.title = settled.fallback ? messages.fallbackHint : '';
      statusReset.hidden = !settled.reset;
    }
    return;
  }
  const text = state.normalizedQuery
    ? state.items.length
      ? fallback
        ? messages.statusFallbackDone(q, state.items.length)
        : messages.statusDone(q, state.items.length)
      : fallback
        ? messages.statusFallbackNone(q)
        : messages.statusNone(q)
    : messages.statusIdle;
  settled = { text, reset: Boolean(state.normalizedQuery) && state.items.length > 0, fallback };
  statusEl.textContent = settled.text;
  statusEl.dataset.fallback = String(fallback);
  statusEl.title = fallback ? messages.fallbackHint : '';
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
  for (const chip of chips) {
    chip.setAttribute('aria-pressed', String(normalizeQuery(chip.textContent) === state.normalizedQuery));
  }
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
    announce(messages.srCopied(item.text));
    sendCopyTelemetry({ query: state.query, id: item.id, rank: index + 1, mode: state.mode });
  } else {
    showToast(messages.copyFailed);
  }
}

/* ---- Chips and API example ---- */

function candyChip(label: string, onClick: () => void, className = 'candy-chip tone-plain'): HTMLButtonElement {
  const btn = el('button', className, el('span', 'candy-face', label));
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

for (const chip of chips) {
  chip.addEventListener('click', () => {
    if (chip.getAttribute('aria-pressed') === 'true') resetHome();
    else runChip(chip.textContent);
  });
}

copyCommand.addEventListener('click', async () => {
  const curl = `curl -sG "${location.origin}/v1/search" --data-urlencode "q=${copyCommand.dataset.query}"`;
  if (!(await writeClipboard(curl))) return showToast(messages.copyFailed);
  markCopied(copyCommand);
  showToast(messages.copiedToast);
});

/* ---- Keyboard ---- */

const visibleCards = () => cards.filter((card) => !card.btn.hidden).map((card) => card.btn);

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

// Carry a non-sensitive search across language navigation without putting it in the URL.
const transferKey = 'kaori:locale-query';
langSelect.addEventListener('change', () => {
  const next = languages.find(({ code }) => code === langSelect.value);
  if (!next) return;
  try {
    if (scrubTelemetryQuery(searchInput.value)) sessionStorage.setItem(transferKey, searchInput.value);
  } catch {
    // Navigation still works when storage is blocked.
  }
  langSelect.value = locale;
  location.assign(localePath(next.code));
});
langSelect.disabled = false;

const cycleFace = () => {
  faceIndex = (faceIndex + 1) % FACES.length;
  searchSticker.textContent = FACES[faceIndex]!;
};
brandResetBtn.addEventListener('click', (event) => {
  if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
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
      footerData.textContent = messages.footerData(data.count, data.bundle_version);
      footerData.hidden = false;
    }
  } catch {
    // The footer line is optional.
  }
}

try {
  const query = sessionStorage.getItem(transferKey);
  sessionStorage.removeItem(transferKey);
  if (query && scrubTelemetryQuery(query)) searchInput.value = query;
} catch {
  // Storage is optional.
}
updateClearBtn();
// First paint: 12 skeleton frames under the shimmer until the default picks arrive.
for (const card of cards) card.btn.hidden = false;
client.searchImmediate(searchInput.value);
cardsGrid.dataset.pending = 'true';
void loadHealth();
