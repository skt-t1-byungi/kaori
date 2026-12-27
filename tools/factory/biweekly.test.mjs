import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { formatTrialSummary, promote, runBiweekly } from './biweekly.mjs';
import { checkCaptions } from './display-captions.mjs';
import { fetchArticleImage, hash, journal, Pause } from './biweekly/io.mjs';
import { draftMemes, drawBiweekly, extractMemes, isSearchableTerm, latestMemes, loadCurrentBundle, MAX_ACCEPTED_PER_LOCALE, MAX_LATEST_PER_LOCALE, newTopics, qualifyBiweekly } from './biweekly/pipeline.mjs';
import { balanceByLocale, collectArticles, extracts } from './biweekly/sources.mjs';
import { buildDocText, quantizeInt8 } from '../../packages/contract/dist/index.js';

// Tiny 2-item in-memory bundle fixture for fast, deterministic offline pipeline tests.
function makeBase({ prevCat = 1.0 } = {}) {
  const embedding = {
    model: '@cf/google/embeddinggemma-2', input_field: 'input',
    doc_instruction: 'title: none | text: ', query_instruction: 'task: search result | query: ',
    raw_dims: 768, dims: 768,
    quantization: { dtype: 'int8', scale: 127, renormalize_after_truncate: true },
    score_thresholds: { zero_hit: 0.64, low_score: 0.7 }, exact_tag_boost: 0.05,
  };
  const seed = [
    {
      id: 'kao_0001', text: '(・_・)', category: 'blank',
      caption: '멍한 표정으로 바라봄. Staring blankly ahead.',
      tags: { ko: ['멍때림', '무표정'], en: ['blank stare', 'staring'], ja: ['ぼーっと', '無表情'], 'zh-hans': ['发呆', '面无表情'], 'zh-hant': ['發呆', '面無表情'] },
      source: 'curated', traits: { chat_width_px: 38, display_cells: 5, has_emoji: false, rich_unicode: true },
    },
    {
      id: 'kao_0002', text: '(^▽^)', category: 'happy',
      caption: '활짝 웃으며 반김. Beaming with a big smile.',
      tags: { ko: ['활짝 웃음', '기쁨'], en: ['big smile', 'joyful'], ja: ['にっこり', '嬉しい'], 'zh-hans': ['大笑', '开心'], 'zh-hant': ['大笑', '開心'] },
      source: 'curated', traits: { chat_width_px: 42, display_cells: 5, has_emoji: false, rich_unicode: true },
    },
  ];
  const vec = axis => {
    const raw = Array.from({ length: 768 }, (_, i) => Number(i === axis));
    return Buffer.from(quantizeInt8(raw, 768, 127));
  };
  const v0 = vec(0), v1 = vec(1);
  const rows = new Map([
    [hash([embedding, buildDocText(seed[0])]), v0],
    [hash([embedding, buildDocText(seed[1])]), v1],
  ]);
  const questions = [
    { id: 'q1', lang: 'ko', bucket: 'short', query: '멍때림', gold_ids: ['kao_0001'], gold_categories: ['blank'] },
    { id: 'q2', lang: 'en', bucket: 'short', query: 'big smile', gold_ids: ['kao_0002'], gold_categories: ['happy'] },
    { id: 'q3', lang: 'ja', bucket: 'short', query: 'ぼーっと', gold_ids: ['kao_0001'], gold_categories: ['blank'] },
    { id: 'q4', lang: 'zh-hans', bucket: 'short', query: '大笑', gold_ids: ['kao_0002'], gold_categories: ['happy'] },
    { id: 'q5', lang: 'zh-hant', bucket: 'short', query: '發呆', gold_ids: ['kao_0001'], gold_categories: ['blank'] },
  ];
  const packed = [v0, v1, v0, v1, v0].map(v => new Int8Array(v));
  const manifest = {
    schema_version: '1.0.0', bundle_version: '2026.12.14.2', count: 2, embedding,
    artifacts: { source_sha256: '0'.repeat(64), vectors_file: 'vectors_int8.bin', catalog_sha256: '0'.repeat(64), vectors_sha256: '0'.repeat(64), vectors_byte_length: 1536 },
    eval_scores: {
      scope: 'test', protocol_sha256: '0'.repeat(64), eval_set_size: 5, eval_set_sha256: '0'.repeat(64),
      hit_at_1: 1, hit_at_5: 1, mrr_at_10: 1, ko_hit_at_5: 1, en_hit_at_5: 1, ja_hit_at_5: 1, zh_hans_hit_at_5: 1, zh_hant_hit_at_5: 1,
      category_hit_at_5: prevCat, category_mrr_at_10: 1,
    },
  };
  return { id: 'test-base', manifest, catalog: seed, seed, aliases: [], embedding, rows, questions, packed, vectors: new Int8Array(Buffer.concat([v0, v1])) };
}

test('promote pushes only a verified deployment and rolls back on deploy, verify, or push failure', async () => {
  for (const failure of ['deploy', 'verify', 'push', null]) {
    const calls = [];
    const step = name => async () => { calls.push(name); if (name === failure) throw new Error(name); };
    const run = promote({ deploy: step('deploy'), verify: step('verify'), push: step('push'), rollback: step('rollback') });
    if (failure) await assert.rejects(run, { message: failure });
    else await run;
    assert.deepEqual(calls, failure === 'deploy' ? ['deploy', 'rollback'] :
      failure === 'verify' ? ['deploy', 'verify', 'rollback'] :
      failure === 'push' ? ['deploy', 'verify', 'push', 'rollback'] : ['deploy', 'verify', 'push']);
  }
});

