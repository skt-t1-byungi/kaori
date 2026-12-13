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

export function safeQuery(value) {
  if (value === '') return '';
  if (typeof value !== 'string' || value.length > 64 || /[\p{C}\p{Zl}\p{Zp}]/u.test(value)) return null;
  if (/https?:|@/iu.test(value.normalize('NFKC'))) return null;
  return value.trim() || null;
}

// Both readings see only numbered glyphs and the requested locale.
async function readQueries(input, ask, retry = false) {
  const instruction = retry
    ? 'Look at each [number,locale,glyph] at chat size. Describe the visible gesture from the sender’s perspective in one short search query in that locale. If it needs an explanation or cannot be read, return an empty string. '
    : 'Read every [number,locale,glyph] without a caption. For each give one short natural search query in that locale for the visible action or expression. Use empty string if it needs words, is incoherent or lacks a clear use. ';
  const response = await ask(instruction + 'Return a JSON array of [number,query] pairs, one per input.\n' + JSON.stringify(input));
  let pairs;
  try {
    pairs = decode(response);
  } catch {
    return null;
  }
  if (!Array.isArray(pairs) || !pairs.length) return null;
  // A bad ID must not cause another row's rejected query to be asked again.
  const byId = new Map();
  for (const pair of pairs) {
    if (!Array.isArray(pair)) continue;
    const [id, value] = pair;
    byId.set(id, pair.length === 2 && !byId.has(id) ? safeQuery(value) : null);
  }
  return input.map(([id]) => byId.get(id) ?? null);
}

// Only an explicit abstention can trigger a second reading. Never retry an
// unsafe value, malformed ID or uncertain provider response as a blank.
export async function probes(rows, ask, retryBlank, offset = 0) {
  if (!rows.length) return [];
  const input = rows.map(({ item }, i) => [i + 1, langs[(offset + i) % langs.length], item.text]);
  const queries = await readQueries(input, ask);
  if (!queries && (rows.length > 12 || new Set(rows.map(r => r.signal)).size > 1)) {
    const mid = Math.ceil(rows.length / 2);
    return [...await probes(rows.slice(0, mid), ask, retryBlank, offset),
      ...await probes(rows.slice(mid), ask, retryBlank, offset + mid)];
  }
  const results = input.map(([, lang], i) => ({ lang, query: queries?.[i] ?? '' }));
  const blanks = input.filter((_, i) => queries?.[i] === '' && retryBlank?.(rows[i]));
  if (blanks.length) {
    const second = await readQueries(blanks, ask, true);
    blanks.forEach(([id, lang], i) => {
      results[id - 1] = { lang, query: second?.[i] ?? '', retried: true };
    });
  }
  return results;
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
