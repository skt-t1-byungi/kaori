import test from 'node:test';
import assert from 'node:assert/strict';
import { discover, extracts, koFirst, koreanTerms, leads, selectSignals, sourcesFor, supported } from './growth/signals.mjs';
import { feeds, publicReader } from './growth/sources.mjs';
import { langs } from './growth/state.mjs';
import { describe, matchedSheet, planChecks, referenceFrames, stills } from './growth/visuals.mjs';
import { comparison, pairings } from './growth/comparison.mjs';
import { askArray } from './growth/local.mjs';
import { checkReadings, compareReactions, compose, create, planScenes } from './growth/reactions.mjs';
import { confirmReferences, nativeHits, termHit, termTestsFor, testsFor, trial } from './growth/trial.mjs';

const now = Date.parse('2026-12-13T01:00:00Z');
const day = 86400000;
const page = (host, text, date = now) => ({ url: 'https://' + host + '/post', text, date });
const ko = page('one.test', '후속편 기다리기');
const other = page('two.test', '업데이트 기다리기');
const signal = { id: 'a', lang: 'ko', term: '기다리기', usage: '예고편이 궁금함', scene: '기다리는 자세' };
const questions = ['다음 편 기다려', 'waiting', '待ってる', '等待', '等一下'];
const reply = data => ({ text: JSON.stringify(data) });

test('only configured public publishers can supplement feeds', () => {
  for (const url of ['file:///etc/hosts', 'http://maily.so/', 'https://maily.so.evil.test/',
    'https://user@maily.so/', 'https://maily.so:4000/', 'https://maily.so/#bad']) {
    assert.throws(() => sourcesFor(now, [{ lang: 'ko', url }]));
  }
  assert.throws(() => sourcesFor(now, [{ lang: 'en', url: 'https://maily.so/a' }]));
  assert.ok(sourcesFor(now, [{ lang: 'ko', url: 'https://maily.so/a' }]).length > 5);
});

test('publishing dates, monthly periods and RSS descriptions are checked before selection', () => {
  const html = '<article>one</article>';
  for (const value of ['', 'invalid', '2026-09-01', '2026-12-14']) {
    assert.deepEqual(extracts('en', feeds.en, '<time datetime="' + value + '"/>' + html, now), []);
  }
  const monthly = '<title>2026 년 12 월</title><main>목록</main>';
  const url = 'https://www.kmeme.co.kr/month/2026-12';
  assert.equal(extracts('ko', url, monthly, now)[0].period, 'month');
  assert.deepEqual(extracts('ko', url, monthly, now + 35 * day), []);
  const feed = '<rss xmlns:content="urn:content"><item><title>유행</title><link>https://gogumafarm.kr/sample/</link>' +
    '<pubDate>2026-12-11</pubDate><content:encoded><![CDATA[<p>기다리기</p>]]></content:encoded></item></rss>';
  assert.equal(extracts('ko', feeds.ko, feed, now)[0].text, '기다리기');
});

test('two dated domains and non-identical texts must contain the same term', () => {
  const proof = (p, q) => supported('기다리기', [p, q], [0, 0, 1, 99], now);
  assert.equal(proof(ko, other).length, 2);
  for (const bad of [
    { ...other, date: now + 1 }, { ...other, date: now - 28 * day - 1 }, { ...other, text: ko.text },
    { ...other, text: '유행' }, page('www.one.test', other.text),
  ]) assert.deepEqual(proof(ko, bad), []);
  assert.equal(supported('蹲', [page('a.test', '蹲一下'), page('b.test', '先蹲')], [0, 1], now).length, 2);
});

test('two mentions cannot bypass independent contextual review or retain raw excerpts', async () => {
  const sources = [{ ...ko, head: signal.term }, other].map(p => ({ lang: 'ko', pages: [p], url: p.url, status: 'OK' }));
  const ask = async prompt => prompt.startsWith('Find') ? reply([['기다리기', [0, 1], '궁금함', '기다림']]) : reply([]);
  const run = await discover(sources, now, ask);
  assert.deepEqual(run.signals, []);
  assert.equal(run.rejected.length, 1);
  assert(!JSON.stringify(run).includes(ko.text));
});

