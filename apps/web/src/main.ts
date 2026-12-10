import { estimateDisplayCells, normalizeQuery } from '@kaori/contract/text';
import { KaoriSearchClient, sendCopyTelemetry, type DisplayItem, type SearchViewState } from './search-client.js';

type VibeChip = { id: string; label: string; action: 'reset' | 'query' | 'random' };
type RecentEntry = { id: string; text: string; category: string; tags: string[] };

const THEME_KEY = 'kaori-theme';
const RECENT_KEY = 'kaori-recent-v1';
const MAX_RECENT = 8;

const VIBE_CHIPS: readonly VibeChip[] = [
  { id: 'all', label: '전체', action: 'reset' },
  { id: 'happy', label: '기쁨', action: 'query' },
  { id: 'grateful', label: '감사', action: 'query' },
  { id: 'shy', label: '머쓱', action: 'query' },
  { id: 'frustrated', label: '억울', action: 'query' },
  { id: 'ironic-smile', label: '겉으론 웃는데 속으론 빡침', action: 'query' },
  { id: 'ai-rewrite', label: 'AI가 코드 갈아엎음', action: 'query' },
  { id: 'pr-review', label: '눈치 보며 PR 리뷰', action: 'query' },
  { id: 'server-down', label: '서버 터짐', action: 'query' },
  { id: 'leave-work', label: '퇴근하고 싶다', action: 'query' },
  { id: 'random', label: '랜덤', action: 'random' },
];

const CHECK_SVG = `<svg viewBox="0 0 14 14" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m2.8 7.3 2.7 2.7 5.7-6"/></svg>`;

function byId<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing #${id}`);
  return node as T;
}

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
const catalogMetaEl = byId<HTMLSpanElement>('catalog-meta');
const themeToggleBtn = byId<HTMLButtonElement>('theme-toggle');
const searchInput = byId<HTMLInputElement>('search-input');
const clearBtn = byId<HTMLButtonElement>('clear-btn');
const searchKbd = byId<HTMLElement>('search-kbd');
const statusPill = byId<HTMLDivElement>('status-pill');
const statusModeEl = byId<HTMLSpanElement>('status-mode');
const statusDetailEl = byId<HTMLSpanElement>('status-detail');
const chipsTrack = byId<HTMLDivElement>('chips-track');
const recentSection = byId<HTMLElement>('recent-section');
const recentTrack = byId<HTMLDivElement>('recent-track');
const recentClearBtn = byId<HTMLButtonElement>('recent-clear');
const resultsGrid = byId<HTMLDivElement>('results-grid');
const emptyState = byId<HTMLDivElement>('empty-state');
const emptyTitle = byId<HTMLParagraphElement>('empty-title');
const emptyResetBtn = byId<HTMLButtonElement>('empty-reset');
const emptyRandomBtn = byId<HTMLButtonElement>('empty-random');
const footerTechEl = byId<HTMLSpanElement>('footer-tech');
const footerBundleEl = byId<HTMLSpanElement>('footer-bundle');
const snippetsPanel = byId<HTMLDivElement>('snippets-panel');
const toastEl = byId<HTMLDivElement>('toast');
const toastKaoEl = byId<HTMLSpanElement>('toast-kao');
const toastMsgEl = byId<HTMLSpanElement>('toast-msg');

let currentState: SearchViewState = {
  query: '', normalizedQuery: '', mode: 'default', items: [],
  totalCatalogCount: 0, bundleVersion: null, modelLabel: null,
  latencyMs: null, cacheStatus: null, isPending: false, offline: false,
};
let selectedIndex = 0;
let isGridNavActive = false;
let toastTimer: number | null = null;
let fitRafId: number | null = null;
const copiedTimers = new WeakMap<HTMLElement, number>();
const chipButtons = new Map<string, HTMLButtonElement>();
let cardButtons: HTMLButtonElement[] = [];
let recentItems: RecentEntry[] = loadRecentItems();

/* ---- Theme ---- */

const isDarkTheme = (): boolean => {
  const explicit = document.documentElement.dataset.theme;
  return explicit ? explicit === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
};

function updateThemeButtonLabel(): void {
  const label = isDarkTheme() ? '라이트 테마로 전환' : '다크 테마로 전환';
  themeToggleBtn.setAttribute('aria-label', label);
  themeToggleBtn.title = label;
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
        tags: Array.isArray(r.tags) ? r.tags.filter((t): t is string => typeof t === 'string') : [],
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
      btn.setAttribute('aria-label', `${entry.text} 다시 복사`);
      btn.addEventListener('click', () => void copyTextWithFeedback(entry.text, btn, entry.text, '복사됨'));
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
    // Fallback for restricted clipboard permissions / non-secure contexts.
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

function showToast(primary: string, message = '복사됨'): void {
  toastKaoEl.textContent = primary;
  toastMsgEl.textContent = message;
  toastEl.dataset.visible = 'true';
  if (toastTimer !== null) clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastEl.dataset.visible = 'false';
    toastTimer = null;
  }, 1600);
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
  showToast(primary, ok ? msg : '복사 권한을 확인해 주세요');
  return ok;
}

