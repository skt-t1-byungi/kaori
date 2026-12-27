import { byId, moveIndex } from './dom.js';
import { browsePath, groups, groupOf, readBrowse, toggleFilter, type BrowseRoute, type Filter } from './browse.js';
import { setupBrowsePanel } from './browse-panel.js';
import type { DisplayItem } from '@kaori/contract/client';
import { estimateDisplayCells, normalizeQuery, scrubTelemetryQuery } from '@kaori/contract/text';
import { BROWSE, SEARCH, languages, localePath, type Locale } from './i18n.js';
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
  celebration: 'y', encouragement: 'm', comfort: 'p', greeting: 's', apology: 'l', fear: 'l', proud: 'o', embarrassed: 'c',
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
const defaultPlaceholder = searchInput.placeholder;
const searchLabel = searchInput.getAttribute('aria-label')!;
const clearBtn = byId<HTMLButtonElement>('clear-btn');
const searchSubmit = byId<HTMLButtonElement>('search-submit');
const browseOpen = byId<HTMLButtonElement>('browse-open');
const activeFilters = byId('active-filters');
const clearFilters = byId<HTMLButtonElement>('clear-filters');
const pages = byId('browse-pages');
const prevPage = byId<HTMLButtonElement>('browse-prev');
const nextPage = byId<HTMLButtonElement>('browse-next');
const pageNumber = byId('page-number');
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
const browse = BROWSE[locale];
const labels = { ...groups.category[locale], ...groups.topic[locale], ...groups.style[locale] };
const numbers = new Intl.NumberFormat(locale);
const chips = Array.from(document.querySelectorAll<HTMLButtonElement>('.mood-chip'));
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
  btn.id = `card-${i}`;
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
  if (state.isPending || (state.offline && state.items.length && shownIds)) return;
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
  const retry = () => client.searchImmediate(state.query);
  if (state.route) {
    const last = state.route.filters.at(-1);
    emptyTitle.textContent = offline ? messages.emptyOffline : browse.empty;
    emptyHint.textContent = offline ? messages.offlineHint : fallback ? messages.fallbackHint : browse.hint;
    emptyActions.replaceChildren(
      ...(offline || fallback ? [candyChip(messages.retryLabel, retry)] : []),
      ...(last ? [candyChip(browse.remove(labels[last]), () => removeFilter(last), 'candy-chip tone-mint')] : []),
      ...(state.query ? [candyChip(clearBtn.getAttribute('aria-label')!, clearSearch)] : []),
      candyChip(messages.resetLabel, resetHome),
    );
    return;
  }
  emptyTitle.textContent = offline ? messages.emptyOffline : messages.emptyTitle(state.query.trim());
  emptyHint.textContent = offline ? messages.offlineHint : fallback ? messages.fallbackHint : messages.emptyHint;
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
  if (showPending && (q || state.route)) {
    statusReset.hidden = true;
    statusEl.dataset.fallback = 'false';
    statusEl.title = '';
    const dots = el('span', 'status-dots', el('i', undefined, '.'), el('i', undefined, '.'), el('i', undefined, '.'));
    dots.setAttribute('aria-hidden', 'true');
    if (q) statusEl.replaceChildren(el('span', 'status-face kao', '( ˘ω˘ )'), messages.statusSearching(q), dots);
    else statusEl.textContent = browse.loading;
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
  const total = state.browse?.total ?? state.items.length;
  const text = state.normalizedQuery
    ? state.items.length
      ? fallback
        ? messages.statusFallbackDone(q, total)
        : state.browse ? browse.ranked(q, numbers.format(total)) : messages.statusDone(q, total)
      : fallback
        ? messages.statusFallbackNone(q)
        : messages.statusNone(q)
    : state.browse ? browse.count(numbers.format(total)) : messages.statusIdle;
  settled = {
    text: pages.hidden ? text : `${text} · ${pageNumber.textContent}`,
    reset: Boolean(state.normalizedQuery) && state.items.length > 0,
    fallback,
  };
  statusEl.textContent = settled.text;
  statusEl.dataset.fallback = String(fallback);
  statusEl.title = fallback ? messages.fallbackHint : '';
  statusReset.hidden = !settled.reset;
}

