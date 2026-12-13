import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const read = path => fs.readFileSync(new URL(path, import.meta.url), 'utf8');
const template = read('./growth/review.html');

test('the standalone comparison keeps its script authorized and uses the web glyph font', () => {
  assert.equal(template.match(/DATA_JSON/g).length, 1);
  const script = template.match(/<script>([\s\S]+?)<\/script>/)[1];
  const digest = createHash('sha256').update(script).digest('base64');
  assert(template.includes("script-src 'sha256-" + digest + "'"), 'Update the script hash after editing review.html');
  const font = text => text.match(/--font-kao:[^;]+;/)[0].replace(/\s+/g, ' ');
  assert.equal(font(template), font(read('../../apps/web/src/style.css')));
  assert.match(template, /\.glyph\s*\{[^}]*var\(--font-kao\)[^}]*font-variant-east-asian:\s*proportional-width/);
});

test('offline ratings survive reload, reveal only after voting and export v1 winners', {
  skip: !fs.existsSync('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome') && !fs.existsSync('/opt/google/chrome/chrome'),
}, async t => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'kaori-review-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'review.html');
  const pair = { id: 'D1', afterKey: 'D2', term: '한잔', scene: '차를 마신다', chat: '차 마실래?',
    before: '(◡‿◡)', after: '( ^-^)_旦~~', accepted: false, reason: '검토 필요' };
  fs.writeFileSync(file, template.replace('DATA_JSON', () => JSON.stringify({ id: 'test', pairs: [pair] })));
  const browser = await chromium.launch({ channel: 'chrome', args: ['--disable-background-networking'] });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 320, height: 680 }, offline: true });
  page.setDefaultTimeout(4000);
  await page.goto(pathToFileURL(file).href);
  const side = await page.locator('#bigA').textContent() === pair.after ? 'A' : 'B';
  await page.locator('[data-axis=scene][data-answer=' + side + ']').click();
  await page.reload();
  assert(await page.locator('#reveal').isDisabled());
  assert.equal(await page.locator('#detail').textContent(), '');
  await page.locator('[data-axis=use][data-answer=tie]').click();
  await page.locator('#reveal').click();
  assert.match(await page.locator('#detail').textContent(), /검토 필요/);
  await page.locator('[data-axis=use][data-answer=neither]').click();
  const event = page.waitForEvent('download');
  await page.locator('#download').click();
  const download = await event;
  const report = JSON.parse(fs.readFileSync(await download.path(), 'utf8'));
  assert.equal(report.version, 1);
  assert.equal(report.completed, 1);
  assert.equal(report.summary.scene.after, 1);
  assert.equal(report.summary.use.neither, 1);
  assert.equal(report.ratings[0].sceneBlind, true);
  assert.equal(report.ratings[0].useBlind, false);
});
