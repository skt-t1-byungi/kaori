import { estimateDisplayCells, normalizeQuery } from '@kaori/contract/text';
import { COPY, detectInitialLocale, type Locale } from './i18n.js';
import { KaoriSearchClient, sendCopyTelemetry, type DisplayItem, type SearchViewState } from './search-client.js';

const LANG_KEY = 'kaori-lang';
const PENDING_DELAY_MS = 140;
const FACES = ['(=´ω`*=)♥', '(ﾉ´ з `)ノ♡', '(✿◠‿◠)', '✧(´∀`*)✧', '|•ω•`)っ'] as const;
const CARD_TONES = ['yellow', 'sky', 'pink', 'mint', 'lilac', 'peach', 'sky', 'yellow', 'lilac', 'mint', 'pink', 'peach'] as const;

const CONFETTI_BG_SVG = `url("data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 260 92'>
    <rect x='14' y='13' width='9' height='4' rx='2' transform='rotate(-24 14 13)' fill='#f9a8c0' opacity='.66'/>
    <rect x='48' y='10' width='10' height='3.8' rx='1.9' transform='rotate(44 48 10)' fill='#c6aaf6' opacity='.64'/>
    <circle cx='33' cy='34' r='2.5' fill='#ffd97d' opacity='.78'/>
    <circle cx='17' cy='52' r='4' fill='#98e8cb' opacity='.54'/>
    <path d='M28 77c6-5 3-11 9-13 4-1 7 5 2 7-4 2-3-6 3-10' fill='none' stroke='#f59eb8' stroke-width='1.9' stroke-linecap='round' opacity='.72'/>
    <rect x='66' y='72' width='9' height='3.8' rx='1.9' transform='rotate(-34 66 72)' fill='#9ecefc' opacity='.72'/>
    <rect x='144' y='75' width='9' height='3.8' rx='1.9' transform='rotate(28 144 75)' fill='#98e8cb' opacity='.66'/>
    <rect x='188' y='72' width='8' height='3.6' rx='1.8' transform='rotate(-20 188 72)' fill='#f9a8c0' opacity='.72'/>
    <rect x='214' y='63' width='8' height='3.6' rx='1.8' transform='rotate(26 214 63)' fill='#ffd97d' opacity='.8'/>
    <path d='M238 35l1.9 4.5 4.8.4-3.6 3.2 1.1 4.7-4.2-2.4-4.2 2.4 1.1-4.7-3.6-3.2 4.8-.4Z' fill='#c6aaf6' opacity='.58'/>
    <rect x='194' y='21' width='8' height='3.6' rx='1.8' transform='rotate(-40 194 21)' fill='#ff9f7f' opacity='.66'/>
    <circle cx='242' cy='72' r='3.1' fill='#ffd97d' opacity='.72'/>
  </svg>`,
)}")`;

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

function svgIcon(paths: string, viewBox = '0 0 20 20', size = 15): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', viewBox);
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.9');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = paths;
  return svg;
}

const storageGet = (k: string): string | null => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const storageSet = (k: string, v: string): void => {
  try {
    localStorage.setItem(k, v);
  } catch {
    // Ignore storage access restrictions.
  }
};

const brandResetBtn = byId<HTMLButtonElement>('brand-reset');
const brandFaceEl = byId<HTMLSpanElement>('brand-face');
const langButtons = [...document.querySelectorAll<HTMLButtonElement>('.lang-btn')];
const heroTitleEl = byId<HTMLHeadingElement>('hero-title');
const searchForm = byId<HTMLFormElement>('search-form');
const searchSticker = byId<HTMLButtonElement>('search-sticker');
const searchInput = byId<HTMLInputElement>('search-input');
const clearBtn = byId<HTMLButtonElement>('clear-btn');
const searchSubmit = byId<HTMLButtonElement>('search-submit');
const chipsRow = byId<HTMLDivElement>('chips-row');
const whisperEl = byId<HTMLParagraphElement>('whisper');
const cardsGrid = byId<HTMLDivElement>('cards-grid');
const emptyCard = byId<HTMLDivElement>('empty-card');
const emptyTitle = byId<HTMLParagraphElement>('empty-title');
const emptyHint = byId<HTMLParagraphElement>('empty-hint');
const emptyReset = byId<HTMLButtonElement>('empty-reset');
const emptyResetLabel = byId<HTMLSpanElement>('empty-reset-label');
const promoTitleEl = byId<HTMLHeadingElement>('promo-title');
const promoSubEl = byId<HTMLParagraphElement>('promo-sub');
const promoGrid = byId<HTMLDivElement>('promo-grid');
const toastEl = byId<HTMLDivElement>('toast');

