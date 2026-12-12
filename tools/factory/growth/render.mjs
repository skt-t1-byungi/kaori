import { chromium } from 'playwright-core';
import { MAX_CHAT_WIDTH_PX } from '../../../packages/contract/dist/index.js';
import { sha } from './state.mjs';

export async function render(sheet) {
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] });
  try {
    const page = await browser.newPage({ offline: true, viewport: { width: 720, height: sheet.length * 60 }, deviceScaleFactor: 1 });
    await page.setContent('<style>body{margin:0}div{display:grid;grid-template-columns:70px 245px 1fr;height:60px;align-items:center;text-align:center;white-space:pre;overflow:hidden}div:nth-child(odd){background:#f4f6f5}b{font:16px monospace}span{font:14px -apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Segoe UI",sans-serif}i{font:20px Arial,sans-serif}</style>');
    const sizes = await page.evaluate(rows => {
      // Compare the whole rendered string with a missing-codepoint substitution.
      // A standalone mark can render correctly yet fail next to punctuation.
      const canvas = document.createElement('canvas');
      canvas.width = 480;
      canvas.height = 48;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      const raster = value => {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.fillText(value, 2, 32);
        return canvas.toDataURL();
      };
      function missing(glyph, el) {
        ctx.font = getComputedStyle(el).font;
        const original = raster(glyph);
        const chars = Array.from(glyph);
        return chars.some((ch, i) => {
          if (ch.codePointAt(0) < 128 || /[\p{Mn}\p{Cf}]/u.test(ch)) return false;
          const copy = [...chars];
          copy[i] = '\u0378';
          if (original === raster(copy.join(''))) return true;
          // Halfwidth voiced marks can be shaped with the preceding glyph.
          return /[ﾞﾟ]/u.test(ch) && i > 0 && raster(chars[i - 1] + ch) === raster(chars[i - 1] + '\u0378');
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
    await browser.close();
  }
}

