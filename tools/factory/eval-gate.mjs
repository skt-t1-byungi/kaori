const metrics = ['hit_at_5', 'mrr_at_10', 'category_hit_at_5', 'category_mrr_at_10'];

export function checkRegression(base, current, maxDrop = 0.01) {
  if (!Number.isFinite(maxDrop) || maxDrop < 0 || maxDrop > 1) {
    throw new Error(`Invalid --max-drop=${maxDrop}`);
  }
  // Only calibrated comparisons can cross catalog sizes. Keep legacy gates strict.
  const scope = (scores) => scores.protocol_sha256
    ? scores.scope?.replace(/^catalog-[1-9]\d*-multilingual-exact-gold$/, 'multilingual-exact-gold')
    : scores.scope;
  if (!base.eval_set_sha256 || base.eval_set_sha256 !== current.eval_set_sha256 ||
      base.eval_set_size !== current.eval_set_size || scope(base) !== scope(current) ||
      base.protocol_sha256 !== current.protocol_sha256) {
    throw new Error('Incompatible baseline. Use a scored manifest with the same scope and evaluation set.');
  }
  const failures = [];
  for (const name of metrics) {
    const prev = base[name];
    const next = current[name];
    if (![prev, next].every((score) => Number.isFinite(score) && score >= 0 && score <= 1)) {
      throw new Error(`Missing or invalid score: ${name}`);
    }
    if (prev - next > maxDrop + 1e-9) {
      failures.push(`${name}: ${(prev * 100).toFixed(2)}% -> ${(next * 100).toFixed(2)}%`);
    }
  }
  if (failures.length) throw new Error(`Regression over ${maxDrop * 100}%p: ${failures.join(', ')}`);
}