let locale: Locale = detectInitialLocale(storageGet(LANG_KEY));
let faceIndex = 0;
let currentState: SearchViewState = { query: '', normalizedQuery: '', mode: 'default', items: [], isPending: true, offline: false };
let selectedIndex = 0;
let keyboardActive = false;
let hasMountedCards = false;
let lastRenderedIds = '';
let pendingTimer: number | null = null;
let toastTimer: number | null = null;
let fitRafId: number | null = null;
const copiedTimers = new WeakMap<HTMLElement, number>();
const chipButtons = new Map<string, HTMLButtonElement>();
let cardButtons: HTMLButtonElement[] = [];

document.documentElement.style.setProperty('--confetti-bg', CONFETTI_BG_SVG);
const t = () => COPY[locale];

/* ---- Calm Tactile Feedback (zero reflow flicker, zero transform conflicts) ---- */

function cycleFace(): void {
  faceIndex = (faceIndex + 1) % FACES.length;
  const face = FACES[faceIndex]!;
  brandFaceEl.textContent = face;
  searchSticker.textContent = face;
}

function markCopied(host: HTMLElement, durationMs = 1500): void {
  const prev = copiedTimers.get(host);
  if (prev !== undefined) clearTimeout(prev);
  host.classList.add('is-copied');
  copiedTimers.set(
    host,
    window.setTimeout(() => {
      host.classList.remove('is-copied');
      copiedTimers.delete(host);
    }, durationMs),
  );
}

function showToast(text: string): void {
  toastEl.textContent = text;
  toastEl.dataset.visible = 'true';
  if (toastTimer !== null) clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastEl.dataset.visible = 'false';
    toastTimer = null;
  }, 1500);
}

async function writeClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Fallback for restricted clipboard permissions.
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

async function copyCardAt(index: number): Promise<void> {
  const item = currentState.items[index];
  const btn = cardButtons[index];
  if (!item || !btn) return;
  selectedIndex = index;
  const ok = await writeClipboard(item.text);
  if (ok) {
    markCopied(btn);
    sendCopyTelemetry({ query: currentState.query, item, rank: index + 1, mode: currentState.mode });
  } else {
    showToast(t().copyFailed);
  }
}

/* ---- Locale & Rendering ---- */

function applyLocale(next: Locale, notifyClient: boolean): void {
  locale = next;
  storageSet(LANG_KEY, next);
  const c = t();
  document.documentElement.lang = next;
  document.title = c.title;
  document.querySelector('meta[name="description"]')?.setAttribute('content', c.description);
  brandResetBtn.setAttribute('aria-label', c.homeLabel);
  heroTitleEl.textContent = c.headline;
  searchInput.placeholder = c.placeholder;
  searchInput.setAttribute('aria-label', c.searchLabel);
  searchSubmit.setAttribute('aria-label', c.searchSubmitLabel);
  clearBtn.setAttribute('aria-label', c.clearLabel);
  emptyResetLabel.textContent = c.emptyReset;
  promoTitleEl.textContent = c.promoTitle;
  promoSubEl.textContent = c.promoSub;
  for (const b of langButtons) b.setAttribute('aria-pressed', String(b.dataset.lang === next));

  renderChips();
  updateActiveChip(currentState);
  renderPromo();
  syncStatus(currentState);
  for (const btn of cardButtons) {
    const badge = btn.querySelector('.copied-pill');
    if (badge) badge.textContent = c.copiedBadge;
  }
  if (notifyClient) client.setLang(next);
}

function updateClearBtn(): void {
  clearBtn.hidden = searchInput.value.length === 0;
}

function resetHome(wink = false): void {
  if (wink) cycleFace();
  keyboardActive = false;
  searchInput.value = '';
  updateClearBtn();
  client.resetToDefault();
}

function renderChips(): void {
  chipButtons.clear();
  chipsRow.replaceChildren(
    ...t().chips.map((chip) => {
      const btn = el('button', `candy-chip tone-${chip.tone}`, el('span', 'candy-face', chip.label));
      btn.type = 'button';
      btn.setAttribute('aria-pressed', 'false');
      btn.addEventListener('click', () => {
        if (normalizeQuery(chip.label) === currentState.normalizedQuery) return resetHome(false);
        keyboardActive = false;
        searchInput.value = chip.label;
        updateClearBtn();
        client.searchImmediate(chip.label);
      });
      chipButtons.set(chip.id, btn);
      return btn;
    }),
  );
}

