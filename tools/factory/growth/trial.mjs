import assert from 'node:assert/strict';
import { Pause, langs } from './state.mjs';
import { assemble, compare, display, lastId, lexical, missingTags, queryRanker } from './baseline.mjs';
import { withIds } from './batch.mjs';
import { protect } from './verify.mjs';
import { checkReadings, compareReactions } from './reactions.mjs';
import { sendable, includesAfter } from './duels.mjs';
import { motionReady } from './visuals.mjs';
import { koFirst } from './signals.mjs';

export function testsFor(scenes, candidates, rank, bundle) {
  return scenes.flatMap(({ signal, questions, locales = langs }) => {
    const ids = candidates.filter(c => c.signal === signal.id).map(c => c.item.id);
    return questions.map((query, i) => {
      const lang = locales[i];
      const top = rank(bundle, query, lang);
      return { signal: signal.id, lang, query, top, hits: top.filter(id => ids.includes(id)) };
    });
  });
}

export function nativeHits(scenes, tests) {
  const origins = new Map(scenes.map(({ signal }) => [signal.id, signal.lang]));
  return new Set(tests.filter(t => origins.get(t.signal) === t.lang).flatMap(t => t.hits));
}

export function termTestsFor(scenes, rank, bundle) {
  return scenes.flatMap(({ signal }) => (signal.lookup ?? []).map(query => ({
    signal: signal.id, query, semantic: rank(bundle, query, signal.lang), lexical: lexical(bundle.catalog, query),
  })));
}

export function termHit(candidate, tests) {
  const rows = tests.filter(t => t.signal === candidate.signal);
  return rows.length > 0 && rows.every(t =>
    t.lexical.includes(candidate.item.id) && t.semantic.includes(candidate.item.id));
}

// The CLI caches malformed replies as well. Isolate a bad sheet by
// topic once. Never turn a provider failure into a review decision.
export async function reviewBatch(scenes, fresh, original, rank, ask) {
  if (!fresh.length) return [];
  try {
    const reviews = await compareReactions(scenes, fresh, original, rank, ask);
    const conflicts = await checkReadings(scenes, fresh.filter(c => reviews.some(x => x.key === c.key && x.fit)), ask);
    return reviews.map(x => ({ ...x, misread: conflicts.has(x.key) }));
  } catch (error) {
    if (!(error instanceof Pause && error.message === 'INVALID_ARRAY')) throw error;
    if (scenes.length === 1) return fresh.map(({ key }) => ({ key, error: error.message, fit: false, use: [] }));
    const rows = [];
    for (const scene of scenes) {
      const group = fresh.filter(c => c.signal === scene.signal.id);
      rows.push(...await reviewBatch([scene], group, original, rank, ask));
    }
    return rows;
  }
}

export async function trial(base, scenes, creation, embed, ask, focus, priorReviews = []) {
  const held = [...creation.held];
  if (!creation.candidates.length)
    return { held, candidates: [], comparisons: [], tests: [], before: [], termTests: [], priorTerms: [] };
  const terms = new Set(scenes.filter(x => x.signal.lookup).map(x => x.signal.id));
  const rank = await queryRanker(base, embed, scenes.flatMap(x => [...x.questions, ...(x.signal.lookup ?? [])]));
  const original = { ...base, vectors: new Int8Array(base.vectors) };
  const before = testsFor(scenes, [], rank, original);
  const priorTerms = termTestsFor(scenes, rank, original);
  // Redrawing an unrelated topic must not reverse an earlier visual verdict.
  // Ranking, tag collisions and regression checks still use the full combined set.
  const fresh = creation.candidates.filter(c => !priorReviews.some(r => r.key === c.key));
  const comparisons = [...priorReviews, ...await reviewBatch(scenes, fresh, original, rank, ask)];
  const keep = filterHeld(held);
  const relevant = creation.candidates.filter(c => {
    const review = comparisons.find(x => x.key === c.key);
    if (review.error) return keep(c, 'invalid-review');
    if (!review.fit) return keep(c, 'context');
    if (review.misread) return keep(c, 'misread');
    if (review.dialogue === false) return keep(c, 'dialogue');
    if (terms.has(c.signal) && !(review.use?.length || review.dialogue)) return keep(c, 'use');
    return keep(c, review.matches === false ? 'reference' : null);
  });
  const select = focus === 'ko-first' ? rows => koFirst(rows, c => terms.has(c.signal)) : undefined;
  const result = await verifySearch(base, scenes, relevant, embed, rank, held, select);
  return { comparisons, before, priorTerms, tests: before, termTests: priorTerms, ...result };
}

function filterHeld(held) {
  return (c, reason) => {
    if (!reason) return true;
    held.push({ key: c.key, signal: c.signal, text: c.item.text, reason });
    return false;
  };
}

