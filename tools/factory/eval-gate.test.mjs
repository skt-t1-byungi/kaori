import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { CATEGORY_LABELS, TAXONOMY_VERSION } from '../../packages/contract/dist/index.js';
import { frozenQuestions, scoringQuestions } from './eval-bundle.mjs';
import { checkRegression } from './eval-gate.mjs';
import intents from './fixtures/category-intents-v1.json' with { type: 'json' };
import reference from './fixtures/seed-manifest.json' with { type: 'json' };

const base = {
  scope: 'catalog-500-multilingual-exact-gold', eval_set_size: 216, eval_set_sha256: 'a'.repeat(64),
  hit_at_5: 0.93, mrr_at_10: 0.84, category_hit_at_5: 0.97, category_mrr_at_10: 0.87,
};

test('accepts a one-point drop and rejects larger regressions on any guarded metric', () => {
  checkRegression(base, { ...base, hit_at_5: 0.92 });
  for (const name of ['hit_at_5', 'mrr_at_10', 'category_hit_at_5', 'category_mrr_at_10']) {
    assert.throws(() => checkRegression(base, { ...base, [name]: base[name] - 0.0101 }), /Regression/);
  }
});

test('rejects incompatible evaluation sets, incomplete scores and invalid thresholds', () => {
  for (const change of [{ scope: 'unscored' }, { eval_set_size: 1 }, { eval_set_sha256: 'b'.repeat(64) }]) {
    assert.throws(() => checkRegression({ ...base, ...change }, base), /Incompatible/);
  }
  assert.throws(() => checkRegression({ ...base, hit_at_5: undefined }, base), /invalid score/);
  assert.throws(() => checkRegression(base, base, NaN), /max-drop/);
});

test('the browse rubric changes only category answers for the original ordered questions', () => {
  const source = new URL('../../data/factory/eval_golden.jsonl', import.meta.url);
  const original = fs.readFileSync(source, 'utf8').trim().split(/\r?\n/).map(line => JSON.parse(line));
  const copy = structuredClone(original);
  const revised = scoringQuestions(copy, TAXONOMY_VERSION);
  assert.deepEqual(copy, original);
  assert.equal(scoringQuestions(copy), copy);
  assert.equal(frozenQuestions(copy, reference.embedding).length, 216);
  assert.equal(frozenQuestions(revised, reference.embedding), null);
  assert.deepEqual(revised.map(({ gold_categories, ...q }) => q), original.map(({ gold_categories, ...q }) => q));
  const ids = new Set(original.map(q => q.id));
  for (const [id, categories] of Object.entries(intents)) {
    assert(ids.has(id), id);
    assert(categories.length && categories.length === new Set(categories).size, id);
    assert(categories.every(c => Object.hasOwn(CATEGORY_LABELS.en, c)), id);
    assert.deepEqual(revised.find(q => q.id === id).gold_categories, categories);
  }
  const reordered = original.toReversed();
  assert.equal(scoringQuestions(reordered, TAXONOMY_VERSION), reordered);
  copy[0].query += '!';
  assert.equal(scoringQuestions(copy, TAXONOMY_VERSION), copy);
});