function updateActiveChip(state: SearchViewState): void {
  for (const chip of t().chips) {
    const active = Boolean(state.normalizedQuery) && normalizeQuery(chip.label) === state.normalizedQuery;
    chipButtons.get(chip.id)?.setAttribute('aria-pressed', String(active));
  }
}

function syncStatus(state: SearchViewState): void {
  if (pendingTimer !== null) {
    clearTimeout(pendingTimer);
    pendingTimer = null;
  }
  if (state.offline) {
    cardsGrid.dataset.pending = 'false';
    searchSubmit.dataset.pending = 'false';
    whisperEl.textContent = t().offline;
    whisperEl.dataset.visible = 'true';
    return;
  }
  if (state.isPending && state.normalizedQuery) {
    // Wait briefly so cached or fast hits settle without a dim-undim flash.
    pendingTimer = window.setTimeout(() => {
      pendingTimer = null;
      cardsGrid.dataset.pending = 'true';
      searchSubmit.dataset.pending = 'true';
      whisperEl.textContent = t().searching;
      whisperEl.dataset.visible = 'true';
    }, PENDING_DELAY_MS);
    return;
  }
  cardsGrid.dataset.pending = 'false';
  searchSubmit.dataset.pending = 'false';
  whisperEl.dataset.visible = 'false';
  whisperEl.textContent = '';
}

function classifyLen(text: string): 'normal' | 'medium' | 'long' | 'xlong' {
  const cells = estimateDisplayCells(text);
  return cells <= 9 ? 'normal' : cells <= 13 ? 'medium' : cells <= 17 ? 'long' : 'xlong';
}

/** Measure & clamp wide glyphs synchronously before paint so cards never bounce-shrink. */
function fitGlyphsSync(): void {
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
}

function renderCards(state: SearchViewState): void {
  if (state.isPending && cardButtons.length > 0) return;
  const c = t();
  if (state.items.length === 0) {
    cardButtons = [];
    lastRenderedIds = '';
    cardsGrid.hidden = true;
    cardsGrid.replaceChildren();
    emptyCard.hidden = state.isPending;
    emptyTitle.textContent = state.offline ? c.emptyOffline : c.emptyQuery(state.query.trim());
    emptyHint.textContent = c.emptyHint;
    return;
  }

  emptyCard.hidden = true;
  cardsGrid.hidden = false;
  const sig = state.items.map((it) => it.id).join(',');
  if (sig === lastRenderedIds && cardButtons.length > 0) {
    // Only locale labels refreshed; keep existing DOM untouched to avoid repaint flicker.
    state.items.forEach((item, i) => {
      const hint = item.tags.slice(0, 2).join(', ');
      cardButtons[i]?.setAttribute('aria-label', hint ? `${item.text} ${c.copyLabel} (${hint})` : `${item.text} ${c.copyLabel}`);
    });
    return;
  }

  const firstMount = !hasMountedCards;
  hasMountedCards = true;
  lastRenderedIds = sig;

  cardButtons = state.items.map((item, i) => {
    const tone = CARD_TONES[i % CARD_TONES.length]!;
    const tilt = i % 2 === 0 ? '-0.45deg' : '0.5deg';

    const confettiBg = el('span', 'kao-confetti-bg');
    confettiBg.setAttribute('aria-hidden', 'true');

    const glyph = el('span', 'kao-glyph', item.text);
    glyph.dataset.len = classifyLen(item.text);

    const dot = el('span', 'corner-dot');
    dot.setAttribute('aria-hidden', 'true');

    const copiedPill = el('span', 'copied-pill', c.copiedBadge);
    copiedPill.setAttribute('aria-hidden', 'true');

    // Outer <button> stays stationary so hover transforms never shift the hitbox under the pointer.
    const surface = el('span', 'kao-surface', confettiBg, copiedPill, el('span', 'kao-glyph-wrap', glyph), dot);
    const btn = el('button', `kao-card card-${tone}`, surface);
    btn.type = 'button';
    btn.style.setProperty('--tilt', tilt);
    const hint = item.tags.slice(0, 2).join(', ');
    btn.setAttribute('aria-label', hint ? `${item.text} ${c.copyLabel} (${hint})` : `${item.text} ${c.copyLabel}`);
    btn.addEventListener('click', () => void copyCardAt(i));
    return btn;
  });

  cardsGrid.replaceChildren(...cardButtons);
  selectedIndex = 0;
  syncKeyboardSelection(false);
  fitGlyphsSync();

  const animName = firstMount ? 'gridFadeIn' : 'gridSettle';
  cardsGrid.dataset.anim = animName;
  cardsGrid.onanimationend = () => {
    delete cardsGrid.dataset.anim;
  };
}

