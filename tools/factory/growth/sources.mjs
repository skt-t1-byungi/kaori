import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { load } from 'cheerio/slim';
import robotsParser from 'robots-parser';
import { checkKaomojiHygiene, estimateDisplayCells, hasPictographicEmoji, normalizeQuery } from '../../../packages/contract/dist/index.js';
import { exact } from './baseline.mjs';
import { fixtures, hash, sha, langs } from './state.mjs';

export const origins = {
  A: { name: 'big', url: 'https://registry.npmjs.org/kaomoji-collection/1.0.0', sha256: '7373e5dabd04fdc91cfb452af6f65950fa6953a613c804cbcd790d3ed4ef738d' },
  B: { name: 'small', url: 'https://raw.githubusercontent.com/kaomojikan/kaomoji-data/main/kaomoji.json', sha256: '22721e1b31d60fee5a9bd9f26c8639ab4efee2e6c01cec3f674f0e0d1d3aea2b' },
};

export function validGlyph(text) {
  if (!text || text.length > 64 || estimateDisplayCells(text) > 40 || checkKaomojiHygiene(text).length) return false;
  const visible = text.replace(/\p{Extended_Pictographic}(?:\ufe0f|\p{Emoji_Modifier})?(?:\u200d\p{Extended_Pictographic}(?:\ufe0f|\p{Emoji_Modifier})?)*/gu, '*');
  return !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}]|&(#\d+|#x[\da-f]+|\w+);|https?:\/\/|www\./iu.test(visible);
}

