// S1: 14-day biweekly meme feed scanner across five locales (robots-compliant, HTTPS-only, per-locale balanced).
import assert from 'node:assert/strict';
import { load } from 'cheerio/slim';
import { langs, mapPool, publicReader, safePublicHttpsUrl } from './io.mjs';

const WINDOW_DAYS = 14;
export const MAX_ARTICLES_PER_LOCALE = 24;
const plain = s => s.normalize('NFC').replace(/\s+/gu, ' ').replace(/[\u200b-\u200f\ufeff]/gu, '').trim();
const fresh = (date, now) => Number.isFinite(date) && date <= now && now - date <= WINDOW_DAYS * 86400000;

const zhHantMemeTitle = /迷因|梗圖|網路用語|流行語|熱梗|爆紅|玩梗|網路梗|模仿|熱潮|Threads|脆友|瘋傳|社群炸鍋|笑翻/u;
const luckyvickySkip = /재고\s*확인|박물관|개최\s*안내|구독자\s*이벤트|포토타임|할인|메뉴|예약\s*방법|가격|팝업\s*스토어/u;
const luckyvickyBoost = /밈|뜻|유행어|챌린지|말투|원본|신조어/u;

const newsletter = 'https://maily.so/trendaword';
const digest = 'https://luckyvicky.moamoang.co.kr/trends/';
const isDigestIndex = u => u === digest || /^https:\/\/luckyvicky\.moamoang\.co\.kr\/trends\/page\/\d+\/?$/.test(u);
const rssFeeds = new Map([
  ['https://gogumafarm.kr/feed/', { lang: 'ko', path: /^\/[^/]+\/?$/, category: /최신 밈과 트렌드|밈/u, maxChars: 1400, limit: 6 }],
  ['https://blog.hsad.co.kr/rss', { lang: 'ko', path: /^\/\d+$/, category: /밈/u, maxChars: 1800 }],
  ['https://creatrend.tistory.com/rss', { lang: 'ko', path: /^\/\d+$/, category: /밈/u, maxChars: 800 }],
  ['https://trendrundown.com/feed.xml', { lang: 'en', path: /^\/x\/(?:what-is|what-does|why-is|why-are|is)-[a-z0-9-]+$/, limit: 20 }],
  ['https://knowyourmeme.com/editorials.rss', { lang: 'en', path: /^\/editorials\/.+/, maxChars: 1800, limit: 6 }],
  ['https://knowyourmeme.com/newsfeed.rss', { lang: 'en', path: /^\/(?:memes|videos|editorials)\/.+/, maxChars: 700, limit: 10 }],
  ['https://knowyourmeme.com/memes.rss', { lang: 'en', path: /^\/memes\/.+/, maxChars: 700, limit: 10 }],
  ['https://slangverse.jp/feed/', { lang: 'ja', path: /^\/[a-z0-9-]+\/$/, category: /ミーム|言葉・フレーズ/u, limit: 10 }],
  ['https://www.gengbook.com/feed.php', { lang: 'zh-hans', path: /^\/post\/\d+\.html$/, maxChars: 500, limit: 12 }],
  ['https://www.cool-style.com.tw/wd2/archives/tag/threads/feed', { lang: 'zh-hant', path: /^\/wd2\/archives\/\d+/, follow: true, limit: 8 }],
  ['https://www.cool-style.com.tw/wd2/archives/tag/%E8%BF%B7%E5%9B%A0/feed', { lang: 'zh-hant', path: /^\/wd2\/archives\/\d+/, follow: true, limit: 8 }],
  ['https://news.gamme.com.tw/category/kuso/feed', { lang: 'zh-hant', path: /^\/\d+/, maxChars: 600, limit: 8 }],
  ['https://news.gamme.com.tw/feed', { lang: 'zh-hant', path: /^\/\d+/, title: zhHantMemeTitle, maxChars: 600, limit: 8 }],
  ['https://www.4gamers.com.tw/rss/latest-news', { lang: 'zh-hant', path: /^\/news\/detail\/\d+/, title: zhHantMemeTitle, maxChars: 600, limit: 6 }],
  ['https://www.gvm.com.tw/rss', { lang: 'zh-hant', path: /^\/article\/\d+/, title: zhHantMemeTitle, maxChars: 600, limit: 6 }],
]);
const listings = new Map([
  ['https://hellofellowkids.com/', { lang: 'en', path: /^\/memes\/[^/]+\.html$/, limit: 10 }],
  ['https://www.geng8.com/latest/', { lang: 'zh-hans', path: /^\/word\/[^/]+\.html$/, limit: 10 }],
  ['https://www.geng8.com/latest/?sort=new&page=2', { lang: 'zh-hans', path: /^\/word\/[^/]+\.html$/, limit: 10 }],
  ['https://zawatto.com/meme/', { lang: 'ja', path: /^\/meme\/(?!ichiran\/)[a-z0-9-]+\/$/, limit: 24 }],
  ['https://dailyview.tw/popular/topic/meme', { lang: 'zh-hant', path: /^\/popular\/detail\/\d+$/, limit: 10 }],
  ['https://dailyview.tw/popular', { lang: 'zh-hant', path: /^\/popular\/detail\/\d+$/, title: zhHantMemeTitle, limit: 10 }],
  ...['迷因', '網路用語', 'Threads'].map(tag => ['https://vocus.cc/tags/' + encodeURIComponent(tag), {
    lang: 'zh-hant', path: /^\/article\/[a-f0-9]{24}$/, title: zhHantMemeTitle, limit: 10,
  }]),
]);