// Both monthly production and detailed trials test the final, combined catalog.
export async function verifySearch(base, scenes, relevant, embed, rank, held, select) {
  const terms = new Map(scenes.filter(x => x.signal.lookup).map(({ signal }) => [signal.id, signal]));
  const keep = filterHeld(held);
  const rows = withIds(relevant, lastId(base.catalog));
  const additions = display(rows.map(x => x.item));
  const missing = new Set(missingTags([...base.catalog, ...additions], additions).map(x => x.id));
  let candidates = rows.filter(c => keep(c, missing.has(c.item.id) ? 'tags' : null));
  if (!candidates.length) return { held, candidates };
  // A trend name must never rescue an unreadable pose or a missing independent tag.
  for (const c of candidates) {
    const signal = terms.get(c.signal);
    if (!signal) continue;
    const { lang, lookup } = signal;
    const tags = c.item.tags;
    c.item = { ...c.item, tags: { ...tags, [lang]: [...new Set([...tags[lang], ...lookup])] } };
  }
  const delta = await assemble({ ...base, aliases: [] }, candidates.map(x => x.item), [], embed);
  const blocked = protect(base, delta, { ...base.pressure });
  candidates = candidates.filter(c => keep(c, blocked.has(c.item.id) ? 'regression' : null));
  while (candidates.length) {
    const seed = [...base.seed, ...candidates.map(c => c.item)];
    const bundle = await assemble(base, seed, [], embed);
    const tests = testsFor(scenes, candidates, rank, bundle);
    const termTests = termTestsFor(scenes, rank, bundle);
    const hits = new Set(tests.flatMap(test => test.hits));
    const native = nativeHits(scenes, tests);
    let passed = candidates.filter(c => {
      if (terms.has(c.signal)) {
        if (!hits.has(c.item.id)) return keep(c, 'scene-search');
        return keep(c, termHit(c, termTests) ? null : 'term-search');
      }
      if (native.has(c.item.id)) return true;
      const matched = tests.filter(t => t.hits.includes(c.item.id)).map(t => t.lang);
      held.push({ key: c.key, text: c.item.text, matched, reason: hits.has(c.item.id) ? 'origin-search' : 'scene-search' });
      return false;
    });
    if (select) {
      const selected = select(passed);
      passed = passed.filter(c => keep(c, selected.includes(c) ? null : 'comparison'));
    }
    if (passed.length < candidates.length) {
      candidates = passed;
      continue;
    }
    for (const c of candidates) {
      c.lookup = langs.map(lang => {
        const found = bundle.catalog.find(x => x.id === c.item.id).tags[lang].map(q => ({ lang, q, rank: lexical(bundle.catalog, q).indexOf(c.item.id) + 1 }));
        return found.find(x => x.rank > 0);
      });
    }
    return { held, tests, termTests, candidates, seed, bundle, scores: compare(base, bundle) };
  }
  return { held, candidates };
}

// A direct mismatch can only veto. Freeze every existing hold and rerun
// combined search checks on the remaining, already reviewed designs.
export async function confirmReferences(base, scenes, creation, state, reference, embed, focus) {
  const checks = new Map(scenes.filter(x => x.signal.lookup).map(({ signal }) => [
    signal.id, reference.find(r => r.signal === signal.id && !r.error && motionReady(signal)) ?? { matching: [], closest: [] },
  ]));
  const eligible = new Set(state.candidates.map(c => c.key));
  const rejected = state.candidates.filter(c => checks.has(c.signal) && !checks.get(c.signal).matching.includes(c.key));
  const comparisons = state.comparisons.map(r => {
    const c = creation.candidates.find(x => x.key === r.key);
    const check = checks.get(c.signal);
    return check ? { ...r, matches: check.matching.includes(c.key), closest: check.closest.includes(c.key) } : r;
  });
  if (!rejected.length) return { ...state, comparisons };
  const pool = { held: state.held, candidates: creation.candidates.filter(c => eligible.has(c.key)) };
  return trial(base, scenes, pool, embed, assert.fail, focus, comparisons);
}

// A pair can supply the missing dialogue evidence only after the blind
// reading and source match agree. Repeat all search and regression gates.
export async function reconsider(base, scenes, creation, state, duels, embed, focus) {
  const eligible = new Set(state.candidates.map(c => c.key));
  const comparisons = state.comparisons.map(r => {
    const decisions = duels.filter(d => d.afterKey === r.key);
    if (!decisions.length) return r;
    const usable = decisions.some(d => includesAfter(d.scene) && sendable(d));
    if (usable && r.matches && r.fit && !r.misread && state.held.some(h => h.key === r.key && h.reason === 'use')) {
      eligible.add(r.key);
      return { ...r, dialogue: true, reconsidered: 'use' };
    }
    if (eligible.has(r.key) && !usable) return { ...r, dialogue: false };
    return r;
  });
  const pool = { candidates: creation.candidates.filter(c => eligible.has(c.key)),
    held: state.held.filter(c => !eligible.has(c.key)) };
  if (!pool.candidates.length) return { ...state, comparisons };
  return trial(base, scenes, pool, embed, assert.fail, focus, comparisons);
}