test('creative prompt and side-by-side verdict do not disclose probes or provenance', async () => {
  const [scene] = await planScenes([signal], [], async () => reply([[0, questions, [], []]]));
  const check = prompt => {
    assert(!questions.some(q => prompt.includes(q)));
    assert(!prompt.includes('kao_'));
    assert(!prompt.includes('private-label'));
  };
  await compose(scene, async prompt => { check(prompt); return reply([]); });
  const rows = [{ key: 'D1', signal: signal.id, item: { text: 'new', caption: 'private-label' } }];
  const base = { catalog: [{ id: 'kao_0001', text: 'old' }] };
  const result = await compareReactions([scene], rows, base, () => ['kao_0001'], async prompt => {
    check(prompt);
    const { options } = JSON.parse(prompt.split('\n').at(-1));
    return reply([options.find(([i, text]) => text === 'old')[0]]);
  });
  assert.equal(result[0].fit, false);
  assert.deepEqual(result[0].alternatives, ['kao_0001']);
});

test('only a hit for the same situation counts, with a per-locale denominator', () => {
  const candidates = [{ signal: 'a', item: { id: 'mine' } }, { signal: 'b', item: { id: 'other' } }];
  const tests = testsFor([{ signal, questions }], candidates, (_, q, lang) => lang === 'ko' ? ['mine'] : ['other'], {});
  assert.equal(tests.length, langs.length);
  assert.equal(tests.flatMap(x => x.hits).length, 1);
});

test('zero usable drafts need no embeddings or provider calls', async () => {
  const held = [{ key: 'D1', reason: 'weak' }];
  const result = await trial({}, [], { candidates: [], held }, assert.fail, assert.fail);
  assert.deepEqual(result.held, held);
  assert.deepEqual(result.candidates, []);
});

test('a fresh timestamp on a list cannot date an older article', () => {
  const first = '<article><time datetime="2026-12-12"></time>Recent</article>';
  const second = '<article><time datetime="2023-01-01"></time>AncientMeme</article>';
  const list = '<main>' + first + second + '</main>';
  assert.deepEqual(extracts('en', feeds.en, list, now), []);
  const one = extracts('ko', 'https://maily.so/a', list, now);
  assert.equal(one.length, 1);
  assert.equal(one[0].text, 'Recent');
  assert.deepEqual(extracts('ja', 'https://zawatto.com/a', list.replaceAll('article', 'div'), now), []);
});

test('a different language does not qualify a local reaction', () => {
  const scenes = [{ signal, questions }];
  const tests = testsFor(scenes, [{ signal: signal.id, item: { id: 'mine' } }],
    (_, q, lang) => lang === 'en' ? ['mine'] : [], {});
  assert.deepEqual([...nativeHits(scenes, tests)], []);
  assert.deepEqual([...nativeHits([{ signal: { ...signal, lang: 'en' } }], tests)], ['mine']);
});

test('retry malformed arrays once, never retry a provider error', async () => {
  let calls = 0;
  const good = await askArray(async () => ++calls === 1 ? { text: 'maybe [4]' } : reply([1]), 'input');
  assert.deepEqual(good, [1]);
  assert.equal(calls, 2);
  await assert.rejects(askArray(async () => reply([22]), 'input', () => false), /INVALID_ARRAY/);
  await assert.rejects(askArray(async () => { calls++; throw new Error('UNKNOWN'); }, 'input'), /UNKNOWN/);
  assert.equal(calls, 3);
});