export function sourcesFor(now) {
  const kst = new Date(now + 9 * 3600000);
  const month = kst.toISOString().slice(0, 7);
  const months = [month];
  if (kst.getUTCDate() <= WINDOW_DAYS) {
    const prev = new Date(Date.UTC(kst.getUTCFullYear(), kst.getUTCMonth() - 1, 15)).toISOString().slice(0, 7);
    months.push(prev);
  }
  return [
    ...months.map(m => ['ko', 'https://www.kmeme.co.kr/month/' + m]),
    ...[...rssFeeds].map(([url, f]) => [f.lang, url]),
    ...[newsletter, digest, digest + 'page/2/', digest + 'page/3/'].map(url => ['ko', url]),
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
    const href = rss ? node.find('link').text().trim() : node.attr('href');
    if (!href || !URL.canParse(href, url)) return;
    const link = new URL(href, url);
    if (link.origin !== new URL(url).origin || link.username || link.password) return;
    let date, text, image, priority = 0;
    if (rss) {
      if (!rss.path.test(link.pathname)) return;
      if (rss.category && !rss.category.test(node.find('category').text())) return;
      const title = plain(node.find('title').text());
      if (rss.title && !rss.title.test(title)) return;
      date = Date.parse(node.find('pubDate').text());
      if (!fresh(date, now)) return;
      const rawHtml = node.find('content\\:encoded').text().trim() || node.find('description').text();
      const html = load(rawHtml);
      image = leadImage(html, link.href);
      html('script,style,iframe,noscript').remove();
      const bodyText = plain(html.root().text());
      text = plain(title && !bodyText.startsWith(title) ? `${title} ${bodyText}` : (bodyText || title));
    } else if (url === newsletter) {
      if (!/^\/trendaword\/posts\/[a-z0-9]+$/.test(link.pathname)) return;
      text = plain(node.text());
      const match = text.match(/\b(20\d{2})\.(\d{2})\.(\d{2})\b/);
      if (!match) return;
      date = Date.parse(match.slice(1).join('-') + 'T00:00:00+09:00');
    } else {
      if (!/^\/trends\/[a-z0-9-]+\/$/.test(link.pathname) || link.pathname === '/trends/slang/') return;
      const dates = new Set(node.find('time[datetime]').map((_, e) => $(e).attr('datetime')).get());
      if (dates.size !== 1) return;
      date = Date.parse([...dates][0]);
      node.find('time').remove();
      text = plain(node.text());
      if (luckyvickySkip.test(text)) return;
      priority = luckyvickyBoost.test(text) ? 1 : 0;
    }
    if (fresh(date, now) && text) {
      const origin = link.origin + link.pathname;
      items.set(origin, {
        url: origin, date, text: text.slice(0, rss?.maxChars ?? 400),
        ...image && { image }, ...priority && { priority },
      });
    }
  });
  const pages = [...items.values()].sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0) || b.date - a.date);
  return pages.slice(0, rss?.limit ?? 24).map(({ priority: _, ...p }) => p);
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

