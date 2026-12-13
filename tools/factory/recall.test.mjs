import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { root, sha, saveRecord, readRecord } from './growth/state.mjs';
import { currentFingerprint } from './growth/baseline.mjs';
import { composition, drawBatch } from './growth/refresh.mjs';
import { recallBatch, reconcile, refreshProbes, reviewPool } from './growth/recall.mjs';
import { rematchData } from './growth/rematch.mjs';
import { matchedSheet } from './growth/visuals.mjs';

const signal = { id: 's', term: '우리만 아는 밈', visual: {
  type: 'caption', core: '화들짝 놀라며 두 손으로 말린다', cue: '마주 보는 손', other: '인사',
  images: [], chats: ['나 이거 다 먹을 거야', '안 자도 괜찮아'],
} };
const topics = [{ signal, questions: ['비공개 검색어'], examples: [] }];
const row = (key, text) => ({ key, item: { text }, seen: '두 손을 듦', signal: 's', route: 'reply' });
const rows = [row('D1', '✋(°ロ°)✋'), row('D2', '(*ᴗ͈ˬᴗ͈)ꕤ'), row('D3', '(°-°)ノ')];
const ref = { signal: 's', sheet: 'frozen', matching: ['D1'], closest: ['D1'] };
const checks = { reference: [ref], shortlist: [['D2', 1, 'reply']], recall: [{ signal: 's', matching: ['D3'] }] };
const reply = a => ({ text: JSON.stringify(a) });

test('creative constraints follow the brief and keep prior drawings out of fresh attempts', async () => {
  const guide = core => composition({ core, cue: '' }).join(' ');
  assert.match(guide('같은 몸 복제'), /여러 얼굴/);
  assert.match(guide('얼굴 없이 손만'), /1인칭/);
  assert.match(guide('단어를 덮고 빈칸'), /가림/);
  assert.match(guide('위아래 어긋남'), /입과 도구/);
  assert.match(guide('머리 위로 팔을 뻗는다'), /표정/);
  const previous = [{ signal: 's', glyph: '(^^)' }];
  const result = await drawBatch(topics, { catalog: [] }, async q => {
    assert(!q.includes(signal.term) && !q.includes('비공개 검색어'));
    assert(q.includes('(^^)') && q.includes(signal.visual.cue));
    return reply(['( ^^ )']);
  }, { previous });
  assert.deepEqual(result.drafts, []);
});

test('name association receives only a term and shuffled glyphs, never awards a distractor', async () => {
  const extra = { ...row('D4', '(^_^)'), signal: 'another' };
  const [result] = await recallBatch(topics, [...rows, extra], async q => {
    const data = JSON.parse(q.split('\n').at(-1));
    assert.deepEqual(Object.keys(data), ['term', 'options']);
    assert.equal(data.term, signal.term);
    assert(![signal.visual.core, rows[0].seen, '비공개 검색어', 'D1'].some(s => q.includes(s)));
    return reply(data.options.filter(([, text]) => [extra, rows[0]].some(c => c.item.text === text)).map(([i]) => i));
  });
  assert.deepEqual(result, { signal: 's', matching: ['D1'], controls: ['D4'] });
  const [invalid] = await recallBatch(topics, rows, () => reply([7]));
  assert.equal(invalid.error, 'INVALID_ARRAY');
  await assert.rejects(recallBatch(topics, rows, () => { throw new Error('offline'); }), /offline/);
});

test('reopen an editor omission with visual or recall evidence, never without a reference', () => {
  assert.deepEqual(reviewPool(rows, checks), rows);
  assert.deepEqual(reviewPool(rows, { ...checks, reference: [] }), [rows[1]]);
  assert.deepEqual(reviewPool(rows, { ...checks, recall: [{ signal: 's', error: 'INVALID_ARRAY' }] }), [rows[1]]);
});

test('only a blank with independent title and image support gets one blind retry in the same locale', async () => {
  const supported = { ...checks, reference: [{ ...ref, matching: ['D1', 'D3'] }] };
  const calls = [];
  const results = await refreshProbes(rows, supported, async prompt => {
    assert(![signal.term, signal.visual.core, rows[0].seen].some(s => prompt.includes(s)));
    const input = JSON.parse(prompt.split('\n').at(-1));
    calls.push(input);
    return reply(input.map(([id]) => [id, calls.length === 1 ? '' : '手を振る']));
  });
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1], [[3, 'ja', rows[2].item.text]]);
  assert.deepEqual(results, [{ lang: 'ko', query: '' }, { lang: 'en', query: '' },
    { lang: 'ja', query: '手を振る', retried: true }]);

  const one = { ...checks, recall: [{ signal: 's', matching: ['D1'] }] };
  const unsafe = [null, '@user', 'https://x.test', 'HTTPS://a.test/귀가', '＠귀가', 'ｈｔｔｐ：//a.test', '\n', '\uFEFF', '  ', '손\t바닥'];
  for (const value of ['', '손바닥', ...unsafe]) {
    let count = 0;
    const [result] = await refreshProbes(rows.slice(0, 1), one, () => {
      count++;
      return reply([[1, value]]);
    });
    assert.equal(count, value === '' ? 2 : 1);
    assert.equal(result.query, value === '손바닥' ? value : '');
  }
  let callsMade = 0;
  await assert.rejects(refreshProbes(rows.slice(0, 1), one, () => {
    if (callsMade++) throw new Error('provider unavailable');
    return reply([[1, '']]);
  }), /provider unavailable/);
});