test('S1 enforces 14-day window, extracts safe HTTPS lead images, and rejects private/placeholder URLs', () => {
  const now = Date.UTC(2026, 11, 13);
  const url = 'https://zawatto.com/meme/escape/';
  const page = (date, head, body = '<article><p>逃走 ミーム</p></article>') =>
    '<script type="application/ld+json">' + JSON.stringify({ '@type': 'Article', mainEntityOfPage: { '@id': url }, datePublished: date }) + '</script>' + head + body;
  assert.equal(extracts(url, page('2026-12-10', '<meta property="og:image" content="https://cdn.example/og.png">'), now)[0].image, 'https://cdn.example/og.png');
  assert.equal(extracts(url, page('2026-11-20', '<meta property="og:image" content="https://cdn.example/old.png">'), now).length, 0); // >14d stale
  assert.equal(extracts(url, page('2026-12-10', '<meta property="og:image" content="http://bad.example/a.jpg"><meta name="twitter:image" content="https://cdn.example/tw.jpg">'), now)[0].image, 'https://cdn.example/tw.jpg');
  assert.equal(extracts(url, page('2026-12-10', '<header><img src="https://cdn.example/banner.jpg"></header>', '<article><p>逃走 ミーム</p><img src="   " data-src="https://cdn.example/real.jpg"></article>'), now)[0].image, 'https://cdn.example/real.jpg');
  assert.equal(extracts(url, page('2026-12-10', '', '<article><p>逃走 ミーム</p><img src="#placeholder" data-src="https://cdn.example/hash.jpg"></article>'), now)[0].image, 'https://cdn.example/hash.jpg');
  assert.equal(extracts(url, page('2026-12-10', '<header><a href="https://www.youtube.com/@ch">c</a></header>', '<article><p>逃走 ミーム</p><img src="/logo.svg"><a href="https://www.youtube.com/watch?feature=shared&v=dQw4w9WgXcQ">v</a></article>'), now)[0].image, 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg');
  assert.equal(extracts(url, page('2026-12-10', '<meta property="og:image" content="https://cdn.example/style/noimg/6.jpg">'), now)[0].image, undefined);
  assert.equal(extracts(url, page('2026-12-10', '<meta property="og:image" content="https://127.0.0.1/a.png"><meta name="twitter:image" content="https://cdn.example/iconic-pose.jpg">'), now)[0].image, 'https://cdn.example/iconic-pose.jpg');

  // kmeme monthly overview decomposes individual dated /meme/ cards even after day 15 of the month,
  // prepends separate title anchors, blocks fallback leakage when all cards are stale, and handles Dec->Jan rollover & KST mornings.
  const dec19MorningKst = Date.UTC(2026, 11, 19, 1); // 10:00 KST
  const kmemeHtml = '<title>2026년 12월 유행 밈 정리 | 케이밈</title>' +
    '<a href="/meme/shagal">당황할 때 쓰는 감탄사예요.한창12월 19일 등록</a>' +
    '<a href="/meme/shagal">샤갈</a>' +
    '<a href="/meme/old-meme">옛날 밈 설명이에요.한창12월 1일 등록</a>';
  const kmemePages = extracts('https://www.kmeme.co.kr/month/2026-12', kmemeHtml, dec19MorningKst);
  assert.equal(kmemePages.length, 1);
  assert.equal(kmemePages[0].url, 'https://www.kmeme.co.kr/meme/shagal');
  assert(kmemePages[0].text.startsWith('샤갈 '));
  assert(!kmemePages[0].text.includes('등록'));

  // All-stale kmeme cards must return [] instead of falling back to the stale monthly page.
  const allStaleKmeme = '<title>2026년 12월</title><script type="application/ld+json">{"dateModified":"2026-12-18"}</script>' +
    '<main><a href="/meme/old1">옛날 밈 설명 12월 1일 등록</a></main>';
  assert.deepEqual(extracts('https://www.kmeme.co.kr/month/2026-12', allStaleKmeme, dec19MorningKst), []);

  // Dec->Jan rollover resolves late-December cards on a January page or untitled December page to the previous year.
  const jan5 = Date.UTC(2027, 0, 5, 12);
  const janRolloverHtml = '<title>2027년 1월 유행 밈</title><a href="/meme/dec-card">연말 밈 설명 12월 28일 등록</a>';
  assert.equal(extracts('https://www.kmeme.co.kr/month/2027-01', janRolloverHtml, jan5).length, 1);
  const untitledDecHtml = '<title>케이밈</title><a href="/meme/dec-card">연말 밈 설명 12월 28일 등록</a>';
  assert.equal(extracts('https://www.kmeme.co.kr/month/2026-12', untitledDecHtml, jan5).length, 1);

  // Whitespace-only RSS <content:encoded> falls back to <description>.
  const rssFallback = '<rss><channel><item><title>밈 정리</title><link>https://gogumafarm.kr/post-1/</link>' +
    '<category>최신 밈과 트렌드</category><pubDate>Fri, 18 Dec 2026 09:00:00 +0900</pubDate>' +
    '<content:encoded>   </content:encoded><description><![CDATA[<img src="https://gogumafarm.kr/a.jpg">설명 본문]]></description>' +
    '</item></channel></rss>';
  const rssPages = extracts('https://gogumafarm.kr/feed/', rssFallback, dec19MorningKst);
  assert.equal(rssPages.length, 1);
  assert(rssPages[0].text.includes('설명 본문'));
  assert.equal(rssPages[0].image, 'https://gogumafarm.kr/a.jpg');

  // balanceByLocale round-robins across hosts newest-first, dedupes URLs per locale, and isolates locales.
  const balanced = balanceByLocale([
    { lang: 'ko', status: 'OK', pages: [
      { url: 'https://a.example/1', date: 100, text: 'a1' },
      { url: 'https://a.example/2', date: 300, text: 'a2' },
      { url: 'https://a.example/3', date: 200, text: 'a3' },
    ] },
    { lang: 'ko', status: 'OK', pages: [
      { url: 'https://b.example/1', date: 150, text: 'b1' },
      { url: 'https://a.example/2', date: 300, text: 'dup' },
    ] },
    { lang: 'en', status: 'OK', pages: [
      { url: 'https://a.example/2', date: 300, text: 'en-same-url' },
    ] },
  ], 3);
  assert.deepEqual(balanced.filter(f => f.lang === 'ko').flatMap(f => f.pages.map(p => p.url)), [
    'https://a.example/2', 'https://a.example/3', 'https://b.example/1',
  ]);
  assert.deepEqual(balanced.filter(f => f.lang === 'en').flatMap(f => f.pages.map(p => p.url)), [
    'https://a.example/2',
  ]);
});

test('S1 collectArticles fails on total outage and handles quiet fortnights cleanly', async t => {
  const now = Date.UTC(2026, 11, 13);
  const offline = t.mock.method(globalThis, 'fetch', async () => { throw new Error('offline'); });
  await assert.rejects(collectArticles(now, () => 5000), /All biweekly sources failed/);
  offline.mock.restore();
  t.mock.method(globalThis, 'fetch', async url => new Response(
    url.pathname === '/robots.txt' ? 'User-agent: *\nAllow: /' : '<html><body></body></html>',
    { status: 200, headers: { 'content-type': 'text/html' } },
  ));
  const quiet = await collectArticles(now, () => 5000);
  assert(quiet.length > 0 && quiet.every(f => (f.pages?.length ?? 0) === 0));
});

test('fetchArticleImage blocks non-HTTPS, private/internal/single-label hosts, non-images, oversized files and network errors', async t => {
  for (const bad of [
    'http://example.com/a.jpg', 'https://localhost/a.jpg', 'https://127.0.0.1/a.jpg', 'https://10.0.0.1/a.jpg',
    'https://user:pass@example.com/a.jpg', 'https://metadata.google.internal./a.png', 'https://printer.local./a.png', 'https://metadata/a.png',
  ]) assert.equal(await fetchArticleImage(bad), null, 'should block ' + bad);
  const fetchMock = t.mock.method(globalThis, 'fetch', async url => {
    if (url.pathname === '/ok.png') return new Response(Buffer.from([1, 2, 3]), { headers: { 'content-type': 'image/png' } });
    if (url.pathname === '/html') return new Response('<html></html>', { headers: { 'content-type': 'text/html' } });
    if (url.pathname === '/big.png') return new Response(Buffer.alloc(3_100_000), { headers: { 'content-type': 'image/png' } });
    throw new Error('offline');
  });
  const ok = await fetchArticleImage('https://cdn.example.com/ok.png');
  assert.equal(ok.type, 'image/png');
  assert.equal(ok.bytes.length, 3);
  assert.equal(await fetchArticleImage('https://cdn.example.com/html'), null);
  assert.equal(await fetchArticleImage('https://cdn.example.com/big.png'), null);
  assert.equal(await fetchArticleImage('https://cdn.example.com/err'), null);
  assert.equal(fetchMock.mock.callCount(), 4);
});

test('S2+S3 extracts leads, drafts with images, guards SSRF/roundups, memoizes fetches, and falls back cleanly', async t => {
  const now = Date.UTC(2026, 11, 13);
  const text = 'Touch grass is a teasing reply to someone who has been online too long.';
  const feeds = [{ lang: 'en', pages: [{ url: 'https://example.org/a', text, date: now, image: 'https://cdn.example/a.png' }] }];
  const extracted = await extractMemes(feeds, async () => ({ text: JSON.stringify([[0, 'Touch grass', text]]) }));
  const leads = newTopics(extracted, []);
  const drafted = await draftMemes(leads, async (prompt, png) => {
    assert(Buffer.isBuffer(png) && prompt.includes('"T1"'));
    return { text: JSON.stringify([[0, ['(*･ω･)つ🌱', '(｡･ω･)ﾉ🌱']]]) };
  }, {
    fetchImage: async () => ({ type: 'image/png', bytes: Buffer.from('img') }),
    composeImages: async frames => { assert.equal(frames[0].label, 'T1'); return Buffer.from('sheet'); },
  });
  assert.equal(drafted[0].usedImage, true);
  assert.deepEqual(drafted[0].faces, ['(*･ω･)つ🌱', '(｡･ω･)ﾉ🌱']);

  // Fallback to text-only when image fetch returns null.
  const textOnly = await draftMemes(leads, async (prompt, png) => {
    assert.equal(png, undefined);
    assert(!prompt.includes('"T1"'));
    return { text: JSON.stringify([[0, ['(*･ω･)つ🌱']]]) };
  }, { fetchImage: async () => null, composeImages: async () => assert.fail('should not compose empty sheet') });
  assert.equal(textOnly[0].usedImage, false);

  // Lazy resolver for RSS/digest leads without signal.image.
  const noImgLead = newTopics([{ lang: 'ko', term: '치이카와 밈', usage: '치이카와 밈은 귀여운 반응 밈이다.', urls: ['https://example.org/ko'] }], []);
  const lazyDrafted = await draftMemes(noImgLead, async (p, png) => {
    assert(Buffer.isBuffer(png) && p.includes('"T1"'));
    return { text: JSON.stringify([[0, ['(｡•ᴗ•｡)つ🌱']]]) };
  }, {
    resolveImage: async () => 'https://cdn.example/lazy-og.jpg',
    fetchImage: async () => ({ type: 'image/jpeg', bytes: Buffer.from('jpg') }),
    composeImages: async () => Buffer.from('sheet'),
  });
  assert.equal(lazyDrafted[0].usedImage, true);

  // Blocks private/ported article URLs in default lazy reader with zero outbound fetches.
  const fetchSpy = t.mock.method(globalThis, 'fetch', async () => assert.fail('must not fetch private/ported URL'));
  const privateLead = newTopics([{ lang: 'en', term: 'Internal test', usage: 'private url test', urls: ['https://127.0.0.1:8443/internal-admin'] }], []);
  const privateOut = await draftMemes(privateLead, async (_p, png) => {
    assert.equal(png, undefined);
    return { text: JSON.stringify([[0, ['(◕ᴗ◕)つ🌱']]]) };
  }, { composeImages: async () => assert.fail('must not compose for blocked URL') });
  assert.equal(fetchSpy.mock.callCount(), 0);
  assert.equal(privateOut[0].usedImage, false);

  // Skips shared banners on roundup pages and memoizes duplicate CDN image URLs across distinct articles.
  const roundupLeads = newTopics([
    { lang: 'ko', term: '첫째 밈', usage: '라운드업 첫째 밈 설명', urls: ['https://example.org/roundup'], image: 'https://cdn.example/banner.png' },
    { lang: 'ko', term: '둘째 밈', usage: '라운드업 둘째 밈 설명', urls: ['https://example.org/roundup'], image: 'https://cdn.example/banner.png' },
    { lang: 'en', term: 'Alpha meme', usage: 'single page one', urls: ['https://example.org/one'], image: 'https://cdn.example/shared.png' },
    { lang: 'en', term: 'Beta meme', usage: 'single page two', urls: ['https://example.org/two'], image: 'https://cdn.example/shared.png' },
  ], []);
  let fetchedCount = 0;
  const roundupOut = await draftMemes(roundupLeads, async () => ({
    text: JSON.stringify([[0, ['(◕ᴗ◕)つ🌱']], [1, ['(｡•ᴗ•｡)つ🌿']], [2, ['(^ᴗ^)つ🍀']], [3, ['(•ᴗ•)ﾉ🪴']]]),
  }), {
    fetchImage: async () => (fetchedCount++, { type: 'image/png', bytes: Buffer.from('img') }),
    composeImages: async frames => (assert.equal(frames.length, 2), Buffer.from('sheet')),
  });
  assert.equal(fetchedCount, 1);
  assert.equal(roundupOut.filter(x => x.usedImage).length, 2);
});

test('S5 runs 2 reject canaries once on chunk 0, fails closed across all chunks on miss, and omits canaries after pass', async () => {
  const base = makeBase();
  const faces = ['(◕ᴗ◕)つ🌱', '(｡•ᴗ•｡)つ🌿', '(^ᴗ^)つ🍀', '(•ᴗ•)ﾉ🌱', '(◠ᴗ◠)つ🪴', '(≧ᴗ≦)つ🌱', '(´ᴗ`)つ🌿', '(✿ᴗ✿)つ🍀',
    '(˶•ᴗ•˶)つ🌱', '(ˊᴗˋ)つ🌿', '(✧ᴗ✧)つ🍀', '(☆ᴗ☆)つ🌱', '(˘ᴗ˘)つ🌱', '(ˆᴗˆ)つ🌿', '(´ω`)つ🍀', '(•ω•)つ🌱'];
  const topics = Array.from({ length: 8 }, (_, i) => ({
    signal: { id: 's' + i, lang: 'en', term: 'Meme ' + i, usage: 'joke', lookup: ['Meme ' + i] },
    faces: faces.slice(i * 2, i * 2 + 2),
  }));
  const makeDraw = () => {
    const sheetSizes = [], byPng = new Map();
    let seq = 0;
    return {
      sheetSizes, byPng,
      draw: async rows => {
        sheetSizes.push(rows.length);
        const png = Buffer.from('png-' + ++seq);
        byPng.set(png, rows);
        return { measured: rows.map(r => ({ ...r, px: 80, ok: true })), png, digest: 'd' + seq };
      },
    };
  };

  // Case A: canary fails on chunk 0 -> fails closed across all 16 drafts with 0 calls on chunk 1.
  const fh = makeDraw();
  let failCalls = 0;
  const failed = await drawBiweekly(topics, base, async (_p, png) => {
    failCalls++;
    return {
      text: JSON.stringify(fh.byPng.get(png).map((r, i) => [r.id, 'ok', '풀 건네기 ' + failCalls + ' ' + i, 'Offer grass ' + failCalls + ' ' + i,
        '草を差し出す顔', '递出青草的脸', 'playful',
        ['풀 건네기 ' + i, '밖에 나가'], ['offer grass ' + i, 'go outside'],
        ['草をどうぞ ' + i, '外に出よう'], ['递青草 ' + i, '出门透透气'], ['遞青草 ' + i, '出門透透氣']])),
    };
  }, fh.draw);
  assert.equal(failCalls, 2);
  assert.deepEqual(fh.sheetSizes, [16, 16]);
  assert.equal(failed.candidates.length, 0);
  assert.equal(failed.held.length, 16);
  assert(failed.held.every(h => h.reason === 'canary-failed'));

  // Case B: canary passes on chunk 0 -> chunk 1 runs with 0 canaries and direct 4-language captions.
  const ph = makeDraw();
  let passCalls = 0;
  const passed = await drawBiweekly(topics, base, async (_p, png) => {
    const n = ++passCalls;
    return {
      text: JSON.stringify(ph.byPng.get(png).map((r, i) => r.expected
        ? [r.id, r.expected]
        : [r.id, 'ok', '풀 건네기 ' + n + ' ' + i, 'Offer grass ' + n + ' ' + i,
          '「草を差し出す顔。」', '“递出青草的脸。”', 'playful',
          ['풀 건네기 ' + n + i, '밖에 나가'], ['offer grass ' + n + i, 'go outside'],
          ['草をどうぞ ' + n + i, '外に出よう'], ['递青草 ' + n + i, '出门透透气'], ['遞青草 ' + n + i, '出門透透氣']])),
    };
  }, ph.draw);
  assert.deepEqual(ph.sheetSizes, [16, 2]);
  assert.equal(passed.candidates.length, 16);
  assert.deepEqual(passed.candidates[0].displayCaption, { ja: '草を差し出す顔', 'zh-hans': '递出青草的脸', 'zh-hant': '遞出青草的臉' });

  // Case C: cross-chunk whitespace-padded duplicate captions are deduplicated, invalid displayCaption and unlisted category are held.
  const dh = makeDraw();
  let dupCalls = 0;
  const dedup = await drawBiweekly(topics, base, async (_p, png) => {
    const c = ++dupCalls;
    return {
      text: JSON.stringify(dh.byPng.get(png).map((r, i) => r.expected
        ? [r.id, r.expected]
        : [r.id, 'ok', (c === 2 && i === 0 ? ' 풀 건네기 0' : '풀 건네기 ' + (c === 2 ? i : i)), (c === 2 && i === 0 ? ' Offer grass 0' : 'Offer grass ' + i),
          c === 2 && i === 1 ? 'invalid latin ja' : '草を差し出す顔', '递出青草的脸', r.key === 'D3' ? 'excited' : 'playful',
          ['풀 건네기 ' + c + i, '밖에 나가', '산책'], ['offer grass ' + c + i, 'go outside', 'fresh air'],
          ['草をどうぞ ' + c + i, '外に出よう', '気分転換'], ['递青草 ' + c + i, '出门透透气', '散心'], ['遞青草 ' + c + i, '出門透透氣', '放風']])),
    };
  }, dh.draw);
  assert.equal(dedup.candidates.length, 13);
  assert(dedup.held.some(h => h.reason === 'duplicate'));
  assert(dedup.held.some(h => h.reason === 'display-caption'));
  assert(dedup.held.some(h => h.reason === 'metadata'));
});

test('S2 isSearchableTerm rejects templates, emojis, and long headlines while accepting clean meme terms', async () => {
  for (const [lang, bad] of [
    ['ko', '빌런인데 ~ 일 때'],
    ['ko', '이 마을에서는 ~이(가) 이장님임'],
    ['ko', '이 마을에서는 이장님이 ○○임'],
    ['ko', '아무개(이)가 밈'],
    ['ko', '◯◯ 밈'],
    ['ko', '산타 ❌ 사탄 ⭕'],
    ['ko', 'POV: 월요일 출근'],
    ['ko', '[POV: 월요일 출근]'],
    ['ko', '「POV: 시험 전날」'],
    ['ko', '티라노사우루스의 ( )'],
    ['ko', 'OO 밈'],
    ['ko', 'ＯＯ 밈'],
    ['ko', 'oo 밈'],
    ['ja', '〇〇構文'],
    ['ja', 'OO界隈'],
    ['ja', '〜 構文'],
    ['ja', '「〜構文」'],
    ['ja', '「〜」構文'],
    ['ja', '(〜構文)'],
    ['ja', '【〜構文】'],
    ['ja', 'OO〜構文'],
    ['ja', 'OO～構文'],
    ['ja', 'XX〜構文'],
    ['ja', 'oo〜構文'],
    ['ja', 'xx〜構文'],
    ['zh-hans', 'XX文学'],
    ['en', '(POV: Monday morning)'],
    ['en', 'this is way too long to be a real search query'],
  ]) assert.equal(isSearchableTerm(bad, lang), false, 'should reject ' + bad);
  for (const [lang, good] of [
    ['ko', '어차피 오늘 울려고 했음'],
    ['ko', '난리도 아니야'],
    ['en', 'Touch grass'],
    ['en', 'LOOK AT ME'],
    ['en', 'OOPS MY BAD'],
    ['en', 'XOXO'],
    ['ja', '燃える豆腐'],
    ['ja', 'か～もね！ハイ！'],
    ['ja', 'またきたよ～'],
    ['ja', '「またきたよ〜」'],
    ['zh-hans', '纯爱战神应声倒地'],
    ['zh-hant', '咬緞帶挑戰'],
  ]) assert.equal(isSearchableTerm(good, lang), true, 'should accept ' + good);

  const now = Date.UTC(2026, 11, 19);
  const text = 'POV: 빌런인데 ~ 일 때와 산타 ❌ 사탄 ⭕ 대신 난리도 아니야가 실제 검색어 밈으로 자주 쓰인다.';
  const feeds = [{ lang: 'ko', pages: [{ url: 'https://example.org/ko', text, date: now }] }];
  const extracted = await extractMemes(feeds, async () => ({
    text: JSON.stringify([
      [0, '빌런인데 ~ 일 때', text],
      [0, '산타 ❌ 사탄 ⭕', text],
      [0, '난리도 아니야', text],
    ]),
  }));
  assert.deepEqual(extracted.map(x => x.term), ['난리도 아니야']);

  // newTopics enforces per-locale lead cap cleanly without cross-locale interference.
  const capped = newTopics([
    { lang: 'ko', term: '밈 하나', usage: '설명 1', urls: ['https://example.org/1'], date: now },
    { lang: 'ko', term: '밈 둘', usage: '설명 2', urls: ['https://example.org/2'], date: now },
    { lang: 'ko', term: '밈 셋', usage: '설명 3', urls: ['https://example.org/3'], date: now },
    { lang: 'en', term: 'Only english', usage: 'desc', urls: ['https://example.org/4'], date: now },
  ], [], 2);
  assert.deepEqual(capped.map(t => t.signal.term), ['밈 하나', '밈 둘', 'Only english']);
});

test('S1–S6 end-to-end biweekly pipeline stages 6 valid files in 4 LLM calls and handles fallback and quiet runs', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kaori-biweekly-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const base = makeBase();
  const existingCaptions = Object.fromEntries(base.catalog.map(c => [c.id, { ja: '目を丸くしてびっくり', 'zh-hans': '吃惊地瞪圆眼睛', 'zh-hant': '吃驚地瞪圓眼睛' }]));
  const sourceText = base.seed.map(item => JSON.stringify({ item })).join('\n') + '\n';
  const now = Date.UTC(2026, 11, 20);
  const article = 'Touch grass is a teasing reply telling a friend to step outside and take a break.';
  const vec2 = Array.from({ length: 768 }, (_, i) => Number(i === 2));
  const llmCalls = [];
  let capturedSheet;

  const outcome = await runBiweekly({
    base, now, existingCaptions, sourceText, outDir: path.join(dir, 'proposal'),
    checkHealth: async () => {}, checkCapacity: async () => {},
    collect: async () => [{ lang: 'en', pages: [{ url: 'https://example.org/grass', date: now, text: article, image: 'https://cdn.example/grass.png' }] }],
    fetchImage: async () => ({ type: 'image/png', bytes: Buffer.from('thumb') }),
    browser: async fn => fn({
      composeImages: async () => Buffer.from('thumb-sheet'),
      draw: async rows => { capturedSheet = rows; return { measured: rows.map(r => ({ ...r, px: 82, ok: true })), png: Buffer.from('blind'), digest: 'dig' }; },
    }),
    ask: async (prompt, png) => {
      llmCalls.push({ hasPng: Buffer.isBuffer(png) });
      if (llmCalls.length === 1) return { text: JSON.stringify([[0, 'Touch grass', article]]) };
      if (llmCalls.length === 2) return { text: JSON.stringify([[0, ['(◕ᴗ◕)つ🌱', '(｡•ᴗ•｡)つ🌿']]]) };
      if (llmCalls.length === 3) {
        assert.equal(capturedSheet.length, 4);
        return {
          text: JSON.stringify(capturedSheet.map(r => r.expected ? [r.id, r.expected] : [
            r.id, 'ok', '웃으며 새싹을 건넴 ' + r.key, 'Smiling while offering a sprout ' + r.key,
            '笑顔で芽を差し出す', '笑着递出嫩芽', 'playful',
            ['새싹 건네기 ' + r.key, '산책 가자', '힐링'], ['offer sprout ' + r.key, 'step outside', 'chill'],
            ['芽をどうぞ ' + r.key, '外出しよう', 'リフレッシュ'], ['递出嫩芽 ' + r.key, '出去走走', '散心'], ['遞出嫩芽 ' + r.key, '出去走走', '放風'],
          ])),
        };
      }
      assert(prompt.includes('笑顔で芽を差し出す') && prompt.includes('笑著遞出嫩芽'), 'S6 editor must receive localized displayCaption');
      assert.match(prompt, /emotional transition.*social intent.*props/);
      return { text: JSON.stringify(['D1']) };
    },
    embed: async texts => texts.map(() => vec2),
  });

  assert.equal(outcome.changed, true);
  assert.equal(llmCalls.length, 4);
  assert.equal(llmCalls[1].hasPng, true);
  assert.equal(llmCalls[2].hasPng, true);
  assert.equal(outcome.summary.accepted, 1);
  for (const name of ['catalog.jsonl', 'catalog.json', 'vectors_int8.bin', 'manifest.json', 'latest-memes.json', 'display-captions.json']) {
    assert(fs.existsSync(path.join(outcome.outDir, name)), 'missing ' + name);
  }
  const stagedCatalog = JSON.parse(fs.readFileSync(path.join(outcome.outDir, 'catalog.json'), 'utf8'));
  const stagedCaptions = JSON.parse(fs.readFileSync(path.join(outcome.outDir, 'display-captions.json'), 'utf8'));
  checkCaptions(stagedCatalog, stagedCaptions);
  assert.equal(stagedCaptions.kao_0003['zh-hant'], '笑著遞出嫩芽');
  assert(stagedCatalog[2].tags.en.slice(0, 4).includes('Touch grass'), 'native meme term must stay within first 4 displayed tags');
  const md = formatTrialSummary(outcome, { usd: 0.1234, inputs: 4 });
  assert.match(md, /Biweekly LLM Trial Report.*Touch grass.*\| Y \|.*笑著遞出嫩芽/s);
  assert.match(md, /Top 1: 5 → 5.*Top 5: 5 → 5.*MRR@10: 1\.0000 → 1\.0000/);
  assert.doesNotMatch(md, /displaced/i);

  // When fetchImage fails, acceptedItems reports hasImage: false (Img = -) and summary shows '| - |'.
  let fbCalls = 0, fbSheet;
  const fallbackRun = await runBiweekly({
    base: makeBase(), now, existingCaptions, sourceText, outDir: path.join(dir, 'proposal-fb'),
    collect: async () => [{ lang: 'en', pages: [{ url: 'https://example.org/grass', date: now, text: article, image: 'https://cdn.example/missing.png' }] }],
    fetchImage: async () => null,
    browser: async fn => fn({
      composeImages: async () => assert.fail('should not compose when fetch failed'),
      draw: async rows => { fbSheet = rows; return { measured: rows.map(r => ({ ...r, px: 80, ok: true })), png: Buffer.from('b'), digest: 'd' }; },
    }),
    ask: async () => {
      fbCalls++;
      if (fbCalls === 1) return { text: JSON.stringify([[0, 'Touch grass', article]]) };
      if (fbCalls === 2) return { text: JSON.stringify([[0, ['(◕ᴗ◕)つ🌱']]]) };
      if (fbCalls === 3) {
        return { text: JSON.stringify(fbSheet.map(r => r.expected ? [r.id, r.expected] : [r.id, 'ok', '웃으며 새싹을 건넴', 'Smiling with a sprout', '笑顔で芽を差し出す', '笑着递出嫩芽', 'playful', ['새싹 건네기', '산책 가자'], ['offer sprout', 'step outside'], ['芽をどうぞ', '外出しよう'], ['递出嫩芽', '出去走走'], ['遞出嫩芽', '出去走走']])) };
      }
      return { text: JSON.stringify(['D1']) };
    },
    embed: async texts => texts.map(() => vec2),
  });
  assert.equal(fallbackRun.acceptedItems[0].hasImage, false);
  assert.equal(fallbackRun.summary.leadsWithImage, 0);
  assert.match(formatTrialSummary(fallbackRun, { usd: 0.1, inputs: 2 }), /\| - \|/);

  // Quiet fortnight exits cleanly with zero LLM/embed calls.
  const quiet = await runBiweekly({
    base: makeBase(), now, existingCaptions, sourceText, outDir: path.join(dir, 'empty'),
    collect: async () => [{ lang: 'en', pages: [] }],
    ask: () => assert.fail('unexpected LLM call'), embed: () => assert.fail('unexpected embed call'),
  });
  assert.equal(quiet.changed, false);
  assert.doesNotMatch(formatTrialSummary(quiet, { usd: 0, inputs: 0 }), /Top 1/);
  assert(!fs.existsSync(path.join(dir, 'empty')));
});

