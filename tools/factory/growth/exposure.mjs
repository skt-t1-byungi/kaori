import assert from 'node:assert/strict';
import { langs } from './state.mjs';
import { lastId, assemble, queryRanker } from './baseline.mjs';
import { withIds } from './batch.mjs';
import { testsFor, termTestsFor } from './trial.mjs';
import { unnamed } from './reactions.mjs';

// This counterfactual never stages a catalog. Both halves get identical
// visibility, even when a drawing was held by one of the editors.
export async function measure(base, report, embed, prior, archive) {
  assert.equal(report.base, base.id);
  if (prior) {
    assert.equal(prior.base, base.id);
    assert.equal(report.comparedTo, prior.summary.proposal ?? prior.reviewId);
  }
  const scenes = report.signals.map(signal => {
    const { queries: probes, questions: frozen } = report.probes.find(p => p.signal === signal.id);
    assert(probes.length === langs.length && probes.every(q => unnamed(q, signal)));
    const questions = frozen ?? langs.map((lang, i) =>
      report.before.find(t => t.signal === signal.id && t.lang === lang)?.query ?? probes[i]);
    return { signal, questions, probes };
  });
  const rank = await queryRanker(base, embed, scenes.flatMap(x => [...x.questions, ...x.signal.lookup, ...x.probes]));
  async function evaluate(items, topics) {
    const rows = withIds(items.map(c => {
      const { tags } = c.item;
      const names = scenes.find(x => x.signal.id === c.signal).signal.lookup;
      return { ...c, item: { ...c.item, tags: { ...tags, ko: [...new Set([...tags.ko, ...names])] } } };
    }), lastId(base.catalog));
    const bundle = await assemble(base, [...base.seed, ...rows.map(c => c.item)], [], embed);
    const terms = termTestsFor(topics, rank, bundle).map(t => ({ ...t,
      hit: rows.some(c => c.signal === t.signal && t.lexical.includes(c.item.id) && t.semantic.includes(c.item.id)) }));
    const original = testsFor(topics, rows, rank, bundle);
    const unnamedTests = testsFor(topics.map(x => ({ ...x, questions: x.probes })), rows, rank, bundle);
    const count = tests => [tests.filter(t => t.hits?.length || t.hit).length, tests.length];
    return { count: rows.length, summary: { original: count(original), unnamed: count(unnamedTests), names: count(terms) },
      original, unnamedTests, terms };
  }
  const pairs = (report.pairs ?? []).filter(p => p.afterKey);
  const matched = scenes.filter(x => pairs.some(p => p.signal === x.signal.id));
  const after = pairs.map(p => {
    const row = report.reviewItems.find(c => c?.key === p.afterKey && c.signal === p.signal);
    assert.equal(row.item.text, p.text);
    return row;
  });
  const before = prior && pairs.map(p => {
    const old = prior.pairs?.find(t => t.key === p.key && t.signal === p.signal);
    const rows = prior.pairs ? prior.reviewItems ?? archive : prior.candidates;
    const row = rows.find(c => c?.key === (old?.afterKey ?? p.key) && c.signal === p.signal);
    assert.equal(row.item.text, report.feedback?.find(f => f.key === p.key)?.after ?? old?.text ?? row.item.text);
    return row;
  });
  return { base: base.catalog.length, unavailable: (report.pairs ?? []).filter(p => !p.afterKey).map(p => p.key), before: before && await evaluate(before, matched), after: await evaluate(after, matched),
    proposal: await evaluate(report.candidates, scenes) };
}
