import assert from 'node:assert/strict';
import { includesAfter, sendable } from './duels.mjs';
import { hash, langs } from './state.mjs';

// Freeze only what the person actually evaluated. No old votes, glyphs or
// search questions are sent to the designers. Draft IDs are scoped to a run.
export function comparison(report, review, baseId) {
  assert(report.base === baseId, 'Compare with the same base catalog');
  assert(report.summary?.proposal && Number.isSafeInteger(report.now) && review.now === report.now && Array.isArray(review.ratings) && review.ratings.length, 'Ratings for this run required');
  const previous = new Map();
  const keys = new Set();
  for (const { key, term, glyph, scene, use } of review.ratings) {
    const candidate = report.candidates.find(c => c.key === key);
    assert(!keys.has(key), 'Repeated rating');
    keys.add(key);
    const signal = report.signals.find(s => s.id === candidate?.signal);
    assert(signal?.lookup?.includes(term) && signal.lang === 'ko' && signal.term === term && candidate.item.text === glyph,
      'Rating does not match the original Korean proposal');
    assert(['그렇다', '애매하다', '아니다'].includes(scene) && ['쓰겠다', '가끔', '안 쓴다'].includes(use),
      'Complete both ratings');
    if (!previous.has(signal.id)) previous.set(signal.id, []);
    previous.get(signal.id).push({ key, glyph });
  }
  const signals = report.signals.filter(s => previous.has(s.id));
  assert(signals.length === previous.size && new Set(signals.map(x => x.id)).size === signals.length, 'Ambiguous original topics');
  const questions = frozenQuestions(report, signals);
  return { proposal: report.summary.proposal, signals, questions, previous: Object.fromEntries(previous),
    exclude: report.drafts.map(d => d.glyph) };
}

// Pair only readable, rendered drafts. A held example may still be useful to
// evaluate the filter, but never becomes an addition by filling a comparison.
export function pairings(prior, creation, { candidates, comparisons, held, duels = [] }) {
  const accepted = new Set(candidates.map(c => c.key));
  const reviews = new Map(comparisons.map(r => [r.key, r]));
  const reasons = new Map(held.map(r => [r.key, r.reason]));
  const pairs = prior.signals.flatMap(({ id }) => {
    const available = creation.candidates.filter(c => c.signal === id);
    const used = new Set();
    const order = (c, key) => {
      const r = reviews.get(c.key);
      const d = duels.find(d => d.key === key && d.afterKey === c.key);
      const both = !!d && includesAfter(d.scene) && sendable(d);
      return [!!d && !d.error, both && accepted.has(c.key), both && r.fit && !!r.use?.length,
        both && !!r.matches, accepted.has(c.key), !!r.matches, both, !!r.closest, r.fit && !r.misread,
        r.fit, r.use?.length ?? 0, !used.has(c.route)];
    };
    const sorted = key => available.slice().sort((a, b) => {
      const left = order(a, key), right = order(b, key);
      for (let i = 0; i < left.length; i++) if (left[i] !== right[i]) return right[i] - left[i];
      return a.item.traits.chat_width_px - b.item.traits.chat_width_px;
    });
    // Augment the matching instead of letting a flexible first chat take
    // the sole good reply to another chat about the same term.
    const chosen = new Map();
    function assign(key, seen) {
      for (const c of sorted(key)) {
        const d = duels.find(x => x.key === key && x.afterKey === c.key);
        if (!d || d.error || !includesAfter(d.scene) || !includesAfter(d.use) || seen.has(c)) continue;
        seen.add(c);
        if (!chosen.has(c) || assign(chosen.get(c), seen)) {
          chosen.set(c, key);
          return true;
        }
      }
      return false;
    }
    for (const { key } of prior.previous[id]) assign(key, new Set());
    return prior.previous[id].map(({ key }) => {
      const best = available.find(c => chosen.get(c) === key) ?? sorted(key).find(c => !chosen.has(c));
      if (!best) return { key, signal: id, reason: 'unavailable' };
      chosen.set(best, key);
      used.add(best.route);
      return { key, signal: id, afterKey: best.key, text: best.item.text, seen: best.seen, route: best.route,
        accepted: accepted.has(best.key), reason: reasons.get(best.key) };
    });
  });
  if (!prior.feedback) return pairs;
  return prior.feedback.map(x => pairs.find(p => p.key === x.key));
}

function frozenQuestions(report, signals) {
  return Object.fromEntries(signals.map(s => [s.id, langs.map(lang => {
    const tests = report.before.filter(t => t.signal === s.id && t.lang === lang);
    assert.equal(tests.length, 1, 'Expected one original query per language');
    const [test] = tests;
    assert(test?.query, 'Missing original situation query');
    return test.query;
  })]));
}