test('S6 reports only previously correct Top 1 losses, grouped by new ID, without blocking publication', async () => {
  const base = makeBase();
  // The new face ranks first for q1–q4. q2 already missed and q4 accepts both answers.
  const vec = Array.from({ length: 768 }, (_, i) => Number(i === 2));
  base.packed.fill(quantizeInt8(vec), 0, 4);
  base.questions[1].gold_ids = ['kao_0001'];
  base.questions[3].gold_ids.push('kao_0003');
  const topics = newTopics([{ lang: 'en', term: 'Touch grass', usage: 'go outside', urls: ['https://example.org/a'] }], []);
  const item = {
    ...base.seed[0], text: '(◕ᴗ◕)つ🌱', caption: '새싹을 내밂. Offering a sprout.',
    tags: { ko: ['새싹'], en: ['sprout'], ja: ['若芽'], 'zh-hans': ['嫩芽'], 'zh-hant': ['嫩芽'] },
  };
  const result = await qualifyBiweekly(base, topics,
    { candidates: [{ signal: topics[0].signal.id, key: 'D1', item }], held: [] },
    async texts => texts.map(() => vec), async () => ({ text: '["D1"]' }));
  assert.equal(result.candidates.length, 1);
  assert.deepEqual(result.search.displacedBy, { kao_0003: ['q1', 'q3'] });
  const md = formatTrialSummary({ summary: { search: result.search } }, { usd: 0, inputs: 0 }, { trial: false });
  assert.match(md, /Top 1: 4 → 2.*Top 5: 5 → 5.*MRR@10: 0\.9000 → 0\.6667/);
  assert.match(md, /kao_0003.*2.*q1, q3/);
});