test('page metadata cannot override a stale article or admit material outside a live chart', () => {
  const meta = '<meta property="article:published_time" content="2026-12-12">';
  const old = '<article><time datetime="2023-01-01">old</time>AncientMeme</article>';
  assert.deepEqual(extracts('en', feeds.en, meta + old, now), []);
  const chart = '<section><p>Updated <time datetime="2026-12-12">today</time></p>Now</section>';
  const archive = '<div>AncientMeme <time datetime="2023-01-01">earlier</time></div>';
  const url = 'https://virlo.ai/trends';
  const current = extracts('en', url, '<main>' + chart + archive + '</main>', now);
  assert.equal(current.length, 1);
  assert(!current[0].text.includes('AncientMeme'));
  assert.deepEqual(extracts('en', url, chart + archive, now), []);
});

test('Korean selection caps comparison topics and rotates foreign feeds without backfilling', () => {
  const foreign = [{ lang: 'en' }, { lang: 'ja' }];
  assert.deepEqual(selectSignals(foreign, 'ko-first'), []);
  assert.equal(selectSignals([...foreign, ...Array(3).fill(signal)], 'ko-first').length, 3);
  const rows = [...foreign, ...Array(10).fill(signal)];
  assert.deepEqual(selectSignals(rows, 'ko-first'), [...Array(8).fill(signal), foreign[0]]);
  assert.deepEqual(selectSignals(rows, 'global'), rows);
  const extras = [{ lang: 'zh-hant', url: 'https://vocus.cc/article/123' }];
  const rotation = Array.from({ length: 4 }, (_, i) => sourcesFor(now + 7 * i * day, extras)
    .map(([lang]) => lang).filter(l => l !== 'ko'));
  assert(rotation.every(group => new Set(group).size === 1));
  assert.equal(new Set(rotation.flat()).size, 4);
  assert.throws(() => sourcesFor(now, [], 'ko-first', '산타/카리나'));
});

test('a dictionary lead plus a reversed title proposes a query but cannot certify recency', () => {
  const dict = extracts('ko', 'https://www.instablank.com/meme',
    '<a href="/meme/314">2026년 11월 ~ 산타 카리나 테스트 밈: 예시</a>', now);
  const story = { ...page('two.test', '카리나 산타 직캠과 노래'), head: '카리나 산타 직캠과 노래' };
  const pages = [...dict, story];
  assert.deepEqual(leads(pages, now), ['산타 카리나']);
  assert.deepEqual(leads(pages, now, '산타카리나'), ['산타 카리나']);
  assert.deepEqual(leads([...dict, { ...story, date: now - 29 * day }], now), []);
  assert.deepEqual(koreanTerms(pages, now), []);
  const clip = page('three.test', '직캠 #산타카리나');
  const chart = page('four.test', '산타 카리나 인기 검색어');
  assert.deepEqual(koreanTerms([...pages, clip, clip], now), []);
  const [found] = koreanTerms([...pages, clip, chart], now);
  assert.deepEqual(found.lookup, ['산타 카리나', '산타카리나']);
  assert.deepEqual(found.relatedSources, [story.url]);
  assert.deepEqual(found.proof.map(p => p.url), [clip.url, chart.url]);
});

test('query echoes, undated video labels and charts without a matching dated entry are not proof', () => {
  const [videos, chart] = sourcesFor(now, [], 'ko-first', '산타 카리나')
    .map(([, url]) => url).filter(url => /ranktube|koreatrendboard/.test(url));
  const row = '<a href="/video/123"><img alt="무대 #산타카리나">2026.12.09</a>';
  const parse = html => extracts('ko', videos, '<h1>산타카리나</h1>' + html, now);
  assert.equal(parse(row).length, 1);
  assert.deepEqual(parse(row.replace('산타카리나', '다른 영상')), []);
  assert.deepEqual(parse(row.replace('2026.12.09', '')), []);
  const entry = '<meta property="article:published_time" content="2026-12-08"><main><h1>산타 카리나</h1>첫 등장</main>';
  assert.equal(extracts('ko', chart, entry, now).length, 1);
  for (const s of ['첫 등장', '산타 카리나', '2026-12-08']) assert.deepEqual(extracts('ko', chart, entry.replace(s, ''), now), []);
});

