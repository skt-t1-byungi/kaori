import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execute, options } from './grow.mjs';
import { assemble, baseline, docKey, fingerprint, inspectCatalog, mapping, stage } from './growth/baseline.mjs';
import { child, directory, initial, journal, langs, locked, readRecord, root, saveRecord } from './growth/state.mjs';
import { collect, evidence, feeds, pool, sample, validGlyph, verifyAliases } from './growth/sources.mjs';
import { blindSheet, judge, repairRows, replay, resolveIdeas } from './growth/editor.mjs';
import { produce, qualify } from './growth/batch.mjs';
import { verify } from './growth/verify.mjs';
import { checkpoint, restore } from './initial.mjs';
import { evalBundle } from './eval-bundle.mjs';
import { message, anthropic, freeCapacity, model, openRouter, defaultRouterModel, routerRunLimitUsd, editorRole } from './growth/providers.mjs';
import { sceneTests, scoreScenes } from './growth/scenes.mjs';
import { checkRegression } from './eval-gate.mjs';


function scratch(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kaori-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const base = baseline();
const draft = replay(base.catalog);
const zero = () => assert.fail('Unexpected external request');
const vector = Array.from({ length: 768 }, (_, i) => Number(i === 0));
const embed = async texts => texts.map(() => vector);
const config = { id: 'A', deadline: Date.now() + 300000, maxUsd: 1, freeInputs: 20 };

test('OpenRouter bills every role against one ceiling and resumes without resending', async t => {
  const dir = scratch(t);
  assert.equal(routerRunLimitUsd, 1);
  assert.equal(defaultRouterModel, 'openai/gpt-6.3-astra');
  const budget = { ...config, maxUsd: routerRunLimitUsd };
  const book = journal(dir, budget);
  await book.request('discovery', { maximum: 0.7 }, async () => ({ result: [], usd: 0.7 }));
  const calls = [];
  const id = defaultRouterModel;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.endsWith('/models')) return Response.json({ data: [
      { id, architecture: { input_modalities: ['text', 'image'] },
        pricing: { prompt: '0.000008', input_cache_write: '0.00001', completion: '0.00004' } },
    ] });
    assert.equal(url, 'https://openrouter.ai/api/v1/chat/completions');
    assert.equal(options.redirect, 'error');
    const body = JSON.parse(options.body);
    assert.equal(body.model, id);
    assert.equal(body.provider.max_price.completion, 40);
    assert.equal(body.provider.allow_fallbacks, false);
    calls.push(body);
    const cost = calls.length === 1 ? 0.15 : 0.13;
    return Response.json({ model: id, usage: { cost }, choices: [{ finish_reason: 'stop', message: { content: '[]' } }] });
  });
  const ask = openRouter('test-only', id, book);
  const [a, b, c] = await Promise.allSettled([ask('read', Buffer.from('sheet')), ask('review'), ask('caption')]);
  assert.equal(a.value.text, '[]');
  assert.equal(b.value.text, '[]');
  assert.match(c.reason.message, /BUDGET/);
  assert.match(calls[0].messages.at(-1).content[1].image_url.url, /^data:image\/png;base64,/);
  const input = Buffer.byteLength(editorRole + 'read') + 2048 + 16384;
  assert.equal(calls[0].max_tokens, Math.floor((300000 - input * 10) / 40));
  assert.equal(book.usage().usd, 0.98);
  const resume = openRouter('test-only', id, journal(dir, budget));
  assert.equal((await resume('read', Buffer.from('sheet'))).text, '[]');
  assert.equal(calls.length, 2);
});

test('OpenRouter stops on a missing receipt and rejects model routing suffixes', async t => {
  const book = journal(scratch(t), config);
  assert.throws(() => openRouter('', defaultRouterModel, book));
  assert.throws(() => openRouter('test', 'x/model:online', book));
  t.mock.method(globalThis, 'fetch', async url => url.endsWith('/models')
    ? Response.json({ data: [{ id: defaultRouterModel, architecture: { input_modalities: ['image'] },
      pricing: { prompt: '0.000002', completion: '0.00001' } }] })
    : Response.json({ model: defaultRouterModel, choices: [{ finish_reason: 'stop', message: { content: '[]' } }] }));
  await assert.rejects(openRouter('test', defaultRouterModel, book)('test'), /UNKNOWN/);
  assert.equal(book.usage().unknown, 1);
});

