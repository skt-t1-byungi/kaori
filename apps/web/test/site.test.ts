import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'astro';
import { expect, it, vi } from 'vitest';
import { COPY, SEARCH } from '../src/i18n.js';

it('uses real faces, categories and tags from the bundled catalog in every demo', async () => {
  const path = join(process.cwd(), '../../data/published/catalog.json');
  const rows: { text: string; category: string; tags: Record<string, string[]> }[] =
    JSON.parse(await readFile(path, 'utf8'));
  const catalog = new Map(rows.map(row => [row.text, row]));
  for (const [lang, { demo: { cli, api, ray } }] of Object.entries(COPY)) {
    expect(catalog.has(cli.one)).toBe(true);
    expect(catalog.has(api.next.text)).toBe(true);
    for (const hit of [...cli.rows, api.top, ...ray.rows]) {
      const row = catalog.get(hit.text);
      expect(row?.category, hit.text).toBe(hit.category);
      expect(hit.tags).toEqual(row!.tags[lang]!.slice(0, cli.rows.includes(hit) ? 3 : 4));
    }
  }
});

it('publishes each translation as a complete, discoverable document at the configured origin', async () => {
  const origin = 'https://kaori.example';
  const paths = { ko: '/', en: '/en/', ja: '/ja/', 'zh-hans': '/zh-hans/', 'zh-hant': '/zh-hant/' };
  const outDir = await mkdtemp(join(tmpdir(), 'kaori-site-'));
  const read = (file: string) => readFile(join(outDir, file), 'utf8');
  vi.stubEnv('KAORI_SITE_URL', origin);
  vi.stubEnv('KAORI_NPM_LIVE', '');
  vi.stubEnv('KAORI_RAYCAST_URL', '');
  try {
    await build({ outDir, logLevel: 'silent' });
    expect(await read('robots.txt')).toContain(`Sitemap: ${origin}/sitemap-index.xml`);
    expect(await read('robots.txt')).toContain('Disallow: /v1/');
    expect(await read('favicon.svg')).toContain('<svg');
    expect(await read('sitemap-index.xml')).toContain(`<loc>${origin}/sitemap-0.xml</loc>`);
    expect(await read('notice.txt')).toBe(await readFile(join(process.cwd(), '../../NOTICE'), 'utf8'));
    const sitemap = await read('sitemap-0.xml');
    for (const [lang, path] of Object.entries(paths)) {
      const html = await read(path + 'index.html');
      const copy = COPY[lang as keyof typeof COPY];
      const url = origin + path;
      expect(html).toContain(copy.privacy);
      expect(html).toContain('href="/notice.txt"');
      expect(sitemap).toContain(`<loc>${url}</loc>`);
      expect(html).toContain(`<html lang="${lang}">`);
      expect(html).toContain(`<title>${copy.title}</title>`);
      expect(html).toContain(`name="description" content="${copy.description}"`);
      expect(html).toContain(`rel="canonical" href="${url}"`);
      expect(html).toContain(`property="og:url" content="${url}"`);
      expect(html).toContain(`property="og:title" content="${copy.title}"`);
      expect(html).toContain(`>${copy.headline}</h1>`);
      expect(html).toContain(`rel="alternate" hreflang="x-default" href="${origin}/en/"`);
      expect(html).toContain('rel="icon" type="image/svg+xml" href="/favicon.svg"');
      expect(html).toContain(`property="og:image" content="${origin}/og/${lang}.png"`);
      expect(html).toContain('name="twitter:card" content="summary_large_image"');
      expect((await readFile(join(outDir, `og/${lang}.png`))).subarray(16, 24)).toEqual(Buffer.from([0, 0, 4, 176, 0, 0, 2, 118]));
      const ld = JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/)![1]!);
      expect(ld).toMatchObject({ '@type': 'WebSite', name: 'kaori', url: `${origin}/` });
      expect(html).toContain(`>${copy.anyTitle}</h2>`);
      expect(html).toContain(copy.channels.api.line);
      const request = `/v1/search?q=${copy.apiQuery}&amp;limit=2&amp;display=localized&amp;lang=${lang}`;
      expect(html).toContain(`<span>${request}</span>`);
      expect(html).toContain(`data-path="${request}"`);
      expect(html).toContain('github.com/skt-t1-byungi/kaori#cli');
      expect(html).toContain('github.com/skt-t1-byungi/kaori#raycast');
      expect(html.match(/class="badge-soon"/g)).toHaveLength(2);
      expect(html).not.toContain('class="store-link"');
      expect(html).not.toContain('id="copy-install"');
      for (const [code, target] of Object.entries(paths)) {
        expect(html).toContain(`rel="alternate" hreflang="${code}" href="${origin}${target}"`);
        expect(html).toContain(`<a href="${target}" lang="${code}"`);
      }
    }
    vi.stubEnv('KAORI_NPM_LIVE', '1');
    await build({ outDir, logLevel: 'silent' });
    for (const path of Object.values(paths)) {
      const html = await read(path + 'index.html');
      expect(html).toContain('data-command="npm i -g @byungi/kaori"');
      expect(html).toContain('github.com/skt-t1-byungi/kaori#raycast');
      expect(html.match(/class="badge-soon"/g)).toHaveLength(1);
      expect(html).not.toContain('href="https://www.raycast.com/');
    }
    const store = 'https://www.raycast.com/test-author/kaori';
    vi.stubEnv('KAORI_RAYCAST_URL', store);
    await build({ outDir, logLevel: 'silent' });
    for (const [lang, path] of Object.entries(paths)) {
      const html = await read(path + 'index.html');
      const locale = lang as keyof typeof COPY;
      expect(html).toContain('data-command="npm i -g @byungi/kaori"');
      expect(html).toContain(`href="${store}"`);
      const link = html.match(/<a class="store-link"[^>]*>(.*?)<\/a>/)?.[0];
      expect(link).toContain(`href="${store}"`);
      expect(link).toContain(`>${COPY[locale].channels.ray.action}`);
      for (const id of ['copy-install', 'copy-command']) {
        const button = html.match(new RegExp(`<button id="${id}".*?</button>`))?.[0];
        expect(button).toContain(`<span>${SEARCH[locale].copyLabel}</span>`);
      }
      expect(html).not.toContain('github.com/skt-t1-byungi/kaori#raycast');
      expect(html).not.toContain('badge-live');
      expect(html).not.toContain('badge-soon');
    }
  } finally {
    vi.unstubAllEnvs();
    await rm(outDir, { recursive: true, force: true });
  }
}, 30_000);
