import { estimateDisplayCells, normalizeQuery } from '@kaori/contract/text';
import { COPY, detectInitialLocale, type Locale } from './i18n.js';
import { KaoriSearchClient, sendCopyTelemetry, type DisplayItem, type SearchViewState } from './search-client.js';

const LANG_KEY = 'kaori-lang';
const FACES = ['(=´ω`*=)♥', '(ﾉ´ з `)ノ♡', '(✿◠‿◠)', '✧(´∀`*)✧', '|•ω•`)っ'] as const;
const CARD_TONES = ['yellow', 'sky', 'pink', 'mint', 'lilac', 'peach', 'sky', 'yellow', 'lilac', 'mint', 'pink', 'peach'] as const;
const CONFETTI_COLORS = ['#f86796', '#ffde8d', '#98e8cb', '#9ecefc', '#dcc8fd', '#ff9f7f'] as const;
const REDUCED_MOTION = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

const CONFETTI_BG_SVG = `url("data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 240 124'>
    <rect x='14' y='16' width='9' height='4.5' rx='2' transform='rotate(-26 14 16)' fill='#f9a8c0' opacity='.72'/>
    <rect x='46' y='12' width='11' height='4' rx='2' transform='rotate(48 46 12)' fill='#c6aaf6' opacity='.72'/>
    <rect x='64' y='10' width='8' height='4' rx='2' transform='rotate(8 64 10)' fill='#ffd97d' opacity='.85'/>
    <circle cx='34' cy='38' r='2.8' fill='#ffd97d' opacity='.8'/>
    <circle cx='18' cy='62' r='4.5' fill='#98e8cb' opacity='.62'/>
    <path d='M30 105c7-6 3-14 10-16 5-1 8 6 2 9-5 2-4-8 4-13' fill='none' stroke='#f59eb8' stroke-width='2.1' stroke-linecap='round' opacity='.78'/>
    <rect x='66' y='99' width='9' height='4' rx='2' transform='rotate(-38 66 99)' fill='#9ecefc' opacity='.78'/>
    <circle cx='106' cy='107' r='2.5' fill='#ffd97d' opacity='.82'/>
    <rect x='134' y='103' width='10' height='4.5' rx='2' transform='rotate(34 134 103)' fill='#98e8cb' opacity='.75'/>
    <rect x='172' y='100' width='9' height='4' rx='2' transform='rotate(-22 172 100)' fill='#f9a8c0' opacity='.78'/>
    <rect x='194' y='88' width='8' height='3.8' rx='2' transform='rotate(28 194 88)' fill='#ffd97d' opacity='.85'/>
    <path d='M218 52l2.1 5 5.3.5-4 3.5 1.2 5.2-4.6-2.7-4.6 2.7 1.2-5.2-4-3.5 5.3-.5Z' fill='#c6aaf6' opacity='.65'/>
    <path d='M198 42l1.6 3.8 4 .4-3 2.7.9 3.9-3.5-2-3.5 2 .9-3.9-3-2.7 4-.4Z' fill='#f9a8c0' opacity='.65'/>
    <rect x='175' y='30' width='9' height='4' rx='2' transform='rotate(-45 175 30)' fill='#ff9f7f' opacity='.72'/>
    <circle cx='223' cy='96' r='3.6' fill='#ffd97d' opacity='.75'/>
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

function svgIcon(paths: string, viewBox = '0 0 20 20', size = 16): SVGSVGElement {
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
const titleStage = byId<HTMLDivElement>('title-stage');
const heroTitleEl = byId<HTMLHeadingElement>('hero-title');
const searchForm = byId<HTMLFormElement>('search-form');
const searchSticker = byId<HTMLButtonElement>('search-sticker');
const searchShell = byId<HTMLDivElement>('search-shell');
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
const promoTitleEl = byId<HTMLHeadingElement>('promo-title');
const promoSubEl = byId<HTMLParagraphElement>('promo-sub');
const promoGrid = byId<HTMLDivElement>('promo-grid');
const toastEl = byId<HTMLDivElement>('toast');

let locale: Locale = detectInitialLocale(storageGet(LANG_KEY));
let faceIndex = 0;
let currentState: SearchViewState = { query: '', normalizedQuery: '', mode: 'default', items: [], isPending: true, offline: false };
let selectedIndex = 0;
let keyboardActive = false;
let animateNextRender = true;
let lastRenderedIds = '';
let toastTimer: number | null = null;
let fitRafId: number | null = null;
const copiedTimers = new WeakMap<HTMLElement, number>();
const chipButtons = new Map<string, HTMLButtonElement>();
let cardButtons: HTMLButtonElement[] = [];

document.documentElement.style.setProperty('--confetti-bg', CONFETTI_BG_SVG);
const t = () => COPY[locale];

/* ---- Tactile Effects ---- */

function cycleFace(target?: HTMLElement): void {
  faceIndex = (faceIndex + 1) % FACES.length;
  const face = FACES[faceIndex]!;
  brandFaceEl.textContent = face;
  searchSticker.textContent = face;
  const node = target ?? searchSticker;
  node.classList.remove('is-wiggling');
  void node.offsetWidth;
  node.classList.add('is-wiggling');
}

function pulseHearts(): void {
  if (REDUCED_MOTION()) return;
  titleStage.classList.remove('is-cheering');
  void titleStage.offsetWidth;
  titleStage.classList.add('is-cheering');
}

function burstConfetti(host: HTMLElement): void {
  if (REDUCED_MOTION()) return;
  const layer = el('span', 'burst-layer');
  layer.setAttribute('aria-hidden', 'true');
  const pieces = 14;
  for (let i = 0; i < pieces; i++) {
    const angle = (Math.PI * 2 * i) / pieces + (Math.random() - 0.5) * 0.35;
    const dist = 38 + Math.random() * 44;
    const p = el('span', i % 3 === 0 ? 'burst-piece is-dot' : 'burst-piece');
    p.style.setProperty('--dx', `${Math.cos(angle) * dist}px`);
    p.style.setProperty('--dy', `${Math.sin(angle) * dist - 12}px`);
    p.style.setProperty('--rot', `${Math.round((Math.random() - 0.5) * 320)}deg`);
    p.style.setProperty('--c', CONFETTI_COLORS[i % CONFETTI_COLORS.length]!);
    p.style.animationDelay = `${Math.round(Math.random() * 45)}ms`;
    layer.append(p);
  }
  host.append(layer);
  window.setTimeout(() => layer.remove(), 700);
}

function markCopied(card: HTMLElement, durationMs = 1550): void {
  const prev = copiedTimers.get(card);
  if (prev !== undefined) clearTimeout(prev);
  card.classList.remove('is-copied');
  void card.offsetWidth;
  card.classList.add('is-copied');
  burstConfetti(card);
  copiedTimers.set(
    card,
    window.setTimeout(() => {
      card.classList.remove('is-copied');
      copiedTimers.delete(card);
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
  }, 1600);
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
  emptyReset.textContent = c.emptyReset;
  promoTitleEl.textContent = c.promoTitle;
  promoSubEl.textContent = c.promoSub;
  for (const b of langButtons) b.setAttribute('aria-pressed', String(b.dataset.lang === next));

  renderChips();
  updateActiveChip(currentState);
  renderPromo();
  updateWhisper(currentState);
  for (const btn of cardButtons) {
    const badge = btn.querySelector('.copied-pill');
    if (badge) badge.textContent = c.copiedBadge;
  }
  if (notifyClient) {
    animateNextRender = false;
    client.setLang(next);
  }
}

function updateClearBtn(): void {
  clearBtn.hidden = searchInput.value.length === 0;
}

function resetHome(wink = false): void {
  if (wink) cycleFace(brandFaceEl);
  keyboardActive = false;
  animateNextRender = true;
  searchInput.value = '';
  updateClearBtn();
  client.resetToDefault();
}

function renderChips(): void {
  chipButtons.clear();
  chipsRow.replaceChildren(
    ...t().chips.map((chip) => {
      const btn = el('button', `candy-chip tone-${chip.tone}`, chip.label);
      btn.type = 'button';
      btn.setAttribute('aria-pressed', 'false');
      btn.addEventListener('click', () => {
        const isAlreadyActive = normalizeQuery(chip.label) === currentState.normalizedQuery;
        if (isAlreadyActive) return resetHome(false);
        keyboardActive = false;
        animateNextRender = true;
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

function updateWhisper(state: SearchViewState): void {
  cardsGrid.dataset.pending = String(state.isPending);
  searchShell.dataset.pending = String(state.isPending);
  searchSticker.classList.toggle('is-thinking', state.isPending && Boolean(state.normalizedQuery));
  whisperEl.textContent = state.offline ? t().offline : state.isPending && state.normalizedQuery ? t().searching : '';
}

function classifyLen(text: string): 'normal' | 'medium' | 'long' | 'xlong' {
  const cells = estimateDisplayCells(text);
  return cells <= 9 ? 'normal' : cells <= 13 ? 'medium' : cells <= 17 ? 'long' : 'xlong';
}

function scheduleFitGlyphs(): void {
  if (fitRafId !== null) cancelAnimationFrame(fitRafId);
  fitRafId = requestAnimationFrame(() => {
    fitRafId = null;
    for (const card of cardButtons) {
      const wrap = card.querySelector<HTMLElement>('.kao-glyph-wrap');
      const glyph = card.querySelector<HTMLElement>('.kao-glyph');
      if (!wrap || !glyph) continue;
      glyph.style.transform = '';
      const avail = wrap.clientWidth - 6;
      if (avail > 0 && glyph.scrollWidth > avail) {
        glyph.style.transform = `scale(${Math.max(0.56, avail / glyph.scrollWidth).toFixed(3)})`;
      }
    }
  });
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
  const shouldPop = animateNextRender && sig !== lastRenderedIds && !REDUCED_MOTION();
  const isFreshSearch = Boolean(state.normalizedQuery) && sig !== lastRenderedIds && lastRenderedIds !== '';
  lastRenderedIds = sig;
  animateNextRender = true;

  cardButtons = state.items.map((item, i) => {
    const tone = CARD_TONES[i % CARD_TONES.length]!;
    const tilt = i % 2 === 0 ? '-1.7deg' : '2.1deg';
    const btn = el('button', shouldPop ? `kao-card card-${tone} is-entering` : `kao-card card-${tone}`);
    btn.type = 'button';
    btn.style.setProperty('--tilt', tilt);
    if (shouldPop) btn.style.animationDelay = `${Math.min(i * 26, 240)}ms`;
    const tagHint = item.tags.slice(0, 2).join(', ');
    btn.setAttribute('aria-label', tagHint ? `${item.text} ${c.copyLabel} (${tagHint})` : `${item.text} ${c.copyLabel}`);

    const confettiBg = el('span', 'kao-confetti-bg');
    confettiBg.setAttribute('aria-hidden', 'true');

    const copiedPill = el('span', 'copied-pill', c.copiedBadge);
    copiedPill.setAttribute('aria-hidden', 'true');

    const glyph = el('span', 'kao-glyph', item.text);
    glyph.dataset.len = classifyLen(item.text);

    const dot = el('span', 'corner-dot');
    dot.setAttribute('aria-hidden', 'true');

    btn.append(confettiBg, copiedPill, el('span', 'kao-glyph-wrap', glyph), dot);
    btn.addEventListener('click', () => void copyCardAt(i));
    return btn;
  });

  cardsGrid.replaceChildren(...cardButtons);
  selectedIndex = 0;
  syncKeyboardSelection(false);
  scheduleFitGlyphs();
  if (isFreshSearch) pulseHearts();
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
    preview: string;
    copyText: string;
    toastMsg: string;
    externalHref?: string;
    externalLabel?: string;
  }) => {
    const card = el('div', `win-card win-${opts.tone}`);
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

    const body = el('button', 'win-body', el('code', 'win-code', opts.preview));
    body.type = 'button';
    body.setAttribute('aria-label', `${opts.name} ${c.copyLabel}`);
    body.addEventListener('click', async () => {
      const ok = await writeClipboard(opts.copyText);
      if (ok) {
        markCopied(card, 1300);
        showToast(`${opts.name} · ${opts.toastMsg}`);
      } else {
        showToast(c.copyFailed);
      }
    });

    card.append(copiedPill, head, body);
    return card;
  };

  promoGrid.replaceChildren(
    makeWindow({
      tone: 'mint',
      icon: svgIcon('<path d="m4.5 6.5 4.2 3.5-4.2 3.5"/><path d="M10.5 14h5"/>'),
      name: 'CLI',
      preview: c.cliPreview,
      copyText: c.cliCopy,
      toastMsg: c.cmdCopyToast,
    }),
    makeWindow({
      tone: 'sky',
      icon: svgIcon('<circle cx="10" cy="10" r="7.2"/><path d="M2.8 10h14.4"/><path d="M10 2.8a11 11 0 0 1 0 14.4 11 11 0 0 1 0-14.4Z"/>'),
      name: 'HTTP API',
      preview: c.apiPreview,
      copyText: curlCmd,
      toastMsg: c.cmdCopyToast,
      externalHref: apiUrl,
      externalLabel: c.apiOpenLabel,
    }),
    makeWindow({
      tone: 'coral',
      icon: svgIcon('<path d="M7.5 7.5V5.2a2.2 2.2 0 1 0-2.2 2.3H14.7a2.2 2.2 0 1 0-2.2-2.3v9.6a2.2 2.2 0 1 0 2.2-2.3H5.3a2.2 2.2 0 1 0 2.2 2.3V7.5Z"/>'),
      name: 'Raycast',
      preview: c.rayPreview,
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
  updateWhisper(state);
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
  cycleFace(searchSticker);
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
  animateNextRender = true;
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

addEventListener('resize', scheduleFitGlyphs, { passive: true });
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
