import assert from 'node:assert/strict';
import test from 'node:test';
import { baseline } from './growth/baseline.mjs';
import { readDrafts } from './growth/reactions.mjs';
import { probes } from './growth/verify.mjs';
import { aliasesFor, auditLabels, topicsFrom, representatives, qualifyBatch, drawBatch, shortlist } from './growth/refresh.mjs';

const now = Date.UTC(2026, 11, 13);
const proof = ['a.test', 'b.test'].map((host, i) => ({ url: 'https://' + host, date: now, digest: String(i).repeat(64) }));
const signal = { id: 's', lang: 'ko', term: '퇴근 왕', lookup: ['퇴근 왕', '퇴근왕'], proof,
  visual: { core: '집으로 달려가기', images: [{ url: 'https://a.test/image' }], chats: ['이제 끝!', '집에 가자'] } };
const queries = ['신나는 귀가', 'run home', '帰宅', '回家', '回家啦'];
const report = { base: 'test', signals: [signal], probes: [{ signal: 's', queries }], candidates: [] };

test('only current independent sources and unrevealing queries can seed production', () => {
  const load = extra => topicsFrom([{ ...report, signals: [{ ...signal, ...extra }] }], 'test', now);
  assert.equal(topicsFrom([report, report], 'test', now).length, 1);
  assert.throws(() => topicsFrom([{ ...report, probes: undefined }], 'test', now), /name-free probes/);
  assert.throws(() => topicsFrom([report], 'other', now), /Stale/);
  assert.deepEqual(topicsFrom([report], 'test', now + 28 * 86400000 + 1), []);
  for (const bad of [{ date: now + 1 }, { url: 'https://www.a.test' }, { digest: proof[0].digest }]) {
    assert.deepEqual(load({ proof: [proof[0], { ...proof[1], ...bad }] }), []);
  }
  assert.throws(() => load({ lookup: ['일치하지 않음'] }), /spelling/);
  assert.deepEqual(load({ visual: { ...signal.visual, core: '좌우로 흔들기' } }), []);
  for (const q of ['퇴근왕', '＠귀가', 'HTTPS://a.test/귀가']) {
    assert.throws(() => topicsFrom([{ ...report, probes: [{ signal: 's', queries: [q, ...queries.slice(1)] }] }], 'test', now));
  }
});

test('blind answers only resolve ties within a set of interchangeable replies', () => {
  const row = (text, width) => ({ signal: 's', group: 1, named: false, hits: 1, item: { text, traits: { chat_width_px: width } } });
  const a = row('a', 50), b = row('b', 70), other = { ...row('c', 100), group: 2 };
  const prior = { ...b, route: 'trial' };
  assert.deepEqual(representatives([a, prior, other]), [prior, other]);
  assert.deepEqual(representatives([{ ...a, hits: 2 }, prior])[0].item, a.item);
  const hints = { signal: 's', before: 'a', after: 'b', use: { blind: true, winner: 'after' }, scene: { blind: true, winner: 'before' } };
  const pick = (f, pool = [a, b]) => representatives(pool, [f]);
  assert.deepEqual(representatives([a, b]), [a]);
  assert.deepEqual(pick(hints, [a, b, other]), [b, other]);
  assert.deepEqual(pick(hints, [a]), [a]);
  assert.deepEqual(pick({ ...hints, use: { blind: false, winner: 'after' } }), [a]);
  assert.deepEqual(pick({ ...hints, signal: 'other' }), [a]);
  assert.deepEqual(pick(hints, [a, b].map(c => ({ ...c, named: true })))[0].item, a.item);
  for (const winner of ['tie', 'neither']) assert.deepEqual(pick({ ...hints, use: { blind: true, winner } }), [a]);
  assert.deepEqual(pick(hints, [{ ...a, hits: 2 }, b])[0].item, a.item);
  assert.deepEqual(representatives([a, b], [hints, { ...hints, use: hints.scene }]), [a]);
});

test('an empty batch makes no requests, and an editor cannot invent IDs', async () => {
  const empty = await drawBatch([], { catalog: [] }, assert.fail);
  assert.deepEqual(await qualifyBatch({ catalog: [] }, [], empty,
    { shortlist: [], reference: [], blind: [] }, [], assert.fail, assert.fail), { candidates: [], held: [] });
  assert.deepEqual(await shortlist([{ signal }], [{ signal: signal.id, key: 'D1', item: {} }],
    async () => ({ text: '[["D2",1,"scene"]]' })), []);
});