test('distractors and an editor alone cannot establish a name or trigger a second reading', async () => {
  const sheet = {
    ...checks, shortlist: [['D2', 1, 'scene']],
    recall: [{ signal: 's', matching: ['D1', 'D2', 'D3'], controls: ['D4'] }],
  };
  assert.deepEqual(reviewPool(rows, sheet), rows.slice(0, 2));
  let calls = 0;
  await refreshProbes(rows, sheet, () => {
    calls++;
    return reply([[1, ''], [2, '']]);
  });
  assert.equal(calls, 1);
  const reviews = [{ key: 'D2', use: [0], fit: true }];
  await reconcile(topics, rows, sheet, reviews, assert.fail, assert.fail);
  assert(!reviews[0].named);
});

test('no independent dialogue, missing frames or malformed review cannot confer a name', async () => {
  const reviews = [{ key: 'D1', fit: true, use: [] }, { key: 'D3', fit: true, use: [1] }];
  await reconcile(topics, rows, checks, reviews, assert.fail, assert.fail);
  assert.equal(reviews[1].error, 'CHANGED_REFERENCE');
  assert(!reviews.some(r => r.named));
});

test('joint reading resolves real conflicts on the original sheet and cannot substitute a changed image', {
  skip: !['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/opt/google/chrome/chrome'].some(p => fs.existsSync(p)),
}, async () => {
  const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  const images = [{ url: 'https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg', digest: sha(bytes) }];
  const read = async () => ({ type: 'image/png', bytes });
  const png = await matchedSheet(images, read);
  const sample = [{ signal: { ...signal, visual: { ...signal.visual, images } } }];
  const evidence = { ...checks, reference: [{ ...ref, sheet: sha(png) }] };
  const judge = async (q, picture) => {
    assert.deepEqual(picture, png);
    assert(q.includes(rows[0].seen) && q.includes(rows[0].item.text) && q.includes(signal.term));
    assert(!q.includes('비공개 검색어'));
    return reply([['D1', 'clear', true, '손을 내밀어 막는다'], ['D3', 'wrong', true, '인사다']]);
  };
  const votes = () => [{ key: 'D1', misread: true, fit: true, use: [0] }, { key: 'D3', fit: false, use: [1] }];
  const reviews = votes();
  await reconcile(sample, rows, evidence, reviews, read, judge);
  assert.deepEqual(reviews.map(r => r.named), [true, false]);
  const unsupported = votes();
  await reconcile(sample, rows, evidence, unsupported, read, () => reply([
    ['D1', 'generic', true, '보편적 동작'], ['D3', 'clear', true, '제목만 맞음'],
  ]));
  assert(unsupported.every(r => r.joint && !r.named));
  const missing = votes();
  await reconcile(sample, rows, checks, missing, read, assert.fail);
  assert(missing.every(r => !r.named && r.error === 'CHANGED_REFERENCE'));
  const invalid = votes();
  await reconcile(sample, rows, evidence, invalid, read, () => reply([['D3', 'clear', true, 'ok']]));
  assert(invalid.every(r => !r.named && r.error === 'INVALID_ARRAY'));
});

test('comparison uses the closest drawing even when held, and rejects recycling, omissions and reference drift', () => {
  const side = (c, sheet = 'frozen') => ({
    reference: [{ ...ref, sheet, closest: [c.key] }],
    draw: { drafts: [{ glyph: c.item.text }], candidates: [c] }, report: { candidates: [] },
  });
  const compare = after => rematchData('run', topics, side(rows[0]), after);
  const data = compare(side(rows[1]));
  assert.equal(data.kind, 'refresh');
  assert.equal(data.pairs[0].accepted, false);
  assert.equal(data.pairs[0].before, rows[0].item.text);
  assert.equal(data.pairs[0].after, rows[1].item.text);
  const selected = side(rows[1]);
  selected.draw.candidates.push(rows[2]);
  selected.report.candidates.push({ ...rows[2], named: true });
  assert.equal(compare(selected).pairs[0].after, rows[2].item.text);
  selected.report.candidates[0].route = 'trial';
  assert.equal(compare(selected).pairs[0].after, rows[1].item.text);
  assert.throws(() => compare(side(rows[0])), /new drawing/);
  assert.throws(() => compare(side({ ...rows[1], route: 'trial' })), /new drawing/);
  assert.throws(() => compare(side(rows[1], 'other')), /Reference changed/);
  assert.throws(() => compare({ ...side(rows[1]), reference: [] }), /Missing comparison/);
});

test('ordinary refresh runs without a previous batch and resumes without a model on empty input', t => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'kaori-empty-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const base = currentFingerprint();
  saveRecord(join(dir, 'report.json'), { base, signals: [] });
  const run = join(dir, 'run');
  const args = [join(root, 'tools/factory/refresh.mjs'), '--mode=run', '--from=' + dir, '--work-dir=' + run];
  for (let i = 0; i < 2; i++) {
    execFileSync(process.execPath, args, { env: { ...process.env, PATH: '' } });
    const report = readRecord(join(run, 'report.json'));
    assert.equal(report.summary.accepted, 0);
    assert.equal(report.summary.proposal, null);
    assert.equal(report.usage.requests, 0);
  }
  assert.equal(currentFingerprint(), base);
});
