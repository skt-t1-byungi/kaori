// pnpm --filter @kaori/web test:browse [--webkit]
// Route the built site and real API in-process. No external requests, D1, remote AI or system clipboard.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium, webkit } from 'playwright-core';
import { CATEGORY_LABELS, STYLE_LABELS, TOPIC_LABELS } from '@kaori/contract/client';
import { createApp } from '../../api/src/app.ts';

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
      const res = await app.fetch(new Request(url, { method: request.method(), body: request.postData() }), {});
      return route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: Buffer.from(await res.arrayBuffer()) });
    }
    const path = url.pathname.endsWith('/') ? url.pathname + 'index.html' : url.pathname;
    return route.fulfill({ path: 'dist' + path });
  });

  const click = selector => touch ? page.tap(selector) : page.click(selector);
  const settled = () => page.waitForSelector('#cards-grid[aria-busy="false"]');
  const glyphs = () => page.locator('.kao-card:visible .kao-glyph').allTextContents();
  const choose = async filters => {
    await page.goto(origin + (locale === 'ko' ? '/' : `/${locale}/`));
    await settled();
    assert.equal((await glyphs()).length, 12);
    await click('#browse-open');
    await page.waitForSelector('#browse-apply:enabled');
    if (!touch && !filters.length) {
      await page.keyboard.press('ArrowRight');
      await page.waitForSelector('#tab-topic:focus');
      await page.keyboard.press('Tab');
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('Enter');
      await page.waitForSelector('#panel-topic [data-filter="animal"][aria-pressed="true"]');
      await page.keyboard.press('Escape');
      await page.waitForSelector('#browse-open:focus');
      assert.equal(new URL(page.url()).search, '');
      await click('#browse-open');
      await page.waitForSelector('#browse-apply:enabled');
      assert.equal(await page.getAttribute('#panel-topic [data-filter="animal"]', 'aria-pressed'), 'false');
    }
    for (const [axis, labels] of [['category', CATEGORY_LABELS], ['topic', TOPIC_LABELS], ['style', STYLE_LABELS]]) {
      const rendered = await page.locator(`#panel-${axis} .option-label > span:first-child`).allTextContents();
      assert.deepEqual(rendered.slice(1), Object.values(labels[locale]));
    }
    for (const key of filters) {
      const axis = key in CATEGORY_LABELS.ko ? 'category' : key in TOPIC_LABELS.ko ? 'topic' : 'style';
      await click(`#tab-${axis}`);
      await click(`.option[data-filter="${key}"]`);
      await page.waitForSelector('#browse-apply:enabled');
      assert.equal(await page.getAttribute(`.option[data-filter="${key}"]`, 'aria-pressed'), 'true');
    }
    const total = Number((await page.textContent('#browse-count')).replace(/\D/g, ''));
    await click('#browse-apply');
    await settled();
    assert.equal(await page.inputValue('#search-input'), '');
    assert.equal(await page.isVisible('#status-reset'), false);
    assert.equal(await page.isVisible('#clear-filters'), filters.length > 1);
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
  assert.equal(await choose(empty), 0);
  await click('#empty-actions button:first-child');
  await settled();
  assert.equal(new URL(page.url()).searchParams.get('topic'), null);
  await copy(catalog.filter(row => row.category === empty[0]));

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
    await click('#browse-open');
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

    await click('#browse-open');
    await page.waitForSelector('#browse-apply:enabled');
    const top = async () => (await page.locator('#tab-topic').boundingBox()).y;
    const start = await top();
    await click('#browse-reset');
    await page.waitForSelector('#browse-apply:enabled');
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
