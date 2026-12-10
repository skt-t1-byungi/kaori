import { estimateDisplayCells, normalizeQuery } from '@kaori/contract/text';
import { COPY, detectInitialLocale, type Locale } from './i18n.js';
import { KaoriSearchClient, sendCopyTelemetry, type DisplayItem, type SearchViewState } from './search-client.js';

type RecentEntry = { id: string; text: string; category: string; tags: string[] };

const THEME_KEY = 'kaori-theme';
const LANG_KEY = 'kaori-lang';
const RECENT_KEY = 'kaori-recent-v1';
const MAX_RECENT = 8;
const BRAND_FACES = ['(=´ω`*=)♥', '(ﾉ´ з `)ノ♡', '(✿◠‿◠)', 'ʕ •̀ω•́ ʔ✧', '|•ω•`)っ'] as const;

const byId = <T extends HTMLElement>(id: string): T => {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing #${id}`);
  return node as T;
};

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  ...children: Array<Node | string>
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (children.length) node.append(...children);
  return node;
}

const storageGet = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};

const storageSet = (key: string, value: string | null): void => {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Ignore storage quota / privacy mode errors.
  }
};

const brandResetBtn = byId<HTMLButtonElement>('brand-reset');
const brandFaceEl = byId<HTMLSpanElement>('brand-face');
const themeToggleBtn = byId<HTMLButtonElement>('theme-toggle');
const langButtons = [...document.querySelectorAll<HTMLButtonElement>('.lang-btn')];
const heroTitleEl = byId<HTMLHeadingElement>('hero-title');
const heroSubEl = byId<HTMLParagraphElement>('hero-sub');
const searchShell = byId<HTMLDivElement>('search-shell');
const searchInput = byId<HTMLInputElement>('search-input');
const clearBtn = byId<HTMLButtonElement>('clear-btn');
const searchKbd = byId<HTMLElement>('search-kbd');
const chipsTrack = byId<HTMLDivElement>('chips-track');
const whisperEl = byId<HTMLParagraphElement>('whisper');
const recentSection = byId<HTMLElement>('recent-section');
const recentLabelEl = byId<HTMLSpanElement>('recent-label');
const recentTrack = byId<HTMLDivElement>('recent-track');
const recentClearBtn = byId<HTMLButtonElement>('recent-clear');
const resultsGrid = byId<HTMLDivElement>('results-grid');
const emptyState = byId<HTMLDivElement>('empty-state');
const emptyTitle = byId<HTMLParagraphElement>('empty-title');
const emptyHint = byId<HTMLParagraphElement>('empty-hint');
const emptyResetBtn = byId<HTMLButtonElement>('empty-reset');
const promoPillEl = byId<HTMLSpanElement>('promo-pill');
const promoTitleEl = byId<HTMLHeadingElement>('promo-title');
const promoSubEl = byId<HTMLParagraphElement>('promo-sub');
const promoGrid = byId<HTMLDivElement>('promo-grid');
const footerGlossEl = byId<HTMLSpanElement>('footer-gloss');
const toastEl = byId<HTMLDivElement>('toast');
const toastKaoEl = byId<HTMLSpanElement>('toast-kao');
const toastMsgEl = byId<HTMLSpanElement>('toast-msg');

let locale: Locale = detectInitialLocale(storageGet(LANG_KEY));
let faceIdx = 0;
let currentState: SearchViewState = {
  query: '',
  normalizedQuery: '',
  mode: 'default',
  items: [],
  totalCatalogCount: 0,
  isPending: true,
  offline: false,
};
let selectedIndex = 0;
let isGridNavActive = false;
let toastTimer: number | null = null;
let fitRafId: number | null = null;
const copiedTimers = new WeakMap<HTMLElement, number>();
const chipButtons = new Map<string, HTMLButtonElement>();
let cardButtons: HTMLButtonElement[] = [];
let recentItems: RecentEntry[] = loadRecentItems();

const t = () => COPY[locale];

/* ---- Theme & Locale ---- */

