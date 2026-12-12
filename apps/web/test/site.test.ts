import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'astro';
import { expect, it, vi } from 'vitest';
import { COPY } from '../src/i18n.js';

it('publishes each translation as a complete, discoverable document at the configured origin', async () => {
  const origin = 'https://kaori.example';
  const paths = { ko: '/', en: '/en/', ja: '/ja/', 'zh-hans': '/zh-hans/', 'zh-hant': '/zh-hant/' };
  const outDir = await mkdtemp(join(tmpdir(), 'kaori-site-'));
  const read = (file: string) => readFile(join(outDir, file), 'utf8');
  vi.stubEnv('KAORI_SITE_URL', origin);
  try {
    await build({ outDir, logLevel: 'silent' });
    expect(await read('robots.txt')).toContain(`Sitemap: ${origin}/sitemap-index.xml`);
    expect(await read('sitemap-index.xml')).toContain(`<loc>${origin}/sitemap-0.xml</loc>`);
    const sitemap = await read('sitemap-0.xml');
    for (const [lang, path] of Object.entries(paths)) {
      const html = await read(path + 'index.html');
      const copy = COPY[lang as keyof typeof COPY];
      const url = origin + path;
      expect(sitemap).toContain(`<loc>${url}</loc>`);
      expect(html).toContain(`<html lang="${lang}">`);
      expect(html).toContain(`<title>${copy.title}</title>`);
      expect(html).toContain(`name="description" content="${copy.description}"`);
      expect(html).toContain(`rel="canonical" href="${url}"`);
      expect(html).toContain(`property="og:url" content="${url}"`);
      expect(html).toContain(`property="og:title" content="${copy.title}"`);
      expect(html).toContain(`>${copy.headline}</h1>`);
      expect(html).toContain(`>${copy.anyTitle}</h2>`);
      expect(html).toContain(copy.channels.api.line);
      for (const [code, target] of Object.entries(paths)) {
        expect(html).toContain(`rel="alternate" hreflang="${code}" href="${origin}${target}"`);
        expect(html).toContain(`<a href="${target}" lang="${code}"`);
      }
    }
  } finally {
    vi.unstubAllEnvs();
    await rm(outDir, { recursive: true, force: true });
  }
}, 30_000);
