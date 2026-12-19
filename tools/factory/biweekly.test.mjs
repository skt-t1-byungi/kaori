import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { formatTrialSummary, promote, runBiweekly } from './biweekly.mjs';
import { checkCaptions, toDisplayCaption } from './display-captions.mjs';
import { baseline, loadCurrentBundle } from './growth/baseline.mjs';
import { draftMemes, drawBiweekly, extractMemes, newTopics, qualifyBiweekly } from './growth/monthly.mjs';
import { extracts } from './growth/signals.mjs';
import { fetchArticleImage } from './growth/sources.mjs';

test('the hosted release pushes only a verified deployment and compensates when verification or push fails', async () => {
  for (const failure of ['deploy', 'verify', 'push', null]) {
    const calls = [];
    const step = name => async () => {
      calls.push(name);
      if (name === failure) throw new Error(name);
    };
    const run = promote({ deploy: step('deploy'), verify: step('verify'), push: step('push'), rollback: step('rollback') });
    if (failure) await assert.rejects(run, { message: failure });
    else await run;
    assert.deepEqual(calls, failure === 'deploy' ? ['deploy', 'rollback'] :
      failure === 'verify' ? ['deploy', 'verify', 'rollback'] :
      failure === 'push' ? ['deploy', 'verify', 'push', 'rollback'] : ['deploy', 'verify', 'push']);
  }
});