export function extracts(url, body, now, hintDate) {
  if (rssFeeds.has(url) || url === newsletter || isDigestIndex(url)) return datedIndex(url, body, now);
  const $ = load(body);
  const { hostname, pathname } = new URL(url);
  const image = leadImage($, url);

  // kmeme monthly overview -> individual dated /meme/... cards (each gets its own date & S3 OG image).
  if (hostname === 'www.kmeme.co.kr') {
    const titleMatch = $('title').text().match(/(\d{4})\s*년\s*(\d{1,2})\s*월/);
    const urlMatch = pathname.match(/^\/month\/(\d{4})-(\d{2})\/?$/);
    const year = Number(titleMatch?.[1] ?? urlMatch?.[1] ?? new Date(now + 9 * 3600000).getUTCFullYear());
    const pageMonth = Number(titleMatch?.[2] ?? urlMatch?.[2] ?? 0);
    const titles = new Map();
    const cards = new Map();
    let sawDatedCard = false;
    $('a[href^="/meme/"]').each((_, el) => {
      const href = $(el).attr('href');
      if (!href || !URL.canParse(href, url)) return;
      const target = new URL(href, url);
      const origin = target.origin + target.pathname;
      const raw = plain($(el).text());
      const dm = raw.match(/(\d{1,2})\s*월\s*(\d{1,2})\s*일\s*등록/);
      if (!dm) {
        if (raw && !titles.has(origin)) titles.set(origin, raw);
        return;
      }
      sawDatedCard = true;
      const cardYear = pageMonth && Number(dm[1]) > pageMonth ? year - 1 : year;
      const date = Date.parse(`${cardYear}-${dm[1].padStart(2, '0')}-${dm[2].padStart(2, '0')}T00:00:00+09:00`);
      const bodyText = plain(raw.replace(/(?:한창|뜨는 중|잠잠해짐)?\s*\d{1,2}\s*월\s*\d{1,2}\s*일\s*등록.*$/u, ''));
      if (fresh(date, now) && !cards.has(origin)) cards.set(origin, { url: origin, date, bodyText });
    });
    if (sawDatedCard) {
      return [...cards.values()].flatMap(({ url: origin, date, bodyText }) => {
        const title = titles.get(origin);
        const text = plain(title && bodyText && !bodyText.startsWith(title) ? `${title} ${bodyText}` : (bodyText || title || '')).slice(0, 400);
        return text ? [{ url: origin, date, text }] : [];
      }).sort((a, b) => b.date - a.date);
    }
    // Fallback if page layout changes: use JSON-LD dateModified when available.
    const modified = body.match(/"dateModified"\s*:\s*"([^"]+)"/)?.[1];
    const date = modified ? Date.parse(modified) : (titleMatch ? Date.parse(titleMatch[1] + '-' + titleMatch[2].padStart(2, '0') + '-01') : NaN);
    $('script,style,svg,noscript,nav,footer,form').remove();
    const text = plain(($('article').first().text() || $('main').first().text())).slice(0, 4000);
    return fresh(date, now) && text ? [{ url, date, period: 'month', text }] : [];
  }

  // Detail pages fetched from dated index/RSS feeds (maily.so, luckyvicky, cool-style).
  if (['maily.so', 'luckyvicky.moamoang.co.kr', 'www.cool-style.com.tw'].includes(hostname)) {
    const date = Number.isFinite(hintDate) ? hintDate : articleDate($, url);
    if (!fresh(date, now)) return [];
    $('aside,script,style,iframe,noscript,nav,footer,form').remove();
    const rootEl = $('article').length ? $('article').first() : ($('main').length ? $('main').first() : $('body'));
    const maxLen = hostname === 'maily.so' ? 800 : 650;
    const text = plain(rootEl.text()).slice(0, maxLen);
    return text ? [{ url, date, text, ...image && { image } }] : [];
  }

  if (['zawatto.com', 'vocus.cc', 'dailyview.tw'].includes(hostname)) {
    const date = articleDate($, url);
    if (!fresh(date, now)) return [];
    $('aside,script,style,iframe,noscript,nav,footer,form').remove();
    const article = $('article').first();
    const summary = hostname === 'zawatto.com' && $('meta[name="description"]').attr('content');
    const text = plain(summary || article.find('h2,p').map((_, el) => $(el).text()).get().join(' '));
    const roundup = hostname === 'vocus.cc' && article.find('h2').length > 1;
    return text ? [{ url, date, text: text.slice(0, roundup ? 2000 : 500), ...image && { image } }] : [];
  }
  const published = $('meta[property="article:published_time"]').attr('content') ??
    body.match(/"datePublished"\s*:\s*"([^"]+)"/)?.[1];
  $('script,style,svg,noscript,nav,footer,form').remove();
  if (hostname === 'www.geng8.com' && pathname.startsWith('/word/')) {
    const description = $('meta[name="description"]').attr('content');
    const date = Date.parse(published);
    return fresh(date, now) && description ? [{ url, date, text: plain(description).slice(0, 600), ...image && { image } }] : [];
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
  const text = plain(content.text()).slice(0, 1800);
  return fresh(date, now) && text ? [{ url, date, text, ...image && { image } }] : [];
}

