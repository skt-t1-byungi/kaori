// Offline published-bundle benchmark: SIMD parity + 216-query semantic & lexical latency/quality.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tsImport } from 'tsx/esm/api';
import { normalizeQuery, scoreAllInt8 } from '../../packages/contract/dist/index.js';
import { evaluate, rankLexicalFallback, rankPacked } from './eval-bundle.mjs';
import { loadCurrentBundle } from './biweekly/pipeline.mjs';

const { createSimdScorer } = await tsImport('../../apps/api/src/simd.ts', import.meta.url);
const dot = new WebAssembly.Module(fs.readFileSync(new URL('../../apps/api/src/dot.wasm', import.meta.url)));

function timeRanking(base, bundle, mode) {
  const times = [];
  for (let i = 0; i < base.questions.length; i++) {
    const { query, lang } = base.questions[i];
    const q = normalizeQuery(query);
    const start = performance.now();
    if (mode === 'semantic') rankPacked(bundle, base.packed[i], 10, lang, q);
    else rankLexicalFallback(bundle, q, 10, lang);
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  const pct = p => Number(times[Math.ceil(p * times.length) - 1].toFixed(3));
  const { idStat, evalScores } = evaluate(bundle, base.questions, base.packed, mode);
  const { n, h1, h5 } = idStat.groups.all;
  return {
    n, h1, h5, mrr10: evalScores.mrr_at_10, categoryH5: evalScores.category_hit_at_5,
    p50ms: pct(0.5), p95ms: pct(0.95), maxMs: pct(1),
  };
}

const base = loadCurrentBundle();
const { dims } = base.manifest.embedding;
const scorePacked = createSimdScorer(dot, base.vectors, dims);
if (scorePacked) {
  for (const q of base.packed) {
    assert.deepEqual(scorePacked(q), scoreAllInt8(q, base.vectors, base.catalog.length, dims), 'SIMD score mismatch');
  }
}
const bundle = { catalog: base.catalog, manifest: base.manifest, vectors: base.vectors, scorePacked };
console.log(JSON.stringify({
  node: process.version, platform: process.platform, arch: process.arch,
  version: base.manifest.bundle_version, count: base.catalog.length, simd: !!scorePacked,
  semantic: timeRanking(base, bundle, 'semantic'),
  lexical: timeRanking(base, bundle, 'lexical'),
}, null, 2));