const isDarkTheme = (): boolean => {
  const explicit = document.documentElement.dataset.theme;
  return explicit ? explicit === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
};

function updateThemeButtonLabel(): void {
  const label = isDarkTheme() ? t().toLight : t().toDark;
  themeToggleBtn.setAttribute('aria-label', label);
  themeToggleBtn.title = label;
}

function applyLocale(next: Locale, notifyClient: boolean): void {
  locale = next;
  storageSet(LANG_KEY, next);
  const c = t();
  document.documentElement.lang = next;
  document.title = c.title;
  document.querySelector('meta[name="description"]')?.setAttribute('content', c.description);
  brandResetBtn.setAttribute('aria-label', c.homeLabel);
  heroTitleEl.textContent = c.headline;
  heroSubEl.textContent = c.subline;
  searchInput.placeholder = c.placeholder;
  searchInput.setAttribute('aria-label', c.searchLabel);
  clearBtn.setAttribute('aria-label', c.clearLabel);
  recentLabelEl.textContent = c.recentLabel;
  recentClearBtn.textContent = c.recentClear;
  emptyResetBtn.textContent = c.emptyReset;
  promoPillEl.textContent = c.promoLangPill;
  promoTitleEl.textContent = c.promoTitle;
  promoSubEl.textContent = c.promoSub;
  footerGlossEl.textContent = c.footerGloss;
  for (const btn of langButtons) btn.setAttribute('aria-pressed', String(btn.dataset.lang === next));

  updateThemeButtonLabel();
  renderChips();
  updateActiveChip(currentState);
  renderRecentStrip();
  renderPromo();
  updateWhisper(currentState);
  if (notifyClient) {
    if (!currentState.isPending && currentState.items.length > 0) renderResults(currentState);
    client.setLang(next);
  }
}

/* ---- Recent Copies ---- */

function loadRecentItems(): RecentEntry[] {
  try {
    const parsed: unknown = JSON.parse(storageGet(RECENT_KEY) ?? '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object' && typeof r.id === 'string' && typeof r.text === 'string'))
      .slice(0, MAX_RECENT)
      .map((r) => ({
        id: r.id as string,
        text: r.text as string,
        category: typeof r.category === 'string' ? r.category : '',
        tags: Array.isArray(r.tags) ? r.tags.filter((x): x is string => typeof x === 'string') : [],
      }));
  } catch {
    return [];
  }
}

function renderRecentStrip(): void {
  recentSection.hidden = recentItems.length === 0;
  recentTrack.replaceChildren(
    ...recentItems.map((entry) => {
      const btn = el('button', 'recent-pill', entry.text);
      btn.type = 'button';
      btn.setAttribute('aria-label', `${entry.text} ${t().copyWord}`);
      btn.addEventListener('click', () => void copyTextWithFeedback(entry.text, btn, entry.text, t().copiedToast));
      return btn;
    }),
  );
}

function recordRecent(item: DisplayItem): void {
  recentItems = [
    { id: item.id, text: item.text, category: item.category, tags: item.tags.slice(0, 3) },
    ...recentItems.filter((r) => r.text !== item.text && r.id !== item.id),
  ].slice(0, MAX_RECENT);
  storageSet(RECENT_KEY, JSON.stringify(recentItems));
  renderRecentStrip();
}

/* ---- Clipboard & Toast ---- */

async function writeClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Fallback for restricted clipboard contexts.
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
    prev?.isConnected && prev.focus({ preventScroll: true });
  }
}

function showToast(primary: string, message: string): void {
  toastKaoEl.textContent = primary;
  toastMsgEl.textContent = message;
  toastEl.dataset.visible = 'true';
  if (toastTimer !== null) clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastEl.dataset.visible = 'false';
    toastTimer = null;
  }, 1500);
}

