import assert from 'node:assert/strict';
import { hash } from './state.mjs';
import { decode } from './local.mjs';

// Neighbour similar originals, never discard a variant based on this key.
// Shuffle families rather than traversing the much larger source first.
export function arrange(entries) {
  const family = (x) =>
    x.glyph
      .normalize('NFKC')
      .replace(/[\s\p{Extended_Pictographic}︎️☆★✧♪!〜~*]/gu, '')
      .replace(/(.)\1+/gu, '$1');
  return entries
    .map((x) => ({ x, key: hash(family(x) || x.key) }))
    .sort((a, b) => a.key.localeCompare(b.key))
    .map((r) => r.x);
}

export function chosen(ids, sources) {
  assert(Array.isArray(ids) && new Set(ids).size === ids.length, 'Duplicate or missing source numbers');
  return ids.map((id) => {
    assert(Number.isInteger(id) && id >= 1 && id <= sources.length, 'Invalid source number');
    return sources[id - 1];
  });
}

export async function screen(sources, ask) {
  const prompt =
    'Choose expressive, immediately legible kaomoji for everyday multilingual chat from the numbered data. Keep charming originals, useful nuances including subtle eye and intensity differences, plain faces, rare gestures, animals and creative props. No preference for emoji. Exclude garbled clutter, dependent words or phrases, meaningless filler and redundant decorations. A teacup or a character used pictorially is fine. Evaluate EVERY number. No quota or ranking. Return only a JSON array of selected integer numbers, [] if none.\n';
  const data = sources.map((x, i) => [i + 1, x.glyph]);
  const response = await ask(prompt + JSON.stringify(data));
  try {
    return chosen(decode(response), sources);
  } catch (error) {
    if (sources.length <= 24) throw error;
    const mid = Math.ceil(sources.length / 2);
    return [...(await screen(sources.slice(0, mid), ask)), ...(await screen(sources.slice(mid), ask))];
  }
}

export function languageRisk(text) {
  // Preserve pictorial uses of Japanese characters. Long runs go to the
  // reference pool for recomposition instead of straight copying.
  return /[a-z]{3,}|[가-힣ぁ-ゖァ-ヺ一-龥ー]{3,}/iu.test(text.normalize('NFKC'));
}

// Recheck a few unselected originals too. Take turns across source categories
// and families; candidates outside the first ten stay in the queue.
export function queue(sources, selected) {
  const picked = new Set(selected.map((x) => x.key));
  const reserve = sources.filter((x) => !picked.has(x.key)).slice(0, 4);
  const counts = new Map();
  const sorted = [...reserve, ...selected]
    .filter((x) => !languageRisk(x.glyph))
    .map((x) => {
      const cat = x.refs[0].cat;
      const n = counts.get(cat) ?? 0;
      counts.set(cat, n + 1);
      return { x, n };
    });
  return sorted.sort((a, b) => a.n - b.n).map((r) => r.x);
}