test('the dictionary provides spelling only, the newsletter uses individual issue dates', () => {
  const [dict] = extracts('ko', 'https://www.kmeme.co.kr/all',
    '<article><a href="/meme/1"><h3>회사에 와졌어</h3></a></article>', now);
  assert.equal(dict.date, null);
  const item = '<a href="/trendaword/posts/show">2026.12.10 (목) \'회사에 와졌어\'</a>';
  const [issue] = extracts('ko', 'https://maily.so/trendaword', item + item.replace('2026', '2025'), now);
  assert.equal(issue.head, '회사에 와졌어');
  assert.deepEqual(koreanTerms([dict, issue], now), []);
  assert.equal(koreanTerms([dict, issue, page('third.test', '회사에와졌어 출근')], now).length, 1);
});

test('both spellings must retrieve the same proposal in both real keyword and semantic top five', () => {
  const lookup = ['산타 카리나', '산타카리나'];
  const item = { id: 'mine', text: '(^_^)', tags: { ko: lookup }, category: 'happy', caption: '무대' };
  const candidate = { signal: 'a', item };
  const tests = termTestsFor([{ signal: { ...signal, lookup } }], () => ['mine'], { catalog: [item] });
  assert.equal(tests.length, 2);
  assert(termHit(candidate, tests));
  assert(!termHit({ ...candidate, signal: 'b' }, tests));
  for (const mode of ['lexical', 'semantic']) assert(!termHit(candidate, [tests[0], { ...tests[1], [mode]: [] }]));
});

test('spaced headwords survive compact-first inputs with or without an explicit request', () => {
  const clips = [{ ...page('clip.test', '#산타카리나 무대'), head: '산타카리나' },
    { ...page('chart.test', '산타 카리나 영상'), head: '산타 카리나' }];
  for (const term of ['', '산타카리나', '산타 카리나']) {
    assert.deepEqual(koreanTerms(clips, now, term).map(x => x.lookup), [['산타 카리나', '산타카리나']]);
  }
});

test('invalid rows retry once and excess designs do not abort the batch', async () => {
  const twice = value => {
    let attempt = 0;
    return async () => reply(attempt++ ? value : [null]);
  };
  const inputs = [{ lang: 'ko', pages: [{ ...ko, head: signal.term }, other] }];
  const found = await discover(inputs, now, twice([[0, signal.usage, signal.scene]]));
  const [scene] = await planScenes(found.signals, [], twice([[0, questions, [], []]]));
  const ideas = Array.from({ length: 5 }, (_, i) => ({ glyph: '(' + i + ')', kind: 'new', refs: [] }));
  const generated = await compose(scene, twice(ideas));
  assert.equal(generated.length, 4);
  assert.equal(generated[0].signal, scene.signal.id);
});

test('foreign comparisons cannot displace Korean reactions after screening', () => {
  const eligible = n => koFirst([...Array(n).fill('kr'), 'us', 'us2'], x => x === 'kr');
  assert.deepEqual(eligible(0), []);
  assert.equal(eligible(3).length, 3);
  assert.deepEqual(eligible(4), ['kr', 'kr', 'kr', 'kr', 'us']);
  assert.equal(eligible(12).length, 13);
});

test('name-free review of blind descriptions can block a mistaken prop before indexing', async () => {
  const scenes = [{ signal: { ...signal, lookup: ['치카치카'], scene: '칫솔을 물고 양치' } }];
  const candidates = [{ signal: 'a', key: 'D1', seen: '펜을 든 얼굴', item: { text: 'glyph' } }];
  const conflicts = await checkReadings(scenes, candidates, async prompt => {
    assert(!prompt.includes('glyph') && !prompt.includes('치카치카'));
    assert(prompt.includes('칫솔') && prompt.includes('펜'));
    return reply(['D1']);
  });
  assert.deepEqual([...conflicts], ['D1']);
  assert.equal((await checkReadings([{ signal }], candidates, assert.fail)).size, 0);
  await assert.rejects(checkReadings(scenes, candidates, async () => reply(['D5'])), /INVALID_ARRAY/);
});