test('offline default, strict caps, containment, lock and record integrity', async t => {
  assert.equal(options([]).mode, 'plan');
  for (const opt of ['--mode=go', '--minutes=NaN', '--max-usd=2.1', '--batches=4', '--resume=../', '--free-inputs=-1']) {
    assert.throws(() => options([opt]));
  }
  const dir = scratch(t);
  assert.throws(() => directory(path.join(root, 'data')));
  assert.throws(() => directory(dir + '/../outside'));
  assert.throws(() => child(dir, '../data'));
  fs.symlinkSync(root, path.join(dir, 'alias'));
  assert.throws(() => child(dir, 'alias'));
  assert.throws(() => directory(path.join(dir, 'alias')));
  await locked(dir, () => assert.rejects(locked(dir, zero), /already running/));
  const file = path.join(dir, 'record');
  saveRecord(file, { foo: 1 });
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('": 1', '": 2'));
  assert.throws(() => readRecord(file), /Changed/);
});

test('new sizes compare only with the same protocol and golden set', () => {
  const scores = base.semantic.evalScores;
  for (const n of [499, 501, 5001, 10001]) checkRegression(scores, { ...scores, scope: `catalog-${n}-multilingual-exact-gold` });
  for (const change of [{ scope: 'unscored' }, { protocol_sha256: 'a'.repeat(64) }, { eval_set_size: 215 },
    { eval_set_sha256: '0'.repeat(64) }, { mrr_at_10: scores.mrr_at_10 - 0.02 }]) {
    assert.throws(() => checkRegression(scores, { ...scores, ...change }));
  }
  assert.throws(() => checkRegression(base.manifest.eval_scores, { ...base.manifest.eval_scores, scope: 'catalog-501-multilingual-exact-gold' }));
  const bad = { ...base.embedding, model: 'other' };
  assert.notEqual(docKey(base.seed[0], bad), docKey(base.seed[0], base.embedding));
  assert.notEqual(scores.protocol_sha256, base.literal.evalScores.protocol_sha256);
});

test('trusted rows follow seed order, only changed inputs are re-embedded', async () => {
  const seed = structuredClone(base.seed);
  const copy = { ...base, rows: new Map(base.rows) };
  const original = await assemble(copy, seed, [], zero);
  assert.deepEqual(Buffer.from(original.vectors), base.vectors);
  [seed[0], seed[1]] = [seed[1], seed[0]];
  assert.throws(() => mapping(copy, seed, original.vectors), /mismatch/);
  const swapped = await assemble(copy, seed, [{ id: seed[0].id, lang: 'zh-hant', term: '另外' }], zero);
  assert.equal(swapped.catalog[0].tags['zh-hant'].at(-1), '另外');
  assert(!seed[0].tags['zh-hant']?.includes('另外'));
  mapping(copy, seed, swapped.vectors);
  seed[7].caption += ' New.';
  seed[8].tags.ko.push('새 태그');
  let n = 0;
  await assemble(copy, seed, [], texts => { n += texts.length; return embed(texts); });
  assert.equal(n, 2);
  await assemble(copy, seed, [], zero);
});

test('production checks reject missing languages, duplicate glyphs and English-only captions', () => {
  const catalog = structuredClone(base.catalog.slice(0, 2));
  for (const change of [c => delete c[0].tags['zh-hant'], c => { c[0].caption = 'English only.'; },
    c => { c[1].text = c[0].text + ' '; }]) {
    const copy = structuredClone(catalog);
    change(copy);
    assert.throws(() => inspectCatalog(copy));
  }
});

