import type { BrowseResponse, DisplayItem } from '@kaori/contract/client';
import { boundedUncacheableQuery, estimateDisplayCells, scrubTelemetryQuery } from '@kaori/contract/text';
import { requestBrowse, toggleFilter, type BrowseRoute, type Filter } from './browse.js';
import { byId, markMoved, moveIndex, REPEAT_MS } from './dom.js';
import { BROWSE, SEARCH, type Locale } from './i18n.js';
import type { SearchViewState } from './search-client.js';

/** Wider faces would leave a phone with a single one to look at. */
const PEEK_CELLS = 16;

/** The sheet owns a draft. Closing it must not change the search, URL or current page. */
export function setupBrowsePanel(locale: Locale, apply: (route: BrowseRoute) => void) {
  const t = BROWSE[locale];
  const dialog = byId<HTMLDialogElement>('browse');
  const guide = byId('browse-guide');
  const error = byId('browse-error');
  const reset = byId<HTMLButtonElement>('browse-reset');
  const shuffle = byId<HTMLButtonElement>('browse-shuffle');
  const commit = byId<HTMLButtonElement>('browse-apply');
  const count = byId('browse-count');
  const live = byId('browse-live');
  const peeks = byId('browse-peeks');
  const options = [...dialog.querySelectorAll<HTMLButtonElement>('.option')];
  const keyOf = (button: HTMLButtonElement) => button.dataset.filter as Filter;
  const number = new Intl.NumberFormat(locale);
  let draft: Filter[] = [];
  let current: SearchViewState;
  let query = '';
  let lang = '';
  let active: AbortController | undefined;
  let counts: BrowseResponse | undefined;
  /** Surprise pressed before the counts arrived. */
  let queued = false;
  /** Counting again after undo or retry, which must not run on into apply. */
  let recovering = false;
  let pressedAt = 0;

  function describe(key?: Filter) {
    const pick = key ?? draft.at(-1);
    guide.textContent = !key && counts?.total === 0 ? t.empty : pick ? byId(`about-${pick}`).textContent : t.guide;
  }

  function fitExamples() {
    if (!dialog.open) return;
    for (const glyph of dialog.querySelectorAll<HTMLElement>('.example .kao')) {
      const width = glyph.parentElement!.clientWidth;
      glyph.style.transform = glyph.scrollWidth > width ? `scale(${width / glyph.scrollWidth})` : '';
    }
  }
  new ResizeObserver(fitExamples).observe(dialog);

  function show(data: BrowseResponse, items: DisplayItem[]) {
    counts = data;
    const entries = [...data.categories, ...data.topics, ...data.styles];
    for (const button of options) {
      const { count: total, example } = entries.find(item => item.key === keyOf(button))!;
      button.querySelector('.count')!.textContent = number.format(total);
      button.querySelector('.kao')!.textContent = example ?? '';
      button.classList.toggle('is-empty', !total);
    }
    const total = number.format(data.total);
    // Without AI, a search keeps only its matches, so its total is not the whole collection.
    const partial = draft.length || data.mode === 'lexical-fallback';
    count.textContent = data.total ? (partial ? t.apply : t.applyAll)(total) : draft.length ? t.undo : t.close;
    // Name the picks too: a surprise would otherwise only be heard as a number.
    live.textContent = [...draft.map(key => byId(`label-${key}`).firstElementChild!.textContent), data.total ? t.count(total) : t.empty].join(', ');
    const faces = items.map(item => item.text).filter(text => estimateDisplayCells(text) <= PEEK_CELLS);
    peeks.replaceChildren(...(faces.length ? faces : [items[0]?.text ?? '( ´•ᴗ•;ก)']).map((text, i) => {
      const face = document.createElement('span');
      face.className = 'kao';
      face.textContent = text;
      face.style.setProperty('--i', String(i));
      return face;
    }));
    dialog.dataset.pending = 'false';
    describe();
    fitExamples();
    if (queued) surprise();
  }

  async function refresh(recover = false) {
    active?.abort();
    recovering = recover;
    counts = undefined;
    queued = false;
    error.hidden = true;
    guide.hidden = false;
    reset.hidden = !draft.length;
    describe();
    for (const button of options) {
      // One Tab stop per shelf: its first pick, or its first face.
      const shelf = options.filter(item => item.parentElement === button.parentElement);
      const stop = shelf.find(item => draft.includes(keyOf(item))) ?? shelf[0];
      button.tabIndex = button === stop ? 0 : -1;
      button.setAttribute('aria-pressed', String(draft.includes(keyOf(button))));
    }
    if (current.browse && current.query === query && current.route?.filters === draft) return show(current.browse, current.items);
    const controller = active = new AbortController();
    dialog.dataset.pending = 'true';
    // Quick replies swap one number for the next. Slow ones must not leave the old number up.
    const late = setTimeout(() => { count.textContent = t.loading; }, 140);
    try {
      const { browse, items } = await requestBrowse({ filters: draft, page: 1 }, {
        lang: query ? lang : locale, locale, signal: controller.signal, preview: true,
        query: scrubTelemetryQuery(query) ?? boundedUncacheableQuery(query),
      });
      if (!controller.signal.aborted) show(browse, items);
    } catch {
      if (controller.signal.aborted) return;
      error.hidden = false;
      guide.hidden = true;
      count.textContent = SEARCH[locale].retryLabel;
      dialog.dataset.pending = 'false';
    } finally {
      clearTimeout(late);
    }
  }

  function choose(key: Filter) {
    draft = toggleFilter(draft, key);
    void refresh();
  }

  function undo() {
    draft = draft.slice(0, -1);
    void refresh(true);
  }

  const reveal = (key: Filter, behavior?: ScrollBehavior) =>
    options.find(button => keyOf(button) === key)!.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior });

  function close(event: MouseEvent) {
    markMoved();
    dialog.close();
    if (!event.detail) return;
    // WebKit draws a focus ring on the button it returns to, even after a tap.
    const opener = document.activeElement as HTMLElement;
    opener.blur();
    opener.focus({ preventScroll: true, focusVisible: false });
  }

  function surprise() {
    if (!counts) {
      if (!error.hidden) void refresh();
      queued = true;
      return;
    }
    // These counts already include the other picks, so any of these swaps leaves something to look at.
    const pool = [...counts.categories, ...counts.topics].filter(({ key, count: n }) => n && !draft.includes(key));
    const pick = pool[Math.floor(Math.random() * pool.length)];
    if (!pick) return undo();
    choose(pick.key);
    reveal(pick.key);
  }

  for (const button of options) {
    const key = keyOf(button);
    button.addEventListener('click', () => choose(key));
    button.addEventListener('focus', () => { if (button.matches(':focus-visible')) describe(key); });
    button.addEventListener('blur', () => describe());
    button.addEventListener('pointermove', event => { if (event.pointerType === 'mouse') describe(key); });
    button.addEventListener('pointerleave', () => describe());
    button.addEventListener('keydown', event => {
      if (!event.key.startsWith('Arrow')) return;
      event.preventDefault();
      const next = moveIndex(options.indexOf(button), event.key, options);
      if (next !== 'up') options[next]?.focus();
    });
  }
  shuffle.addEventListener('click', surprise);
  reset.addEventListener('click', () => {
    draft = [];
    void refresh();
    // This button is gone now. Keep the keyboard inside the sheet.
    options[0]!.focus({ preventScroll: true });
  });
  function press(event: MouseEvent) {
    const repeated = event.timeStamp - pressedAt < REPEAT_MS;
    pressedAt = event.timeStamp;
    if (!error.hidden) return void refresh(true);
    if (counts?.total === 0 && draft.length) return undo();
    if (repeated || (recovering && !counts)) return;
    close(event);
    if (current.route?.filters.length === draft.length && draft.every(key => current.route!.filters.includes(key))) return;
    apply({ filters: draft, page: 1 });
  }
  commit.addEventListener('click', press);
  peeks.addEventListener('click', press);
  byId('browse-close').addEventListener('click', close);
  // A press that starts inside and ends on the backdrop also reports a click on the dialog.
  let outside = false;
  dialog.addEventListener('pointerdown', event => { outside = event.target === dialog; });
  dialog.addEventListener('click', event => { if (outside && event.target === dialog) close(event); });
  dialog.addEventListener('close', () => { if (!dialog.open) active?.abort(); });

  return {
    dialog,
    open(state: SearchViewState, input: string, display: string, keyboard: boolean) {
      markMoved();
      current = state;
      draft = state.route?.filters ?? [];
      query = input.trim();
      lang = display;
      count.textContent = t.loading;
      dialog.showModal();
      void refresh();
      for (const shelf of dialog.querySelectorAll('.shelf, .shelves')) shelf.scrollTo({ left: 0, top: 0, behavior: 'instant' });
      for (const key of draft) reveal(key, 'instant');
      dialog.querySelector<HTMLButtonElement>('.option[tabindex="0"]')!.focus({ preventScroll: true, focusVisible: keyboard });
    },
  };
}
