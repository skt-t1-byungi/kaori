// pnpm --filter @kaori/web test:browse [--webkit]
// Route the built site and real API in-process. No external requests, D1, remote AI or system clipboard.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium, webkit } from 'playwright-core';
import { CATEGORY_LABELS, STYLE_LABELS, TOPIC_LABELS } from '@kaori/contract/client';
import { createApp } from '../../api/src/app.ts';
import { REPEAT_MS } from '../src/dom.ts';

const data = path => readFileSync(new URL(`../../../data/${path}`, import.meta.url));
const json = path => JSON.parse(data(path));
const catalog = json('published/catalog.json');
const app = createApp({
  catalog, manifest: json('published/manifest.json'), vectors: new Int8Array(data('published/vectors_int8.bin')),
  captions: json('factory/display-captions.json'), latestMemes: json('factory/latest-memes.json'),
});
const origin = 'http://127.0.0.1';
const useWebKit = process.argv.includes('--webkit');
const browser = useWebKit ? await webkit.launch({ executablePath: process.env.WEBKIT_EXECUTABLE_PATH })
  : await chromium.launch({ channel: 'chrome' });
const tasks = [
  [['grateful', 'animal'], row => row.category === 'grateful' && row.topics?.includes('animal')],
  [['greeting', 'plain'], row => row.category === 'greeting' && !row.traits.has_emoji],
  [['comfort', 'multi'], row => row.category === 'comfort' && row.styles?.includes('multi')],
  [['celebration', 'short'], row => row.category === 'celebration' && row.traits.display_cells <= 12],
];
// Find a genuinely empty pair with nonempty individual choices, independently of the API.
const empty = Object.keys(CATEGORY_LABELS.ko).flatMap(category =>
  Object.keys(TOPIC_LABELS.ko).map(topic => [category, topic])).find(([category, topic]) =>
    catalog.some(row => row.category === category) && catalog.some(row => row.topics?.includes(topic)) &&
    !catalog.some(row => row.category === category && row.topics?.includes(topic)));