test('redraw preserves earlier visual rejections and does not ask the reviewer to reverse them', async () => {
  const embedding = { dims: 1, raw_dims: 1, quantization: { scale: 1 }, query_instruction: '' };
  const base = { embedding, manifest: { embedding }, vectors: [], catalog: [] };
  const candidates = [{ key: 'D1', signal: signal.id, item: { text: '(^_^)' } }];
  const prior = [{ key: 'D1', fit: true, misread: true }];
  const result = await trial(base, [{ signal: { ...signal, lookup: ['기다리기'] }, questions }],
    { held: [], candidates }, async rows => rows.map(() => [1]), assert.fail, 'ko-first', prior);
  assert.deepEqual(result.comparisons, prior);
  assert.equal(result.held[0].reason, 'misread');
  assert.deepEqual(result.candidates, []);
  assert.deepEqual(result.priorTerms, result.termTests);
});

test('visual evidence stays on the intended article, venue and video', async () => {
  const fake = 'https://i.ytimg.com/vi/01234567890/hqdefault.jpg';
  const article = 'https://ranktube.co.kr/video/01234567890';
  const html = '<img src="' + fake + '"><img src="' + fake.replace('0123', 'abcd') + '">' +
    '<img src="' + fake.replace('hqdefault', '../other/asset') + '">';
  assert.deepEqual(stills(article, html, '주소').map(x => x.url), [fake]);
  assert.deepEqual(stills(article + '?track=1', html, '주소'), []);
  assert.deepEqual(stills(article.replace('co.kr', 'co.kr.example'), html, '주소'), []);
  const roundup = 'https://gogumafarm.kr/articles/';
  const img = '<figure><img src="https://gogumafarm.kr/wp-content/uploads/2026/';
  const body = '<h2>다른 이야기</h2>' + img + 'a.png"></figure><h3>기다 리기</h3>' +
    img + 'b.png"></figure><h2>다른 밈</h2>' + img + 'c.png"></figure>';
  assert.deepEqual(stills(roundup, body, signal.term).map(x => x.url.split('/').pop()), ['b.png']);
  const frames = await referenceFrames({ ...signal, proof: [{ url: 'https://user@ranktube.co.kr/video/01234567890' }] }, assert.fail);
  assert.deepEqual(frames.images, []);
});

test('image reads honor robots, MIME type and size, without following redirects', async t => {
  const host = 'https://i.ytimg.com';
  const read = publicReader(() => 5000, [host]);
  const bytes = Buffer.from([0, 255, 128]);
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.redirect, 'error');
    if (url.pathname === '/robots.txt') return new Response('User-agent: *\nDisallow: /hidden');
    const type = url.pathname === '/bad' ? 'text/html' : 'image/jpeg';
    return new Response(url.pathname === '/big' ? Buffer.alloc(3000001) : bytes, { headers: { 'Content-Type': type } });
  });
  const get = name => read(host + '/' + name, { image: true });
  await assert.rejects(get('hidden'), /DISALLOWED/);
  await assert.rejects(get('bad'), /NOT_IMAGE/);
  await assert.rejects(get('big'), /TOO_LARGE/);
  assert.deepEqual(await get('ok'), { type: 'image/jpeg', bytes });
});

const visual = { images: [{ digest: 'matched' }], type: 'pose', core: '시계 보며 안절부절', seen: '손목 확인',
  chats: ['몇 시에 와?', '벌써 왔어?'] };
const target = { ...signal, visual, lookup: [signal.term] };

