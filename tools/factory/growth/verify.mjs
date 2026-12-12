import assert from 'node:assert/strict';
import { normalizeQuery } from '../../../packages/contract/dist/index.js';
import { rankPacked, rankLexicalFallback } from '../eval-bundle.mjs';
import { assemble, display, exact, lastId, missingTags, queryRanker, script } from './baseline.mjs';
import { decode } from './local.mjs';
import { langs } from './state.mjs';
import { withIds } from './batch.mjs';

// Rank only the new rows against the existing score thresholds. New IDs
// follow all baseline IDs. Bound the fall in reciprocal rank at each prefix.
// The full, unmodified regression check still runs on checkpoint bundles.
export function protect(base, bundle, pressure) {
  const effects = new Map(bundle.catalog.map((x) => [x.id, []]));
  for (const [index, q] of base.questions.entries()) {
    const query = normalizeQuery(q.query);
    const n = bundle.catalog.length;
    const scores = {
      semantic: rankPacked(bundle, base.packed[index], n, q.lang, query),
      literal: rankLexicalFallback(bundle, query, n, q.lang),
    };
    for (const [mode, ranked] of Object.entries(scores)) {
      const old = base[mode].rankings[index];
      for (const field of ['id', 'category']) {
        const gold = field === 'id' ? q.gold_ids : q.gold_categories;
        const first = old.findIndex((x) => gold.includes(x[field]));
        if (first < 0) continue;
        const metric = mode + '-' + field;
        for (const x of ranked) {
          if (mode === 'literal' ? x.score <= old[first].score : x.score < old[first].score) break;
          if (!gold.includes(x[field])) effects.get(x.id).push({ key: metric + index, metric, rank: first + 1 });
        }
      }
    }
  }
  const blocked = new Set();
  for (const [id, changes] of effects) {
    const cost = {};
    const reject = changes.some(({ key, metric, rank }) => {
      const at = rank + (pressure[key] ?? 0);
      if (at === 5) return true;
      if (at <= 10) cost[metric] = (cost[metric] ?? 0) + 1 / at - (at === 10 ? 0 : 1 / (at + 1));
      return (pressure[metric] ?? 0) + (cost[metric] ?? 0) > base.questions.length * 0.01;
    });
    if (reject) {
      blocked.add(id);
      continue;
    }
    for (const { key } of changes) pressure[key] = (pressure[key] ?? 0) + 1;
    for (const [metric, delta] of Object.entries(cost)) pressure[metric] = (pressure[metric] ?? 0) + delta;
  }
  return blocked;
}

// A separate reader receives no tags, captions, source labels or scene hints.
export async function probes(rows, ask) {
  const input = rows.map(({ item }, i) => [i + 1, langs[i % langs.length], item.text]);
  const response = await ask(
    'Read every [number,locale,glyph] without a caption. For each give one short natural search query in that locale for the visible action or expression. Use empty string if it needs words, is incoherent or lacks a clear use. Return a JSON array of [number,query] pairs, one per input.\n' +
      JSON.stringify(input),
  );
  try {
    const pairs = decode(response);
    assert(Array.isArray(pairs) && pairs.every((x) => Array.isArray(x) && x.length === 2 && typeof x[1] === 'string'));
    const byId = new Map(pairs);
    assert(pairs.length === input.length && byId.size === input.length);
    return input.map(([id, lang]) => {
      assert(byId.has(id), 'Missing probe ID');
      const query = byId.get(id).trim();
      return { lang, query: query.length <= 64 && !/https?:|@|[\p{Cf}\p{Cc}]/u.test(query) ? query : '' };
    });
  } catch {
    if (rows.length <= 12) return rows.map((_, i) => ({ lang: langs[i % langs.length], query: '' }));
    const mid = Math.ceil(rows.length / 2);
    return [...(await probes(rows.slice(0, mid), ask)), ...(await probes(rows.slice(mid), ask))];
  }
}

export const reviewSize = 48;

export async function verify(base, current, candidates, embed, ask, pressure) {
  const held = [];
  const keep = (row, reason) => {
    if (!reason) return true;
    held.push({ text: row.item.text, reason });
    return false;
  };
  const used = new Set(current.map((x) => exact(x.text)));
  const captions = new Set(current.map((x) => x.caption.trim().toLowerCase()));
  const fresh = candidates.filter((c) => {
    const text = exact(c.item.text);
    const cap = c.item.caption.trim().toLowerCase();
    if (used.has(text) || captions.has(cap)) return keep(c, 'duplicate');
    used.add(text);
    captions.add(cap);
    return true;
  });
  const rows = withIds(fresh, lastId(current));
  if (!rows.length) return { accepted: [], held };
  const catalog = [...current, ...display(rows.map((c) => c.item))];
  const missing = new Set(missingTags(catalog, catalog.slice(current.length)).map(row => row.id));
  const visible = rows.filter(c => keep(c, missing.has(c.item.id) ? 'tags' : null));
  if (!visible.length) return { accepted: [], held };
  const questions = await probes(visible, ask);
  const rank = await queryRanker(base, embed, questions.map((x) => x.query).filter(Boolean));
  // Keep the top-five test meaningful even for the last, possibly tiny block.
  // These negatives reuse archived vectors and never count as new candidates.
  const slots = Math.max(0, reviewSize - visible.length);
  const controls = Array.from({ length: slots }, (_, i) => base.seed[Math.floor(i * base.seed.length / slots)]);
  const group = await assemble(
    base,
    [...controls, ...visible.map((x) => x.item)],
    [],
    embed,
  );
  const passed = visible.filter((c, i) => {
    const { query, lang } = questions[i];
    const top = script[lang].test(query) ? rank(group, query, lang) : [];
    c.test = { query, lang, rank: top.indexOf(c.item.id) + 1, groupSize: group.catalog.length };
    return keep(c, top.includes(c.item.id) ? null : 'blind-search');
  });
  if (!passed.length) return { accepted: [], held };
  const delta = await assemble(
    base,
    passed.map((x) => x.item),
    [],
    embed,
  );
  const blocked = protect(base, delta, pressure);
  const accepted = passed.filter((c) => keep(c, blocked.has(c.item.id) ? 'regression' : null));
  return { accepted, held };
}