async function run(locale, touch) {
  const page = await browser.newPage({
    hasTouch: touch, isMobile: touch, reducedMotion: 'reduce',
    viewport: touch ? { width: 375, height: 750 } : { width: 1200, height: 760 },
  });
  page.setDefaultTimeout(4000);
  const errors = [];
  let delay = 0;
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(forceFetch => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => { window.lastCopy = text; } } });
    // Playwright's WebKit interceptor strips blob bodies. Also exercise the keepalive fallback.
    if (forceFetch) Object.defineProperty(navigator, 'sendBeacon', { value: () => false });
  }, useWebKit);
  await page.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname.startsWith('/v1/')) {
      if (delay) await new Promise(resolve => setTimeout(resolve, delay));
      const res = await app.fetch(new Request(url, { method: request.method(), body: request.postData() }), {});
      return route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: Buffer.from(await res.arrayBuffer()) });
    }
    const path = url.pathname.endsWith('/') ? url.pathname + 'index.html' : url.pathname;
    return route.fulfill({ path: 'dist' + path });
  });

  const home = origin + (locale === 'ko' ? '/' : `/${locale}/`);
  const click = selector => touch ? page.tap(selector) : page.click(selector);
  // Presses right after the view moved count as the second half of a double press.
  const pause = () => page.waitForTimeout(REPEAT_MS + 20);
  const settled = async () => {
    await page.waitForSelector('#cards-grid[aria-busy="false"]');
    await pause();
  };
  const ready = () => page.waitForSelector('#browse[data-pending="false"]');
  const openSheet = async () => {
    await click('#browse-open');
    await ready();
    await pause();
  };
  const glyphs = () => page.locator('.kao-card:visible .kao-glyph').allTextContents();
  const choose = async filters => {
    await page.goto(home);
    await settled();
    assert.equal((await glyphs()).length, 12);
    await openSheet();
    if (!touch && !filters.length) {
      await page.waitForSelector('[data-filter="happy"]:focus');
      await page.keyboard.press('ArrowRight');
      await page.waitForSelector('[data-filter="playful"]:focus');
      // Each shelf is one Tab stop.
      await page.keyboard.press('Tab');
      await page.waitForSelector('[data-filter="animal"]:focus');
      await page.keyboard.press('ArrowUp');
      await page.waitForSelector('[data-filter="celebration"]:focus');
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Enter');
      await page.waitForSelector('[data-filter="animal"][aria-pressed="true"]');
      await page.keyboard.press('Escape');
      await page.waitForSelector('#browse-open:focus');
      assert.equal(new URL(page.url()).search, '');
      await openSheet();
      assert.equal(await page.getAttribute('[data-filter="animal"]', 'aria-pressed'), 'false');
    }
    for (const [axis, labels] of [['category', CATEGORY_LABELS], ['topic', TOPIC_LABELS], ['style', STYLE_LABELS]]) {
      const rendered = await page.locator(`[data-group="${axis}"] .option-label > span:first-child`).allTextContents();
      assert.deepEqual(rendered, Object.values(labels[locale]));
    }
    for (const key of filters) {
      await click(`.option[data-filter="${key}"]`);
      await ready();
      assert.equal(await page.getAttribute(`.option[data-filter="${key}"]`, 'aria-pressed'), 'true');
    }
    const label = await page.textContent('#browse-count');
    assert.equal(await page.getByRole('button', { name: label, exact: true }).count(), 1, 'The counter must name its button');
    const total = Number(label.replace(/\D/g, ''));
    await click('#browse-apply');
    await settled();
    assert.equal(await page.inputValue('#search-input'), '');
    assert.equal(await page.isVisible('#status-reset'), false);
    assert.equal(await page.isVisible('#clear-filters'), filters.length > 1);
    assert.equal(await page.locator('.chips-row button:visible').count(), 5, 'Browsing must not change the search area');
    return total;
  };
  const copy = async (rows, number = 1) => {
    const visible = await glyphs();
    assert.ok(visible.length && visible.length <= 12);
    assert.equal(visible.length, new Set(visible).size);
    for (const face of visible) assert.ok(rows.some(row => row.text === face), `unexpected ${face}`);
    const index = !touch && visible.length > 1 ? 1 : 0;
    const event = page.waitForResponse(res => res.url().endsWith('/v1/events/copy'));
    if (touch) await page.tap('#card-0');
    else {
      // Start at the real dialog return target. A virtual highlight must not reopen the dialog on Enter.
      if (number === 1) {
        await page.focus('#browse-open');
        await page.keyboard.press('ArrowDown');
      }
      await page.waitForSelector('#card-0:focus');
      if (index) await page.keyboard.press('ArrowRight');
      await page.keyboard.press('Enter');
    }
    const res = await event;
    assert.equal(res.status(), 204);
    assert.deepEqual(res.request().postDataJSON(), {
      surface: 'browse', id: rows.find(row => row.text === visible[index]).id,
      page: number, position: index + 1, mode: 'default',
    });
    assert.equal(await page.evaluate(() => window.lastCopy), visible[index]);
    assert.equal(await page.locator('.kao-card.is-copied').count(), 1);
  };

  for (const [filters, matches] of tasks) {
    const expected = catalog.filter(matches);
    assert.ok(expected.length, `Missing sample for ${filters}`);
    assert.equal(await choose(filters), expected.length);
    await copy(expected);
  }
  assert.ok(empty, 'Need an empty category/topic pair');
  // The sheet takes back the last pick instead of applying an empty mix. Shared links can still show one.
  await page.goto(`${home}?category=${empty[0]}&topic=${empty[1]}`);
  await settled();
  await openSheet();
  assert.equal(await page.getAttribute(`.option[data-filter="${empty[1]}"]`, 'aria-pressed'), 'true');
  await click('#browse-apply');
  await page.waitForSelector(`.option[data-filter="${empty[1]}"][aria-pressed="false"]`);
  await ready();
  assert.equal(Number((await page.textContent('#browse-count')).replace(/\D/g, '')), catalog.filter(row => row.category === empty[0]).length);
  // A slow reply must neither leave the old number up nor swallow a surprise pick.
  delay = 400;
  await click('.option[data-filter="plain"]');
  await click('#browse-shuffle');
  await page.waitForFunction(() => !/\d/.test(document.getElementById('browse-count').textContent));
  await page.waitForFunction(() => document.getElementById('browse').dataset.pending === 'false' && /\d/.test(document.getElementById('browse-count').textContent));
  const surprised = await page.locator('.option[aria-pressed="true"]').evaluateAll(list => list.map(b => b.dataset.filter));
  assert.ok(surprised.includes('plain') && surprised.some(key => key !== 'plain' && key !== empty[0]), `No surprise in ${surprised}`);
  delay = 0;
  await page.keyboard.press('Escape');

  // Double presses must neither copy the card that slides under the pointer nor run undo on into apply.
  const twice = async selector => {
    const box = await page.locator(selector).boundingBox();
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    for (let i = 0; i < 2; i++) {
      await (touch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
      await page.waitForTimeout(150);
    }
  };
  await page.evaluate(() => { window.lastCopy = undefined; });
  await openSheet();
  await twice('#browse-apply');
  assert.equal(await page.isVisible('#browse'), true, 'Undo ran on into apply');
  await page.keyboard.press('Escape');
  await twice('#browse-open');
  assert.equal(await page.isVisible('#browse'), true);
  assert.equal(await page.locator('.option[aria-pressed="true"]').count(), 2);
  await page.keyboard.press('Escape');
  // Undo on a slow connection, pressed again before the count arrives.
  delay = 800;
  await pause();
  await click('#browse-open');
  await pause();
  await click('#browse-apply');
  await page.waitForTimeout(500);
  await click('#browse-apply');
  assert.equal(await page.isVisible('#browse'), true, 'A slow undo ran on into apply');
  await ready();
  delay = 0;
  await page.keyboard.press('Escape');
  // Leaving the picks as they are only closes the sheet, but cards still take the button's place.
  await page.goto(`${home}?category=love&topic=animal&style=short`);
  await settled();
  await openSheet();
  await twice('#browse-apply');
  await pause();
  assert.equal(await page.isVisible('#browse'), false);
  await twice('#active-filters button:first-child');
  await settled();
  assert.equal(new URL(page.url()).search, '?topic=animal&style=short');
  await page.goto(`${home}?category=love`);
  await settled();
  await page.locator('#browse-next').scrollIntoViewIfNeeded();
  await twice('#browse-next');
  await settled();
  assert.equal(new URL(page.url()).searchParams.get('page'), '2');
  assert.equal(await page.evaluate(() => window.lastCopy), undefined, 'A double press copied a card');
  await page.goto(`${home}?category=${empty[0]}&topic=${empty[1]}`);
  await settled();

  await click('#empty-actions button:first-child');
  await settled();
  assert.equal(new URL(page.url()).searchParams.get('topic'), null);
  await copy(catalog.filter(row => row.category === empty[0]));

  // Surprise picks change one choice at a time and must always leave a face to meet.
  await openSheet();
  for (let i = 0; i < 12; i++) {
    const before = await page.locator('.option[aria-pressed="true"]').evaluateAll(list => list.map(b => b.dataset.filter));
    await click('#browse-shuffle');
    await ready();
    const picks = await page.locator('.option[aria-pressed="true"]').evaluateAll(list => list.map(b => b.dataset.filter));
    assert.equal(picks.filter(key => !before.includes(key)).length, 1);
    const [category, topic] = [CATEGORY_LABELS, TOPIC_LABELS].map(labels => picks.find(key => key in labels.ko));
    const rows = catalog.filter(row => (!category || row.category === category) && (!topic || row.topics?.includes(topic)));
    assert.ok(rows.length, `Nothing to meet for ${picks}`);
    for (const face of await page.locator('#browse-peeks .kao').allTextContents()) assert.ok(rows.some(row => row.text === face));
  }
  await page.keyboard.press('Escape');

  assert.equal(await choose([]), catalog.length);
  const first = await glyphs();
  await page.focus('#browse-next');
  const y = await page.evaluate(() => scrollY);
  await page.keyboard.press('Enter');
  await settled();
  assert.equal(new URL(page.url()).searchParams.get('page'), '2');
  assert.equal((await glyphs()).some(face => first.includes(face)), false);
  await copy(catalog, 2);
  await page.goBack();
  await page.waitForSelector('#browse-next:focus');
  await settled();
  assert.deepEqual(await glyphs(), first);
  assert.ok(Math.abs((await page.evaluate(() => scrollY)) - y) <= 1);
  if (locale === 'ko') {
    // A fragment jump creates a history entry outside the browse controls.
    await click('.nav-link');
    await page.waitForURL(origin + '/?browse=1#anywhere');
    await click('#browse-next');
    await settled();
    const second = await glyphs();
    assert.notDeepEqual(second, first);
    await page.goBack();
    await settled();
    assert.equal(page.url(), origin + '/?browse=1#anywhere');
    assert.deepEqual(await glyphs(), first);
    await page.goForward();
    await settled();
    assert.deepEqual(await glyphs(), second);

    await page.goto(origin + '/');
    await settled();
    const home = await glyphs();
    await click('.nav-link');
    await page.waitForURL(origin + '/#anywhere');
    await openSheet();
    await click('.option[data-filter="happy"]');
    await click('#browse-apply');
    await settled();
    assert.equal(new URL(page.url()).search, '?category=happy');
    await page.goBack();
    await settled();
    assert.equal(page.url(), origin + '/#anywhere');
    assert.equal(await page.isVisible('#active-filters'), false);
    assert.deepEqual(await glyphs(), home);
  }
  if (locale === 'en') {
    await page.setViewportSize({ width: 320, height: 568 });
    await choose(['happy']);
    await page.fill('#search-input', 'happy');
    await page.press('#search-input', 'Enter');
    await page.waitForSelector('#result-lang:visible');
    await page.selectOption('#result-lang', 'ko');
    await settled();
    await click('#browse-next');
    await settled();
    const matches = await glyphs();
    await page.selectOption('#lang-select', 'ja');
    await page.waitForURL(origin + '/ja/?category=happy&page=2');
    await settled();
    assert.equal(await page.inputValue('#result-lang'), 'ko');
    assert.deepEqual(await glyphs(), matches);
    await page.goBack();
    await settled();
    assert.equal(await page.inputValue('#search-input'), 'happy');
    assert.equal(await page.inputValue('#result-lang'), 'ko');
    assert.equal(await page.evaluate(() => JSON.stringify(history.state).includes('"happy"')), false);
    assert.deepEqual(await glyphs(), matches);
    await page.goBack();
    await settled();
    assert.equal(await page.inputValue('#search-input'), 'happy');
    assert.equal(await page.inputValue('#result-lang'), 'ko');
    assert.equal(new URL(page.url()).search, '?category=happy');
    assert.notDeepEqual(await glyphs(), matches);

    await openSheet();
    const top = async () => (await page.locator('#shelf-category').boundingBox()).y;
    const start = await top();
    await click('#browse-reset');
    await ready();
    assert.equal(await top(), start);
    const total = Number((await page.textContent('#browse-count')).replace(/\D/g, ''));
    assert.ok(total > 40);
    await click('#browse-apply');
    await settled();
    assert.equal(new URL(page.url()).search, '?browse=1');
    assert.equal(await page.textContent('#page-number'), '1 / ' + Math.ceil(total / 12));

    const last = Math.ceil(catalog.length / 12);
    await page.goto(origin + '/en/?browse=1&page=' + last);
    await settled();
    const card = await page.locator('.kao-card:visible').last().boundingBox();
    const prev = await page.locator('#browse-prev').boundingBox();
    assert.ok(prev.y - (card.y + card.height) < 60, 'Pager should follow the last visible row');
    await page.fill('#search-input', 'test@example.invalid');
    await page.press('#search-input', 'Enter');
    await settled();
    await page.selectOption('#lang-select', 'ko');
    await page.waitForURL(origin + '/?browse=1');
    await settled();
    assert.equal(await page.inputValue('#search-input'), '');
    assert.ok(!await page.evaluate(() => JSON.stringify(sessionStorage).includes('test@example.invalid')));
  }
  assert.deepEqual(errors, []);
  console.log(`${locale}: 6/6 (${touch ? 'touch' : 'keyboard'})`);
  await page.close();
}

try {
  for (const [index, locale] of Object.keys(CATEGORY_LABELS).entries()) await run(locale, index % 2 === 1);
  console.log(`30/30 browser tasks · ${browser.browserType().name()} · ${catalog.length} items`);
} finally {
  await browser.close();
}
