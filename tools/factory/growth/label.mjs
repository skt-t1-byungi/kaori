import assert from 'node:assert/strict';
import { blindSheet, judge, resolveIdeas } from './editor.mjs';
import { hash, langs } from './state.mjs';
import { render } from './render.mjs';
import { validGlyph } from './sources.mjs';
import { decode } from './local.mjs';
import { splitCaption } from '../../../packages/contract/dist/index.js';
import { languageRisk } from './selection.mjs';

const format =
  'Assess each numbered row at left chat size first, then use the larger image. Preserve expressive faces, eye and intensity variations, unambiguous gestures and props such as 旦. Reject words or phrases even on a face (words), missing-character boxes or hard-to-parse clutter (unclear), and filler (weak). Give only visible action and emotion, never lore. Return a compact JSON array, one array per ID. For rejected use [id,"words" or "weak" or "unclear"]. For accepted use [id,"ok",short Korean description,short English description,category,[ko1,ko2],[en1,en2],[ja1,ja2],[zhHans1,zhHans2],[zhHant1,zhHant2]]. Use two distinct natural local search terms per locale, one specific to this expression and one everyday phrase. Categories: surprised begging grateful happy blank work ironic tired shy frustrated love sad angry playful resolute conflicted.';

export function expandRows(rows) {
  return rows.map(([id, status, ko, en, category, ...tags]) => {
    if (status !== 'ok') return { id, status, seen: ko ?? '' };
    if (Array.isArray(category) && tags.length === 4) {
      tags.unshift(category);
      category = en;
      ({ ko, en } = splitCaption(ko));
    }
    if (tags.length === 6 && typeof tags[0] === 'string') tags.shift();
    assert(ko && en && tags.length === langs.length, 'Incomplete label');
    return {
      id,
      status,
      seen: ko,
      category,
      caption: ko.replace(/\.$/, '') + '. ' + en.replace(/\.$/, '') + '.',
      tags: Object.fromEntries(langs.map((lang, i) => [lang, tags[i]])),
    };
  });
}

export async function label(drafts, catalog, ask, draw = render) {
  const salt = hash(drafts.map((d) => d.glyph));
  for (let attempt = 0; attempt < 2; attempt++) {
    const sheet = blindSheet(drafts, hash([salt, attempt]));
    const { measured, png, digest } = await draw(sheet);
    const reply = await ask(format, png);
    try {
      const rows = expandRows(decode(reply));
      const result = judge(measured, rows, catalog);
      return { ...result, ms: reply.ms, digest, rows, measured, png };
    } catch (error) {
      if (attempt)
        return {
          candidates: [],
          held: drafts.map((x) => ({ text: x.glyph, reason: 'invalid-label' })),
          digest,
          png,
          error: error.name,
        };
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