function flashCopied(target: HTMLElement, durationMs = 1100, onDone?: () => void): void {
  const prev = copiedTimers.get(target);
  if (prev !== undefined) clearTimeout(prev);
  target.classList.add('is-copied');
  copiedTimers.set(
    target,
    window.setTimeout(() => {
      target.classList.remove('is-copied');
      copiedTimers.delete(target);
      onDone?.();
    }, durationMs),
  );
}

async function copyTextWithFeedback(text: string, target: HTMLElement | null, primary: string, msg: string): Promise<boolean> {
  const ok = await writeClipboard(text);
  if (ok && target) flashCopied(target);
  showToast(primary, ok ? msg : t().copyFailed);
  return ok;
}

async function copyResultAt(index: number): Promise<void> {
  const item = currentState.items[index];
  if (!item) return;
  setSelectedIndex(index, false);
  await copyTextWithFeedback(item.text, cardButtons[index] ?? null, item.text, t().copiedToast);
  recordRecent(item);
  sendCopyTelemetry({ query: currentState.query, item, rank: index + 1, mode: currentState.mode });
}

/* ---- Glyph Sizing ---- */

function classifyLength(text: string): 'normal' | 'medium' | 'long' | 'xlong' {
  const cells = estimateDisplayCells(text);
  return cells <= 10 ? 'normal' : cells <= 14 ? 'medium' : cells <= 19 ? 'long' : 'xlong';
}

function scheduleFitWideGlyphs(): void {
  if (fitRafId !== null) cancelAnimationFrame(fitRafId);
  fitRafId = requestAnimationFrame(() => {
    fitRafId = null;
    for (const card of cardButtons) {
      const wrap = card.querySelector<HTMLElement>('.kao-glyph-wrap');
      const glyph = card.querySelector<HTMLElement>('.kao-glyph');
      if (!wrap || !glyph) continue;
      glyph.style.transform = '';
      const avail = wrap.clientWidth - 4;
      if (avail > 0 && glyph.scrollWidth > avail) {
        glyph.style.transform = `scale(${Math.max(0.58, avail / glyph.scrollWidth).toFixed(3)})`;
      }
    }
  });
}

/* ---- Rendering ---- */

const focusSearchInput = (selectAll: boolean): void => {
  searchInput.focus({ preventScroll: true });
  if (selectAll && searchInput.value) searchInput.select();
  updateInputControls();
};

const runChipQuery = (query: string): void => {
  isGridNavActive = false;
  searchInput.value = query;
  updateInputControls();
  client.searchImmediate(query);
};

const resetSearch = (wink = false): void => {
  if (wink) {
    faceIdx = (faceIdx + 1) % BRAND_FACES.length;
    brandFaceEl.textContent = BRAND_FACES[faceIdx]!;
  }
  isGridNavActive = false;
  searchInput.value = '';
  updateInputControls();
  client.resetToDefault();
  focusSearchInput(false);
};

function updateInputControls(): void {
  const hasText = searchInput.value.length > 0;
  clearBtn.hidden = !hasText;
  searchKbd.textContent = hasText ? 'Esc' : document.activeElement === searchInput ? '↵' : '/';
}

function renderChips(): void {
  chipButtons.clear();
  chipsTrack.replaceChildren(
    ...t().chips.map((chip) => {
      const btn = el('button', 'chip', chip.label);
      btn.type = 'button';
      btn.setAttribute('aria-pressed', String(Boolean(chip.reset)));
      btn.addEventListener('click', () => (chip.reset ? resetSearch() : runChipQuery(chip.label)));
      chipButtons.set(chip.id, btn);
      return btn;
    }),
  );
}

function updateActiveChip(state: SearchViewState): void {
  for (const chip of t().chips) {
    const active = !state.normalizedQuery
      ? Boolean(chip.reset)
      : !chip.reset && normalizeQuery(chip.label) === state.normalizedQuery;
    chipButtons.get(chip.id)?.setAttribute('aria-pressed', String(active));
  }
}