export function pool(catalog) {
  const taken = new Set(catalog.map(x => exact(x.text)));
  const index = new Map();
  let total = 0;
  function add(text, src, cat, loc) {
    total++;
    const codes = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'" };
    const glyph = text.replace(/&(amp|lt|gt|quot|apos|#39);/g, (_, k) => codes[k]).normalize('NFC').trim();
    const k = exact(glyph);
    if (taken.has(k) || !validGlyph(glyph)) return;
    if (!index.has(k)) index.set(k, { glyph, key: sha(k), refs: [] });
    index.get(k).refs.push({ src, cat, loc });
  }
  for (const [src, { name, sha256 }] of Object.entries(origins)) {
    const raw = gunzipSync(fs.readFileSync(path.join(fixtures, name + '.json.gz')));
    assert.equal(sha(raw), sha256, 'Changed external snapshot');
    const data = JSON.parse(raw);
    if (src === 'A') {
      for (const [cat, texts] of Object.entries(data)) texts.forEach((text, i) => add(text, src, cat, cat + '/' + i));
    } else {
      for (const x of data) add(x.text, src, x.categories.join(','), x.slug);
    }
  }
  return { total, entries: [...index.values()] };
}

// Rotate distinct scenes and underexplored sources, keeping a random sample for novelty.
export function sample(entries, history, salt) {
  const seen = new Set(history.seen);
  const eligible = entries.filter(x => !seen.has(x.key));
  const shuffled = eligible.map(x => ({ ...x, order: hash([salt, x.key]) })).sort((a, b) => a.order.localeCompare(b.order));
  const picked = new Set();
  const cats = new Set();
  const weight = x => {
    const { src, cat } = x.refs[0];
    const past = history.stats[src] ?? { tried: 0, accepted: 0 };
    // Written phrases tend to dominate these lists. Deprioritize them only
    // in the guided slots; the random sample still covers the full pool.
    const phrase = /[a-z]{4,}|[ぁ-ゟァ-ヿｦ-ﾟ가-힣]{3,}/iu.test(x.glyph);
    return (phrase ? 50 : 0) + (history.scenes[cat] ?? 0) + (past.tried + 1) / (past.accepted + 1) / 100;
  };
  for (const x of [...shuffled].sort((a, b) => weight(a) - weight(b))) {
    const cat = x.refs[0].cat;
    if (cats.has(cat) || !/ocha|eiga|run|haitacchi|throw|neru|oyasumi|yoshiyoshi|chira|emoji|waku|dance|ouen|present|nemu|gift/i.test(cat)) continue;
    cats.add(cat);
    picked.add(x);
    if (picked.size === 6) break;
  }
  const target = picked.size + 3;
  for (const x of shuffled) {
    if (hasPictographicEmoji(x.glyph) || /人|旦|つ.{2,}つ/u.test(x.glyph)) picked.add(x);
    if (picked.size === target) break;
  }
  for (const x of shuffled) {
    if (picked.size === 12) break;
    picked.add(x);
  }
  return [...picked].map(({ order, ...x }, i) => ({ ...x, id: 'S' + (i + 1) }));
}

export const feeds = {
  ko: 'https://gogumafarm.kr/tag/%EB%B0%88/feed/',
  ja: 'https://internet-zukan.com/theme/saikin',
  en: 'https://hellofellowkids.com/',
  'zh-hans': 'https://www.geng8.com/latest/',
  'zh-hant': 'https://trends.google.com/trending/rss?geo=TW',
};
const selectors = { ja: /^\/memes\/[^/]+\/?$/, en: /^\/memes\/[^/]+\.html$/, 'zh-hans': /^\/word\/[^/]+\.html$/ };
const bot = 'KaoriFactory';
const allowed = new Set([...Object.values(feeds).map(x => new URL(x).origin), 'https://public.api.bsky.app']);

export function publicReader(remaining, additionalOrigins = []) {
  const permitted = new Set([...allowed, ...additionalOrigins]);
  const rules = new Map();
  async function read(url, image) {
    const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(Math.min(12000, remaining())), headers: { 'User-Agent': bot } });
    if (url.pathname === '/robots.txt' && res.status === 404) return '';
    if (!res.ok) throw new Error('HTTP_' + res.status);
    const type = res.headers.get('content-type')?.split(';')[0];
    if (image && !['image/jpeg', 'image/png', 'image/webp'].includes(type)) throw new Error('NOT_IMAGE');
    const parts = [];
    let size = 0;
    for await (const chunk of res.body) {
      size += chunk.length;
      if (size > 3_000_000) throw new Error('TOO_LARGE');
      parts.push(chunk);
    }
    const bytes = Buffer.concat(parts);
    return image ? { bytes, type } : bytes.toString();
  }
  return async (address, { image = false } = {}) => {
    const url = new URL(address);
    assert(permitted.has(url.origin) && !url.username && !url.password);
    const robots = new URL('/robots.txt', url);
    if (!rules.has(url.origin)) rules.set(url.origin, read(robots).then(body => robotsParser(robots.href, body)));
    const policy = await rules.get(url.origin);
    if (!policy.isAllowed(address, bot)) throw new Error('DISALLOWED');
    return read(url, image);
  };
}

const privateHost = host => {
  const h = host.toLowerCase().replace(/\.+$/, '');
  return !h.includes('.') ||
    /^(?:localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.|\[|0\.)|\.(?:local|internal|localhost)$/i.test(h) ||
    /^\d+(?:\.\d+){3}$/.test(h);
};

export const safePublicHttpsUrl = (address, base) => {
  if (!address || !URL.canParse(address, base)) return null;
  const u = new URL(address, base);
  if (u.protocol !== 'https:' || u.port || u.username || u.password || privateHost(u.hostname)) return null;
  return u;
};

// Best-effort safe image fetch for biweekly article lead thumbnails. Never throws.
export async function fetchArticleImage(address, remaining = () => 10000) {
  const url = safePublicHttpsUrl(address);
  if (!url) return null;
  try {
    const res = await fetch(url, {
      redirect: 'error', signal: AbortSignal.timeout(Math.min(10000, remaining())), headers: { 'User-Agent': bot },
    });
    if (!res.ok) return null;
    const type = res.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(type)) return null;
    const parts = [];
    let size = 0;
    for await (const chunk of res.body) {
      size += chunk.length;
      if (size > 3_000_000) return null;
      parts.push(chunk);
    }
    return size ? { type, bytes: Buffer.concat(parts) } : null;
  } catch {
    return null;
  }
}