test('S1 extracts safe HTTPS lead image URLs from og:image, article img, or YouTube links', () => {
  const now = Date.UTC(2026, 11, 13);
  const url = 'https://zawatto.com/meme/escape/';
  const ld = '<script type="application/ld+json">' +
    JSON.stringify({ '@type': 'Article', mainEntityOfPage: { '@id': url }, datePublished: '2026-12-10' }) + '</script>';
  const withOg = extracts('ja', url, ld + '<meta property="og:image" content="https://cdn.example/og.png"><article><p>逃走 ミーム</p></article>', now, 14);
  assert.equal(withOg[0].image, 'https://cdn.example/og.png');
  // Falls back from insecure og:image to HTTPS twitter:image.
  const twFallback = extracts('ja', url, ld + '<meta property="og:image" content="http://bad.example/a.jpg"><meta name="twitter:image" content="https://cdn.example/tw.jpg"><article><p>逃走 ミーム</p></article>', now, 14);
  assert.equal(twFallback[0].image, 'https://cdn.example/tw.jpg');
  // Prefers article img over header banner, and resolves lazy data-src when src is empty or data URI.
  const lazyArticle = extracts('ja', url, ld + '<header><img src="https://cdn.example/banner.jpg"></header><article><p>逃走 ミーム</p><img src="   " data-src="https://cdn.example/real.jpg"></article>', now, 14);
  assert.equal(lazyArticle[0].image, 'https://cdn.example/real.jpg');
  const hashPlaceholder = extracts('ja', url, ld + '<article><p>逃走 ミーム</p><img src="#placeholder" data-src="https://cdn.example/hash.jpg"></article>', now, 14);
  assert.equal(hashPlaceholder[0].image, 'https://cdn.example/hash.jpg');
  const dataUriLazy = extracts('ja', url, ld + '<article><p>逃走 ミーム</p><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" data-src="https://cdn.example/lazy.png"></article>', now, 14);
  assert.equal(dataUriLazy[0].image, 'https://cdn.example/lazy.png');
  // Skips channel links to find actual YouTube video/embed ID, including non-first v= query params.
  const withYt = extracts('ja', url, ld + '<header><a href="https://www.youtube.com/@channel">ch</a></header><article><p>逃走 ミーム</p><img src="/img/logo.svg"><a href="https://www.youtube.com/watch?feature=shared&v=dQw4w9WgXcQ">v</a></article>', now, 14);
  assert.equal(withYt[0].image, 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg');
  const httpOnly = extracts('ja', url, ld + '<meta property="og:image" content="http://insecure.example/a.jpg"><article><p>逃走 ミーム</p></article>', now, 14);
  assert.equal(httpOnly[0].image, undefined);
  // Skips generic noimg/placeholder graphics and private-host og:image (falling back to twitter:image), while preserving /iconic-pose.jpg.
  const noImg = extracts('ja', url, ld + '<meta property="og:image" content="https://cdn.example/style/noimg/6.jpg"><article><p>逃走 ミーム</p></article>', now, 14);
  assert.equal(noImg[0].image, undefined);
  const privateFallback = extracts('ja', url, ld + '<meta property="og:image" content="https://127.0.0.1/a.png"><meta name="twitter:image" content="https://cdn.example/iconic-pose.jpg"><article><p>逃走 ミーム</p></article>', now, 14);
  assert.equal(privateFallback[0].image, 'https://cdn.example/iconic-pose.jpg');
});

test('fetchArticleImage blocks non-HTTPS, private/internal/single-label hosts, non-images, oversized files and network errors', async t => {
  for (const bad of [
    'http://example.com/a.jpg', 'https://localhost/a.jpg', 'https://127.0.0.1/a.jpg', 'https://10.0.0.1/a.jpg',
    'https://user:pass@example.com/a.jpg', 'https://metadata.google.internal./a.png', 'https://printer.local./a.png', 'https://metadata/a.png',
  ]) {
    assert.equal(await fetchArticleImage(bad), null, 'should block ' + bad);
  }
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

test('S2+S3 extracts leads before drafting with lead images and falls back cleanly when images fail', async t => {
  const now = Date.UTC(2026, 11, 13);
  const text = 'Touch grass is a teasing reply to someone who has been online too long.';
  const feeds = [{ lang: 'en', pages: [{ url: 'https://example.org/a', text, date: now, image: 'https://cdn.example/a.png' }] }];
  const extracted = await extractMemes(feeds, async () => ({ text: JSON.stringify([[0, 'Touch grass', text]]) }));
  assert.equal(extracted.length, 1);
  assert.equal(extracted[0].image, 'https://cdn.example/a.png');
  const leads = newTopics(extracted, [], { requireFaces: false });
  let sawPng = false;
  const drafted = await draftMemes(leads, async (prompt, png) => {
    sawPng = Buffer.isBuffer(png);
    assert(prompt.includes('"T1"'));
    return { text: JSON.stringify([[0, ['(*･ω･)つ🌱', '(｡･ω･)ﾉ🌱']]]) };
  }, {
    fetchImage: async () => ({ type: 'image/png', bytes: Buffer.from('img') }),
    composeImages: async frames => { assert.equal(frames[0].label, 'T1'); return Buffer.from('sheet'); },
  });
  assert(sawPng);
  assert.equal(drafted[0].usedImage, true);
  assert.deepEqual(drafted[0].faces, ['(*･ω･)つ🌱', '(｡･ω･)ﾉ🌱']);

  // Fallback to text-only when image fetch returns null.
  let fallbackPng = 'unset';
  const textOnly = await draftMemes(leads, async (prompt, png) => {
    fallbackPng = png;
    assert(!prompt.includes('"T1"'));
    return { text: JSON.stringify([[0, ['(*･ω･)つ🌱']]]) };
  }, { fetchImage: async () => null, composeImages: async () => assert.fail('should not compose empty sheet') });
  assert.equal(fallbackPng, undefined);
  assert.equal(textOnly[0].faces.length, 1);
  assert.equal(textOnly[0].usedImage, false);
  // Lazily resolves lead image for RSS/digest topics without signal.image.
  const noImgLead = newTopics([{ lang: 'ko', term: '치이카와 밈', usage: '치이카와 밈은 귀여운 반응 밈이다.', urls: ['https://example.org/ko'] }], [], { requireFaces: false });
  let resolvedUrl;
  const lazyDrafted = await draftMemes(noImgLead, async (prompt, png) => {
    assert(Buffer.isBuffer(png) && prompt.includes('"T1"'));
    return { text: JSON.stringify([[0, ['(｡•ᴗ•｡)つ🌱']]]) };
  }, {
    resolveImage: async signal => (resolvedUrl = signal.urls[0], 'https://cdn.example/lazy-og.jpg'),
    fetchImage: async u => (assert.equal(u, 'https://cdn.example/lazy-og.jpg'), { type: 'image/jpeg', bytes: Buffer.from('jpg') }),
    composeImages: async frames => (assert.equal(frames.length, 1), Buffer.from('sheet')),
  });
  assert.equal(resolvedUrl, 'https://example.org/ko');
  assert.equal(lazyDrafted[0].usedImage, true);

  // Blocks private/ported article URLs in default lazy reader with zero outbound fetches.
  const fetchSpy = t.mock.method(globalThis, 'fetch', async () => assert.fail('must not fetch private/ported URL'));
  const privateLead = newTopics([{ lang: 'en', term: 'Internal test', usage: 'private url test', urls: ['https://127.0.0.1:8443/internal-admin'] }], [], { requireFaces: false });
  const privateOut = await draftMemes(privateLead, async (_p, png) => {
    assert.equal(png, undefined);
    return { text: JSON.stringify([[0, ['(◕ᴗ◕)つ🌱']]]) };
  }, { composeImages: async () => assert.fail('must not compose for blocked URL') });
  assert.equal(fetchSpy.mock.callCount(), 0);
  assert.equal(privateOut[0].usedImage, false);

  // Skips shared banners on roundup/monthly pages and memoizes duplicate CDN image URLs across distinct articles.
  const roundupLeads = newTopics([
    { lang: 'ko', term: '첫째 밈', usage: '라운드업 첫째 밈 설명', urls: ['https://example.org/roundup'], image: 'https://cdn.example/banner.png' },
    { lang: 'ko', term: '둘째 밈', usage: '라운드업 둘째 밈 설명', urls: ['https://example.org/roundup'], image: 'https://cdn.example/banner.png' },
    { lang: 'en', term: 'Alpha meme', usage: 'single page one', urls: ['https://example.org/one'], image: 'https://cdn.example/shared.png' },
    { lang: 'en', term: 'Beta meme', usage: 'single page two', urls: ['https://example.org/two'], image: 'https://cdn.example/shared.png' },
  ], [], { requireFaces: false });
  let fetchedCount = 0;
  const roundupOut = await draftMemes(roundupLeads, async () => ({
    text: JSON.stringify([[0, ['(◕ᴗ◕)つ🌱']], [1, ['(｡•ᴗ•｡)つ🌿']], [2, ['(^ᴗ^)つ🍀']], [3, ['(•ᴗ•)ﾉ🪴']]]),
  }), {
    fetchImage: async () => (fetchedCount++, { type: 'image/png', bytes: Buffer.from('img') }),
    composeImages: async frames => (assert.equal(frames.length, 2), Buffer.from('sheet')),
  });
  assert.equal(fetchedCount, 1); // shared.png fetched once; roundup banner skipped completely!
  assert.equal(roundupOut.filter(x => x.usedImage).length, 2);

  // Tolerates empty face arrays and truncates excess faces to 3 without aborting the batch.
  const trimmed = await draftMemes(leads, async () => ({ text: JSON.stringify([[0, ['(◕ᴗ◕)つ🌱', '(｡•ᴗ•｡)つ🌿', '(^ᴗ^)つ🍀', '(•ᴗ•)ﾉ🪴']]]) }));
  assert.equal(trimmed[0].faces.length, 3);
  const skipped = await draftMemes(leads, async () => ({ text: JSON.stringify([[0, []]]) }));
  assert.deepEqual(skipped, []);
});

test('S5 runs 2 reject-only canaries once on chunk 0, fails closed across all chunks on canary miss, and omits canaries after pass', async () => {
  const base = baseline();
  const cleanFaces = ['(◕ᴗ◕)つ🌱', '(｡•ᴗ•｡)つ🌿', '(^ᴗ^)つ🍀', '(•ᴗ•)ﾉ🌱', '(◠ᴗ◠)つ🪴',
    '(≧ᴗ≦)つ🌱', '(´ᴗ`)つ🌿', '(✿ᴗ✿)つ🍀', '(˶•ᴗ•˶)つ🌱', '(ˊᴗˋ)つ🌿', '(✧ᴗ✧)つ🍀', '(☆ᴗ☆)つ🌱',
    '(˘ᴗ˘)つ🌱', '(ˆᴗˆ)つ🌿', '(´ω`)つ🍀', '(•ω•)つ🌱'];
  const multiTopics = Array.from({ length: 8 }, (_, i) => ({
    signal: { id: 's' + i, lang: 'en', term: 'Meme ' + i, usage: 'joke', lookup: ['Meme ' + i] },
    faces: cleanFaces.slice(i * 2, i * 2 + 2),
  }));
  const makeDraw = () => {
    const sheetSizes = [];
    const sheetsByPng = new Map();
    let seq = 0;
    return {
      sheetSizes,
      sheetsByPng,
      draw: async rows => {
        sheetSizes.push(rows.length);
        const png = Buffer.from('png-' + ++seq);
        sheetsByPng.set(png, rows);
        return { measured: rows.map(r => ({ ...r, px: 80, ok: true })), png, digest: 'd' + seq };
      },
    };
  };

  // Case A: canary fails on chunk 0 -> fails CLOSED across all chunks with NO topic-split explosion and 0 calls for chunk 1.
  const failHarness = makeDraw();
  let failCalls = 0;
  const failed = await drawBiweekly(multiTopics, base, async (_prompt, png) => {
    failCalls++;
    const sheet = failHarness.sheetsByPng.get(png);
    return {
      text: JSON.stringify(sheet.map((r, i) => [r.id, 'ok', '풀 건네기 ' + failCalls + ' ' + i, 'Offer grass ' + failCalls + ' ' + i,
        '草を差し出す顔', '递出青草的脸', 'playful',
        ['풀 건네기 ' + i, '밖에 나가 ' + i], ['offer grass ' + i, 'go outside ' + i],
        ['草をどうぞ ' + i, '外に出よう ' + i], ['递青草 ' + i, '出门透透气 ' + i], ['遞青草 ' + i, '出門透透氣 ' + i]])),
    };
  }, failHarness.draw);
  assert.equal(failCalls, 2); // Only chunk 0 attempt 1 + attempt 2, never split or called chunk 1!
  assert.deepEqual(failHarness.sheetSizes, [16, 16]);
  assert.equal(failed.candidates.length, 0);
  assert.equal(failed.held.length, 16);
  assert(failed.held.every(h => h.reason === 'canary-failed'));

  // Case B: canary passes on chunk 0 -> chunk 1 runs with 0 canaries and direct 4-language captions (stripping trailing periods).
  const passHarness = makeDraw();
  let passCalls = 0;
  const passed = await drawBiweekly(multiTopics, base, async (_prompt, png) => {
    const callNo = ++passCalls;
    const sheet = passHarness.sheetsByPng.get(png);
    return {
      text: JSON.stringify(sheet.map((r, i) => r.expected
        ? [r.id, r.expected]
        : [r.id, 'ok', '풀 건네기 ' + callNo + ' ' + i, 'Offer grass ' + callNo + ' ' + i,
          '「草を差し出す顔。」', '递出青草的脸。', 'playful',
          ['풀 건네기 ' + callNo + i, '밖에 나가 ' + callNo + i], ['offer grass ' + callNo + i, 'go outside ' + callNo + i],
          ['草をどうぞ ' + callNo + i, '外に出よう ' + callNo + i], ['递青草 ' + callNo + i, '出门透透气 ' + callNo + i], ['遞青草 ' + callNo + i, '出門透透氣 ' + callNo + i]])),
    };
  }, passHarness.draw);
  assert.deepEqual(passHarness.sheetSizes, [16, 2]);
  assert.equal(passed.candidates.length, 16);
  assert.equal(passed.candidates[0].displayCaption.ja, '草を差し出す顔');
  assert.equal(passed.candidates[0].displayCaption['zh-hans'], '递出青草的脸');
  assert.equal(passed.candidates[0].displayCaption['zh-hant'], '遞出青草的臉');

  // Direct helper check for quote/curly-quote/period stripping without masking invalid scripts.
  assert.deepEqual(toDisplayCaption('「目を丸くしてびっくり。」', '“吃惊地瞪圆眼睛。”'), {
    ja: '目を丸くしてびっくり', 'zh-hans': '吃惊地瞪圆眼睛', 'zh-hant': '吃驚地瞪圓眼睛',
  });
});

test('S1–S6 end-to-end biweekly pipeline stages 6 valid files in 4 LLM calls without fixed-ID MRR blocking or caption LLM translation', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kaori-biweekly-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const base = baseline();
  const baseWithAliases = { ...base, aliases: [], rows: new Map(base.rows) };
  const existingCaptions = Object.fromEntries(base.catalog.map(c => [c.id, {
    ja: '目を丸くしてびっくり', 'zh-hans': '吃惊地瞪圆眼睛', 'zh-hant': '吃驚地瞪圓眼睛',
  }]));
  const sourceText = base.seed.map(item => JSON.stringify({ item })).join('\n') + '\n';
  const now = Date.UTC(2026, 11, 20);
  const article = 'Touch grass is a teasing reply telling a friend to step outside and take a break.';
  const llmCalls = [];
  const vector = Array.from({ length: base.embedding.dims }, (_, i) => Number(!i));
  let capturedSheet;

  const outcome = await runBiweekly({
    base: baseWithAliases,
    now,
    existingCaptions,
    sourceText,
    outDir: path.join(dir, 'proposal'),
    checkHealth: async () => {},
    checkCapacity: async () => {},
    collect: async () => [{ lang: 'en', pages: [{ url: 'https://example.org/grass', date: now, text: article, image: 'https://cdn.example/grass.png' }] }],
    fetchImage: async () => ({ type: 'image/png', bytes: Buffer.from('thumb') }),
    browser: async fn => fn({
      composeImages: async () => Buffer.from('thumb-sheet'),
      draw: async rows => {
        capturedSheet = rows;
        return { measured: rows.map(r => ({ ...r, px: 82, ok: true })), png: Buffer.from('blind-sheet'), digest: 'dig' };
      },
    }),
    ask: async (prompt, png) => {
      llmCalls.push({ hasPng: Buffer.isBuffer(png), len: prompt.length });
      if (llmCalls.length === 1) return { text: JSON.stringify([[0, 'Touch grass', article]]) }; // S2 extract
      if (llmCalls.length === 2) return { text: JSON.stringify([[0, ['(◕ᴗ◕)つ🌱', '(｡•ᴗ•｡)つ🌿']]]) }; // S3 image-guided draft
      if (llmCalls.length === 3) {
        // S5 blind vision label with 2 reject-only canaries (S11, S13) + 2 drafts = 4 rows.
        assert.equal(capturedSheet.length, 4);
        const rows = capturedSheet.map(r => {
          if (r.expected) return [r.id, r.expected];
          return [r.id, 'ok', '웃으며 새싹을 건넴 ' + r.key, 'Smiling while offering a sprout ' + r.key,
            '笑顔で芽を差し出す', '笑着递出嫩芽', 'playful',
            ['새싹 건네기 ' + r.key, '산책 가자'], ['offer sprout ' + r.key, 'step outside'],
            ['芽をどうぞ ' + r.key, '外出しよう'], ['递出嫩芽 ' + r.key, '出去走走'], ['遞出嫩芽 ' + r.key, '出去走走']];
        });
        return { text: JSON.stringify(rows) };
      }
      // S6 editor picks D1 only.
      return { text: JSON.stringify(['D1']) };
    },
    embed: async texts => texts.map(() => vector),
  });

  assert.equal(outcome.changed, true);
  assert.equal(llmCalls.length, 4); // Exactly 4 LLM stages: extract, draft(vision), blind-label(vision), editor. Zero caption translation calls!
  assert.equal(llmCalls[1].hasPng, true);
  assert.equal(llmCalls[2].hasPng, true);
  assert.equal(outcome.summary.accepted, 1);
  for (const name of ['catalog.jsonl', 'catalog.json', 'vectors_int8.bin', 'manifest.json', 'latest-memes.json', 'display-captions.json']) {
    assert(fs.existsSync(path.join(outcome.outDir, name)), 'missing ' + name);
  }
  const stagedCatalog = JSON.parse(fs.readFileSync(path.join(outcome.outDir, 'catalog.json'), 'utf8'));
  const stagedCaptions = JSON.parse(fs.readFileSync(path.join(outcome.outDir, 'display-captions.json'), 'utf8'));
  checkCaptions(stagedCatalog, stagedCaptions);
  assert.equal(stagedCaptions[stagedCatalog.at(-1).id]['zh-hant'], '笑著遞出嫩芽');
  const md = formatTrialSummary(outcome, { usd: 0.1234, inputs: 4 });
  assert.match(md, /Biweekly LLM Trial Report/);
  assert.match(md, /\| Y \|/);
  assert.match(md, /\$0\.1234/);
  assert.match(md, /Touch grass/);
  assert.match(md, /笑著遞出嫩芽/);
  assert.match(formatTrialSummary(outcome, { usd: 0.1234, inputs: 4 }, { trial: false }), /Biweekly Catalog Refresh Report/);

  // When signal.image exists but fetchImage fails, acceptedItems reports hasImage: false (Img = -).
  let fbCalls = 0;
  let fbSheet;
  const fallbackRun = await runBiweekly({
    base: baseWithAliases, now, existingCaptions, sourceText, outDir: path.join(dir, 'proposal-fb'),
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
    embed: async texts => texts.map(() => vector),
  });
  assert.equal(fallbackRun.acceptedItems[0].hasImage, false);
  assert.equal(fallbackRun.summary.leadsWithImage, 0);
  assert.match(formatTrialSummary(fallbackRun, { usd: 0.1, inputs: 2 }), /\| - \|/);

  // Quiet fortnight exits cleanly with changed: false and zero LLM calls.
  const quiet = await runBiweekly({
    base: baseWithAliases, now, existingCaptions, sourceText, outDir: path.join(dir, 'empty'),
    collect: async () => [{ lang: 'en', pages: [] }],
    ask: () => assert.fail('unexpected LLM call'),
    embed: () => assert.fail('unexpected embed call'),
  });
  assert.equal(quiet.changed, false);
  assert(!fs.existsSync(path.join(dir, 'empty')));
});

test('S6 category disaster guard blocks catastrophic category_hit_at_5 drops', async () => {
  const base = baseline();
  const baseHighCat = { ...base, rows: new Map(base.rows), manifest: { ...base.manifest, eval_scores: { ...base.manifest.eval_scores, category_hit_at_5: 1.0 } } };
  const topics = newTopics([{ lang: 'en', term: 'Touch grass', usage: 'go outside', urls: ['https://example.org/a'], faces: ['(◕ᴗ◕)つ🌱'] }], []);
  const item = {
    ...base.seed[0], text: '(◕ᴗ◕)つ🌱', caption: '웃으며 새싹을 건넴. Smiling with a sprout.',
    tags: { ko: ['새싹 건네기'], en: ['offer sprout'], ja: ['芽をどうぞ'], 'zh-hans': ['递出嫩芽'] },
  };
  const vector = Array.from({ length: base.embedding.dims }, (_, i) => Number(!i));
  // Baseline seed has category_hit_at_5 ~0.9769; forcing previous manifest to 1.0 triggers >2%p drop guard!
  await assert.rejects(
    qualifyBiweekly(baseHighCat, topics, { candidates: [{ signal: topics[0].signal.id, key: 'D1', item }], held: [] },
      async texts => texts.map(() => vector), async () => ({ text: '["D1"]' })),
    /Catastrophic category_hit_at_5 drop/,
  );
});

test('loadCurrentBundle verifies the checked-in published bundle without re-scoring 216 golden queries', () => {
  const loaded = loadCurrentBundle();
  assert.equal(loaded.catalog.length, loaded.manifest.count);
  assert.equal(loaded.vectors.length, loaded.manifest.count * loaded.embedding.dims);
});