test('retain only matched images, two independent messages and no hashtag or named hint', () => {
  const frames = [{ digest: 'unrelated' }, ...visual.images];
  const input = [[2], visual.type, [visual.seen], visual.core, visual.chats];
  assert.deepEqual(describe(input, frames, signal.term), visual);
  assert.deepEqual(describe([...input.slice(0, 4), ...visual.chats], frames), visual);
  assert.deepEqual(describe([], frames), {});
  assert(!describe([[3], ...input.slice(1)], frames));
  for (const hint of ['#시계', '@계정', 'https://주소', '기다 리기', visual.chats[0]]) {
    assert(!describe([...input.slice(0, 4), [visual.chats[0], hint]], frames, signal.term));
  }
});

function rated() {
  const ratings = ['D4', 'D8'].map(key => ({ key, term: signal.term, glyph: 'old' + key, scene: '애매하다', use: '가끔' }));
  const report = { now, base: 'original', summary: { proposal: 'reviewed' },
    signals: [target, { ...target, id: 'unrated' }],
    candidates: ratings.map(({ key, glyph }) => ({ key, signal: target.id, item: { text: glyph } })),
    drafts: [...ratings, { glyph: 'held' }],
    before: langs.map((lang, i) => ({ signal: target.id, lang, query: questions[i] })) };
  return { report, ratings };
}

test('freeze only rated topics and the original five questions, reject a changed or incomplete comparison', async () => {
  const { report, ratings } = rated();
  const prior = comparison(report, { now, ratings }, 'original');
  assert.deepEqual(prior.signals, [target]);
  assert.deepEqual(prior.exclude, ['oldD4', 'oldD8', 'held']);
  assert(!JSON.stringify(prior).includes('애매하다'));
  const pool = [{ key: 'x', glyph: 'held', refs: [{ cat: 'a' }] }];
  const [scene] = await planScenes(prior.signals, pool,
    async () => reply([[0, ['다른 질문', ...questions.slice(1)], ['a'], []]]), prior);
  assert.deepEqual(scene.refs, []);
  assert.deepEqual(scene.questions, questions);
  assert.equal(scene.previous.length, 2);
  for (const edit of [{ key: 'D7' }, { glyph: 'fake' }, { term: '다른 밈' }, { use: '' }, { scene: null }]) {
    assert.throws(() => comparison(report, { now, ratings: [{ ...ratings[0], ...edit }] }, 'original'));
  }
  assert.throws(() => comparison(report, { now, ratings }, 'changed'));
  assert.throws(() => comparison(report, { now: now + 1, ratings }, 'original'));
  assert.throws(() => comparison(report, { now, ratings: [...ratings, ratings[0]] }, 'original'));
  assert.throws(() => comparison({ ...report, before: report.before.slice(1) }, { now, ratings }, 'original'));
});

test('three separate creative prompts use the observed gesture, hide votes and exclude earlier drafts', async () => {
  const prompts = [];
  const scene = { signal: target, refs: [], questions, previous: [{ glyph: 'oldD4' }] };
  const result = await create([scene], { catalog: [] }, async prompt => {
    prompts.push(prompt);
    return reply([{ kind: 'new', glyph: '(•ᴗ•)', refs: [] }]);
  }, { exclude: ['( •ᴗ• )'] });
  assert.equal(new Set(prompts).size, 3);
  for (const prompt of prompts) {
    assert(prompt.includes(visual.core) && prompt.includes(visual.seen));
    assert(!['oldD4', ...questions, ...visual.chats].some(x => prompt.includes(x)));
  }
  assert.equal(result.held.length, 3);
  assert(result.held.every(x => x.reason === 'duplicate'));
  const missing = { ...scene, signal: { ...target, visual: { images: [] } } };
  const zero = await create([missing], { catalog: [] }, assert.fail);
  assert.equal(zero.errors[0].reason, 'NO_VISUAL');
});

