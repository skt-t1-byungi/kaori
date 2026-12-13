import test from 'node:test';
import assert from 'node:assert/strict';
import { model } from './growth/providers.mjs';
import { parseEvents, decode } from './growth/local.mjs';
import { settings, run } from './initial.mjs';
import { classify } from './growth/audit.mjs';
import { initial, langs } from './growth/state.mjs';
import { arrange, chosen, queue, languageRisk, screen } from './growth/selection.mjs';
import { expandRows } from './growth/label.mjs';
import { mapSheets } from './growth/production.mjs';
import { probes, protect } from './growth/verify.mjs';
import { baseline, lastId } from './growth/baseline.mjs';
import { withIds } from './growth/batch.mjs';
import { CatalogSchema, ManifestSchema } from '../../packages/contract/dist/index.js';

test('offline planning accepts targets beyond 5,000 and keeps job and budget checks', async () => {
  assert.equal(settings([]).mode, 'plan');
  for (const bad of ['--jobs=5', '--mode=publish', '--target=500.5', '--target=NaN', '--target=500', '--max-usd=2'])
    assert.throws(() => settings([bad]));
  const plan = await run(settings(['--target=10001']));
  assert.equal(plan.originals, 33134);
  assert.equal(plan.target, 10001);
});

test('the catalog and manifest accept 5,001 new rows and five-digit IDs', () => {
  const base = baseline();
  const candidates = Array.from({ length: 5001 }, () => ({ item: base.catalog[0] }));
  const catalog = CatalogSchema.parse(withIds(candidates, 5000).map(x => x.item));
  assert.equal(catalog.at(-1).id, 'kao_10001');
  assert.equal(lastId(catalog), 10001);
  assert(ManifestSchema.safeParse({ ...base.manifest, count: catalog.length }).success);
  assert(!CatalogSchema.safeParse([]).success);
  for (const count of [0, -1, 5000.5]) assert(!ManifestSchema.safeParse({ ...base.manifest, count }).success);
});

test('local CLI rejects overages, absent receipts and unapproved models; rate limits with reset can resume', () => {
  const event = { status: 'allowed', overageStatus: 'rejected', isUsingOverage: false };
  const good = {
    type: 'result',
    is_error: false,
    num_turns: 1,
    stop_reason: 'end_turn',
    result: '[1]',
    modelUsage: { [model]: { provider: 'firstParty' } },
    usage: { output_tokens: 3 },
  };
  const events = (changes = {}, out = {}) =>
    [
      JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { ...event, ...changes } }),
      JSON.stringify({ ...good, ...out }),
    ].join('\n');
  assert.deepEqual(decode(parseEvents(events())), [1]);
  for (const input of [
    JSON.stringify(good),
    events({ isUsingOverage: true }),
    events({ overageStatus: 'allowed' }),
    events({}, { modelUsage: {} }),
    events({}, { stop_reason: 'max_tokens' }),
  ])
    assert.throws(() => parseEvents(input));
  const resetsAt = Math.ceil(Date.now() / 1000) + 60;
  assert.equal(parseEvents(events({ status: 'rejected', resetsAt }, { is_error: true })).wait, resetsAt * 1000 + 60000);
});

test('reference numbers are exhaustive and unambiguous, variants survive the queue', async () => {
  const rows = Array.from({ length: 25 }, (_, i) => ({
    key: String(i),
    glyph: '(・∀・)人(・∀・)' + i,
    refs: [{ cat: 'highfive' }],
  }));
  assert.deepEqual(new Set(arrange(rows)), new Set(rows));
  assert.deepEqual(chosen([1, 25], rows), [rows[0], rows[24]]);
  for (const ids of [[1, 1], [26], [0], ['1']]) assert.throws(() => chosen(ids, rows));
  assert.equal(queue(rows, rows).length, 25);
  assert(languageRisk('ｵﾂｶﾚ(・∀・)'));
  assert(!languageRisk('( ^-^)_旦~~'));
  assert.deepEqual(await screen(rows, async () => ({ text: '[]' })), []);
});