test('S6 keeps zh-hant native meme term within displayed top-4 tags even after withTraditionalTags prepends zh-hans tags', async () => {
  const base = makeBase();
  const topics = newTopics([{ lang: 'zh-hant', term: '咬緞帶挑戰', usage: '引體向上咬緞帶掀模仿潮', urls: ['https://example.org/tw'] }], []);
  const item = {
    ...base.seed[0], text: 'ᕦ(˘³🎀)ᕤ', category: 'playful', caption: '리본에 입을 맞추며 팔을 들어 올림. Raising both arms to kiss a bow.',
    tags: {
      ko: ['리본 뽀뽀', '근육 애교', '심쿵'],
      en: ['kissing a bow', 'flexing cute', 'mwah'],
      ja: ['リボンにキス', '筋肉ポーズ', 'きゅん'],
      'zh-hans': ['单杠炫技', '秀肌肉', '太会撩', '肌肉帅哥'],
      'zh-hant': ['拉單槓耍帥', '超會撩', '解蝴蝶結'],
    },
  };
  const vec2 = Array.from({ length: 768 }, (_, i) => Number(i === 2));
  const res = await qualifyBiweekly(
    base, topics,
    { candidates: [{ signal: topics[0].signal.id, key: 'D1', item, displayCaption: { ja: 'リボンにキスする', 'zh-hans': '举臂亲吻蝴蝶结', 'zh-hant': '舉臂親吻蝴蝶結' } }], held: [] },
    async texts => texts.map(() => vec2),
    async () => ({ text: '["D1"]' }),
  );
  assert.equal(res.candidates.length, 1);
  const catalogEntry = res.bundle.catalog.find(x => x.id === res.candidates[0].item.id);
  assert(catalogEntry.tags['zh-hant'].slice(0, 4).includes('咬緞帶挑戰'), 'zh-hant term must remain in displayed top-4 tags');
  assert(res.candidates[0].item.tags['zh-hans'].length <= 3, 'zh-hans blind tags should be capped to 3 for zh-hant items');
});

