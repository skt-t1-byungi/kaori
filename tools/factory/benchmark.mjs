// Offline release check. No API calls, credentials, telemetry reads or writes.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tsImport } from 'tsx/esm/api';
import { normalizeQuery, scoreAllInt8 } from '../../packages/contract/dist/index.js';
import { rankLexicalFallback, rankPacked } from './eval-bundle.mjs';
import { baseline, compare, currentBaseline, missingTags } from './growth/baseline.mjs';
import { fixtures, langs, sha } from './growth/state.mjs';

const { createSimdScorer } = await tsImport('../../apps/api/src/simd.ts', import.meta.url);
const dot = new WebAssembly.Module(fs.readFileSync(new URL('../../apps/api/src/dot.wasm', import.meta.url)));

function timeRanking(base, bundle, mode) {
  const { questions, packed } = base;
  const times = [];
  // Both scorers have already run the full set during baseline validation.
  for (let i = 0; i < questions.length; i++) {
    const { query, lang } = questions[i];
    const q = normalizeQuery(query);
    const start = performance.now();
    if (mode === 'semantic') rankPacked(bundle, packed[i], 10, lang, q);
    else rankLexicalFallback(bundle, q, 10, lang);
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  const percentile = p => Number(times[Math.ceil(p * times.length) - 1].toFixed(3));
  const { idStat, evalScores } = mode === 'semantic' ? base.semantic : base.literal;
  const { n, h1, h5 } = idStat.groups.all;
  return {
    n, h1, h5, mrr10: evalScores.mrr_at_10, categoryH5: evalScores.category_hit_at_5,
    p50ms: percentile(0.5), p95ms: percentile(0.95), maxMs: percentile(1),
  };
}

// Preserve the first evaluation. Subsequent runs can add ratings only for
// previously unseen query and face pairs, never replace an existing grade.
const labels = fs.readFileSync(path.join(fixtures, 'situations.jsonl'));
const vectors = fs.readFileSync(path.join(fixtures, 'situations.int8'));
assert.equal(sha(Buffer.concat([labels, vectors])), 'b19eaeb96488ce4081d686abaf4445dd945dc579a92a6b3426048c042c56b04b');
const situations = labels.toString().trim().split('\n').map(line => JSON.parse(line));
const extra = fs.readFileSync(path.join(fixtures, 'situations-wave3.jsonl'));
assert.equal(sha(extra), '2b45775269ce3e52d95712adb61fb239d462a308d897b860c4a1abee7506148e');
for (const line of extra.toString().trim().split('\n')) {
  const { lang, query, grades } = JSON.parse(line);
  const matches = situations.filter(row => row.lang === lang && row.query === query);
  assert.equal(matches.length, 1);
  for (const [text, score] of Object.entries(grades)) {
    assert([0, 1, 2].includes(score) && !Object.hasOwn(matches[0].grades, text));
    matches[0].grades[text] = score;
  }
}

function blindResults(bundle, packed, mode) {
  const perLocale = Object.fromEntries(langs.map(lang => [lang, 0]));
  let h1 = 0, h5 = 0, strong = 0, returned = 0, ungraded = 0;
  for (const [index, { query, lang, grades }] of situations.entries()) {
    const q = normalizeQuery(query);
    const hits = mode === 'semantic'
      ? rankPacked(bundle, packed[index], 5, lang, q)
      : rankLexicalFallback(bundle, q, 5, lang);
    const scores = hits.map(hit => grades[hit.text]);
    if (scores[0] === 2) h1++;
    if (scores.includes(2)) {
      h5++;
      perLocale[lang]++;
    }
    returned += hits.length;
    strong += scores.filter(score => score === 2).length;
    ungraded += scores.filter(score => score === undefined).length;
  }
  return { n: situations.length, h1, h5, perLocale, strong, returned, ungraded };
}

function benchmark(base) {
  const { catalog, manifest } = base;
  const { dims } = manifest.embedding;
  assert.equal(vectors.length, situations.length * dims);
  const packed = situations.map((_, i) => new Int8Array(vectors.buffer, vectors.byteOffset + i * dims, dims));
  const matrix = new Int8Array(base.vectors);
  const scorePacked = createSimdScorer(dot, matrix, dims);
  if (scorePacked) {
    for (const q of [...base.packed, ...packed]) {
      assert.deepEqual(scorePacked(q), scoreAllInt8(q, matrix, catalog.length, dims), 'SIMD score mismatch');
    }
  }
  const bundle = { catalog, manifest, vectors: matrix, scorePacked };
  return {
    version: manifest.bundle_version, count: catalog.length, simd: !!scorePacked,
    semantic: timeRanking(base, bundle, 'semantic'),
    lexical: timeRanking(base, bundle, 'lexical'),
    situations: { semantic: blindResults(bundle, packed, 'semantic'), lexical: blindResults(bundle, packed, 'lexical') },
  };
}

const original = baseline();
const candidate = currentBaseline();
const ids = new Set(candidate.catalog.map(row => row.id));
for (const { id } of original.catalog) assert(ids.has(id), 'Missing original ID ' + id);
const changes = compare(original, { ...candidate, vectors: new Int8Array(candidate.vectors) });
const results = [original, candidate].map(benchmark);
const coverage = { pairs: candidate.catalog.length * langs.length, missing: missingTags(candidate.catalog) };
console.log(JSON.stringify({
  node: process.version, platform: process.platform, arch: process.arch,
  results, semantic: changes.semantic.locales, lexical: changes.literal.locales, coverage,
}, null, 2));
assert.equal(coverage.missing.length, 0, 'Unreachable faces in lexical top five');
