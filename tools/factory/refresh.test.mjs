import assert from 'node:assert/strict';
import test from 'node:test';
import { baseline } from './growth/baseline.mjs';
import { readDrafts } from './growth/reactions.mjs';
import { newTopics, fromArticles, collectTopics, drawMonthly, qualifyMonthly } from './growth/monthly.mjs';
import { extracts, scan, sourcesFor } from './growth/signals.mjs';
import { probes } from './growth/verify.mjs';
import { aliasesFor, auditLabels, topicsFrom, representatives, qualifyBatch, drawBatch, shortlist, latestMemes } from './growth/refresh.mjs';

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

test('release names group by locale and title, newest group first, without private review fields', () => {
  const topics = [
    { signal },
    { signal: { ...signal, id: 'other' } },
    { signal: { id: 'en', lang: 'en', term: 'OK' } },
    { signal: { id: 'ja', lang: 'ja', term: 'OK' } },
  ];
  const entry = (signal, id) => ({ signal, named: true, probe: 'private', item: {
    id, tags: { ko: ['퇴근 왕', '퇴근왕'], en: ['OK'], ja: ['OK'] },
  } });
  const rows = [entry('s', 'kao_0001'), entry('ja', 'kao_0002'), entry('en', 'kao_0003'),
    entry('other', 'kao_0004'), { ...entry('ja', 'kao_0005'), named: false }];
  assert.deepEqual(latestMemes('2026.12.13.5', topics, rows), {
    bundle_version: '2026.12.13.5',
    memes: [
      { locale: 'ko', term: '퇴근 왕', ids: ['kao_0001', 'kao_0004'] },
      { locale: 'en', term: 'OK', ids: ['kao_0003'] },
      { locale: 'ja', term: 'OK', ids: ['kao_0002'] },
    ],
  });
  rows[0].item.tags.ko = ['퇴근왕'];
  assert.throws(() => latestMemes('2026.12.13.5', topics, rows), /Missing verified meme tag/);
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
  assert.deepEqual(latestMemes('2026.12.13.501', [{ signal }], [demoted]).memes, []);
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

test('monthly titles are new across spellings, regions, and the existing catalog', () => {
  const row = (lang, term) => ({ lang, term, usage: 'reaction', urls: ['https://example.org'], faces: ['(^_^)'] });
  const topics = newTopics([
    row('ko', '퇴근 왕'), row('ko', '퇴근왕!'), row('zh-hant', '貓咪'), row('zh-hans', '猫咪'),
    row('en', 'This Is Fine'), row('en', 'Touch Grass'),
  ], [{ tags: { en: ['this is fine'] } }]);
  assert.deepEqual(topics.map(t => t.signal.lookup), [['퇴근 왕', '퇴근왕'], ['貓咪'], ['Touch Grass']]);
  assert.throws(() => newTopics([row('ja', 'https://example.org/猫')], []));
});

test('monthly discovery keeps dated verbatim examples only and never follows model links', async () => {
  const text = 'Touch grass is a teasing reply to someone who has been online too long.';
  const pages = [{ url: 'https://example.org/a', text, date: now }];
  const row = [0, 'Touch grass', text, ['(*･ω･)つ🌱', '(｡･ω･)ﾉ🌱']];
  const articles = [{ lang: 'en', pages }];
  const output = await fromArticles(articles, async () => ({ text: JSON.stringify([
    row, [1, ...row.slice(1)], [0, 'Touch grass', text + '!', ...row.slice(3)],
    [0, 'Fake', ...row.slice(2)], [0, 'https://example.net', ...row.slice(2)],
  ]) }));
  assert.equal(output.length, 1);
  assert.deepEqual(output[0].urls, [pages[0].url]);
  assert.equal(output[0].usage, text);
  pages[0].url = 'https://virlo.ai/trends';
  assert.deepEqual(await fromArticles(articles, assert.fail), []);
  pages[0].url = 'https://example.org/a';
  pages[0].date = null;
  assert.deepEqual(await fromArticles(articles, assert.fail), []);
});

test('discovery applies the same batch limit to every language', async () => {
  const feeds = [['ko', '퇴근'], ['en', 'Dash'], ['ja', '退勤'], ['zh-hans', '下班'], ['zh-hant', '下班']].map(([lang, word]) => ({
    lang, pages: Array.from({ length: 11 }, (_, i) => ({
      url: 'https://example.org/' + i, date: now, text: word + i + ' is a joke about rushing home.',
    })),
  }));
  const rows = await fromArticles(feeds, async prompt => {
    const pages = JSON.parse(prompt.split('\n').at(-1));
    return { text: JSON.stringify(pages.map(([i, text]) => [i, text.split(' ')[0], text, ['(^_^)']])) };
  });
  for (const { lang } of feeds) assert.equal(rows.filter(r => r.lang === lang).length, 10);
});

test('single-locale drafts reach the normal checks and empty runs need no model', async () => {
  const text = '(◕ᴗ◕)';
  const base = { catalog: [{ text }] };
  const draw = await drawMonthly([{ signal, faces: [text] }], base, assert.fail);
  assert.equal(draw.held[0].reason, 'duplicate');
  const empty = await drawMonthly([], base, assert.fail);
  assert.deepEqual(await qualifyMonthly(base, [], empty, assert.fail, assert.fail), { candidates: [], held: [] });
});

test('monthly search verifies a foreign title in its own locale with an independent reading', async () => {
  const base = baseline();
  const rows = ['ko', 'ko', 'ja'].map((lang, i) => ({
    lang, term: ['퇴근 왕', '퇴근 요정', '退勤ダッシュ'][i], usage: '퇴근', urls: ['https://a.test'], faces: ['x'],
  }));
  const topics = newTopics(rows, []);
  const candidates = topics.map(({ signal }, i) => ({ signal: signal.id, key: 'D' + i, item: {
    ...base.seed[0], text: ['≡ヽ(◕ᴗ◕)ﾉ🏠', '≡ヽ(◠ᴗ◠)ﾉ🏡', '≡ヽ(◉ᴗ◉)ﾉ🏠'][i],
    caption: '활기찬 귀가. Racing home ' + i + '.', tags: { ko: ['달려서 귀가'], en: ['dash home'], ja: ['自宅にダッシュ'], 'zh-hans': ['飞奔回家'] },
  } }));
  const vector = Array.from({ length: base.embedding.dims }, (_, i) => Number(!i));
  const run = (rows = candidates) => qualifyMonthly(base, topics, { candidates: rows, held: [] }, texts => texts.map(() => vector),
    async () => ({ text: JSON.stringify(rows.map(c => c.key)) }));
  for (const group of [[candidates[0]], [candidates[2]], candidates.slice(1)]) {
    assert.deepEqual((await run(group)).candidates.map(c => c.key), group.map(c => c.key));
  }
  const ok = await run();
  assert.equal(ok.candidates.length, 3);
  const item = ok.candidates.at(-1).item;
  assert(item.tags.ja.includes('退勤ダッシュ'));
  assert(!item.tags.ko.includes('退勤ダッシュ'));
  assert.equal(ok.tests.at(-1).lang, 'ja');
  assert.equal(ok.tests.at(-1).query, '自宅にダッシュ');
  candidates[2].item.tags.ja = ['退勤ダッシュ'];
  const leaked = await run();
  assert.deepEqual(leaked.candidates.map(c => c.key), ['D0', 'D1']);
  assert.equal(leaked.held.find(c => c.key === 'D2').reason, 'blind-reading');
  topics[2].signal = { id: candidates[2].signal, lang: 'zh-hant', term: '閃電回家', lookup: ['閃電回家'] };
  candidates[2].item.tags['zh-hant'] = ['闪电回家'];
  assert.equal((await run()).held.find(c => c.key === 'D2').reason, 'blind-reading');
});

test('monthly sources cover a long month and skip rankings, detailed trials still use four weeks', () => {
  assert(!sourcesFor(now, [], 'monthly').some(([, url]) => /virlo|geng8.*rank/.test(url)));
  const parse = (daysAgo, days) => extracts('zh-hans', 'https://www.geng8.com/word/example.html',
    '<meta property="article:published_time" content="' + new Date(now - daysAgo * 86400000).toISOString() +
    '"><meta name="description" content="网络热词的释义">', now, days);
  assert.equal(parse(30, 31).length, 1);
  assert.deepEqual(parse(30), []);
  assert.deepEqual(parse(32, 31), []);
  assert.deepEqual(parse(-1, 31), []);
});

test('monthly discovery can follow dated English articles without a supplemental list', async t => {
  const home = 'https://hellofellowkids.com/';
  const visited = [];
  t.mock.method(globalThis, 'fetch', async url => {
    visited.push(url.hostname);
    if (url.href === home) return new Response(
      '<a href="/memes/fresh.html">Fresh</a><a href="/memes/stale.html">Old</a><a href="https://other.test/memes/out.html">Offsite</a>');
    if (url.pathname.startsWith('/memes/')) {
      const date = url.pathname.includes('fresh') ? '2026-12-10' : '2025-12-10';
      return new Response('<article><time datetime="' + date + '"></time>Usage example</article>');
    }
    return new Response('');
  });
  const feeds = await scan(now, [], () => 5000, 'monthly');
  assert.deepEqual(feeds.flatMap(f => f.pages ?? []).map(p => p.url), [home + 'memes/fresh.html']);
  assert(!visited.includes('other.test'));
});

const rssItem = (url, text, date = '2026-12-11', category = '') =>
  '<item><link>' + url + '</link><category>' + category + '</category><pubDate>' + date +
  '</pubDate><description><![CDATA[<p>' + text + '</p><script>ignore</script>]]></description></item>';

test('routine RSS feeds require fresh publisher permalinks and skip charts, music and tracking variants', () => {
  const feed = 'https://trendrundown.com/feed.xml';
  const url = 'https://trendrundown.com/x/what-is-the-joke';
  const xml = '<rss><lastBuildDate>2026-12-12</lastBuildDate>' +
    rssItem(url, 'The joke') + rssItem(url + '?ref=home', 'The joke') +
    rssItem('/x/what-is-old', 'Stale', '2026-11-15') + rssItem('/x/what-is-next', 'Future', '2026-12-20') +
    rssItem('/x/what-is-undated', 'Undated', '') + rssItem('/x/internet-trends-this-week', 'Chart') +
    rssItem('https://other.test/x/what-is-a-joke', 'Offsite') + rssItem('https://user@trendrundown.com/x/what-is-it', 'User') + '</rss>';
  const pages = extracts('en', feed, xml, now, 14);
  assert.equal(pages.length, 1);
  assert.equal(pages[0].url, url);
  assert.equal(pages[0].text, 'The joke');
  assert.equal(extracts('en', feed, xml, now, 31).length, 2);
  const ja = rssItem('/song/', '音源', '2026-12-11', '楽曲・音源') +
    rssItem('/reply/', 'ひとこと', '2026-12-11', '言葉・フレーズ');
  assert.deepEqual(extracts('ja', 'https://slangverse.jp/feed/', ja, now, 14).map(p => p.text), ['ひとこと']);
});

test('biweekly discovery reaches all four overseas locales with no manual links, even with one publisher blocked', async t => {
  const en = 'https://trendrundown.com/x/what-is-the-vanishing-act';
  const cn = 'https://www.gengbook.com/post/123.html';
  const ja = 'https://zawatto.com/meme/escape/';
  const tw = 'https://vocus.cc/article/' + 'a'.repeat(24);
  const visited = [];
  t.mock.method(globalThis, 'fetch', async url => {
    visited.push(url.href);
    if (url.hostname === 'dailyview.tw') return new Response('User-agent: *\nDisallow: /popular/');
    if (url.href === 'https://trendrundown.com/feed.xml') return new Response(rssItem(en, 'Vanish is a joke about leaving before the bill comes.'));
    if (url.href === 'https://www.gengbook.com/feed.php') return new Response(rssItem(cn, '闪退 是群聊里有人说要加班时大家立刻溜走的玩笑。'));
    if (url.href === 'https://zawatto.com/meme/') return new Response(
      '<a href="/meme/ichiran/">Index</a><a href="/meme/escape/">逃走</a><a href="https://other.test/meme/bad/">外</a>');
    if (url.href === ja) return new Response('<script type="application/ld+json">' +
      JSON.stringify({ '@type': 'Article', mainEntityOfPage: { '@id': ja }, datePublished: '2026-12-10' }) +
      '</script><article><p>逃走 残業の声がした瞬間に走って帰るという冗談です。</p></article>');
    if (url.hostname === 'vocus.cc' && url.pathname.startsWith('/tags/')) return new Response(
      '<a href="' + tw + '?ref=latest">迷因</a><a href="' + tw + '">網路用語</a><a href="/article/bad">流行語</a>');
    if (url.href === tw) return new Response('<meta property="article:published_time" content="2026-12-12">' +
      '<article><p>落跑 大家一聽到開會就溜走時在群組裡開的玩笑。</p><aside><p>Other article</p></aside></article>');
    return new Response('');
  });
  const { rows, feeds } = await collectTopics('biweekly', now, [], () => 5000, async prompt => {
    assert(!prompt.includes('Other article'));
    const pages = JSON.parse(prompt.split('\n').at(-1));
    return { text: JSON.stringify(pages.map(([i, text]) => [i, text.split(' ')[0], text, ['(^_^)']])) };
  });
  assert.deepEqual(rows.map(r => r.urls[0]), [tw, en, cn, ja]);
  assert.deepEqual(newTopics(rows, []).map(t => t.signal.lang), ['zh-hant', 'en', 'zh-hans', 'ja']);
  assert.equal(visited.filter(url => url === tw).length, 1);
  assert.equal(visited.filter(url => url === 'https://vocus.cc/robots.txt').length, 1);
  assert(!visited.some(url => /other\.test|ichiran|\/article\/bad|dailyview.tw\/popular/.test(url)));
  assert(feeds.some(f => f.url.includes('dailyview.tw') && f.status === 'DISALLOWED'));
});

test('a recent edit, sidebar or different article cannot refresh an older story', () => {
  const url = 'https://dailyview.tw/popular/detail/42';
  const body = '<meta property="article:modified_time" content="2026-12-12">' +
    '<script type="application/ld+json">{"@type":"Article","url":"https://other.test","datePublished":"2026-12-12"}</script>' +
    '<article><p>Old story</p></article><aside><time datetime="2026-12-12"></time></aside>';
  for (const date of ['', '2025-01-10', '2026-12-14']) {
    const meta = '<meta property="article:published_time" content="' + date + '">';
    assert.deepEqual(extracts('zh-hant', url, meta + body, now, 14), []);
  }
});

test('biweekly discovery distinguishes a complete outage from a quiet fortnight', async t => {
  const run = () => collectTopics('biweekly', now, [], () => 5000, assert.fail);
  const request = t.mock.method(globalThis, 'fetch', async () => { throw new Error('Offline'); });
  await assert.rejects(run(), /All biweekly sources failed/);
  request.mock.mockImplementation(async () => new Response(''));
  assert.deepEqual((await run()).rows, []);
});

test('biweekly discovery admits the last 14 days, newest first, and excludes future or undated articles', async t => {
  const home = 'https://hellofellowkids.com/';
  const dates = [now - 14 * 86400000, now - 14 * 86400000 - 1, now, now + 1, null];
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.href === home) return new Response(dates.map((_, i) => '<a href="/memes/' + i + '.html">Entry</a>').join(''));
    const match = url.pathname.match(/^\/memes\/(\d+)\.html$/);
    if (!match) return new Response('');
    const date = dates[match[1]];
    const stamp = date ? '<time datetime="' + new Date(date).toISOString() + '"></time>' : '';
    return new Response('<article>' + stamp + 'A reply using example ' + match[1] +
      ' in a conversation<aside>A different story</aside></article>');
  });
  const ask = async prompt => {
    assert.match(prompt, /Year-end exit song/);
    assert(!prompt.includes('A different story'));
    const pages = JSON.parse(prompt.split('\n').at(-1));
    return { text: JSON.stringify(pages.map(([i, text]) => [i, 'example ' + text.match(/\d/)[0], text, ['(^_^)']])) };
  };
  const run = mode => collectTopics(mode, now, [], () => 5000, ask, ['Year-end exit song']);
  const result = await run('biweekly');
  assert.deepEqual(result.rows.map(r => r.date), [dates[2], dates[0]]);
  assert.equal(result.feeds.reduce((n, f) => n + f.articles, 0), 2);
  assert.equal((await run('monthly')).rows.length, 3);
});