test('replay preserves the two eye variants, props and creative drafts; invalid refs and leaking controls fail', () => {
  assert.deepEqual(draft.diagnostics, [7, 10]);
  assert.equal(draft.candidates.length, 10);
  assert.equal(draft.controls, 6);
  assert.equal(draft.candidates.filter(x => x.kind === 'new').length, 2);
  assert.equal(draft.candidates.filter(x => x.kind === 'mix').length, 2);
  const variants = [initial.items[1], { kind: 'pick', refs: ['S2'], glyph: null }];
  assert.equal(resolveIdeas(variants, initial.source).length, 2);
  assert(validGlyph('🧑‍💻( ^-^)_旦~~'));
  assert(!validGlyph('x\u200d!'));
  assert.throws(() => resolveIdeas([{ ...variants[1], refs: ['S99'] }], initial.source));
  const sheet = blindSheet(resolveIdeas(variants, initial.source), 'fixed');
  assert.equal(sheet.length, 8);
  for (const bad of [initial.rows.slice(1), [...initial.rows.slice(1), initial.rows[1]],
    initial.rows.map(x => x.id === 'B02' ? { ...x, status: 'ok' } : x)]) {
    assert.throws(() => judge(draft.sheet, bad, base.catalog, true));
  }
  assert.throws(() => repairRows(initial.rows, ['B01'], { rows: initial.repair }));
});

test('live editor uses separate IDs and two isolated requests; zero is valid', async () => {
  const source = initial.source;
  for (const items of [[], [initial.items[0]]]) {
    let sheet, calls = 0;
    const draw = async rows => {
      sheet = rows.map(x => ({ ...x, px: 82, ok: true }));
      return { measured: sheet, png: Buffer.from('fixture') };
    };
    const ask = async (stage, data, png) => {
      calls++;
      if (stage === 'compose') return { items, aliases: [] };
      assert.equal(stage, 'finish');
      assert.deepEqual(data, sheet.map(x => x.id));
      assert(!JSON.stringify(message(stage, data, png)).includes(initial.source[0].glyph));
      return { rows: sheet.map(x => ({ ...initial.rows.find(r => initial.map.find(y => y.id === r.id).glyph === x.glyph), id: x.id })) };
    };
    const batch = await produce({ ask, source, salt: 'x', leads: [], catalog: base.catalog, draw, read: zero, now: 0 });
    assert.equal(batch.candidates.length, items.length);
    assert.equal(calls, 2);
  }
});

test('independent checks expose each new ID and catch combined competition for the fifth slot', () => {
  const [a, b] = [draft.candidates[0], draft.candidates[7]];
  const bundle = { catalog: [] };
  const top = ['old1', 'old2', 'old3', 'old4'];
  for (const c of [a, b]) assert.deepEqual(scoreScenes([c], bundle, () => [...top, c.item.id]).failed, []);
  assert.deepEqual(scoreScenes([a, b], bundle, () => [...top, a.item.id]).failed, [b.item.id]);
  assert.deepEqual(scoreScenes([{ ...a, seen: 'unknown' }], bundle, zero).failed, [a.item.id]);
  const neg = { ...b, seen: '거절' };
  assert(scoreScenes([a, neg], bundle, () => [neg.item.id, a.item.id]).failed.includes(a.item.id));
  const secret = sceneTests([a])[0].questions;
  assert(!secret.some(q => JSON.stringify(message('compose', {})).includes(q)));
});

test('snapshot references, unprocessed rotation and changed feed detection in all locales', async () => {
  const inputs = pool(base.catalog);
  assert.equal(inputs.total, 43404);
  const history = { seen: [], stats: {}, scenes: {} };
  const batch = sample(inputs.entries, history, 'fixed');
  assert.equal(batch.length, 12);
  history.seen.push(...batch.map(x => x.key));
  assert(!sample(inputs.entries, history, 'fixed').some(x => history.seen.includes(x.key)));
  const pages = new Map([
    [feeds.ko, '<rss><item><title>반응</title><link>https://gogumafarm.kr/a/</link></item></rss>'],
    [feeds.en, '<a href="memes/foo.html">Reaction</a>'],
    [feeds.ja, '<a href="/memes/foo">表情</a>'],
    [feeds['zh-hans'], '<a href="/word/a.html">表情</a>'],
    [feeds['zh-hant'], '<rss><item><title>表情</title></item></rss>'],
  ]);
  const run = old => collect(async url => { if (!pages.has(url)) throw new Error('DISALLOWED'); return pages.get(url); }, old);
  const first = await run([]);
  assert.equal(first.leads.length, langs.length);
  const known = first.leads.map(x => x.key);
  assert.equal((await run(known)).leads.length, 0);
  pages.delete(feeds.en);
  pages.set(feeds.ja, '<a href="/memes/foo">改訂</a>');
  pages.set(feeds.ko, '<rss/>');
  const update = await run(known);
  assert.equal(update.leads.length, 1);
  assert.equal(update.state.en.status, 'DISALLOWED');
  assert.equal(update.state.ko.status, 'EMPTY');
});

