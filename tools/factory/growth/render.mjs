import { chromium } from 'playwright-core';
import { MAX_CHAT_WIDTH_PX } from '../../../packages/contract/dist/index.js';
import { sha } from './state.mjs';

async function renderWith(browser, sheet) {
  const page = await browser.newPage({ offline: true, viewport: { width: 720, height: Math.max(60, sheet.length * 60) }, deviceScaleFactor: 1 });
  try {
    await page.setContent('<style>body{margin:0}div{display:grid;grid-template-columns:70px 245px 1fr;height:60px;align-items:center;text-align:center;white-space:pre;overflow:hidden}div:nth-child(odd){background:#f4f6f5}b{font:16px monospace}span{font:14px -apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Segoe UI",sans-serif}i{font:20px Arial,sans-serif}</style>');
    const sizes = await page.evaluate(rows => {
      // Compare the whole rendered string with a missing-codepoint substitution
      // using raw RGBA pixel buffers instead of repeated PNG data-URL encoding.
      const canvas = document.createElement('canvas');
      canvas.width = 480;
      canvas.height = 48;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      const raster = value => {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.fillText(value, 2, 32);
        return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      };
      const same = (a, b) => {
        for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
        return true;
      };
      function missing(glyph, el) {
        ctx.font = getComputedStyle(el).font;
        const original = raster(glyph);
        const chars = Array.from(glyph);
        return chars.some((ch, i) => {
          if (ch.codePointAt(0) < 128 || /[\p{Mn}\p{Cf}]/u.test(ch)) return false;
          const copy = [...chars];
          copy[i] = '\u0378';
          if (same(original, raster(copy.join('')))) return true;
          // Halfwidth voiced marks can be shaped with the preceding glyph.
          return /[ﾞﾟ]/u.test(ch) && i > 0 && same(raster(chars[i - 1] + ch), raster(chars[i - 1] + '\u0378'));
        });
      }
      return rows.map(({ id, glyph }) => {
        const row = document.createElement('div');
        document.body.append(row);
        return ['b', 'span', 'i'].map(tag => {
          const el = document.createElement(tag);
          el.textContent = tag === 'b' ? id : glyph;
          el.style.justifySelf = 'center';
          row.append(el);
          const width = Math.ceil(el.getBoundingClientRect().width);
          return { width, missing: tag !== 'b' && width < 450 && missing(glyph, el) };
        }).slice(1);
      });
    }, sheet.map(({ id, glyph }) => ({ id, glyph })));
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('DOM.enable');
    await cdp.send('CSS.enable');
    const { root } = await cdp.send('DOM.getDocument');
    const { nodeIds } = await cdp.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector: 'span, i' });
    const fonts = await Promise.all(nodeIds.map(async nodeId =>
      (await cdp.send('CSS.getPlatformFontsForNode', { nodeId })).fonts.map(f => f.familyName)));
    const measured = sheet.map((row, i) => {
      const used = [...new Set([...fonts[i * 2], ...fonts[i * 2 + 1]])];
      const [px, large] = sizes[i].map(x => x.width);
      const missingGlyph = sizes[i].some(x => x.missing);
      const ok = !missingGlyph && px > 0 && px <= MAX_CHAT_WIDTH_PX && large > 0 && large <= 395 &&
        used.length > 0 && !used.some(f => /last\s?resort|notdef/i.test(f));
      return { ...row, px, large, fonts: used, missingGlyph, ok };
    });
    const png = await page.screenshot();
    return { measured, png, browser: browser.version(), digest: sha(png) };
  } finally {
    await page.close();
  }
}

async function composeImagesWith(browser, frames) {
  if (!frames.length) return undefined;
  const page = await browser.newPage({ offline: true, viewport: { width: 640, height: 240 * Math.ceil(frames.length / 2) }, deviceScaleFactor: 1 });
  try {
    await page.setContent('<style>body{margin:0;display:grid;grid-template-columns:320px 320px}section{text-align:center;font:bold 16px/24px monospace;background:#eee}img{display:block;width:320px;height:216px;object-fit:contain}</style>');
    await page.evaluate(async rows => {
      for (const { label, src } of rows) {
        const tile = document.createElement('section');
        tile.textContent = label;
        const img = new Image();
        img.src = src;
        try { await img.decode(); } catch { img.removeAttribute('src'); }
        tile.append(img);
        document.body.append(tile);
      }
    }, frames.map(({ label, type, bytes }) => ({ label, src: 'data:' + type + ';base64,' + bytes.toString('base64') })));
    return await page.screenshot();
  } finally {
    await page.close();
  }
}

// Reuse a single headless Chrome instance across multiple sheets and thumbnail compositions.
export async function withBrowser(fn) {
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] });
  try {
    return await fn({
      draw: sheet => renderWith(browser, sheet),
      composeImages: frames => composeImagesWith(browser, frames),
    });
  } finally {
    await browser.close();
  }
}

export function render(sheet) {
  return withBrowser(({ draw }) => draw(sheet));
}