// Match the deterministic v1 layout used in the offline sheet. A repeated
// term gets opposing sides before balancing the remaining singletons.
export function sides({ id, pairs }) {
  function fnv(text) {
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
    return h >>> 0;
  }
  const seed = fnv(id + ':sides');
  const rank = p => fnv(seed + ':' + p.id + ':order');
  const order = (a, b) => rank(a) - rank(b);
  const result = new Map(), singles = [];
  for (const group of Map.groupBy(pairs, p => p.term).values()) {
    group.sort(order);
    if (group.length % 2) singles.push(group.pop());
    group.forEach((p, i) => result.set(p.id, i % 2 ? 'B' : 'A'));
  }
  singles.sort(order).forEach((p, i) => result.set(p.id, (i + seed) % 2 ? 'A' : 'B'));
  return result;
}

export function nextRound(report, review, baseId, data, original) {
  assert.equal(report.base, baseId, 'Compare with the same base catalog');
  const { pairs, id } = data;
  const n = pairs.length;
  assert(n > 0 && review.version === 1 && review.id === id && report.pairs.filter(p => p.afterKey).length === n &&
    [review.completed, review.total, review.ratings.length, new Set(pairs.map(p => p.id)).size,
      new Set(pairs.map(p => p.afterKey)).size].every(x => x === n), 'A complete matching export is required');
  if (report.reviewHash) assert.equal(hash(data), report.reviewHash, 'Review sheet changed');
  else {
    // The first v1 sheet predates reviewHash. Bind its before half to the
    // original signed run and its after half to the original layout seed.
    assert(original && original.base === baseId && original.summary.proposal === report.comparedTo,
      'First v1 export requires --original=<first proposal directory>');
    assert.equal(id, 'kaori-' + hash([report.config, report.pairs.map(p => p.afterKey), pairs.map(p => p.after)]).slice(0, 20));
  }
  const layout = sides(data);
  const previous = {}, feedback = [];
  for (const pair of pairs) {
    const { id: key, afterKey, term, before, after, accepted, scene, chat } = pair;
    const p = report.pairs.find(x => x.key === key);
    const s = report.signals.find(x => x.id === p?.signal);
    const r = review.ratings.find(x => x.id === key);
    assert(r?.complete === true && s?.lookup?.includes(term) && s.lang === 'ko' && s.term === term && chat && scene);
    assert.deepEqual([p.afterKey, p.text, p.accepted], [afterKey, after, accepted]);
    if (!report.reviewHash) {
      const c = original.candidates.find(x => x.key === key && x.signal === s.id);
      assert.equal(c?.item.text, before);
    }
    const side = layout.get(key);
    assert.deepEqual([r.afterKey, r.term, r.before, r.after, r.accepted, r.afterSide, r[side], r[side === 'A' ? 'B' : 'A']],
      [afterKey, term, before, after, accepted, side, after, before]);
    assert.equal(typeof r.revealed, 'boolean');
    const verdict = {};
    for (const axis of ['scene', 'use']) {
      const choice = r[axis], blind = r[axis + 'Blind'];
      assert(['A', 'B', 'tie', 'neither'].includes(choice) && typeof blind === 'boolean' && (blind || r.revealed));
      const winner = choice === 'A' || choice === 'B' ? (choice === side ? 'after' : 'before') : choice;
      assert.equal(r[axis + 'Winner'], winner);
      verdict[axis] = { choice, blind, winner };
    }
    const retain = ['before', 'after'].filter(option =>
      Object.values(verdict).every(v => v.winner === option || v.winner === 'tie'));
    feedback.push({ key, afterKey, signal: s.id, before, after, side, revealed: r.revealed, ...verdict, retain, accepted });
    (previous[s.id] ??= []).push({ key, glyph: after, scene, chat });
  }
  for (const axis of ['scene', 'use']) {
    const counts = ['before', 'after', 'tie', 'neither', 'unrated'].map(x => [x, feedback.filter(f => f[axis].winner === x).length]);
    assert.deepEqual(review.summary[axis], Object.fromEntries(counts));
  }
  const signals = report.signals.filter(s => previous[s.id]).map(({ visual, ...s }) => s);
  assert.equal(signals.length, Object.keys(previous).length);
  return { proposal: report.summary.proposal ?? id, signals, previous, questions: frozenQuestions(report, signals),
    exclude: [...new Set([...report.drafts, ...(original?.drafts ?? [])].map(x => x.glyph).concat(
      report.exclude ?? [], pairs.map(p => p.before)))], feedback };
}
