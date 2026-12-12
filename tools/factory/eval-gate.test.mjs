import assert from 'node:assert/strict';
import test from 'node:test';
import { checkRegression } from './eval-gate.mjs';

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
