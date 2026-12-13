import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { writeReview } from './growth/review.mjs';

test('refresh asks for unaided recall first and exports three independent v2 votes', {
  skip: !fs.existsSync('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome') && !fs.existsSync('/opt/google/chrome/chrome'),
}, async t => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'kaori-recall-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const first = {
    id: 'P1', afterKey: 'D1', term: '한잔', before: '(◡‿◡)', after: '( ^-^)_旦~~', accepted: true,
    scene: '차를 마신다', chat: '차 마실래?', cue: '찻잔', beforeNote: '소품 없음', afterNote: '소품 있음',
    sources: [{ url: 'https://example.org/', label: '마시는 영상' }],
  };
  const second = { id: 'P2', afterKey: 'D2', term: '좋아', before: '(^_^)', after: '(^_^)b',
    scene: '엄지를 든다', chat: '어때?', accepted: false };
  writeReview(dir, { kind: 'refresh', id: 'test', pairs: [first, second] });
  const browser = await chromium.launch({ channel: 'chrome', args: ['--disable-background-networking'] });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 320, height: 680 }, offline: true });
  page.setDefaultTimeout(4000);
  const find = selector => page.locator(selector);
  const pick = (axis, answer) => find('[data-axis=' + axis + '][data-answer=' + answer + ']');
  await page.goto(pathToFileURL(join(dir, 'review.html')).href);
  assert.equal(await find('#term').innerText(), first.term);
  assert.equal(await find('.question:visible').count(), 1);
  assert.doesNotMatch(await find('main').innerText(), /차를 마신다|차 마실래|찻잔|소품|마시는 영상/);
  const side = await find('#bigA').innerText() === first.after ? 'A' : 'B';
  const partialDownload = page.waitForEvent('download');
  await find('#download').click();
  const partial = JSON.parse(fs.readFileSync(await (await partialDownload).path(), 'utf8'));
  assert.equal(partial.summary.recall.unrated, 2);
  assert(!/afterSide|afterKey|before|after|accepted|Winner/.test(JSON.stringify(partial)));
  await pick('recall', side).press('Enter');
  await page.reload();
  assert.equal(await pick('recall', side).getAttribute('aria-pressed'), 'true');
  assert.equal(await find('#scene').innerText(), first.scene);
  assert.equal(await find('#chat').innerText(), first.chat);
  await pick('scene', 'neither').click();
  assert(await find('#reveal').isDisabled());
  await pick('use', 'tie').click();
  assert.equal(await find('#detail').textContent(), '');
  await find('#reveal').click();
  assert.match(await find('#detail').innerText(), /소품 없음.*소품 있음.*찻잔.*마시는 영상/s);
  await find('#next').click();
  assert.equal(await find('#scene').textContent(), '');
  assert.equal(await find('#detail').textContent(), '');
  await pick('recall', 'B').click();
  await pick('scene', 'A').click();
  await pick('use', 'B').click();
  await pick('recall', 'B').click();
  await page.reload();
  assert(await find('#context').isHidden());
  assert.equal(await find('#count').innerText(), '1 / 2');
  await find('#overview').click();
  assert(await find('#showTotal').isDisabled());
  await find('#resume').click();
  await pick('recall', 'tie').click();
  await find('#overview').click();
  assert.equal(await find('#totals tbody tr').count(), 3);
  await find('#showTotal').click();
  assert.equal(await find('#list button').first().locator('span').nth(2).innerText(), '새 후보');
  assert(await find('#summary').evaluate(el => el.scrollWidth <= el.clientWidth));
  const event = page.waitForEvent('download');
  await find('#download2').click();
  const report = JSON.parse(fs.readFileSync(await (await event).path(), 'utf8'));
  assert.equal(report.version, 2);
  assert.equal(report.completed, 2);
  assert.deepEqual(report.summary.recall, { before: 0, after: 1, tie: 1, neither: 0, unrated: 0 });
  const [a, b] = report.ratings;
  assert.notEqual(a.afterSide, b.afterSide);
  assert.deepEqual([a.recall, a.recallBlind, a.recallWinner, a.sceneWinner, a.useWinner], [side, true, 'after', 'neither', 'tie']);
  assert.deepEqual([b.recall, b.recallBlind, b.recallWinner, b.sceneBlind, b.useBlind], ['tie', false, 'tie', true, true]);
});