function updateWhisper(state: SearchViewState): void {
  const c = t();
  resultsGrid.dataset.pending = String(state.isPending);
  searchShell.dataset.pending = String(state.isPending);
  whisperEl.textContent = state.offline
    ? c.offlineNote
    : state.isPending
      ? state.normalizedQuery
        ? c.searching
        : c.loading
      : state.normalizedQuery
        ? c.resultsNote(state.query.trim(), state.items.length)
        : c.featuredNote(state.items.length, state.totalCatalogCount);
}

function uniqueTags(tags: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    const s = raw.trim();
    if (!s || seen.has(s.toLowerCase())) continue;
    seen.add(s.toLowerCase());
    out.push(s);
    if (out.length === 2) break;
  }
  return out;
}

function renderResults(state: SearchViewState): void {
  if (state.isPending && cardButtons.length > 0) return;
  const c = t();
  cardButtons = [];
  if (state.items.length === 0) {
    resultsGrid.hidden = true;
    resultsGrid.replaceChildren();
    emptyState.hidden = state.isPending;
    const q = state.query.trim();
    emptyTitle.textContent = state.offline ? c.emptyOffline : c.emptyQuery(q);
    emptyHint.replaceChildren(
      c.emptyHint + ' ',
      ...c.emptyExamples.flatMap((ex, i) => {
        const btn = el('button', 'inline-try', ex);
        btn.type = 'button';
        btn.addEventListener('click', () => runChipQuery(ex));
        return i > 0 ? [' ', btn] : [btn];
      }),
    );
    selectedIndex = 0;
    return;
  }

  emptyState.hidden = true;
  resultsGrid.hidden = false;

  const cards = state.items.map((item, i) => {
    const tags = uniqueTags(item.tags);
    const btn = el('button', 'kao-card');
    btn.type = 'button';
    btn.setAttribute('aria-label', tags.length ? `${item.text} ${c.copyWord} (${tags.join(', ')})` : `${item.text} ${c.copyWord}`);

    const hint = el('span', 'kao-badge kao-badge-hint', i === 0 ? '↵' : c.copyWord);
    hint.setAttribute('aria-hidden', 'true');

    const copied = el('span', 'kao-badge kao-badge-copied', `✓ ${c.copiedWord}`);
    copied.setAttribute('aria-hidden', 'true');

    const glyph = el('span', 'kao-glyph', item.text);
    glyph.dataset.len = classifyLength(item.text);

    const tagsEl = el('span', 'kao-tags', ...tags.map((tag) => el('span', 'kao-tag', tag)));
    tagsEl.setAttribute('aria-hidden', 'true');

    btn.append(hint, copied, el('span', 'kao-glyph-wrap', glyph), tagsEl);
    btn.addEventListener('click', () => void copyResultAt(i));
    btn.addEventListener('focus', () => setSelectedIndex(i, false));
    return btn;
  });

  cardButtons = cards;
  resultsGrid.replaceChildren(...cards);
  setSelectedIndex(0, false);
  scheduleFitWideGlyphs();
}

function makeCopyBtn(label: string, text: string, toastTitle: string): HTMLButtonElement {
  const btn = el('button', 'promo-copy', label);
  btn.type = 'button';
  btn.addEventListener('click', async () => {
    const ok = await writeClipboard(text);
    if (ok) {
      btn.textContent = `✓ ${t().copiedWord}`;
      flashCopied(btn, 1200, () => {
        btn.textContent = label;
      });
    }
    showToast(toastTitle, ok ? t().snippetCopiedToast : t().copyFailed);
  });
  return btn;
}

