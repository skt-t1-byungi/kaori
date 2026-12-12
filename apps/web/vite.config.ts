import { defineConfig, loadEnv } from 'vite';
import { homepage } from '../../package.json';
import { COPY } from './src/i18n.js';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '../..', 'KAORI_');
  const site = new URL(env.KAORI_SITE_URL || homepage);
  if (!['http:', 'https:'].includes(site.protocol) || site.pathname !== '/' || site.search || site.hash || site.username || site.password) {
    throw new Error('KAORI_SITE_URL must be an HTTP(S) origin, e.g. https://kaori.example.org');
  }

  // Vite replaces %KEY% in index.html before serving or building it.
  const { title, description, headline, sub, anyTitle, anySub } = COPY.ko;
  const page = { site: site.origin, title, description, headline, sub, anyTitle, anySub };
  return {
    define: Object.fromEntries(Object.entries(page).map(([key, value]) => [
      `import.meta.env.${key}`,
      JSON.stringify(value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;')),
    ])),
    server: {
      proxy: {
        '/v1': { target: env.KAORI_API_URL || 'http://127.0.0.1:8787', changeOrigin: true },
      },
    },
    build: { target: 'es2022' },
  };
});
