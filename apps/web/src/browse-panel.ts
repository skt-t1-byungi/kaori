import type { CategoriesResponse } from '@kaori/contract/client';
import { boundedUncacheableQuery, scrubTelemetryQuery } from '@kaori/contract/text';
import { groupOf, requestCounts, toggleFilter, type BrowseRoute, type Group, type Filter } from './browse.js';
import { byId, moveIndex } from './dom.js';
import { BROWSE, SEARCH, type Locale } from './i18n.js';
import type { SearchViewState } from './search-client.js';

/** The sheet owns a draft. Closing it must not change the search, URL or current page. */
export function setupBrowsePanel(locale: Locale, apply: (route: BrowseRoute) => void) {
  const t = BROWSE[locale];
  const dialog = byId<HTMLDialogElement>('browse');
  const reset = byId<HTMLButtonElement>('browse-reset');
  const commit = byId<HTMLButtonElement>('browse-apply');
  const count = byId('browse-count');
  const error = byId('browse-error');
  const description = byId('browse-description');
  const scroll = dialog.querySelector<HTMLElement>('.scroll')!;
  const tabs = [...dialog.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
  const options = [...dialog.querySelectorAll<HTMLButtonElement>('[data-filter]')];
  const number = new Intl.NumberFormat(locale);
  let draft: Filter[] = [];
  let selected: Group = 'category';
  let current: SearchViewState;
  let query = '';
  let lang = '';
  let active: AbortController | undefined;

  function describe(key?: string) {
    description.textContent = key && selected !== 'style' ? byId(`about-${key}`).textContent : selected === 'style' ? t.many : t.one;
  }

  function fitExamples() {
    if (!dialog.open) return;
    const examples = scroll.querySelectorAll<HTMLElement>('[role="tabpanel"]:not([hidden]) .kao');
    for (const glyph of examples) {
      const width = glyph.parentElement!.clientWidth;
      glyph.style.transform = glyph.scrollWidth > width ? `scale(${width / glyph.scrollWidth})` : '';
    }
  }
  new ResizeObserver(fitExamples).observe(scroll);

  function switchTab(group: Group) {
    selected = group;
    for (const tab of tabs) {
      const on = tab.dataset.group === group;
      tab.setAttribute('aria-selected', String(on));
      tab.tabIndex = on ? 0 : -1;
      byId(tab.getAttribute('aria-controls')!).hidden = !on;
    }
    scroll.scrollTop = 0;
    describe();
    fitExamples();
  }

  function showCounts(data: CategoriesResponse) {
    const entries = [...data.categories, ...data.topics, ...data.styles];
    for (const button of options) {
      const option = entries.find(item => item.key === button.dataset.filter);
      const group = button.parentElement!.dataset.group as Group;
      const total = option?.count ?? data[`${group}_total`];
      button.querySelector('.count')!.textContent = number.format(total);
      const glyph = button.querySelector('.kao');
      if (glyph) glyph.textContent = option?.example ?? '';
    }
    const total = number.format(data.total);
    count.textContent = draft.length ? t.apply(total) : t.applyAll(total);
    commit.disabled = false;
    dialog.dataset.pending = 'false';
    fitExamples();
  }

  async function refresh() {
    active?.abort();
    error.hidden = true;
    description.hidden = false;
    reset.disabled = !draft.length;
    for (const tab of tabs) {
      const badge = tab.querySelector<HTMLElement>('.chosen')!;
      const n = draft.filter(key => groupOf(key) === tab.dataset.group).length;
      badge.hidden = !n;
      badge.textContent = String(n);
    }
    for (const button of options) {
      const key = button.dataset.filter as Filter;
      const on = key ? draft.includes(key) : !draft.some(key => groupOf(key) === button.parentElement!.dataset.group);
      button.setAttribute('aria-pressed', String(on));
      if (button.classList.contains('option')) button.tabIndex = on ? 0 : -1;
    }
    if (current.browse && current.query === query && current.route?.filters === draft) return showCounts(current.browse);
    const controller = active = new AbortController();
    commit.disabled = true;
    dialog.dataset.pending = 'true';
    count.textContent = t.loading;
    try {
      const data = await requestCounts(draft, {
        lang: query ? lang : locale, locale, signal: controller.signal,
        query: scrubTelemetryQuery(query) ?? boundedUncacheableQuery(query),
      });
      if (!controller.signal.aborted) showCounts(data);
    } catch {
      if (controller.signal.aborted) return;
      error.hidden = false;
      description.hidden = true;
      count.textContent = SEARCH[locale].retryLabel;
      commit.disabled = false;
    }
  }

  for (const [i, tab] of tabs.entries()) {
    tab.addEventListener('click', () => switchTab(tab.dataset.group as Group));
    tab.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
        : (i + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
      tabs[next]!.focus();
      tabs[next]!.click();
    });
  }
  for (const button of options) {
    const key = button.dataset.filter as Filter;
    button.addEventListener('click', () => {
      if (!button.classList.contains('option')) switchTab(groupOf(key));
      draft = key ? toggleFilter(draft, key) : draft.filter(item => groupOf(item) !== selected);
      describe(key);
      void refresh();
    });
    button.addEventListener('focus', () => describe(key));
    button.addEventListener('pointermove', () => describe(key));
    button.addEventListener('pointerleave', () => describe());
    button.addEventListener('keydown', event => {
      if (!event.key.startsWith('Arrow')) return;
      event.preventDefault();
      const list = [...button.parentElement!.querySelectorAll('button')];
      const next = moveIndex(list.indexOf(button), event.key, list);
      if (next === 'up') byId(`tab-${selected}`).focus();
      else list[next]?.focus();
    });
  }
  reset.addEventListener('click', () => {
    draft = [];
    describe();
    void refresh();
  });
  commit.addEventListener('click', () => {
    if (!error.hidden) return void refresh();
    dialog.close();
    if (current.route?.filters.length === draft.length && draft.every(key => current.route!.filters.includes(key))) return;
    apply({ filters: draft, page: 1 });
  });
  byId('browse-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', event => {
    if (event.target === dialog) dialog.close();
  });
  dialog.addEventListener('close', () => { if (!dialog.open) active?.abort(); });

  return {
    dialog,
    open(state: SearchViewState, input: string, display: string) {
      current = state;
      draft = state.route?.filters ?? [];
      query = input.trim();
      lang = display;
      dialog.showModal();
      switchTab(draft.length ? groupOf(draft.at(-1)!) : 'category');
      byId(`tab-${selected}`).focus({ preventScroll: true });
      void refresh();
    },
  };
}