function renderPromo(): void {
  const c = t();
  const origin = location.origin;
  const cliCmd = `kaori "${c.cliQuery}" -1 | pbcopy`;
  const cliDisplay = `kaori "${c.cliQuery}" \\\n  -1 | pbcopy`;
  const apiUrl = `${origin}/v1/search?${new URLSearchParams({ q: c.apiQuery, limit: '3', lang: locale })}`;
  const curlCmd = `curl -sG "${origin}/v1/search" \\\n  --data-urlencode "q=${c.apiQuery}" \\\n  --data-urlencode "limit=3"`;

  const cliCard = el(
    'article',
    'promo-card',
    el(
      'div',
      'promo-card-top',
      el('span', 'promo-icon tone-peach', '>_'),
      el('h3', 'promo-name', 'CLI'),
      makeCopyBtn(c.copyWord, cliCmd, 'CLI'),
    ),
    el('p', 'promo-desc', c.cliDesc),
    el(
      'pre',
      'promo-term',
      el('code', undefined, el('span', 'term-ps', '$ '), cliDisplay, '\n', el('span', 'term-out', c.cliResult)),
    ),
    el('div', 'promo-foot', el('span', undefined, c.cliMeta)),
  );

  const apiLink = el('a', 'promo-link', c.apiTry);
  apiLink.href = apiUrl;
  apiLink.target = '_blank';
  apiLink.rel = 'noreferrer';

  const apiCard = el(
    'article',
    'promo-card',
    el(
      'div',
      'promo-card-top',
      el('span', 'promo-icon tone-mint', '{ }'),
      el('h3', 'promo-name', 'HTTP API'),
      makeCopyBtn(c.copyWord, curlCmd, 'HTTP API'),
    ),
    el('p', 'promo-desc', c.apiDesc),
    el('pre', 'promo-term', el('code', undefined, curlCmd)),
    el('div', 'promo-foot', el('span', undefined, c.apiMeta), apiLink),
  );

  const rayMock = el(
    'div',
    'ray-mock',
    el('div', 'ray-input', el('span', 'ray-dot'), el('span', 'ray-query', c.rayQuery)),
    el(
      'div',
      'ray-row',
      el('span', 'ray-face', c.rayResult),
      el('span', 'ray-tags', c.rayResultTags),
      el('span', 'ray-key', c.rayPaste),
    ),
  );

  const rayCard = el(
    'article',
    'promo-card',
    el(
      'div',
      'promo-card-top',
      el('span', 'promo-icon tone-rose', '⌘'),
      el('h3', 'promo-name', 'Raycast'),
      makeCopyBtn(c.rayCopyLabel, 'apps/raycast', 'Raycast'),
    ),
    el('p', 'promo-desc', c.rayDesc),
    rayMock,
    el('div', 'promo-foot', el('span', undefined, c.rayMeta)),
  );

  promoGrid.replaceChildren(cliCard, apiCard, rayCard);
}

function setSelectedIndex(nextIndex: number, scroll: boolean): void {
  if (cardButtons.length === 0) {
    selectedIndex = 0;
    return;
  }
  selectedIndex = Math.max(0, Math.min(cardButtons.length - 1, nextIndex));
  const copyWord = t().copyWord;
  cardButtons.forEach((btn, i) => {
    const active = i === selectedIndex;
    btn.classList.toggle('is-selected', active);
    if (active) btn.setAttribute('aria-current', 'true');
    else btn.removeAttribute('aria-current');
    const hint = btn.querySelector<HTMLElement>('.kao-badge-hint');
    if (hint) hint.textContent = active ? '↵' : copyWord;
  });
  if (scroll) cardButtons[selectedIndex]?.scrollIntoView({ block: 'nearest' });
}

function measureGridColumns(): number {
  const top = cardButtons[0]?.getBoundingClientRect().top;
  if (top === undefined) return 1;
  const cols = cardButtons.findIndex((card, i) => i > 0 && Math.abs(card.getBoundingClientRect().top - top) > 4);
  return cols === -1 ? cardButtons.length : cols;
}

/* ---- Wiring & Keyboard Navigation ---- */

const client = new KaoriSearchClient((state) => {
  currentState = state;
  updateWhisper(state);
  updateActiveChip(state);
  renderResults(state);
}, locale);

for (const btn of langButtons) {
  btn.addEventListener('click', () => {
    const next = btn.dataset.lang;
    if (next === 'ko' || next === 'en' || next === 'ja') applyLocale(next, true);
  });
}