test('S6 enforces MAX_ACCEPTED_PER_LOCALE and records surplus as locale-cap', async () => {
  const base = makeBase();
  const count = MAX_ACCEPTED_PER_LOCALE + 2;
  const topics = newTopics(Array.from({ length: count }, (_, i) => ({
    lang: 'en', term: 'Trend ' + i, usage: 'joke ' + i, urls: ['https://example.org/' + i],
  })), [], count);
  const faces = ['(◕ᴗ◕)つ🌱', '(｡•ᴗ•｡)つ🌿', '(^ᴗ^)つ🍀', '(•ᴗ•)ﾉ🌱', '(◠ᴗ◠)つ🪴', '(≧ᴗ≦)つ🌱', '(´ᴗ`)つ🌿', '(✿ᴗ✿)つ🍀',
    '(˶•ᴗ•˶)つ🌱', '(ˊᴗˋ)つ🌿', '(✧ᴗ✧)つ🍀', '(☆ᴗ☆)つ🌱'];
  const drawCandidates = topics.map((t, i) => ({
    signal: t.signal.id, key: 'D' + (i + 1),
    displayCaption: { ja: '笑顔で芽を差し出す', 'zh-hans': '笑着递出嫩芽', 'zh-hant': '笑著遞出嫩芽' },
    item: {
      ...base.seed[0], text: faces[i], category: 'playful', caption: `웃으며 새싹을 건넴 ${i}. Offering sprout ${i}.`,
      tags: {
        ko: [`새싹 ${i}`, '산책', '힐링'], en: [`sprout ${i}`, 'outside', 'chill'],
        ja: [`芽 ${i}`, '外出', 'のんびり'], 'zh-hans': [`嫩芽 ${i}`, '出门', '散心'], 'zh-hant': [`嫩芽 ${i}`, '出門', '放風'],
      },
    },
  }));
  const vec2 = Array.from({ length: 768 }, (_, i) => Number(i === 2));
  const res = await qualifyBiweekly(
    base, topics, { candidates: drawCandidates, held: [] },
    async texts => texts.map(() => vec2),
    async prompt => {
      const ids = [...prompt.matchAll(/"(D\d+)"/g)].map(m => m[1]);
      return { text: JSON.stringify(ids) };
    },
  );
  assert.equal(res.candidates.length, MAX_ACCEPTED_PER_LOCALE);
  assert.equal(res.held.filter(h => h.reason === 'locale-cap').length, 2);
});