test('stale, quoted, mirrored or same-author replies do not substantiate a trend', async () => {
  const now = Date.now();
  const post = i => ({ record: { text: '티타임 ' + i, langs: ['ko'], reply: { root: { uri: 'thread' + i } },
    createdAt: new Date(now).toISOString() }, author: { did: 'author' + i }, uri: 'post' + i });
  for (const change of [x => { x.record.createdAt = '2000-01-01'; }, x => { x.record.text = post(1).record.text; },
    x => { x.author = post(1).author; }, x => { x.record.embed = {}; }, x => { x.record.reply = post(1).record.reply; },
    x => { x.record.text += '가'.repeat(70) + ' https://example.test'; }, x => { x.record.text += '가'.repeat(100); }]) {
    const other = post(2);
    change(other);
    assert.equal(evidence([post(1), other], 'ko', '티타임', now).length, 0);
  }
  const aliases = await verifyAliases([{ lead: 'a', term: '티타임', draft: 'D1' }],
    [{ key: 'a', title: '티타임', lang: 'ko' }], async () => JSON.stringify({ posts: [post(1), post(2)] }), now);
  assert.equal(aliases.length, 1);
  assert(!JSON.stringify(aliases).includes('author2'));
});

test('request receipts survive interruption, reject new charges and never retry an uncertain send', async t => {
  const dir = scratch(t);
  const book = journal(dir, config);
  const send = async () => ({ result: 'ok', usd: 0.4 });
  await book.request('ok', { maximum: 0.5 }, send);
  assert.equal(await journal(dir, config).request('ok', {}, zero), 'ok');
  await assert.rejects(book.request('cost', { maximum: 0.61 }, zero), /BUDGET/);
  await assert.rejects(book.request('long', { inputs: 21 }, zero), /FREE_LIMIT/);
  await assert.rejects(journal(dir, config, () => config.deadline).request('late', {}, zero), /TIME_LIMIT/);
  await assert.rejects(book.request('unknown', { maximum: 0.5 }, async () => { throw new Error(); }), /UNKNOWN/);
  const next = journal(dir, { ...config, id: 'B' });
  await assert.rejects(next.request('unknown', {}, zero), /UNKNOWN/);
  assert.equal(book.usage().reserved, 0.5);
  assert.equal(next.usage().requests, 0);
});

test('provider boundary reserves cost before sending and fails closed on missing free usage', async t => {
  const book = journal(scratch(t), config);
  const send = t.mock.method(globalThis, 'fetch', async (_url, options) => {
    assert.equal(JSON.parse(options.body).model, model);
    return Response.json({ model, usage: { input_tokens: 100, output_tokens: 10 }, stop_reason: 'end_turn',
      content: [{ type: 'text', text: '{"items":[],"aliases":[]}' }] });
  });
  const ask = anthropic('fake', book);
  await ask('compose', []);
  await ask('compose', []);
  assert.equal(send.mock.callCount(), 1);
  assert.equal(book.usage().usd, 0.0006);
  send.mock.mockImplementation(async () => Response.json({ errors: [{}] }));
  await assert.rejects(freeCapacity({}, () => 1000), /UNVERIFIED/);
});