function syncPending(): void {
  cardsGrid.setAttribute('aria-busy', String(state.isPending));
  if (state.isPending && state.inFlight && (state.normalizedQuery || state.route) && !state.offline) {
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
  const previous = state.route;
  state = next;
  if (previous !== state.route) updateBrowse();
  cardsGrid.inert = state.isPending && Boolean(state.route || displayed.browse);
  moreBtn.disabled = cardsGrid.inert;
  prevPage.disabled = state.isPending || !state.browse?.prev;
  nextPage.disabled = state.isPending || !state.browse?.next;
  if (!state.isPending) {
    cardsGrid.classList.toggle('is-browse', !!state.route);
    pages.hidden = !state.browse?.prev && !state.browse?.next;
    if (state.browse) {
      const { page, total, page_size } = state.browse;
      pageNumber.textContent = `${page} / ${Math.ceil(total / page_size)}`;
    }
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
  if (!state.isPending) restoreView();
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
    sendCopyTelemetry(origin.browse
      ? { surface: 'browse', id: item.id, mode: origin.mode, page: origin.browse.page, position: index + 1 }
      : { query: origin.query, id: item.id, rank: index + 1, mode: origin.mode });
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

const visibleCards = () => cardsGrid.inert ? [] : cards.filter((card) => !card.btn.hidden && !card.btn.disabled).map((card) => card.btn);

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

/* ---- Browse and history ---- */

const client = new KaoriSearchClient(applyState, locale);
const panel = setupBrowsePanel(locale, route => navigate(route));
const currentRoute = () => browseOpen.hidden ? undefined : readBrowse(location.search);
const footerLanguages = document.querySelectorAll<HTMLAnchorElement>('.footer-meta a[hreflang]');

function updateBrowse(): void {
  const route = state.route;
  const path = browsePath(location.pathname, route);
  if (path !== location.pathname + location.search) history.replaceState(history.state, '', path);
  for (const link of footerLanguages) link.href = browsePath(localePath(link.hreflang as Locale), route);
  for (const chip of chips) chip.hidden = !!route;
  searchInput.placeholder = route?.filters.length ? browse.within : defaultPlaceholder;
  searchInput.setAttribute('aria-label', route?.filters.length ? browse.within : searchLabel);
  activeFilters.hidden = !route;
  clearFilters.hidden = !route || route.filters.length < 2;
  if (!route) return;
  const tones = { category: 'yellow', topic: 'mint', style: 'lilac' };
  const picks = route.filters.length ? route.filters : [undefined];
  activeFilters.replaceChildren(...picks.map(key => {
    const label = key ? labels[key] : browse.all;
    const tone = key ? tones[groupOf(key)] : 'sky';
    const button = candyChip(`${label} ×`, () => removeFilter(key), `candy-chip tone-${tone}`);
    button.setAttribute('aria-label', browse.remove(label));
    button.id = `remove-${key ?? 'all'}`;
    return button;
  }));
}

function removeFilter(key?: Filter): void {
  const filters = key && state.route ? toggleFilter(state.route.filters, key) : [];
  navigate(filters.length ? { filters, page: 1 } : undefined);
  browseOpen.focus({ preventScroll: true });
}

// The browser's session history gets an opaque visit number. Never store flagged input.
function snapshot() {
  return {
    query: scrubTelemetryQuery(searchInput.value) ? searchInput.value : '',
    lang: resultLang.value,
    scroll: scrollY,
    focus: document.activeElement?.id,
    selection: keyboardActive ? selectedIndex : undefined,
    expanded,
  };
}
type Snapshot = ReturnType<typeof snapshot>;
const visits = new Map<number, Snapshot>();
let visitId = Date.now();
let currentVisit: number = history.state?.visit ?? visitId;
let restore: Snapshot | 'page' | undefined;
history.replaceState({ visit: currentVisit }, '');
history.scrollRestoration = 'manual';

function navigate(route?: BrowseRoute, cursor?: string, clear = false): void {
  const path = browsePath(location.pathname, route);
  if (path !== location.pathname + location.search) {
    visits.set(currentVisit, snapshot());
    currentVisit = ++visitId;
    history.pushState({ visit: currentVisit }, '', path);
  }
  clearSelection();
  if (clear) {
    searchInput.value = '';
    updateClearBtn();
  }
  restore = cursor ? 'page' : undefined;
  client.navigate(route, searchInput.value, cursor);
}

function restoreView(): void {
  const pending = restore;
  restore = undefined;
  if (state.restarted) showToast(browse.restarted);
  if (pending === 'page' || state.restarted) {
    byId('results').scrollIntoView({ block: 'start', behavior: 'instant' });
    (visibleCards()[0] ?? emptyActions.querySelector('button'))?.focus({ preventScroll: true });
  } else if (pending) {
    if (pending.expanded && !moreBtn.hidden) {
      expanded = true;
      fillCards();
    }
    if (pending.selection !== undefined && visibleCards()[pending.selection]) {
      keyboardActive = true;
      selectedIndex = pending.selection;
      syncKeyboard(false);
    }
    if (pending.focus) document.getElementById(pending.focus)?.focus({ preventScroll: true });
    scrollTo({ top: pending.scroll, behavior: 'instant' });
  }
}

addEventListener('popstate', event => {
  if (event.state?.visit === currentVisit) return;
  if (panel.dialog.open) panel.dialog.close();
  visits.set(currentVisit, snapshot());
  currentVisit = event.state?.visit ?? ++visitId;
  if (!event.state?.visit) {
    // Native fragment links create entries without a visit. Give them their own
    // position so returning from a later filter or page restores the right cards.
    history.replaceState({ visit: currentVisit }, '');
    if (location.pathname + location.search === browsePath(location.pathname, state.route)) return;
  }
  restore = visits.get(currentVisit);
  clearSelection();
  searchInput.value = restore?.query ?? '';
  resultLang.value = restore?.lang ?? 'auto';
  updateClearBtn();
  client.navigate(currentRoute(), searchInput.value, undefined, resultLang.value);
});

browseOpen.addEventListener('click', () => {
  // WebKit leaves a clicked button unfocused. Give the dialog a return target for Escape.
  browseOpen.focus({ preventScroll: true });
  panel.open(state, searchInput.value, resultLang.value);
});
clearFilters.addEventListener('click', () => removeFilter());
prevPage.addEventListener('click', () => {
  if (state.browse?.prev && state.route) navigate({ ...state.route, page: state.route.page - 1 }, state.browse.prev);
});
nextPage.addEventListener('click', () => {
  if (state.browse?.next && state.route) navigate({ ...state.route, page: state.route.page + 1 }, state.browse.next);
});

/* ---- Wiring ---- */

function updateClearBtn(): void {
  clearBtn.hidden = searchInput.value.length === 0;
}

function clearSearch(): void {
  restore = undefined;
  clearSelection();
  searchInput.value = '';
  updateClearBtn();
  client.resetToDefault();
}

function resetHome(): void {
  if (state.route) navigate(undefined, undefined, true);
  else clearSearch();
}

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

// A locale switch loads a new document. Keep the positions for the current search
// briefly in this tab in case the browser discards the original document.
const transferKey = 'kaori:locale-query';
const returnKey = 'kaori:locale-return';
const returnWindow = 5 * 60_000;
function transferSearch(path: string) {
  try {
    const view = snapshot();
    sessionStorage.removeItem(returnKey);
    sessionStorage.setItem(transferKey, JSON.stringify({ path, query: view.query, lang: view.lang }));
    if (state.route) {
      const positions = [...visits].filter(([, prev]) => prev.query === view.query)
        .map(([id, { query, ...position }]) => [id, position]);
      sessionStorage.setItem(returnKey, JSON.stringify({ visit: currentVisit, view, positions, expires: Date.now() + returnWindow }));
    }
  } catch {
    // Navigation still works when storage is blocked.
  }
}
langSelect.addEventListener('change', () => {
  const next = languages.find(({ code }) => code === langSelect.value);
  if (!next) return;
  const path = browsePath(localePath(next.code), state.route);
  transferSearch(path);
  langSelect.value = locale;
  location.assign(path);
});
for (const link of footerLanguages) link.addEventListener('click', event => {
  if (!event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) transferSearch(link.pathname + link.search);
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
  clearSearch();
  searchInput.focus({ preventScroll: true });
});
statusReset.addEventListener('click', () => resetHome());

searchForm.addEventListener('submit', (e) => {
  e.preventDefault();
  if (client.composing) return;
  clearSelection();
  if (!searchInput.value.trim()) return clearSearch();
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
  restore = undefined;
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
  if (panel.dialog.open || e.isComposing || client.composing || e.keyCode === 229) return;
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
      clearSearch();
    } else if (keyboardActive) {
      keyboardActive = false;
      syncKeyboard(false);
    }
    return;
  }
  const list = visibleCards();
  if (mod || e.altKey || e.shiftKey || cardsGrid.inert || list.length === 0) return;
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
  // After applying a filter the trigger still has focus. Enter must act on the highlighted card.
  if (!inSearch && active !== document.body) {
    list[0]!.focus();
    return;
  }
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

function resumeLocale() {
  try {
    const raw = sessionStorage.getItem(transferKey);
    sessionStorage.removeItem(transferKey);
    const incoming = raw && JSON.parse(raw);
    const saved = sessionStorage.getItem(returnKey);
    const prior = saved && JSON.parse(saved);
    if (prior && !incoming) sessionStorage.removeItem(returnKey);
    if (incoming && saved) {
      window.setTimeout(() => {
        if (sessionStorage.getItem(returnKey) === saved) sessionStorage.removeItem(returnKey);
      }, returnWindow);
    }
    if (prior?.visit === currentVisit && prior.expires > Date.now()) {
      const previous: Snapshot = prior.view;
      const query = scrubTelemetryQuery(previous.query) ? previous.query : '';
      for (const [id, position] of prior.positions) visits.set(id, { ...position, query });
      restore = { ...previous, query };
    }
    const view = restore ?? (incoming?.path === location.pathname + location.search ? incoming : undefined);
    if (typeof view?.query === 'string' && scrubTelemetryQuery(view.query)) searchInput.value = view.query;
    if (languages.some(l => l.code === view?.lang)) resultLang.value = view.lang;
  } catch {
    // Storage is optional.
  }
}
resumeLocale();
updateClearBtn();
client.navigate(currentRoute(), searchInput.value, undefined, resultLang.value);
void loadHealth();