test('S6 category disaster guard blocks catastrophic category_hit_at_5 drops', async () => {
  // Base has 5 golden questions; forcing prevCat=1.0 while question 0 misses its category drops category_hit_at_5 to 0.80 (>2%p drop).
  const base = makeBase({ prevCat: 1.0 });
  base.questions[0].gold_categories = ['angry'];
  const topics = newTopics([{ lang: 'en', term: 'Touch grass', usage: 'go outside', urls: ['https://example.org/a'] }], []);
  const item = {
    ...base.seed[0], text: '(◕ᴗ◕)つ🌱', category: 'playful', caption: '웃으며 새싹을 건넴. Smiling with a sprout.',
    tags: { ko: ['새싹 건네기', '산책'], en: ['offer sprout', 'outside'], ja: ['芽をどうぞ', '外出'], 'zh-hans': ['递出嫩芽', '出门'], 'zh-hant': ['遞出嫩芽', '出門'] },
  };
  const vec2 = Array.from({ length: 768 }, (_, i) => Number(i === 2));
  await assert.rejects(
    qualifyBiweekly(base, topics, { candidates: [{ signal: topics[0].signal.id, key: 'D1', item }], held: [] },
      async texts => texts.map(() => vec2), async () => ({ text: '["D1"]' })),
    /Catastrophic category_hit_at_5 drop/,
  );
});