test('two separate chat tests use unlabeled, shuffled options and can block an otherwise fitting reply', async () => {
  const scene = { signal: target, questions, previous: [{ glyph: 'earlier' }] };
  const messages = [];
  const candidates = ['new', 'weak'].map((text, i) => ({ key: 'D' + i, signal: target.id, item: { text } }));
  const reviews = await compareReactions([scene], candidates, { catalog: [{ id: 'kao_1', text: 'old' }] }, () => ['kao_1'], async prompt => {
    const ctx = JSON.parse(prompt.split('\n').at(-1));
    const { options, message } = ctx;
    assert.deepEqual(options.map(x => x[1]).sort(), ['earlier', 'new', 'old', 'weak']);
    if (!message) return reply(options.map(([i]) => i));
    messages.push(message);
    assert.deepEqual(Object.keys(ctx).sort(), ['message', 'options']);
    assert(![signal.usage, signal.term, ...questions, visual.core, 'kao_1', 'D0'].some(x => prompt.includes(x)));
    return reply(message === visual.chats[0] ? [options.find(x => x[1] === 'new')[0]] : []);
  });
  assert.deepEqual(messages, visual.chats);
  assert.deepEqual(reviews.map(x => x.use), [[0], []]);
  const embedding = { dims: 1, raw_dims: 1, quantization: { scale: 1 }, query_instruction: '' };
  const base = { embedding, manifest: { embedding }, vectors: [], catalog: [] };
  const result = await trial(base, [scene], { candidates: [candidates[1]], held: [] },
    async rows => rows.map(() => [1]), assert.fail, 'ko-first', [reviews[1]]);
  assert.equal(result.held[0].reason, 'use');
  assert.equal(result.candidates.length, 0);
  const noChecks = await trial(base, [scene], { candidates: [candidates[1]], held: [] },
    async rows => rows.map(() => [1]), assert.fail, 'ko-first', [{ key: candidates[1].key, fit: true }]);
  assert.equal(noChecks.held[0].reason, 'use');
});

test('a held pair remains a comparison and missing artwork is never silently duplicated', () => {
  const { report, ratings } = rated();
  const prior = comparison(report, { now, ratings }, 'original');
  const candidates = ['D1', 'D2'].map(key => ({ key, signal: target.id, item: { text: 'new' + key } }));
  const result = { candidates: [candidates[1]], held: [{ key: 'D1', reason: 'use' }],
    comparisons: candidates.map(({ key }) => ({ key, fit: true, use: key === 'D2' ? [0] : [] })) };
  const pairs = pairings(prior, { candidates }, result);
  assert.deepEqual(pairs.map(p => [p.key, p.afterKey, p.accepted]), [['D4', 'D2', true], ['D8', 'D1', false]]);
  assert.equal(pairs[1].reason, 'use');
  assert.equal(pairings(prior, { candidates: candidates.slice(1) }, result)[1].reason, 'unavailable');
});

test('set two contrasting contexts and a likely misreading before showing the designs', async () => {
  const examples = [[0, '손목시계 확인', '팔 들기', '곧 와?', '줄이 너무 길지?']];
  const [planned, other] = await planChecks([target, signal], async prompt => {
    assert(!prompt.includes(signal.term));
    assert(!questions.some(q => prompt.includes(q)));
    return reply(examples);
  });
  assert.equal(planned.visual.cue, examples[0][1]);
  assert.equal(planned.visual.other, examples[0][2]);
  assert.deepEqual(planned.visual.chats, examples[0].slice(-2));
  assert.equal(other, signal);
  assert.deepEqual(await planChecks([signal], assert.fail), [signal]);
  for (const everyday of ['곧와?', '기다 리기', '#일상', 'https://주소']) {
    await assert.rejects(planChecks([target], async () => reply([[...examples[0].slice(0, 4), everyday]])), /INVALID_ARRAY/);
  }
  const result = await checkReadings([{ signal: planned }], [{ key: 'D3', signal: signal.id, seen: '왼팔을 올림' }], async prompt => {
    assert(prompt.includes('팔 들기') && prompt.includes('손목시계 확인'));
    assert(!prompt.includes('곧 와?'));
    return reply(['D3']);
  });
  assert(result.has('D3'));
});