test('assigns IDs after the last surviving number and holds unseen language tags after repair', async () => {
  for (const [id, next] of [['kao_0910', 'kao_0911'], ['kao_9999', 'kao_10000'], ['kao_10000', 'kao_10001']]) {
    const catalog = base.catalog.map((x, i) => i ? x : { ...x, id });
    assert.equal(replay(catalog).candidates[0].item.id, next);
  }
  const copy = { ...base, rows: new Map(base.rows) };
  const candidate = structuredClone(draft.candidates[0]);
  // Five older items will win the exact match tie in Korean.
  const tags = base.catalog.flatMap(x => x.tags.ko);
  const common = tags.find(t => tags.filter(x => x === t).length > 5);
  assert(common);
  candidate.item.tags.ko = [common];
  const pending = { candidates: [], aliases: [] };
  const result = await qualify(copy, pending, { candidates: [candidate], aliases: [] }, embed);
  assert.equal(result.hold, 'TAG_VISIBILITY');
  assert(result.diagnostic.missing.some(row => row.lang === 'ko'));
});

test('a single initial candidate does not automatically rank in the top five', async () => {
  const copy = { ...base, rows: new Map(base.rows) };
  const opposite = async texts => texts.map(t => t.startsWith(base.embedding.query_instruction) ? vector : vector.map(x => -x));
  const ask = async () => ({ text: '[[1,"눈보라"]]' });
  const result = await verify(copy, base.catalog, [draft.candidates[0]], opposite, ask, {});
  assert.deepEqual(result.accepted, []);
  assert.equal(result.held[0].reason, 'blind-search');
});

test('completed initial checkpoints must still exist and match the saved rows', async t => {
  const dir = scratch(t);
  const copy = { ...base, rows: new Map(base.rows) };
  const rows = [draft.candidates[0]];
  await assemble(copy, [...copy.seed, rows[0].item], [], embed);
  const proposal = await checkpoint(copy, dir, copy.seed, rows);
  const vectors = rows.map(x => copy.rows.get(docKey(x.item, copy.embedding)).toString('base64'));
  const state = { base: base.id, verified: 501, proposal, rows, vectors };
  const check = (overrides = {}) => restore({ ...base, rows: new Map(base.rows) }, dir, { ...state, ...overrides });
  check();
  assert.throws(() => check({ proposal: 'missing' }), /ENOENT/);
  assert.throws(() => check({ rows: [] }), /STALE/);
  assert.throws(() => check({ vectors: ['AA=='] }), /STALE/);
  const input = path.join(dir, proposal);
  fs.appendFileSync(path.join(input, 'catalog.json'), ' ');
  assert.throws(() => check(), /STALE/);
  await assert.rejects(evalBundle({ input, embed: zero }), /do not match the manifest/);
});

test('simulated 500 to 501, exact artifact proof, failed merge and rollback in isolation', async t => {
  const dir = scratch(t);
  const copy = { ...base, rows: new Map(base.rows) };
  const change = { candidates: [draft.candidates[0]], aliases: [] };
  const one = await qualify(copy, { candidates: [], aliases: [] }, change, embed);
  assert(!one.hold, one.hold);
  assert.equal(one.bundle.catalog.length, 501);
  const output = path.join(dir, 'test');
  const hashes = stage(copy, output, one.seed, [], one.bundle, one.scores);
  assert.equal(hashes.length, 3);
  assert.equal(fs.existsSync(path.join(output, 'receipt.json')), true);
  const vectorRows = new Int8Array(one.bundle.vectors);
  vectorRows.fill(0, 0, 768);
  assert.throws(() => stage(copy, output, one.seed, [], { ...one.bundle, vectors: vectorRows }, one.scores), /row mismatch/);
  const restore = await assemble(copy, base.seed, [], zero);
  assert.deepEqual(restore.catalog, base.catalog);
  assert.deepEqual(Buffer.from(restore.vectors), base.vectors);
  assert.equal(fingerprint(), base.id);
});

test('offline plan and replay never call the network; completed resumes are read-only', async t => {
  const fn = t.mock.method(globalThis, 'fetch', zero);
  const dir = scratch(t);
  for (const mode of ['plan', 'replay']) {
    const result = await execute(['--mode=' + mode, '--work-dir=' + dir]);
    assert.equal(result.code, 0);
    assert.equal(result.added, 0);
    assert.deepEqual(await execute(['--resume=' + result.id, '--work-dir=' + dir]), result);
  }
  assert.equal(fn.mock.callCount(), 0);
  assert.equal(fingerprint(), base.id);
});