test('latestMemes retains rolling previous entries up to MAX_LATEST_PER_LOCALE per locale and filters invalid/duplicate carryover', () => {
  const mkItem = (id, lang, term) => ({ id, tags: { ko: ['기본'], en: ['base'], ja: ['基本'], 'zh-hans': ['基础'], 'zh-hant': ['基礎'], [lang]: [term] } });
  const catalog = [
    mkItem('kao_0001', 'ko', '기존 밈 1'),
    mkItem('kao_0002', 'ko', '기존 밈 2'),
    mkItem('kao_0003', 'en', 'Old English'),
    mkItem('kao_0004', 'ko', '새 밈 1'),
    mkItem('kao_0005', 'ko', '기존 밈 1'),
  ];
  const topics = [{ signal: { id: 's1', lang: 'ko', term: '새 밈 1' } }];
  const candidates = [{ signal: 's1', item: catalog[3] }];
  const previous = [
    { locale: 'ko', term: '새 밈 1', ids: ['kao_0004'] },        // duplicate term -> skipped
    { locale: 'ko', term: '기존 밈 1', ids: ['kao_0001'] },      // valid carryover
    { locale: 'ko', term: '삭제된 밈', ids: ['kao_9999'] },      // missing in catalog -> dropped
    { locale: 'ko', term: '태그 불일치', ids: ['kao_0002'] },    // tag mismatch -> dropped
    { locale: 'ko', term: '기존 밈 2', ids: ['kao_0002'] },      // exceeds cap=2 for ko -> dropped
    { locale: 'en', term: 'Old English', ids: ['kao_0003'] },    // quiet locale carryover kept
  ];
  const out = latestMemes('2026.12.20.5', topics, candidates, previous, catalog, 2);
  assert.equal(out.bundle_version, '2026.12.20.5');
  assert.deepEqual(out.memes, [
    { locale: 'ko', term: '새 밈 1', ids: ['kao_0004'] },
    { locale: 'ko', term: '기존 밈 1', ids: ['kao_0001'] },
    { locale: 'en', term: 'Old English', ids: ['kao_0003'] },
  ]);
  assert.equal(MAX_LATEST_PER_LOCALE, 12);
});