// Balance articles per locale via round-robin across hosts (newest-first per host, URL-deduped) up to maxPerLocale.
export function balanceByLocale(feedsOut, maxPerLocale = MAX_ARTICLES_PER_LOCALE) {
  const allowed = new Set();
  for (const lang of langs) {
    const byHost = new Map();
    const seen = new Set();
    for (const f of feedsOut) {
      if (f.lang !== lang) continue;
      for (const p of f.pages ?? []) {
        if (seen.has(p.url)) continue;
        seen.add(p.url);
        const host = new URL(p.url).hostname;
        if (!byHost.has(host)) byHost.set(host, []);
        byHost.get(host).push(p);
      }
    }
    const buckets = [...byHost.values()].map(list => list.sort((a, b) => b.date - a.date));
    let picked = 0;
    for (let depth = 0, added = true; picked < maxPerLocale && added; depth++) {
      added = false;
      for (const bucket of buckets) {
        const page = bucket[depth];
        if (!page) continue;
        allowed.add(lang + '\0' + page.url);
        picked++;
        added = true;
        if (picked >= maxPerLocale) break;
      }
    }
  }
  const emitted = new Set();
  return feedsOut.map(f => {
    if (!f.pages?.length) return f;
    const pages = f.pages.filter(p => {
      const key = f.lang + '\0' + p.url;
      return allowed.has(key) && !emitted.has(key) && (emitted.add(key), true);
    });
    return { ...f, pages };
  });
}

export async function collectArticles(now, remaining) {
  const sources = sourcesFor(now);
  const read = publicReader(remaining, sources.map(([, url]) => new URL(url).origin));
  async function fetchSource([lang, start, hintDate]) {
    let url = start;
    try {
      let body = await read(url);
      const listing = listings.get(url);
      if (listing) {
        const rows = parseLinks(body, url, listing.path).filter(r => !listing.title || listing.title.test(r.title));
        const links = rows.map(r => ({ url: r.origin })).slice(0, listing.limit ?? 10);
        return { lang, url, status: links.length ? 'OK' : 'NO_LINKS', links };
      }
      if (url === newsletter || isDigestIndex(url) || rssFeeds.get(url)?.follow) {
        const rows = datedIndex(url, body, now);
        const cap = isDigestIndex(url) ? 8 : (rssFeeds.get(url)?.limit ?? 10);
        const links = rows.slice(0, cap).map(r => ({ url: r.url, date: r.date }));
        return { lang, url, status: links.length ? 'OK' : 'STALE_OR_EMPTY', links };
      }
      if (url.endsWith('/weekly')) {
        const href = load(body)('a[href^="/weekly/"]').first().attr('href');
        if (!/^\/weekly\/\d{4}-\d{2}-\d{2}$/.test(href)) return { lang, url, status: 'NO_ISSUE' };
        url = new URL(href, url).href;
        body = await read(url);
      }
      const pages = extracts(url, body, now, hintDate);
      return { lang, url, status: pages.length ? 'OK' : 'STALE_OR_EMPTY', pages };
    } catch (e) {
      return { lang, url, status: /^(HTTP_\d+|DISALLOWED|TOO_LARGE)$/.test(e.message) ? e.message : 'UNAVAILABLE' };
    }
  }
  const rows = await mapPool(sources, 3, fetchSource);
  const articles = new Map();
  for (const { lang, links } of rows) {
    for (const item of links ?? []) {
      if (!articles.has(item.url)) articles.set(item.url, [lang, item.url, item.date]);
    }
  }
  for (const [, u] of sources) articles.delete(u);
  const rawFeeds = [...rows.filter(r => !r.links?.length), ...await mapPool([...articles.values()], 3, fetchSource)];
  const feedsOut = balanceByLocale(rawFeeds);

  const reached = feedsOut.filter(f => ['OK', 'STALE_OR_EMPTY', 'NO_ISSUE', 'NO_LINKS'].includes(f.status)).length;
  const count = list => list.reduce((n, f) => n + (f.pages?.length ?? 0), 0);
  const images = feedsOut.reduce((n, f) => n + (f.pages ?? []).filter(p => p.image).length, 0);
  console.log('Sources reached', reached, 'of', feedsOut.length, '· articles', count(feedsOut), '(raw ' + count(rawFeeds) + ') · lead images', images);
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
