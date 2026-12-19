import assert from 'node:assert/strict';
import { blindSheet, judge, resolveIdeas } from './editor.mjs';
import { hash, initial, langs } from './state.mjs';
import { render } from './render.mjs';
import { validGlyph } from './sources.mjs';
import { decode } from './local.mjs';
import { isValidDisplayCaption, toDisplayCaption } from '../display-captions.mjs';
import { splitCaption } from '../../../packages/contract/dist/index.js';
import { languageRisk } from './selection.mjs';

const format =
  'Assess each numbered row at left chat size first, then use the larger image. Preserve expressive faces, eye and intensity variations, unambiguous gestures and props such as 旦. Reject words or phrases even on a face (words), missing-character boxes or hard-to-parse clutter (unclear), and filler (weak). Give only visible action and emotion, never lore. Return a compact JSON array, one array per ID. For rejected use [id,"words" or "weak" or "unclear"]. For accepted use [id,"ok",short Korean description,short English description,category,[ko1,ko2],[en1,en2],[ja1,ja2],[zhHans1,zhHans2],[zhHant1,zhHant2]]. Use two distinct natural local search terms per locale, one specific to this expression and one everyday phrase. Categories: surprised begging grateful happy blank work ironic tired shy frustrated love sad angry playful resolute conflicted.';

const formatMultilingual =
  'Assess each numbered row at left chat size first, then use the larger image. Preserve expressive faces, eye and intensity variations, unambiguous gestures and props such as 旦. Reject words or phrases even on a face (words), missing-character boxes or hard-to-parse clutter (unclear), and filler (weak). Give only visible action and emotion, never lore. Write each language description directly from what you see in the image (do not translate through another language). For ja use 9–22 natural Japanese characters with kana and no Latin letters, emoji, quotes or final punctuation; for zhHans use 7–18 Simplified Chinese characters with no Latin letters, emoji, quotes or final punctuation. Use two distinct natural local search terms per locale: the first a specific phrase describing this exact gesture or prop, the second an everyday search phrase. Return a compact JSON array, one array per ID. Example accepted row: ["B01","ok","눈을 크게 뜨고 놀람","Wide-eyed shock","目を丸くしてびっくり","吃惊地瞪圆眼睛","surprised",["눈 크게 뜨고 놀람","깜짝 놀람"],["wide eyed shock","shocked"],["目を丸くして驚く","びっくり"],["瞪圆眼睛吃惊","吓一跳"],["瞪圓眼睛吃驚","嚇一跳"]]. Example rejected row: ["B02","words"]. Categories: surprised begging grateful happy blank work ironic tired shy frustrated love sad angry playful resolute conflicted.';

export function expandRows(rows, multilingual = false) {
  return rows.map(entry => {
    const [id, status] = entry;
    if (status !== 'ok') return { id, status, seen: entry[2] ?? '' };
    let ko, en, jaCap, zhCap, category, tags;
    if (multilingual) {
      [, , ko, en, jaCap, zhCap, category, ...tags] = entry;
      assert(typeof jaCap === 'string' && typeof zhCap === 'string', 'Missing localized display captions');
    } else {
      [, , ko, en, category, ...tags] = entry;
      if (Array.isArray(category) && tags.length === 4) {
        tags.unshift(category);
        category = en;
        ({ ko, en } = splitCaption(ko));
      }
      if (tags.length === 6 && typeof tags[0] === 'string') tags.shift();
    }
    assert(ko && en && tags.length === langs.length, 'Incomplete label');
    const displayCaption = multilingual ? toDisplayCaption(jaCap.trim(), zhCap.trim()) : undefined;
    return {
      id,
      status,
      seen: ko,
      category,
      caption: ko.replace(/\.$/, '') + '. ' + en.replace(/\.$/, '') + '.',
      tags: Object.fromEntries(langs.map((lang, i) => [lang, tags[i]])),
      ...displayCaption && { displayCaption },
    };
  });
}

export async function label(drafts, catalog, ask, draw = render, { controls = Object.keys(initial.controls), multilingual = false } = {}) {
  const salt = hash(drafts.map((d) => d.glyph));
  for (let attempt = 0; attempt < 2; attempt++) {
    const sheet = blindSheet(drafts, hash([salt, attempt]), controls);
    const { measured, png, digest } = await draw(sheet);
    const reply = await ask(multilingual ? formatMultilingual : format, png);
    try {
      const rows = expandRows(decode(reply), multilingual);
      const result = judge(measured, rows, catalog, false, controls);
      if (multilingual) {
        const valid = [];
        for (const c of result.candidates) {
          if (c.displayCaption && isValidDisplayCaption(c.displayCaption)) valid.push(c);
          else {
            console.warn('Display caption rejected:', c.item.text, JSON.stringify(c.displayCaption));
            result.held.push({ key: c.key, text: c.item.text, id: c.blind, reason: 'display-caption' });
          }
        }
        result.candidates = valid;
      }
      return { ...result, ms: reply.ms, digest, rows, measured, png };
    } catch (error) {
      if (attempt) {
        console.warn('Label sheet failed:', error?.message);
        const canaryFailed = error?.message === 'Blind control failed';
        return {
          candidates: [],
          held: drafts.map((x) => ({ text: x.glyph, reason: canaryFailed ? 'canary-failed' : 'invalid-label' })),
          digest,
          png,
          error: canaryFailed ? 'BlindControlFailed' : error.name,
          ...canaryFailed && { canaryFailed: true },
        };
      }
    }
  }
}

export function originals(sources) {
  return sources
    .filter((x) => !languageRisk(x.glyph))
    .map(({ glyph, refs }, i) => ({ key: 'D' + (i + 1), kind: 'pick', glyph, refs }));
}

export async function invent(sources, theme, ask) {
  const input = sources.map((x, i) => ({ ...x, id: 'S' + (i + 1) }));
  const prompt =
    'Create up to 10 original instantly legible kaomoji reactions about ' +
    theme +
    '. Use these as inspiration, invent distinctive poses and fresh uses of emoji or props. Preserve natural expressions. No words in any language, clutter or suffix swaps. Return just JSON array of objects {"kind":"mix","refs":["S1"],"glyph":"..."} or {"kind":"new","refs":[],"glyph":"..."}. No direct copies.\n';
  const reply = await ask(prompt + JSON.stringify(input.map((x) => [x.id, x.glyph])));
  try {
    const ideas = resolveIdeas(decode(reply), input);
    return ideas.filter((x) => x.kind !== 'pick' && validGlyph(x.glyph) && !languageRisk(x.glyph));
  } catch {
    return [];
  }
}

const themes = [
  'cozy breaks and sharing a warm drink',
  'rushing toward a friend, arriving late',
  'quiet encouragement or a tiny victory',
  'watching drama unfold from the sidelines',
  'waiting for an answer and nervous anticipation',
  'gentle consolation after a bad day',
  'sending a small gift or a snack',
  'awkward silence or backing away',
  'playful disbelief and facepalm',
  'batteries running low and taking a nap',
  'celebrating together, cheering each other on',
  'curiosity and sneaking a peek',
];

export async function editPage(page, group, sources, catalog, ask) {
  const creative = group % 5 === 4;
  const drafts = creative
    ? await invent(sources, themes[(page + Math.floor(group / 5) * 5) % themes.length], ask)
    : originals(sources);
  if (!drafts.length) return { candidates: [], held: [] };
  return label(drafts, catalog, ask);
}