test('loadCurrentBundle verifies the checked-in published bundle without re-scoring 216 golden queries', () => {
  const loaded = loadCurrentBundle();
  assert.equal(loaded.catalog.length, loaded.manifest.count);
  assert.equal(loaded.vectors.length, loaded.manifest.count * loaded.embedding.dims);
});

test('a missing or incompatible baseline cannot silently disable the next category check', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kaori-baseline-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const published = path.resolve(import.meta.dirname, '../../data/published');
  for (const name of ['catalog.json', 'vectors_int8.bin']) {
    fs.copyFileSync(path.join(published, name), path.join(dir, name));
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(published, 'manifest.json')));
  for (const [change, message] of [
    [{ category_hit_at_5: undefined }, /Missing category scores/],
    [{ category_mrr_at_10: undefined }, /Missing category scores/],
    [{ scope: 'unscored' }, /Wrong evaluation scope/],
    [{ protocol_sha256: '0'.repeat(64) }, /Wrong evaluation protocol/],
    [{ eval_set_size: 0 }, /Wrong evaluation set size/],
    [{ eval_set_sha256: '0'.repeat(64) }, /matching category rubric/],
  ]) {
    const copy = { ...manifest, eval_scores: { ...manifest.eval_scores, ...change } };
    fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(copy));
    assert.throws(() => loadCurrentBundle(dir), message);
  }
});

test('journal enforces budget caps and locks out replays after an uncertain request failure', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kaori-journal-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const book = journal(dir, { id: 'r1', freeInputs: 4, maxUsd: 0.5, deadline: Date.now() + 60000 });
  const r1 = await book.request(['k1'], { maximum: 0.3 }, async () => ({ result: 'ok', usd: 0.25 }));
  assert.equal(r1, 'ok');
  await assert.rejects(book.request(['k2'], { maximum: 0.3 }, async () => ({ result: 'x', usd: 0.1 })), err => err instanceof Pause && err.message === 'BUDGET');
  await assert.rejects(book.request(['k3'], { maximum: 0.1 }, async () => { throw new Error('boom'); }), err => err instanceof Pause && err.message === 'UNKNOWN');
  await assert.rejects(book.request(['k3'], { maximum: 0.1 }, async () => ({ result: 'never', usd: 0 })), err => err instanceof Pause && err.message === 'UNKNOWN');
});

test('browse bundles require a valid blind topic and style decision before adding the verified meme topic', async () => {
  const base = makeBase();
  base.manifest.taxonomy_version = '1';
  for (const row of base.catalog) Object.assign(row, { topics: [], styles: [] });
  const topics = [{ signal: { id: 'test' }, faces: ['(◕ᴗ◕)つ🍰'] }];
  for (const [extra, accept] of [
    [[['food'], ['decorated']], true], [[[], []], true], [[], false], [[['food']], false],
    [[['meme'], []], false], [[['invented'], []], false], [[[], ['plain']], false],
    [[['food', 'food'], []], false], [[[], ['multi', 'multi']], false],
  ]) {
    let sheet;
    const { candidates, held } = await drawBiweekly(topics, base, async prompt => {
      assert.match(prompt, /\[topics\],\[styles\]/);
      return { text: JSON.stringify(sheet.map(row => row.expected ? [row.id, row.expected] : [
        row.id, 'ok', '케이크를 건네며 축하함', 'Offering cake to celebrate', 'ケーキでお祝いする', '送上蛋糕祝贺', 'celebration',
        ['케이크 선물', '생일 축하'], ['cake for you', 'happy birthday'], ['お誕生日', 'お祝い'],
        ['生日蛋糕', '恭喜'], ['生日蛋糕', '祝賀'], ...extra,
      ])) };
    }, async rows => {
      sheet = rows;
      return { measured: rows.map(r => ({ ...r, px: 80, ok: true })), png: Buffer.from('sheet') };
    });
    assert.equal(candidates.length, Number(accept));
    assert.equal(held.length, Number(!accept));
    if (accept) {
      assert.deepEqual(candidates[0].item.topics, [...extra[0], 'meme']);
      assert.deepEqual(candidates[0].item.styles, extra[1]);
    }
  }
});