async function copyResultAt(index: number): Promise<void> {
  const item = currentState.items[index];
  if (!item) return;
  setSelectedIndex(index, false);
  await copyTextWithFeedback(item.text, cardButtons[index] ?? null, item.text, '복사됨');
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
      const avail = wrap.clientWidth - 2;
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

const resetSearch = (): void => {
  isGridNavActive = false;
  searchInput.value = '';
  updateInputControls();
  client.resetToDefault();
  focusSearchInput(false);
};

const triggerRandom = (): void => {
  isGridNavActive = false;
  searchInput.value = '';
  updateInputControls();
  void client.loadRandom();
};

function updateInputControls(): void {
  const hasText = searchInput.value.length > 0;
  clearBtn.hidden = !hasText;
  searchKbd.textContent = hasText ? 'Esc' : document.activeElement === searchInput ? '↵' : '/';
}

function renderChips(): void {
  chipsTrack.replaceChildren(
    ...VIBE_CHIPS.map((chip) => {
      const btn = el('button', chip.action === 'random' ? 'chip chip-random' : 'chip');
      btn.type = 'button';
      btn.setAttribute('aria-pressed', String(chip.id === 'all'));
      if (chip.action === 'random') {
        const icon = el('span', 'chip-dice', '↻');
        icon.setAttribute('aria-hidden', 'true');
        btn.append(icon);
      }
      btn.append(el('span', undefined, chip.label));
      btn.addEventListener('click', () => {
        if (chip.action === 'reset') return resetSearch();
        if (chip.action === 'random') return triggerRandom();
        isGridNavActive = false;
        searchInput.value = chip.label;
        updateInputControls();
        client.searchImmediate(chip.label);
      });
      chipButtons.set(chip.id, btn);
      return btn;
    }),
  );
}

function updateActiveChip(state: SearchViewState): void {
  for (const chip of VIBE_CHIPS) {
    const active =
      state.mode === 'random'
        ? chip.action === 'random'
        : !state.normalizedQuery
          ? chip.action === 'reset'
          : chip.action === 'query' && normalizeQuery(chip.label) === state.normalizedQuery;
    chipButtons.get(chip.id)?.setAttribute('aria-pressed', String(active));
  }
}

function updateStatusPill(state: SearchViewState): void {
  statusPill.dataset.mode = state.mode;
  statusPill.dataset.pending = String(state.isPending);
  resultsGrid.dataset.pending = String(state.isPending);
  const count = state.items.length;
  const ms = state.latencyMs !== null ? `${state.latencyMs}ms` : null;

  statusModeEl.textContent = state.offline
    ? 'offline'
    : state.isPending
      ? 'searching'
      : state.mode === 'lexical-fallback'
        ? 'lexical'
        : state.mode;

  statusDetailEl.textContent = state.offline
    ? 'API 연결을 확인해 주세요'
    : state.isPending
      ? '뉘앙스 찾는 중…'
      : state.mode === 'semantic'
        ? [`${count}건`, ms, state.cacheStatus].filter(Boolean).join(' · ')
        : state.mode === 'lexical-fallback'
          ? [`${count}건`, ms, 'fallback'].filter(Boolean).join(' · ')
          : state.mode === 'random'
            ? [`${count}건`, ms].filter(Boolean).join(' · ')
            : state.totalCatalogCount > count
              ? `추천 ${count} / ${state.totalCatalogCount}개`
              : `${count}개`;

  if (state.totalCatalogCount > 0) catalogMetaEl.textContent = `${state.totalCatalogCount} faces`;
  if (state.modelLabel) footerTechEl.textContent = state.modelLabel;
  if (state.bundleVersion) footerBundleEl.textContent = `· v${state.bundleVersion}`;
}

function uniqueTags(tags: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    const t = raw.trim();
    if (!t || seen.has(t.toLowerCase())) continue;
    seen.add(t.toLowerCase());
    out.push(t);
    if (out.length === 3) break;
  }
  return out;
}