test('workers take the next sheet without waiting and keep ID order', async () => {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const started = [];
  const parts = mapSheets([0, 1, 2, 3], 2, async (i) => {
    started.push(i);
    if (i === 0) await gate;
    return i;
  });
  assert.deepEqual(started, [0, 1]);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(started, [0, 1, 2, 3]);
  release();
  assert.deepEqual(await parts, [0, 1, 2, 3]);
});

test('a paused request drains the other active sheet and prevents new calls', async () => {
  const steps = [];
  await assert.rejects(
    mapSheets([0, 1, 2], 2, async (i) => {
      steps.push(i);
      if (i === 0) throw new Error('unknown response');
      await new Promise((resolve) => setImmediate(resolve));
      steps.push('saved');
    }),
    /unknown response/,
  );
  assert.deepEqual(steps, [0, 1, 'saved']);
});

test('blind checks require all IDs and controls, including opposite labels', () => {
  const expected = [
    { id: 'A', expected: 'ok' },
    { id: 'B', expected: 'words' },
  ];
  const pass = { ok: ['A'], words: ['B'], unclear: [], weak: [] };
  assert.equal(classify(expected, pass).get('A'), 'ok');
  for (const change of [{ ok: ['A', 'B'] }, { ok: [] }, { ok: ['B'], words: ['A'] }, { weak: ['C'] }])
    assert.throws(() => classify(expected, { ...pass, ...change }));
  const tags = langs.map((l) => [l, l + '1']);
  const rows = expandRows([
    ['B01', 'ok', '웃어요', 'Smile', 'happy', ...tags],
    ['B02', 'words'],
  ]);
  assert.equal(rows[0].tags['zh-hant'][0], 'zh-hant');
  assert.equal(rows[0].caption, '웃어요. Smile.');
  assert.throws(() => expandRows([['B01', 'ok', '웃어요', 'Smile', 'happy']]));
});

test('independent probe reader sees glyphs only, malformed IDs fail closed', async () => {
  const row = { item: { text: initial.source[0].glyph, caption: 'private', tags: { ko: ['private'] } } };
  const ask = async (prompt) => {
    assert(!prompt.includes('private'));
    return { text: '[[1,"따뜻한 차"]]' };
  };
  assert.equal((await probes([row], ask))[0].query, '따뜻한 차');
  assert.equal((await probes([row], async () => ({ text: '[[2,"wrong"]]' })))[0].query, '');
});

test('pressure preserves the last top-five slot and accounts for MRR lost in previous releases', () => {
  const hits = [1, 2, 3, 4].map((i) => ({ id: String(i), category: 'correct', score: 0.1 }));
  const old = { rankings: [hits] };
  const base = {
    questions: [{ query: 'test', lang: 'en', gold_ids: ['4'], gold_categories: ['correct'] }],
    packed: [Int8Array.of(127)],
    semantic: old,
    literal: old,
  };
  const delta = {
    catalog: [{ id: '5', caption: 'abc', tags: { en: ['test'] }, category: 'correct', text: '(o_o)' }],
    vectors: Int8Array.of(127),
    manifest: { embedding: { dims: 1 } },
  };
  const pressure = { 'semantic-id0': 1 };
  assert(protect(base, delta, pressure).has('5'));
  assert.deepEqual(pressure, { 'semantic-id0': 1 });

  // One move from fourth to fifth costs 0.05 across ten questions.
  for (let i = 1; i < 10; ++i) {
    base.questions.push({ ...base.questions[0], gold_ids: [] });
    base.packed.push(base.packed[0]);
    old.rankings.push(hits);
  }
  assert(!protect(base, delta, {}).has('5'));
  assert(protect(base, delta, { 'semantic-id': 0.08 }).has('5'));
});