function renderPromo(): void {
  const c = t();
  const origin = location.origin;
  const apiUrl = `${origin}/v1/search?${new URLSearchParams({ q: c.apiQuery, limit: '3', lang: locale })}`;
  const curlCmd = `curl -sG "${origin}/v1/search" --data-urlencode "q=${c.apiQuery}" --data-urlencode "limit=3"`;

  const makeWindow = (opts: {
    tone: 'mint' | 'sky' | 'coral';
    icon: SVGSVGElement;
    name: string;
    cmdPreview: string;
    kaoPreview: string;
    copyText: string;
    toastMsg: string;
    externalHref?: string;
    externalLabel?: string;
  }) => {
    const copiedPill = el('span', 'copied-pill', c.copiedBadge);
    copiedPill.setAttribute('aria-hidden', 'true');

    const head = el('div', 'win-head', opts.icon, el('span', 'win-name', opts.name));
    if (opts.externalHref && opts.externalLabel) {
      const link = el('a', 'win-ext', '↗');
      link.href = opts.externalHref;
      link.target = '_blank';
      link.rel = 'noreferrer';
      link.setAttribute('aria-label', opts.externalLabel);
      link.title = opts.externalLabel;
      link.addEventListener('click', (e) => e.stopPropagation());
      head.append(link);
    }

    const line = el(
      'span',
      'win-line',
      el('span', 'win-cmd', opts.cmdPreview),
      el('span', 'win-arrow', '→'),
      el('span', 'win-kao', opts.kaoPreview),
    );
    const body = el('button', 'win-body', line);
    body.type = 'button';
    body.setAttribute('aria-label', `${opts.name} ${c.copyLabel}`);

    const surface = el('div', 'win-surface', copiedPill, head, body);
    const card = el('div', `win-card win-${opts.tone}`, surface);
    body.addEventListener('click', async () => {
      const ok = await writeClipboard(opts.copyText);
      if (ok) {
        markCopied(card, 1300);
        showToast(`${opts.name} · ${opts.toastMsg}`);
      } else {
        showToast(c.copyFailed);
      }
    });
    return card;
  };

  promoGrid.replaceChildren(
    makeWindow({
      tone: 'mint',
      icon: svgIcon('<path d="m4.5 6.5 4.2 3.5-4.2 3.5"/><path d="M10.5 14h5"/>'),
      name: 'CLI',
      cmdPreview: c.cliCmdPreview,
      kaoPreview: c.cliKaoPreview,
      copyText: c.cliCopy,
      toastMsg: c.cmdCopyToast,
    }),
    makeWindow({
      tone: 'sky',
      icon: svgIcon('<circle cx="10" cy="10" r="7.2"/><path d="M2.8 10h14.4"/><path d="M10 2.8a11 11 0 0 1 0 14.4 11 11 0 0 1 0-14.4Z"/>'),
      name: 'HTTP API',
      cmdPreview: c.apiCmdPreview,
      kaoPreview: c.apiKaoPreview,
      copyText: curlCmd,
      toastMsg: c.cmdCopyToast,
      externalHref: apiUrl,
      externalLabel: c.apiOpenLabel,
    }),
    makeWindow({
      tone: 'coral',
      icon: svgIcon('<path d="M7.5 7.5V5.2a2.2 2.2 0 1 0-2.2 2.3H14.7a2.2 2.2 0 1 0-2.2-2.3v9.6a2.2 2.2 0 1 0 2.2-2.3H5.3a2.2 2.2 0 1 0 2.2 2.3V7.5Z"/>'),
      name: 'Raycast',
      cmdPreview: c.rayCmdPreview,
      kaoPreview: c.rayKaoPreview,
      copyText: 'apps/raycast',
      toastMsg: c.rayCopyToast,
    }),
  );
}

function syncKeyboardSelection(scroll: boolean): void {
  cardButtons.forEach((btn, i) => {
    const active = keyboardActive && i === selectedIndex;
    btn.classList.toggle('is-kbd-selected', active);
    if (active) btn.setAttribute('aria-current', 'true');
    else btn.removeAttribute('aria-current');
  });
  if (scroll && keyboardActive) cardButtons[selectedIndex]?.scrollIntoView({ block: 'nearest' });
}