export function parseFeed(lang, body, address = feeds[lang], selector = selectors[lang]) {
  const url = new URL(address);
  const xml = !selector;
  const $ = load(body, { xml });
  const rows = new Map();
  $(xml ? 'item' : 'a[href]').each((_, el) => {
    const node = $(el);
    const title = (xml ? node.find('title') : node).text().replace(/\s+/gu, ' ').trim().slice(0, 120);
    const link = xml ? node.find('link').text() : node.attr('href');
    if (!title || !URL.canParse(link, url)) return;
    const source = new URL(link || address, url);
    if (source.origin !== url.origin || source.username || source.password || (selector && !selector.test(source.pathname))) return;
    const date = Date.parse(xml ? node.find('pubDate').text() : node.find('time').attr('datetime'));
    const origin = link ? source.origin + source.pathname : address + '#' + sha(title);
    const key = hash([lang, origin, title]);
    rows.set(key, { key, lang, origin, title, date: Number.isFinite(date) ? date : null });
  });
  return [...rows.values()];
}

export async function collect(read, known) {
  const state = {};
  const leads = [];
  const seen = new Set(known);
  await Promise.all(langs.map(async lang => {
    try {
      const rows = parseFeed(lang, await read(feeds[lang]));
      const changed = rows.filter(x => !seen.has(x.key));
      state[lang] = { count: rows.length, changed: changed.length, status: rows.length ? 'OK' : 'EMPTY' };
      leads.push(...changed.slice(0, 5));
    } catch (e) {
      state[lang] = { status: /^(HTTP_\d+|DISALLOWED|TOO_LARGE)$/.test(e.message) ? e.message : 'UNAVAILABLE' };
    }
  }));
  return { state, leads: leads.sort((a, b) => a.key.localeCompare(b.key)) };
}

// A dictionary headline is a lead only. Require recent, distinct replies with
// different wording, authors and original threads. Don't retain social text.
export function evidence(posts, lang, term, now) {
  const seen = new Set();
  const proof = [];
  for (const { record, author, uri } of posts) {
    const date = Date.parse(record?.createdAt);
    if (typeof record?.text !== 'string') continue;
    // Evidence is a complete reply. A search key would lose links or mentions after character 64.
    const text = record.text.normalize('NFC').trim().replace(/\s+/gu, ' ').toLowerCase();
    const root = record?.reply?.root?.uri;
    const codes = record?.langs?.map(code => code.toLowerCase()) ?? [];
    const matches = lang === 'zh-hant' ? codes.some(c => ['zh-tw', 'zh-hant', 'zh-hant-tw'].includes(c)) :
      lang === 'zh-hans' ? codes.some(c => ['zh-cn', 'zh-hans', 'zh-hans-cn'].includes(c)) : codes.includes(lang);
    if (!uri || !root || !author?.did || record.embed || !matches ||
        !(date <= now && now - date <= 28 * 86400000) || [...text].length > 100 ||
        !text.includes(normalizeQuery(term)) || /https?:|@/iu.test(text)) continue;
    const ids = [uri, root, author.did, text].map(sha);
    if (ids.some(k => seen.has(k))) continue;
    ids.forEach(k => seen.add(k));
    proof.push({ date, ids });
    if (proof.length === 2) return proof;
  }
  return [];
}

export async function verifyAliases(proposals, leads, read, now) {
  const aliases = [];
  for (const { lead, term, draft } of proposals.slice(0, 3)) {
    const source = leads.find(x => x.key === lead);
    if (!source || (source.date !== null && (source.date > now || now - source.date > 28 * 86400000)) ||
        term.length < 2 || term.length > 32 || !source.title.includes(term) || /https?:|@/iu.test(term)) continue;
    const url = new URL('https://public.api.bsky.app/xrpc/app.bsky.feed.searchPosts');
    url.search = new URLSearchParams({ q: term, limit: '25', sort: 'latest', lang: source.lang.split('-')[0] });
    try {
      const proof = evidence(JSON.parse(await read(url.href)).posts, source.lang, term, now);
      if (proof.length) aliases.push({ lang: source.lang, term, draft, proof, lead, origin: source.origin });
    } catch { /* An unavailable source cannot support a regional alias. */ }
  }
  return aliases;
}