test('ordinary replies need independent search visibility and never inherit a name on a failed visual match', async () => {
  const base = baseline();
  const item = { ...base.seed[0], text: '≡ヽ(◕ᴗ◕)ﾉ🏠', caption: '활기찬 귀가. Racing home.',
    tags: { ko: [...signal.lookup, '활기찬 귀가'], en: ['dash home', '퇴근왕'], ja: ['自宅にダッシュ'], 'zh-hans': ['飞奔回家'] } };
  const draw = { candidates: [{ signal: 's', key: 'D1', item }], held: [] };
  const checks = { shortlist: [['D1', 1, 'scene']], recall: [], reference: [{ signal: 's', closest: ['D1'], matching: [] }],
    blind: [{ lang: 'en', query: 'running home' }] };
  const vector = Array.from({ length: base.embedding.dims }, (_, i) => Number(!i));
  const run = (check, embed) => qualifyBatch(base, [{ signal, questions: queries }], draw, check, [], embed, async prompt => {
      assert(!prompt.includes('퇴근왕'));
      return { text: '[]' };
    });
  const result = await run(checks, texts => texts.map(() => vector));
  assert.equal(result.candidates.length, 1);
  const [c] = result.candidates;
  assert.equal(c.named, false);
  assert.equal(c.position, 1);
  for (const [query, lang] of [['泣きながら拍手', 'ja'], ['ﾆｺﾆｺ', 'ja'], ['拍手・喝彩', 'zh-hant']]) {
    const trial = await run({ ...checks, blind: [{ lang: 'zh-hant', query }] }, texts => texts.map(() => vector));
    assert.equal(trial.candidates[0].probe.lang, lang);
  }
  assert.deepEqual(c.item.tags.ko, ['활기찬 귀가']);
  assert.deepEqual(c.item.tags.en, ['dash home']);
  const excluded = { lookup: ['활기찬 귀가'] };
  const disguised = await run({ ...checks, keywords: [signal, excluded] }, assert.fail);
  assert.equal(disguised.held[0].reason, 'name-leak');
  const hans = item.tags['zh-hans'];
  item.tags['zh-hans'] = signal.lookup;
  assert.equal((await run(checks, assert.fail)).held[0].reason, 'tags');
  item.tags['zh-hans'] = hans;
  const caption = item.caption;
  item.caption = '퇴근 왕. Racing home.';
  assert.equal((await run(checks, assert.fail)).held[0].reason, 'name-leak');
  item.caption = caption;
  assert.deepEqual(result.bundle.catalog.slice(0, -1), base.catalog);
  for (const query of ['퇴근왕', 'HTTPS://a.test/귀가', '＠귀가', '귀가\n', null]) {
    const stored = await run({ ...checks, blind: [{ lang: 'ko', query }] }, assert.fail);
    assert.equal(stored.held[0].reason, 'blind-reading');
  }
  const missed = await run(checks, texts => texts.map(t => t.startsWith(base.embedding.query_instruction) ? vector.map(x => -x) : vector));
  assert.equal(missed.held[0].reason, 'search');
});

test('a malformed topic is isolated and a provider outage is never treated as a vote', async () => {
  const candidates = ['s', 's2'].map((signal, i) => ({ signal, key: 'D' + i, item: {} }));
  const topics = candidates.map(c => ({ signal: { ...signal, id: c.signal } }));
  assert.deepEqual(await shortlist(topics, candidates, async () => ({ text: '[["D1",1,"reply"]]' })), [['D1', 1, 'reply']]);
  await assert.rejects(shortlist(topics, candidates, async () => { throw new Error('OFFLINE'); }), /OFFLINE/);
});