function gridCols(): number {
  const top = cardButtons[0]?.getBoundingClientRect().top;
  if (top === undefined) return 1;
  const idx = cardButtons.findIndex((c, i) => i > 0 && Math.abs(c.getBoundingClientRect().top - top) > 8);
  return idx === -1 ? cardButtons.length : idx;
}

/* ---- Wiring ---- */

const client = new KaoriSearchClient((state) => {
  currentState = state;
  syncStatus(state);
  updateActiveChip(state);
  renderCards(state);
}, locale);

for (const btn of langButtons) {
  btn.addEventListener('click', () => {
    const next = btn.dataset.lang;
    if (next === 'ko' || next === 'en' || next === 'ja') applyLocale(next, true);
  });
}

brandResetBtn.addEventListener('click', () => resetHome(true));
searchSticker.addEventListener('click', () => {
  cycleFace();
  searchInput.focus({ preventScroll: true });
});
clearBtn.addEventListener('click', () => {
  resetHome(false);
  searchInput.focus({ preventScroll: true });
});
emptyReset.addEventListener('click', () => resetHome(false));

searchForm.addEventListener('submit', (e) => {
  e.preventDefault();
  if (client.composing) return;
  keyboardActive = false;
  if (!searchInput.value.trim()) return resetHome(false);
  client.searchImmediate(searchInput.value);
});

searchInput.addEventListener('compositionstart', () => client.setComposing(true));
searchInput.addEventListener('compositionend', () => {
  keyboardActive = false;
  updateClearBtn();
  client.onCompositionEnd(searchInput.value);
});
searchInput.addEventListener('input', (e) => {
  keyboardActive = false;
  updateClearBtn();
  client.onInput(searchInput.value, 'isComposing' in e && Boolean((e as InputEvent).isComposing));
});

addEventListener(
  'resize',
  () => {
    if (fitRafId !== null) cancelAnimationFrame(fitRafId);
    fitRafId = requestAnimationFrame(() => {
      fitRafId = null;
      fitGlyphsSync();
    });
  },
  { passive: true },
);

addEventListener('pointerdown', () => {
  if (!keyboardActive) return;
  keyboardActive = false;
  syncKeyboardSelection(false);
});

document.addEventListener('keydown', (e) => {
  if (e.isComposing || client.composing || e.keyCode === 229) return;
  const mod = e.metaKey || e.ctrlKey;
  const editable = e.target instanceof HTMLElement && (/^(INPUT|TEXTAREA)$/.test(e.target.tagName) || e.target.isContentEditable);

  if ((mod && e.key.toLowerCase() === 'k') || (e.key === '/' && !mod && !e.altKey && !editable)) {
    e.preventDefault();
    searchInput.focus({ preventScroll: true });
    searchInput.select();
    return;
  }
  if (e.key === 'Escape') {
    if (searchInput.value) {
      e.preventDefault();
      resetHome(false);
    } else if (keyboardActive) {
      keyboardActive = false;
      syncKeyboardSelection(false);
    }
    return;
  }
  if (mod || e.altKey || cardButtons.length === 0) return;

  if (keyboardActive && e.key === 'Enter' && (document.activeElement === searchInput || document.activeElement === document.body)) {
    e.preventDefault();
    void copyCardAt(selectedIndex);
    return;
  }
  if (!e.key.startsWith('Arrow')) return;

  const inSearch = document.activeElement === searchInput;
  if (inSearch && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !keyboardActive) return;
  if (inSearch && e.key === 'ArrowUp') return;

  e.preventDefault();
  const cols = gridCols();
  if (!keyboardActive) {
    keyboardActive = true;
    selectedIndex = 0;
  } else if (e.key === 'ArrowRight') {
    selectedIndex = Math.min(cardButtons.length - 1, selectedIndex + 1);
  } else if (e.key === 'ArrowLeft') {
    selectedIndex = Math.max(0, selectedIndex - 1);
  } else if (e.key === 'ArrowDown' && selectedIndex + cols < cardButtons.length) {
    selectedIndex += cols;
  } else if (e.key === 'ArrowUp') {
    if (selectedIndex < cols) {
      keyboardActive = false;
      searchInput.focus({ preventScroll: true });
    } else {
      selectedIndex -= cols;
    }
  }
  syncKeyboardSelection(true);
});

applyLocale(locale, false);
updateClearBtn();
void client.boot();
