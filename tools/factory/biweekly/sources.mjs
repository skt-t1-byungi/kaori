// S1: 14-day biweekly meme feed scanner across five locales (robots-compliant, HTTPS-only).
import assert from 'node:assert/strict';
import { load } from 'cheerio/slim';
import { langs, mapPool, publicReader, safePublicHttpsUrl } from './io.mjs';

const WINDOW_DAYS = 14;
const plain = s => s.normalize('NFC').replace(/\s+/gu, ' ').replace(/[\u200b-\u200f\ufeff]/gu, '').trim();
const fresh = (date, now) => Number.isFinite(date) && date <= now && now - date <= WINDOW_DAYS * 86400000;

const feeds = {
  ko: 'https://gogumafarm.kr/tag/%EB%B0%88/feed/',
  en: 'https://hellofellowkids.com/',
  'zh-hans': 'https://www.geng8.com/latest/',
};
const newsletter = 'https://maily.so/trendaword';
const digest = 'https://luckyvicky.moamoang.co.kr/trends/';
const rssFeeds = new Map([
  ['https://blog.hsad.co.kr/rss', { lang: 'ko', path: /^\/\d+$/, category: /밈/u, maxChars: 5000 }],
  ['https://creatrend.tistory.com/rss', { lang: 'ko', path: /^\/\d+$/, category: /밈/u, maxChars: 1000 }],
  ['https://trendrundown.com/feed.xml', { lang: 'en', path: /^\/x\/(?:what-is|what-does|why-is|why-are|is)-[a-z0-9-]+$/, limit: 10 }],
  ['https://slangverse.jp/feed/', { lang: 'ja', path: /^\/[a-z0-9-]+\/$/, category: /ミーム|言葉・フレーズ/u, limit: 10 }],
  ['https://www.gengbook.com/feed.php', { lang: 'zh-hans', path: /^\/post\/\d+\.html$/, maxChars: 200, limit: 10 }],
]);
const listings = new Map([
  [feeds.en, { lang: 'en', path: /^\/memes\/[^/]+\.html$/ }],
  [feeds['zh-hans'], { lang: 'zh-hans', path: /^\/word\/[^/]+\.html$/ }],
  ['https://zawatto.com/meme/', { lang: 'ja', path: /^\/meme\/(?!ichiran\/)[a-z0-9-]+\/$/ }],
  ['https://dailyview.tw/popular/topic/meme', { lang: 'zh-hant', path: /^\/popular\/detail\/\d+$/ }],
  ...['迷因', '網路用語'].map(tag => ['https://vocus.cc/tags/' + encodeURIComponent(tag), {
    lang: 'zh-hant', path: /^\/article\/[a-f0-9]{24}$/, title: /迷因|爆紅|網路用語|流行語|梗/u,
  }]),
]);

export function sourcesFor(now) {
  const month = new Date(now + 9 * 3600000).toISOString().slice(0, 7);
  return [
    ['ko', feeds.ko],
    ['ko', 'https://www.kmeme.co.kr/month/' + month],
    ...[...rssFeeds].map(([url, f]) => [f.lang, url]),
    ...[newsletter, digest, digest + 'page/2/'].map(url => ['ko', url]),
    ...[...listings].map(([url, f]) => [f.lang, url]),
    ['ja', 'https://internet-zukan.com/weekly'],
  ];
}

