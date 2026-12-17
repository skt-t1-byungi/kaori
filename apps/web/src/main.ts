import type { DisplayItem } from '@kaori/contract/client';
import { estimateDisplayCells, normalizeQuery, scrubTelemetryQuery } from '@kaori/contract/text';
import { SEARCH, languages, localePath, type Locale } from './i18n.js';
import {
  KaoriSearchClient,
  PREVIEW_COUNT,
  RESULT_LIMIT,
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
const resultLang = byId<HTMLSelectElement>('result-lang');
const captions = byId<HTMLButtonElement>('show-captions');
const searchForm = byId<HTMLFormElement>('search-form');
const searchSticker = byId<HTMLButtonElement>('search-sticker');
const searchInput = byId<HTMLInputElement>('search-input');
const clearBtn = byId<HTMLButtonElement>('clear-btn');
const searchSubmit = byId<HTMLButtonElement>('search-submit');
const statusEl = byId<HTMLParagraphElement>('status');
const statusReset = byId<HTMLButtonElement>('status-reset');
const hintEl = byId<HTMLParagraphElement>('kbd-hint');
const cardsGrid = byId<HTMLDivElement>('cards-grid');
const moreBtn = byId<HTMLButtonElement>('show-more');
const moreLabel = moreBtn.querySelector<HTMLSpanElement>('.candy-face')!;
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
let faceIndex = 0;
let state: SearchViewState = { query: '', normalizedQuery: '', mode: 'default', items: [], isPending: true, inFlight: false, offline: false };
// Search input may change while the previous results are still on screen.
let displayed = state;
let shownIds = '';
let expanded = false;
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

/* ---- Card pool: stationary frames whose contents are swapped in place; those past the preview wait for “show more” ---- */

interface CardParts {
  btn: HTMLButtonElement;
  badge: HTMLSpanElement;
  glyph: HTMLSpanElement;
  cat: HTMLSpanElement;
  tags: HTMLSpanElement;
  tip: HTMLSpanElement;
  pill: HTMLSpanElement;
  hintText: HTMLSpanElement;
}

const cards: CardParts[] = Array.from({ length: RESULT_LIMIT }, (_, i) => {
  const badge = el('span', 'kao-new', messages.newMeme);
  badge.hidden = true;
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
  wrap.style.setProperty('--i', String(i % PREVIEW_COUNT));
  meta.style.setProperty('--i', String(i % PREVIEW_COUNT));
  const btn = el('button', 'kao-card', el('span', 'kao-surface', confetti, pill, tip, hint, badge, wrap, rule, meta, skel, shim));
  btn.type = 'button';
  btn.disabled = true;
  btn.hidden = i >= PREVIEW_COUNT;
  btn.classList.toggle('extra', btn.hidden);
  tip.hidden = true;
  btn.style.setProperty('--tilt', i % 2 ? '0.6deg' : '-0.6deg');
  // A response can replace this button's contents between press and release.
  let pressed: SearchViewState | undefined;
  btn.addEventListener('pointerdown', () => { pressed = displayed; });
  btn.addEventListener('pointercancel', () => { pressed = undefined; });
  btn.addEventListener('keydown', (event) => {
    if (event.key === ' ' && !event.repeat) pressed = displayed;
    if (event.key === 'Enter') pressed = undefined;
  });
  btn.addEventListener('blur', () => { pressed = undefined; });
  btn.addEventListener('click', () => {
    void copyCard(i, pressed);
    pressed = undefined;
  });
  return { btn, badge, glyph, cat, tags, tip, pill, hintText };
});
cardsGrid.prepend(...cards.map((card) => card.btn));

function classifyLen(text: string): 'normal' | 'medium' | 'long' | 'xlong' {
  const cells = estimateDisplayCells(text);
  return cells <= 9 ? 'normal' : cells <= 13 ? 'medium' : cells <= 17 ? 'long' : 'xlong';
}

function cardTags(item: DisplayItem): string {
  const q = displayed.normalizedQuery;
  const tags = item.tags.filter(tag => tag !== item.meme && normalizeQuery(tag) !== q);
  const distinct = tags.filter(tag => tag !== item.category_label);
  return (distinct.length ? distinct : tags).slice(0, item.meme ? 1 : 2).join(' · ');
}

function fillCard(parts: CardParts, item: DisplayItem): void {
  const tone = item.meme ? 'p' : CATEGORY_TONE[item.category] ?? 'o';
  for (const cls of [...parts.btn.classList]) if (cls.startsWith('tone-')) parts.btn.classList.remove(cls);
  parts.btn.classList.add(`tone-${tone}`);
  parts.glyph.textContent = item.text;
  parts.glyph.dataset.len = classifyLen(item.text);
  parts.btn.classList.toggle('featured', !!item.meme);
  parts.badge.hidden = !item.meme;
  parts.cat.textContent = item.meme ?? item.category_label ?? messages.categories[item.category] ?? item.category;
  parts.cat.lang = parts.tags.lang = parts.tip.lang = displayed.displayLang ?? locale;
  const tags = cardTags(item);
  parts.tags.textContent = tags;
  parts.tip.textContent = item.caption;
  parts.tip.hidden = !item.caption;
  if (item.caption) parts.btn.setAttribute('aria-describedby', parts.tip.id);
  else parts.btn.removeAttribute('aria-describedby');
  const name = item.meme ? `${messages.newMeme} ${item.meme}` : parts.cat.textContent;
  parts.btn.setAttribute('aria-label', `${item.text} ${messages.copyLabel} · ${name}${tags ? `, ${tags}` : ''}`);
  parts.pill.textContent = messages.copiedBadge;
  parts.hintText.textContent = messages.copyHint;
  parts.btn.disabled = false;
  parts.btn.hidden = false;
}

/** On small screens let a pair of cards take one row each if a glyph would shrink below 12px. */
function fitGlyphs(): void {
  const active = cards.filter(({ btn }) => !btn.hidden && !btn.disabled);
  if (!active.length) return;
  for (const { btn, glyph } of active) {
    btn.classList.remove('wide');
    glyph.style.transform = '';
  }
  const wrap = active[0]!.glyph.parentElement!;
  const cs = getComputedStyle(wrap);
  const padding = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
  const available = wrap.clientWidth - padding;
  const widths = active.map(({ glyph }) => glyph.scrollWidth);
  if (matchMedia('(max-width: 640px)').matches) {
    const needsRoom = active.map(({ glyph }, i) =>
      parseFloat(getComputedStyle(glyph).fontSize) * available < 12 * widths[i]!);
    active.forEach(({ btn }, i) => {
      if (needsRoom[i] || needsRoom[i ^ 1]) btn.classList.add('wide');
    });
  }
  const firstTop = active[0]!.btn.offsetTop;
  active.forEach(({ btn, glyph }, i) => {
    const width = glyph.parentElement!.clientWidth - padding;
    if (width > 0 && widths[i]! > width) glyph.style.transform = 'scale(' + width / widths[i]! + ')';
    btn.classList.toggle('row-first', btn.offsetTop === firstTop);
  });
}

function playEnter(): void {
  if (animTimer !== null) clearTimeout(animTimer);
  delete cardsGrid.dataset.anim;
  void cardsGrid.offsetWidth; // restart the CSS animation on the same nodes
  cardsGrid.dataset.anim = 'enter';
  animTimer = window.setTimeout(() => {
    delete cardsGrid.dataset.anim;
    animTimer = null;
  }, RISE_MS + STAGGER_MS * PREVIEW_COUNT + 60);
}

function fillCards(): void {
  const { items } = displayed;
  const count = expanded ? RESULT_LIMIT : PREVIEW_COUNT;
  cards.forEach((parts, i) => {
    const item = i < count ? items[i] : undefined;
    if (item) fillCard(parts, item);
    else parts.btn.hidden = true;
  });
  moreBtn.hidden = items.length <= count;
  moreLabel.textContent = messages.showMore(items.length - count);
  fitGlyphs();
}

function renderCards(): void {
  if (state.isPending || (state.offline && shownIds)) return;
  displayed = state;
  if (state.items.length === 0) {
    for (const { btn } of cards) {
      btn.hidden = true;
      clearCopied(btn);
    }
    shownIds = '';
    moreBtn.hidden = true;
    renderEmpty();
    emptyCard.hidden = false;
    hintEl.hidden = true;
    return;
  }
  emptyCard.hidden = true;
  hintEl.hidden = false;
  const ids = state.items.map((it) => it.id).join(',');
  const changed = ids !== shownIds;
  if (changed) {
    expanded = false;
    for (const { btn } of cards) clearCopied(btn);
  }
  fillCards();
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
  cardsGrid.dataset.pending = String(on || (state.isPending && !shownIds));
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
  cardsGrid.setAttribute('aria-busy', String(state.isPending));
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
  if (!state.isPending) {
    resultLang.hidden = !state.normalizedQuery;
    const detected = resultLang.value === 'auto' && languages.find(l => l.code === state.displayLang);
    resultLang.options[0]!.text = detected ? `${messages.auto} · ${detected.label}` : messages.auto;
  }
  syncPending();
  for (const chip of chips) {
    chip.setAttribute('aria-pressed', String(normalizeQuery(chip.textContent) === state.normalizedQuery));
  }
  renderCards();
  renderStatus();
}

/* ---- Copy ---- */

function clearCopied(host: HTMLElement): void {
  const timer = copiedTimers.get(host);
  if (timer === undefined) return;
  clearTimeout(timer);
  host.classList.remove('is-copied');
  copiedTimers.delete(host);
}

function markCopied(host: HTMLElement): void {
  clearCopied(host);
  host.classList.add('is-copied');
  copiedTimers.set(host, window.setTimeout(() => clearCopied(host), 1500));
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

async function copyCard(index: number, origin = displayed): Promise<void> {
  const item = origin.items[index];
  const parts = cards[index];
  if (!item || !parts) return;
  selectedIndex = index;
  if (await writeClipboard(item.text)) {
    if (displayed.items[index]?.id === item.id) markCopied(parts.btn);
    else showToast(messages.srCopied(item.text));
    announce(messages.srCopied(item.text));
    sendCopyTelemetry({ query: origin.query, id: item.id, rank: index + 1, mode: origin.mode });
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
  clearSelection();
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

for (const button of document.querySelectorAll<HTMLButtonElement>('.cmd-btn[data-path], .cmd-btn[data-command]')) {
  button.addEventListener('click', async () => {
    const command = button.dataset.command ?? `curl -s "${new URL(button.dataset.path!, location.origin)}"`;
    if (!(await writeClipboard(command))) {
      clearCopied(button);
      return showToast(messages.copyFailed);
    }
    markCopied(button);
    showToast(messages.copiedToast);
  });
}

/* ---- Keyboard ---- */

const visibleCards = () => cards.filter((card) => !card.btn.hidden && !card.btn.disabled).map((card) => card.btn);

function clearSelection(): void {
  if (!keyboardActive) return;
  keyboardActive = false;
  syncKeyboard(false);
}

function syncKeyboard(scroll: boolean): void {
  visibleCards().forEach((btn, i) => {
    const on = keyboardActive && i === selectedIndex;
    btn.classList.toggle('is-kbd', on);
    if (on) btn.setAttribute('aria-current', 'true');
    else btn.removeAttribute('aria-current');
  });
  if (scroll && keyboardActive) visibleCards()[selectedIndex]?.scrollIntoView({ block: 'nearest' });
}

function focusSearch(select: boolean): void {
  searchForm.scrollIntoView({ block: 'center' });
  searchInput.focus({ preventScroll: true });
  if (select) searchInput.select();
}

function moveIndex(from: number, key: string, list: HTMLButtonElement[]): number | 'up' {
  if (key === 'ArrowRight') return Math.min(list.length - 1, from + 1);
  if (key === 'ArrowLeft') return Math.max(0, from - 1);
  const step = key === 'ArrowDown' ? 1 : -1;
  const current = list[from]!;
  let next = from + step;
  while (list[next]?.offsetTop === current.offsetTop) next += step;
  if (!list[next]) return step < 0 ? 'up' : from;
  const row = list[next]!.offsetTop;
  while (list[next + step]?.offsetTop === row &&
    Math.abs(list[next + step]!.offsetLeft - current.offsetLeft) < Math.abs(list[next]!.offsetLeft - current.offsetLeft)) {
    next += step;
  }
  return next;
}

/* ---- Wiring ---- */

function updateClearBtn(): void {
  clearBtn.hidden = searchInput.value.length === 0;
}

function resetHome(): void {
  clearSelection();
  searchInput.value = '';
  updateClearBtn();
  client.resetToDefault();
}

const client = new KaoriSearchClient(applyState, locale);
moreBtn.addEventListener('click', () => {
  expanded = true;
  fillCards();
  // The button is gone now, so continue from the first face it revealed.
  cards[PREVIEW_COUNT]!.btn.focus({ preventScroll: true });
});
resultLang.addEventListener('change', () => client.setLang(resultLang.value));
captions.addEventListener('click', () => {
  captions.setAttribute('aria-pressed', String(cardsGrid.classList.toggle('with-captions')));
});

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
  clearSelection();
  if (!searchInput.value.trim()) return resetHome();
  client.searchImmediate(searchInput.value);
});
searchInput.addEventListener('compositionstart', () => client.setComposing(true));
searchInput.addEventListener('compositionupdate', (e) => client.setComposing(true, e.data));
searchInput.addEventListener('compositionend', () => {
  clearSelection();
  updateClearBtn();
  client.onCompositionEnd(searchInput.value);
});
searchInput.addEventListener('input', () => {
  clearSelection();
  updateClearBtn();
  client.onInput(searchInput.value);
});

addEventListener('resize', () => {
  if (fitRaf !== null) cancelAnimationFrame(fitRaf);
  fitRaf = requestAnimationFrame(() => {
    fitRaf = null;
    fitGlyphs();
  });
}, { passive: true });

addEventListener('pointerdown', clearSelection);

// A card focused with Tab owns the highlight; drop the virtual (search-box) selection.
cardsGrid.addEventListener('focusin', (e) => {
  if (!(e.target instanceof HTMLElement) || !e.target.classList.contains('kao-card') || !keyboardActive) return;
  clearSelection();
});

document.addEventListener('keydown', (e) => {
  if (e.isComposing || client.composing || e.keyCode === 229) return;
  if (e.target instanceof HTMLSelectElement) return;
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
  const list = visibleCards();
  if (mod || e.altKey || e.shiftKey || list.length === 0) return;
  const active = document.activeElement;

  // Real focus on a card: arrows move focus itself; Enter/Space stay native button clicks.
  const focused = list.findIndex((b) => b === active);
  if (focused >= 0) {
    if (!e.key.startsWith('Arrow')) return;
    e.preventDefault();
    const next = moveIndex(focused, e.key, list);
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
    const next = moveIndex(selectedIndex, e.key, list);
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
client.searchImmediate(searchInput.value);
void loadHealth();