test('the direct visual retry refuses untrusted or changed bytes and keeps the earlier decisions', async () => {
  const trusted = 'https://i.ytimg.com/vi/01234567890/hqdefault.jpg';
  const images = [{ url: 'https://other.example/a.png', digest: 'bad' }, { url: trusted, digest: 'old' }];
  let reads = 0;
  const read = async url => {
    reads++;
    assert.equal(url, trusted);
    return { type: 'image/jpeg', bytes: Buffer.from('replaced') };
  };
  assert.equal(await matchedSheet(images, read), undefined);
  assert.equal(reads, 1);
  const previous = { drafts: [{ glyph: '(o_o)', key: 'D1' }], candidates: [], held: [{ key: 'D1', reason: 'unclear' }], errors: [], sheets: [] };
  const scene = { signal: { ...target, visual: { ...visual, images } } };
  const result = await create([scene], { catalog: [] }, assert.fail, { previous, read });
  assert.equal(result.errors[0].reason, 'NO_MATCHING_IMAGE');
  assert.deepEqual(result.held, previous.held);
  assert.deepEqual(result.drafts, previous.drafts);
  assert.equal(reads, 2);
});

test('a prose answer cannot supply a vote, retry with the same options and reject invalid indices', async () => {
  const proposals = [{ key: 'D1', signal: signal.id, item: { text: 'new' } }];
  const options = [];
  const result = await compareReactions([{ signal, questions }], proposals, { catalog: [] }, () => [], async prompt => {
    options.push(JSON.parse(prompt.split('\n').find(line => line.startsWith('{'))).options);
    return prompt.startsWith('JSON only.') ? reply([]) : { text: '예시 [0]' };
  });
  assert.equal(result[0].fit, false);
  assert.equal(options.length, 3);
  assert(options.every(o => JSON.stringify(o) === JSON.stringify([[0, 'new']])));
  await assert.rejects(compareReactions([{ signal, questions }], proposals, { catalog: [] }, () => [],
    async () => reply([1])), /INVALID_ARRAY/);
  let calls = 0;
  await assert.rejects(compareReactions([{ signal, questions }], proposals, { catalog: [] }, () => [],
    async () => { calls++; throw new Error('CHECK_USAGE_CREDITS'); }), /CHECK_USAGE_CREDITS/);
  assert.equal(calls, 1);
});

test('a direct comparison can veto a passing design but never admits the closest held example', async () => {
  const embedding = { dims: 1, raw_dims: 1, quantization: { scale: 1 }, query_instruction: '' };
  const base = { embedding, manifest: { embedding }, vectors: [], catalog: [] };
  const candidates = ['D1', 'D2'].map(key => ({ key, signal: target.id, item: { text: key } }));
  const state = { candidates: candidates.slice(0, 1), held: [{ key: 'D2', reason: 'misread' }],
    comparisons: candidates.map(c => ({ key: c.key, fit: true, use: [1], misread: c.key === 'D2' })) };
  const scenes = [{ signal: target, questions }];
  const reference = [{ signal: target.id, matching: ['D2'], closest: ['D2'] }];
  const result = await confirmReferences(base, scenes, { candidates }, state, reference,
    async rows => rows.map(() => [1]), 'ko-first');
  assert.equal(result.candidates.length, 0);
  assert.deepEqual(result.held.map(h => [h.key, h.reason]), [['D2', 'misread'], ['D1', 'reference']]);
  assert.equal(result.comparisons[1].closest, true);
  assert.equal(result.comparisons[0].matches, false);
  const missing = await confirmReferences(base, scenes, { candidates }, state, [],
    async rows => rows.map(() => [1]), 'ko-first');
  assert.deepEqual(missing.held, result.held);
  assert.equal(missing.candidates.length, 0);
  const same = await confirmReferences(base, scenes, { candidates }, state,
    [{ signal: target.id, matching: ['D1'], closest: ['D2'] }], assert.fail, 'ko-first');
  assert.deepEqual(same.candidates, state.candidates);
  assert.deepEqual(same.held, state.held);
});