function renderResults(state: SearchViewState): void {
  if (state.isPending && cardButtons.length > 0) return;
  cardButtons = [];
  if (state.items.length === 0) {
    resultsGrid.hidden = true;
    resultsGrid.replaceChildren();
    emptyState.hidden = state.isPending;
    const q = state.query.trim();
    emptyTitle.textContent = state.offline
      ? '검색 서버에 연결할 수 없어요'
      : q
        ? `‘${q}’에 딱 맞는 얼굴을 못 찾았어요`
        : '표시할 카모지가 없어요';
    selectedIndex = 0;
    return;
  }

  emptyState.hidden = true;
  resultsGrid.hidden = false;

  const cards = state.items.map((item, i) => {
    const tags = uniqueTags(item.tags);
    const btn = el('button', 'kao-card');
    btn.type = 'button';
    btn.dataset.index = String(i);
    btn.setAttribute('aria-label', tags.length ? `${item.text} 복사 (${tags.join(', ')})` : `${item.text} 복사`);
    btn.title = item.score !== undefined ? `${item.category} · ${item.score.toFixed(3)}` : item.category;

    const hint = el('span', 'kao-badge kao-badge-hint', i === 0 ? '↵' : '복사');
    hint.setAttribute('aria-hidden', 'true');

    const copied = el('span', 'kao-badge kao-badge-copied');
    copied.setAttribute('aria-hidden', 'true');
    copied.innerHTML = CHECK_SVG;
    copied.append(el('span', undefined, '복사됨'));

    const glyph = el('span', 'kao-glyph', item.text);
    glyph.dataset.len = classifyLength(item.text);

    const tagsEl = el('span', 'kao-tags', ...tags.map((t) => el('span', 'kao-tag', t)));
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

function setSelectedIndex(nextIndex: number, scroll: boolean): void {
  if (cardButtons.length === 0) {
    selectedIndex = 0;
    return;
  }
  selectedIndex = Math.max(0, Math.min(cardButtons.length - 1, nextIndex));
  cardButtons.forEach((btn, i) => {
    const active = i === selectedIndex;
    btn.classList.toggle('is-selected', active);
    if (active) btn.setAttribute('aria-current', 'true');
    else btn.removeAttribute('aria-current');
    const hint = btn.querySelector<HTMLElement>('.kao-badge-hint');
    if (hint) hint.textContent = active ? '↵' : '복사';
  });
  if (scroll) cardButtons[selectedIndex]?.scrollIntoView({ block: 'nearest' });
}

function measureGridColumns(): number {
  const top = cardButtons[0]?.getBoundingClientRect().top;
  if (top === undefined) return 1;
  const cols = cardButtons.findIndex((card, i) => i > 0 && Math.abs(card.getBoundingClientRect().top - top) > 4);
  return cols === -1 ? cardButtons.length : cols;
}

function renderSnippets(): void {
  const origin = location.origin;
  const snippets = [
    ['CLI', 'kaori "겉으론 웃는데 속으론 빡침" -1 | pbcopy\n# （ˆᴗˆ）#'],
    ['API (curl)', `curl -sG "${origin}/v1/search" \\\n  --data-urlencode "q=눈치 보며 PR 리뷰" \\\n  --data-urlencode "limit=5"`],
    ['MCP (Streamable HTTP)', JSON.stringify({ mcpServers: { kaori: { url: `${origin}/mcp` } } }, null, 2)],
  ] as const;

  snippetsPanel.replaceChildren(
    ...snippets.map(([title, code]) => {
      const copyBtn = el('button', 'snippet-copy', '복사');
      copyBtn.type = 'button';
      copyBtn.setAttribute('aria-label', `${title} 스니펫 복사`);
      copyBtn.addEventListener('click', async () => {
        const ok = await writeClipboard(code);
        if (ok) {
          copyBtn.textContent = '복사됨';
          flashCopied(copyBtn, 1200, () => {
            copyBtn.textContent = '복사';
          });
        }
        showToast(title, ok ? '스니펫 복사됨' : '복사 권한을 확인해 주세요');
      });
      const pre = el('pre', 'snippet-code', el('code', undefined, code));
      return el('div', 'snippet-card', el('div', 'snippet-head', el('span', 'snippet-title', title), copyBtn), pre);
    }),
  );
}

/* ---- Wiring & Keyboard Navigation ---- */

const client = new KaoriSearchClient((state) => {
  currentState = state;
  updateStatusPill(state);
  updateActiveChip(state);
  renderResults(state);
});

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

for (const btn of [clearBtn, brandResetBtn, emptyResetBtn]) btn.addEventListener('click', resetSearch);
emptyRandomBtn.addEventListener('click', triggerRandom);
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

  if (mod && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    isGridNavActive = false;
    return focusSearchInput(true);
  }
  const editable = e.target instanceof HTMLElement && (/^(INPUT|TEXTAREA)$/.test(e.target.tagName) || e.target.isContentEditable);
  if (e.key === '/' && !mod && !e.altKey && !editable) {
    e.preventDefault();
    isGridNavActive = false;
    return focusSearchInput(true);
  }
  if (e.key === 'Escape') {
    if (searchInput.value || currentState.mode === 'random') {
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
  if (active instanceof HTMLElement && !inSearch && !onCard && active !== document.body && active !== document.documentElement && active.closest('button,a,summary,input,textarea,select')) {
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
  else if (e.key === 'ArrowDown') {
    if (Math.floor(selectedIndex / cols) * cols + cols < cardButtons.length) {
      next = Math.min(cardButtons.length - 1, selectedIndex + cols);
    }
  } else if (e.key === 'ArrowUp') {
    if (selectedIndex < cols) {
      isGridNavActive = false;
      setSelectedIndex(selectedIndex, true);
      if (onCard) focusSearchInput(false);
      return;
    }
    next = Math.max(0, selectedIndex - cols);
  }

  isGridNavActive = true;
  setSelectedIndex(next, true);
  if (onCard) cardButtons[next]?.focus({ preventScroll: true });
});

updateThemeButtonLabel();
renderChips();
renderRecentStrip();
renderSnippets();
updateInputControls();
focusSearchInput(false);
void client.boot();