searchInput.addEventListener('compositionstart', () => client.setComposing(true));
searchInput.addEventListener('compositionend', () => {
  isGridNavActive = false;
  updateInputControls();
  client.onCompositionEnd(searchInput.value);
});
searchInput.addEventListener('input', (e) => {
  isGridNavActive = false;
  updateInputControls();
  client.onInput(searchInput.value, 'isComposing' in e && Boolean((e as InputEvent).isComposing));
});
searchInput.addEventListener('focus', updateInputControls);
searchInput.addEventListener('blur', updateInputControls);

brandResetBtn.addEventListener('click', () => resetSearch(true));
clearBtn.addEventListener('click', () => resetSearch(false));
emptyResetBtn.addEventListener('click', () => resetSearch(false));
recentClearBtn.addEventListener('click', () => {
  recentItems = [];
  storageSet(RECENT_KEY, null);
  renderRecentStrip();
});
themeToggleBtn.addEventListener('click', () => {
  const next = isDarkTheme() ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  storageSet(THEME_KEY, next);
  updateThemeButtonLabel();
});
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
  if (!document.documentElement.dataset.theme) updateThemeButtonLabel();
});
addEventListener('resize', scheduleFitWideGlyphs, { passive: true });

document.addEventListener('keydown', (e) => {
  if (e.isComposing || client.composing || e.keyCode === 229) return;
  const mod = e.metaKey || e.ctrlKey;

  if ((mod && e.key.toLowerCase() === 'k') || (e.key === '/' && !mod && !e.altKey && !(e.target instanceof HTMLElement && (/^(INPUT|TEXTAREA)$/.test(e.target.tagName) || e.target.isContentEditable)))) {
    e.preventDefault();
    isGridNavActive = false;
    return focusSearchInput(true);
  }
  if (e.key === 'Escape') {
    if (searchInput.value) {
      e.preventDefault();
      resetSearch();
    } else if (isGridNavActive) {
      isGridNavActive = false;
      setSelectedIndex(0, false);
      focusSearchInput(false);
    }
    return;
  }
  if (mod || e.altKey || cardButtons.length === 0) return;

  const active = document.activeElement;
  const inSearch = active === searchInput;
  const onCard = active instanceof HTMLButtonElement && active.classList.contains('kao-card');
  if (active instanceof HTMLElement && !inSearch && !onCard && active !== document.body && active !== document.documentElement && active.closest('button,a,input,textarea,select')) {
    return;
  }

  if (e.key === 'Enter' && (inSearch || active === document.body)) {
    e.preventDefault();
    void copyResultAt(selectedIndex);
    return;
  }
  if (!e.key.startsWith('Arrow')) return;

  if (inSearch && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
    const len = searchInput.value.length;
    const s = searchInput.selectionStart ?? 0;
    const end = searchInput.selectionEnd ?? 0;
    const allow = !len || isGridNavActive || (e.key === 'ArrowRight' && s === len && end === len) || (e.key === 'ArrowLeft' && s === 0 && end === 0 && selectedIndex > 0);
    if (!allow) return;
  }

  e.preventDefault();
  const cols = measureGridColumns();
  let next = selectedIndex;
  if (e.key === 'ArrowRight') next = Math.min(cardButtons.length - 1, selectedIndex + 1);
  else if (e.key === 'ArrowLeft') next = Math.max(0, selectedIndex - 1);
  else if (e.key === 'ArrowDown' && selectedIndex + cols < cardButtons.length) next = selectedIndex + cols;
  else if (e.key === 'ArrowUp') {
    if (selectedIndex < cols) {
      isGridNavActive = false;
      setSelectedIndex(selectedIndex, true);
      if (onCard) focusSearchInput(false);
      return;
    }
    next = selectedIndex - cols;
  }

  isGridNavActive = true;
  setSelectedIndex(next, true);
  if (onCard) cardButtons[next]?.focus({ preventScroll: true });
});

applyLocale(locale, false);
updateInputControls();
focusSearchInput(false);
void client.boot();