test('isolated live flow with simulated services resumes a budget stop without repeating compose', {
  skip: !fs.existsSync('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome') && !fs.existsSync('/opt/google/chrome/chrome'),
}, async t => {
  const dir = scratch(t);
  const { hash } = await import('./growth/state.mjs');
  const { render } = await import('./growth/render.mjs');
  const check = await render([{ id: 'B01', glyph: 'a\u0379b' }, { id: 'B02', glyph: '( ^-^)_旦~~' }]);
  assert(check.measured[0].missingGlyph && !check.measured[0].ok);
  assert(check.measured[1].ok);
  const keys = ['ANTHROPIC_API_KEY', 'CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID'];
  for (const key of keys) {
    const saved = process.env[key];
    process.env[key] = 'test-local';
    t.after(() => { if (saved === undefined) delete process.env[key]; else process.env[key] = saved; });
  }
  let compose = 0, finish = 0;
  const fn = t.mock.method(globalThis, 'fetch', async (url, opts) => {
    const { pathname, hostname } = new URL(url);
    if (pathname === '/robots.txt') return new Response('User-agent: *\nAllow: /');
    if (hostname === 'gogumafarm.kr') return new Response('<rss><item><title>반응</title></item></rss>');
    if (hostname === 'api.cloudflare.com') {
      if (pathname.endsWith('/graphql')) return Response.json({ data: { viewer: { accounts: [{ aiInferenceAdaptiveGroups: [] }] } } });
      return Response.json({ result: { data: await embed(JSON.parse(opts.body).input) } });
    }
    if (hostname !== 'api.anthropic.com') return new Response('');
    const { messages } = JSON.parse(opts.body);
    const active = readRecord(path.join(dir, 'queue.json')).inflight;
    const items = [{ kind: 'new', glyph: '( ^‿^)_旦~✧', refs: [] }];
    let answer;
    if (messages[0].content.length === 2) {
      finish++;
      const sheet = blindSheet(resolveIdeas(items, active.source), active.salt);
      const rows = sheet.map(x => {
        const old = initial.map.find(y => y.glyph === x.glyph)?.id ?? 'B01';
        return { ...initial.rows.find(y => y.id === old), id: x.id };
      });
      answer = { rows };
    } else {
      compose++;
      answer = { items, aliases: [] };
    }
    return Response.json({ model, usage: { input_tokens: 100, output_tokens: 10 }, stop_reason: 'end_turn',
      content: [{ type: 'text', text: JSON.stringify(answer) }] });
  });
  const run = ['--mode=run', '--work-dir=' + dir, '--batches=1'];
  const stopped = await execute([...run, '--max-usd=0.20']);
  assert.equal(stopped.state, 'BUDGET', stopped.reason);
  assert.equal(compose, 1);
  assert.equal(finish, 0);
  const ready = await execute([...run, '--max-usd=2']);
  assert.equal(ready.state, 'READY', ready.reason ?? ready.held?.reason);
  assert.equal(ready.added, 1);
  assert.equal(compose, 1);
  assert.equal(finish, 1);
  const proposal = path.join(ready.dir, ready.batches[0].proposal.name);
  assert(fs.existsSync(path.join(proposal, 'NOTICE')));
  const before = hash(fs.readdirSync(dir));
  const calls = fn.mock.callCount();
  assert.deepEqual(await execute(['--resume=' + ready.id, '--work-dir=' + dir]), ready);
  assert.equal(fn.mock.callCount(), calls);
  assert.equal(hash(fs.readdirSync(dir)), before);
  const repeated = await execute([...run, '--profile=refresh', '--max-usd=2']);
  assert.equal(repeated.state, 'NO_CHANGE', repeated.reason);
  assert.equal(repeated.pending, 1);
  assert.equal(repeated.pool.processed, 24);
  fs.appendFileSync(path.join(proposal, 'changes.json'), ' ');
  await assert.rejects(execute(['--resume=' + ready.id, '--work-dir=' + dir]), /Changed proposal/);
  assert.equal(fingerprint(), base.id);
});
