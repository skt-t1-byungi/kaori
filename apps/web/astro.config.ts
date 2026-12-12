import sitemap from '@astrojs/sitemap';
import { defineConfig } from 'astro/config';
import { loadEnv } from 'vite';
import { homepage } from '../../package.json';

const env = loadEnv(process.env.NODE_ENV ?? 'production', '../..', 'KAORI_');
const site = new URL(env.KAORI_SITE_URL || homepage);
if (!['http:', 'https:'].includes(site.protocol) || site.pathname !== '/' || site.search || site.hash || site.username || site.password) {
  throw new Error('KAORI_SITE_URL must be an HTTP(S) origin, e.g. https://kaori.example.org');
}

export default defineConfig({
  site: site.origin,
  integrations: [sitemap()],
  server: { port: 5173 },
  vite: {
    server: {
      proxy: {
        '/v1': { target: env.KAORI_API_URL || 'http://127.0.0.1:8787', changeOrigin: true },
      },
    },
    build: { target: 'es2022' },
  },
});