export function leadImage($, baseUrl) {
  const baseHref = new URL(baseUrl).href.split('#')[0];
  const resolve = raw => {
    const s = raw?.trim();
    if (!s || s.startsWith('#')) return;
    const u = safePublicHttpsUrl(s, baseUrl);
    if (!u) return;
    u.hash = '';
    if (u.href === baseHref) return;
    if (/\.(?:svg|ico)(?:$|\?)/i.test(u.pathname) ||
      /(?:^|[/_.-])(?:logo|avatar|icon|favicon|badge|profile|noimg|placeholder|default-og)(?:[/_.-]|$)/i.test(u.pathname)) return;
    return u.href;
  };
  for (const sel of ['meta[property="og:image"]', 'meta[name="twitter:image"]']) {
    for (const el of $(sel).toArray()) {
      const meta = resolve($(el).attr('content'));
      if (meta) return meta;
    }
  }
  for (const sel of ['article img', 'main img', 'img']) {
    for (const el of $(sel).toArray()) {
      const src = resolve($(el).attr('src')) ?? resolve($(el).attr('data-src'));
      if (src) return src;
    }
  }
  for (const el of $('a[href*="youtube.com/"],iframe[src*="youtube.com/"],a[href*="youtu.be/"]').toArray()) {
    const href = $(el).attr('href') ?? $(el).attr('src') ?? '';
    const id = href.match(/(?:youtube\.com\/(?:watch\?(?:[^#]*&)?v=|shorts\/|embed\/)|youtu\.be\/)([\w-]{11})/)?.[1];
    if (id) return `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
  }
  return undefined;
}

function parseLinks(body, address, selector) {
  const url = new URL(address);
  const $ = load(body);
  const links = new Map();
  $('a[href]').each((_, el) => {
    const node = $(el);
    const title = plain(node.text()).slice(0, 120);
    const href = node.attr('href');
    if (!title || !href || !URL.canParse(href, url)) return;
    const target = new URL(href, url);
    if (target.origin !== url.origin || target.username || target.password || !selector.test(target.pathname)) return;
    const origin = target.origin + target.pathname;
    if (!links.has(origin)) links.set(origin, { origin, title });
  });
  return [...links.values()];
}

function datedIndex(url, body, now) {
  const rss = rssFeeds.get(url);
  const $ = load(body, { xml: !!rss });
  const items = new Map();
  $(rss ? 'item' : 'a[href]').each((_, el) => {
    const node = $(el);
    const href = rss ? node.find('link').text() : node.attr('href');
    if (!href || !URL.canParse(href, url)) return;
    const link = new URL(href, url);
    if (link.origin !== new URL(url).origin || link.username || link.password) return;
    let date, text, image;
    if (rss) {
      if (!rss.path.test(link.pathname) || (rss.category && !rss.category.test(node.find('category').text()))) return;
      date = Date.parse(node.find('pubDate').text());
      if (!fresh(date, now)) return;
      const html = load(node.find('description').text());
      image = leadImage(html, link.href);
      html('script,style,iframe,noscript').remove();
      text = plain(html.root().text());
    } else if (url === newsletter) {
      if (!/^\/trendaword\/posts\/[a-z0-9]+$/.test(link.pathname)) return;
      text = plain(node.text());
      const match = text.match(/\b(20\d{2})\.(\d{2})\.(\d{2})\b/);
      if (!match) return;
      date = Date.parse(match.slice(1).join('-'));
    } else {
      if (!/^\/trends\/[a-z0-9-]+\/$/.test(link.pathname)) return;
      const dates = new Set(node.find('time[datetime]').map((_, e) => $(e).attr('datetime')).get());
      if (dates.size !== 1) return;
      date = Date.parse([...dates][0]);
      node.find('time').remove();
      text = plain(node.text());
    }
    if (fresh(date, now) && text) {
      const origin = link.origin + link.pathname;
      items.set(origin, { url: origin, date, text: text.slice(0, rss?.maxChars ?? 400), ...image && { image } });
    }
  });
  const pages = [...items.values()];
  if (rss?.limit) pages.sort((a, b) => b.date - a.date);
  return pages.slice(0, rss?.limit ?? 24);
}

function articleDate($, url) {
  const published = $('meta[property="article:published_time"]').attr('content');
  if (published) return Date.parse(published);
  for (const el of $('script[type="application/ld+json"]')) {
    let data;
    try { data = JSON.parse($(el).text()); } catch { continue; }
    if (['Article', 'NewsArticle'].includes(data?.['@type']) && (data.url ?? data.mainEntityOfPage?.['@id']) === url) {
      return Date.parse(data.datePublished);
    }
  }
  return NaN;
}

export function extracts(url, body, now) {
  if (rssFeeds.has(url) || url === newsletter || url.startsWith(digest)) return datedIndex(url, body, now);
  if (url === feeds.ko) {
    const $ = load(body, { xml: true });
    return $('item').toArray().flatMap(el => {
      const node = $(el);
      const href = node.find('link').text();
      if (!href || !URL.canParse(href, url)) return [];
      const link = new URL(href, url);
      const date = Date.parse(node.find('pubDate').text());
      if (link.origin !== new URL(url).origin || !fresh(date, now)) return [];
      const origin = link.origin + link.pathname;
      const html = load(node.find('content\\:encoded').text());
      const image = leadImage(html, origin);
      const text = plain(html('h2,p').text()).slice(0, 5000);
      return text ? [{ url: origin, date, text, ...image && { image } }] : [];
    });
  }
  const $ = load(body);
  const { hostname, pathname } = new URL(url);
  const image = leadImage($, url);
  if (['zawatto.com', 'vocus.cc', 'dailyview.tw'].includes(hostname)) {
    const date = articleDate($, url);
    if (!fresh(date, now)) return [];
    $('aside,script,style,iframe,noscript,nav,footer,form').remove();
    const article = $('article').first();
    const summary = hostname === 'zawatto.com' && $('meta[name="description"]').attr('content');
    const text = plain(summary || article.find('h2,p').map((_, el) => $(el).text()).get().join(' '));
    const roundup = hostname === 'vocus.cc' && article.find('h2').length > 1;
    return text ? [{ url, date, text: text.slice(0, roundup ? 2000 : 400), ...image && { image } }] : [];
  }
  const published = $('meta[property="article:published_time"]').attr('content') ??
    body.match(/"datePublished"\s*:\s*"([^"]+)"/)?.[1];
  $('script,style,svg,noscript,nav,footer,form').remove();
  if (hostname === 'www.geng8.com' && pathname.startsWith('/word/')) {
    const description = $('meta[name="description"]').attr('content');
    const date = Date.parse(published);
    return fresh(date, now) && description ? [{ url, date, text: plain(description).slice(0, 600), ...image && { image } }] : [];
  }
  if (hostname === 'www.kmeme.co.kr') {
    const match = $('title').text().match(/(\d{4})\s*년\s*(\d{1,2})\s*월/);
    const date = match ? Date.parse(match[1] + '-' + match[2].padStart(2, '0') + '-01') : NaN;
    const text = plain(($('article').first().text() || $('main').first().text())).slice(0, 4000);
    return fresh(date, now) && text ? [{ url, date, period: 'month', text }] : [];
  }
  const content = $('article').length ? $('article').first() : $('main').first();
  if (hostname === 'hellofellowkids.com') content.find('aside').remove();
  const localTimes = content.find('time[datetime]');
  const stamps = (localTimes.length ? localTimes : $('time[datetime]')).map((_, el) => $(el).attr('datetime')).get();
  const dates = new Set(stamps.map(s => s.slice(0, 10)));
  if ((localTimes.length || !published) && dates.size > 1) return [];
  if (published && localTimes.length && !dates.has(published.slice(0, 10))) return [];
  const date = hostname === 'internet-zukan.com'
    ? Date.parse(pathname.slice('/weekly/'.length))
    : Date.parse(published ?? stamps[0]);
  const text = plain(content.text()).slice(0, 7000);
  return fresh(date, now) && text ? [{ url, date, text, ...image && { image } }] : [];
}

export async function collectArticles(now, remaining) {
  const sources = sourcesFor(now);
  const read = publicReader(remaining, sources.map(([, url]) => new URL(url).origin));
  async function fetchSource([lang, start]) {
    let url = start;
    try {
      let body = await read(url);
      const listing = listings.get(url);
      if (listing) {
        const rows = parseLinks(body, url, listing.path).filter(r => !listing.title || listing.title.test(r.title));
        const links = rows.map(r => r.origin).slice(0, 10);
        return { lang, url, status: links.length ? 'OK' : 'NO_LINKS', links };
      }
      if (url.endsWith('/weekly')) {
        const href = load(body)('a[href^="/weekly/"]').first().attr('href');
        if (!/^\/weekly\/\d{4}-\d{2}-\d{2}$/.test(href)) return { lang, url, status: 'NO_ISSUE' };
        url = new URL(href, url).href;
        body = await read(url);
      }
      const pages = extracts(url, body, now);
      return { lang, url, status: pages.length ? 'OK' : 'STALE_OR_EMPTY', pages };
    } catch (e) {
      return { lang, url, status: /^(HTTP_\d+|DISALLOWED|TOO_LARGE)$/.test(e.message) ? e.message : 'UNAVAILABLE' };
    }
  }
  const rows = await mapPool(sources, 3, fetchSource);
  const articles = new Map();
  for (const { lang, links } of rows) for (const u of links ?? []) articles.set(u, lang);
  for (const [, u] of sources) articles.delete(u);
  const feedsOut = [...rows.filter(r => !r.links?.length), ...await mapPool(Array.from(articles, ([u, l]) => [l, u]), 3, fetchSource)];

  const reached = feedsOut.filter(f => ['OK', 'STALE_OR_EMPTY', 'NO_ISSUE', 'NO_LINKS'].includes(f.status)).length;
  const count = list => list.reduce((n, f) => n + (f.pages?.length ?? 0), 0);
  const images = feedsOut.reduce((n, f) => n + (f.pages ?? []).filter(p => p.image).length, 0);
  console.log('Sources reached', reached, 'of', feedsOut.length, '· articles', count(feedsOut), '· lead images', images);
  for (const lang of langs) {
    const byLang = feedsOut.filter(f => f.lang === lang);
    const hosts = Object.groupBy(byLang, f => new URL(f.url).hostname);
    const details = Object.entries(hosts).map(([host, list]) => {
      const n = count(list);
      const issues = new Set(list.map(f => f.status).filter(s => s !== 'OK' && (!n || s !== 'STALE_OR_EMPTY')));
      return [host, n, ...issues].join(' ');
    });
    console.log(lang, count(byLang), '·', details.join(', '));
  }
  assert(reached > 0, 'All biweekly sources failed');
  return feedsOut;
}