test('named replies pass separate dialogue, metadata, situation and both spelling tests', async () => {
  const base = baseline();
  const item = { ...base.seed[0], text: 'ヽ(•ᴗ•)ﾉ⇢🏠', caption: '기쁘게 집으로 귀가. Rushing home.',
    tags: { ko: ['활기찬 귀가'], en: ['dash home'], ja: ['自宅にダッシュ'], 'zh-hans': ['飞奔回家'] } };
  const draw = { candidates: [{ signal: 's', key: 'D1', item, seen: '집으로 달려감' }], held: [] };
  const checks = { shortlist: [['D1', 1, 'scene']], recall: [{ signal: 's', matching: ['D1'] }], reference: [{ signal: 's', matching: ['D1'], sheet: 'verified' }],
    blind: [{ lang: 'en', query: 'running home' }] };
  const vector = Array.from({ length: base.embedding.dims }, (_, i) => Number(!i));
  const run = (reject, deny = false) => qualifyBatch(base, [{ signal, questions: queries }], draw, checks, [],
    texts => texts.map(t => deny && t.endsWith('퇴근왕') ? vector.map(x => -x) : vector), async prompt => {
      if (prompt.startsWith('카모지의')) return { text: reject ? '["D1"]' : '[]' };
      const data = JSON.parse(prompt.split('\n').at(-1));
      return { text: JSON.stringify(data.options?.map(([i]) => i) ?? []) };
    });
  const named = await run(false);
  assert(named.candidates[0].named);
  assert.deepEqual(named.termTests.map(t => t.query), signal.lookup);
  assert(named.termTests.every(t => t.semantic.includes(named.candidates[0].item.id) && t.lexical.includes(named.candidates[0].item.id)));
  const demoted = (await run(false, true)).candidates[0];
  assert(!demoted.named);
  assert.deepEqual(demoted.item.tags.ko, item.tags.ko);
  assert.equal((await run(true)).held[0].reason, 'label-conflict');
});

test('bad metadata and probe formats do not discard independent topics', async () => {
  const rows = ['first', 'second'].map((signal, i) => ({ signal, key: 'D' + i, item: { text: signal } }));
  const bad = await auditLabels(rows, async q => ({ text: q.includes('first') ? '["unknown"]' : '[]' }));
  assert.deepEqual([...bad], ['D0']);
  const partial = await probes(rows, async () => ({ text: '[[1,null],[2,"rushing to work"]]' }));
  assert.deepEqual(partial.map(x => x.query), ['', 'rushing to work']);
  const split = await probes(rows, async q => ({ text: q.includes('first') ? '[]' : '[[1,"on my way"]]' }));
  assert.deepEqual(split.map(x => x.query), ['', 'on my way']);
  assert.deepEqual(split.map(x => x.lang), ['ko', 'en']);
});

test('a wrong or duplicate ID never leads to retrying an unsafe reading on another topic', async () => {
  const rows = ['a', 'b', 'c', 'd'].map(signal => ({ signal, item: { text: signal } }));
  let calls = 0;
  const result = await probes(rows, async () => {
    calls++;
    return { text: '[[1,"＠귀가"],[2,""],[2,"return"],[3,"帰宅"],[9,""]]' };
  }, () => true);
  assert.equal(calls, 1);
  assert.deepEqual(result.map(x => x.query), ['', '', '帰宅', '']);
});

test('traditional search keeps the supplied spelling for equivalent tags', () => {
  const item = { id: 'kao_5001', tags: { 'zh-hans': ['盯上面包', '通知'], 'zh-hant': ['盯上麵包', '公告'] } };
  assert.deepEqual(aliasesFor([item]), [{ id: item.id, lang: 'zh-hant', replace: '盯上面包', term: '盯上麵包' }]);
});

test('a malformed mixed rendering sheet is retried by topic only once', async () => {
  const drafts = [{ glyph: '(╥_╥)', signal: 'a' }, { glyph: '(◕ᴗ◕)', signal: 'b' }];
  const sizes = [];
  const read = async group => {
    sizes.push(group.length);
    if (group.some(c => c.signal === 'a')) return { error: 'bad label', candidates: [],
      held: group.map(c => ({ text: c.glyph, reason: 'invalid-label' })) };
    return { held: [], candidates: group.map(c => ({ key: c.key, item: { caption: 'fine' } })) };
  };
  const result = await readDrafts(drafts, { catalog: [] }, assert.fail, { read });
  assert.deepEqual(sizes, [2, 1, 1]);
  assert.deepEqual(result.candidates.map(c => c.signal), ['b']);
  assert.deepEqual(result.held.map(c => c.key), ['D1']);
});
