/**
 * tools/factory/eval-bundle.mjs
 *
 * Scores the published bundle (`data/published/`) using `int8` cosine similarity plus
 * `manifest.embedding.exact_tag_boost` (override with `--boost=0` for pure cosine) against `data/factory/eval_golden.jsonl`.
 * Optionally writes the verified `eval_scores` JSON (`--out=path.json`) or updates
 * `data/published/manifest.json` in place (`--stamp`).
 *
 * Reports both:
 *   - Strict exact-item match against a frozen, multi-ID gold set
 *   - Category match that also credits new entries in a relevant category
 */

import crypto from 'node:crypto';
import categoryIntents from './fixtures/category-intents-v1.json' with { type: 'json' };
import reference from './fixtures/seed-manifest.json' with { type: 'json' };
import { checkRegression } from './eval-gate.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { discoverAuth, embedBatch } from './embeddings.mjs';
import { quantizeInt8 } from '../../packages/contract/dist/quantization.js';
import { normalizeQuery } from '../../packages/contract/dist/text.js';

import { tsImport } from 'tsx/esm/api';
const { rankPacked, rankLexicalFallback } = await tsImport('../../apps/api/src/search.ts', import.meta.url);
export { rankPacked, rankLexicalFallback };

const ROOT = path.resolve(import.meta.dirname, '../..');
const PUB_DIR = path.join(ROOT, 'data/published');
const EVAL_PATH = path.join(ROOT, 'data/factory/eval_golden.jsonl');
const CACHE_DIR = path.join(import.meta.dirname, '.cache');
const BATCH_SIZE = 24;

const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const stamp = process.argv.includes('--stamp');
const gate = process.argv.includes('--gate');
const baselinePath = arg('baseline');
const maxDrop = arg('max-drop') !== undefined ? Number(arg('max-drop')) : 0.01;
const boostArg = arg('boost');
const outPath = arg('out');
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);

const digest = (input) => crypto.createHash('sha256').update(input).digest('hex');

// Match both the exact ordered questions and the embedding contract. The
// checked-in int8 queries make release checks independent of credentials.
export function frozenQuestions(queries, embedding) {
  const dir = path.join(import.meta.dirname, 'fixtures');
  if (digest(JSON.stringify(queries)) !== reference.eval_scores.eval_set_sha256 ||
      ['model', 'input_field', 'query_instruction', 'dims', 'raw_dims'].some(k => embedding[k] !== reference.embedding[k]) ||
      JSON.stringify(embedding.quantization) !== JSON.stringify(reference.embedding.quantization)) return null;
  const raw = fs.readFileSync(path.join(dir, 'questions.int8'));
  if (digest(raw) !== '627c3d400f3d2e6ccd74c3a7c8bde7d0dab2dd308d89283a19f1f4351fca9425' ||
      raw.length !== queries.length * embedding.dims) throw new Error('Invalid frozen query vectors');
  return queries.map((_, i) => new Int8Array(raw.buffer, raw.byteOffset + i * embedding.dims, embedding.dims));
}

export function protocol(embedding, mode) {
  return digest(JSON.stringify({ version: 1, mode, embedding }));
}

// Keep frozen texts, ID answers, order and query vectors intact. Only the
// category rubric changes. Hash the effective rubric so the gate cannot
// compare scores across category systems or override a custom question set.
export function scoringQuestions(queries, taxonomy) {
  if (taxonomy !== '1' || digest(JSON.stringify(queries)) !== reference.eval_scores.eval_set_sha256) return queries;
  return queries.map(q => Object.hasOwn(categoryIntents, q.id)
    ? { ...q, gold_categories: categoryIntents[q.id] }
    : q);
}

export function evaluate(bundle, queries, packed, mode = 'semantic') {
  const { catalog, manifest: { embedding } } = bundle;
  queries = scoringQuestions(queries, bundle.manifest.taxonomy_version);
  const rankings = queries.map(({ query, lang }, i) => {
    const q = normalizeQuery(query);
    return mode === 'semantic' ? rankPacked(bundle, packed[i], 10, lang, q) : rankLexicalFallback(bundle, q, 10, lang);
  });
  const stats = (mode) => {
    const groups = {};
    const add = (g, h1, h5, rr) => {
      groups[g] ??= { n: 0, h1: 0, h5: 0, rr: 0 };
      groups[g].n++; groups[g].h1 += h1; groups[g].h5 += h5; groups[g].rr += rr;
    };
    const topScores = [];
    for (let qi = 0; qi < queries.length; qi++) {
      const q = queries[qi];
      const target = new Set(mode === 'id' ? q.gold_ids : q.gold_categories);
      if (target.size === 0) continue;
      const ranked = rankings[qi];
      topScores.push(ranked[0]?.score ?? 0);
      const rank = ranked.findIndex(r => target.has(mode === 'id' ? r.id : r.category)) + 1;
      const h1 = rank === 1 ? 1 : 0;
      const h5 = rank >= 1 && rank <= 5 ? 1 : 0;
      const rr = rank >= 1 && rank <= 10 ? 1 / rank : 0;
      add('all', h1, h5, rr);
      add(q.lang, h1, h5, rr);
      add(`${q.lang}:${q.bucket}`, h1, h5, rr);
    }
    topScores.sort((a, b) => a - b);
    return { groups, topScores };
  };

  const catStat = stats('cat');
  const idStat = stats('id');
  const r3 = (g, k) => Number((g[k] / g.n).toFixed(4));
  // Stamp strict exact-gold metrics with explicit scope so manifest never overstates quality
  const evalScores = {
    scope: `catalog-${catalog.length}-multilingual-exact-gold`,
    protocol_sha256: protocol(embedding, mode),
    eval_set_size: idStat.groups.all.n,
    eval_set_sha256: digest(JSON.stringify(queries)),
    hit_at_1: r3(idStat.groups.all, 'h1'),
    hit_at_5: r3(idStat.groups.all, 'h5'),
    mrr_at_10: r3(idStat.groups.all, 'rr'),
    ko_hit_at_5: r3(idStat.groups.ko, 'h5'),
    en_hit_at_5: r3(idStat.groups.en, 'h5'),
    ja_hit_at_5: r3(idStat.groups.ja, 'h5'),
    zh_hans_hit_at_5: r3(idStat.groups['zh-hans'], 'h5'),
    zh_hant_hit_at_5: r3(idStat.groups['zh-hant'], 'h5'),
    category_hit_at_5: r3(catStat.groups.all, 'h5'),
    category_mrr_at_10: r3(catStat.groups.all, 'rr'),
  };

  return { evalScores, rankings, idStat, catStat };
}

export async function evalBundle({ input = arg('input') ?? PUB_DIR, questions = arg('questions') ?? EVAL_PATH, embed, output = outPath } = {}) {
  if (embed && stamp && path.resolve(input) === PUB_DIR) throw new Error('Cannot stamp injected evaluation on the published bundle');
  const manifestPath = path.join(input, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const bytes = fs.readFileSync(path.join(input, 'catalog.json'));
  const catalog = JSON.parse(bytes);
  const vecBuf = fs.readFileSync(path.join(input, manifest.artifacts.vectors_file ?? 'vectors_int8.bin'));
  if (digest(bytes) !== manifest.artifacts.catalog_sha256 || digest(vecBuf) !== manifest.artifacts.vectors_sha256 ||
      manifest.count !== catalog.length || vecBuf.length !== catalog.length * manifest.embedding.dims) {
    throw new Error('Catalog or vectors do not match the manifest');
  }
  const matrix = new Int8Array(vecBuf.buffer, vecBuf.byteOffset, vecBuf.byteLength);
  const { model, input_field: field = 'text', query_instruction: inst = '', dims, quantization, exact_tag_boost = 0 } = manifest.embedding;
  const boost = boostArg !== undefined ? Number(boostArg) : exact_tag_boost;

  const queries = fs.readFileSync(questions, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
  const qTexts = queries.map((q) => `${inst}${normalizeQuery(q.query)}`);
  const slug = model.split('/').at(-1).replace(/[^a-z0-9_-]/gi, '_');
  const cacheFile = path.join(CACHE_DIR, `eval_q_${slug}_${queries.length}_${sha(JSON.stringify({ model, qTexts }))}.json`);

  let packed = embed ? null : frozenQuestions(queries, manifest.embedding);
  if (!packed) {
    let qVecs;
    if (embed) {
      qVecs = await embed(qTexts);
    } else if (fs.existsSync(cacheFile)) {
      qVecs = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
    } else {
      if (!process.argv.includes('--live')) throw new Error('No matching query vectors. Use --live to embed queries.');
      fs.mkdirSync(CACHE_DIR, { recursive: true });
      const auth = await discoverAuth();
      qVecs = [];
      for (let i = 0; i < qTexts.length; i += BATCH_SIZE) {
        qVecs.push(...(await embedBatch(auth, model, field, qTexts.slice(i, i + BATCH_SIZE))));
      }
      fs.writeFileSync(cacheFile, JSON.stringify(qVecs));
    }
    packed = qVecs.map(v => quantizeInt8(v, dims, quantization.scale));
  }

  const embedding = { ...manifest.embedding, exact_tag_boost: boost };
  const bundle = { manifest: { ...manifest, embedding }, catalog, vectors: matrix };
  const result = evaluate(bundle, queries, packed);
  const { evalScores, idStat, catStat } = result;
  const pct = (g, k) => g ? `${((g[k] / g.n) * 100).toFixed(1)}%` : 'n/a';

  console.log(`[eval-bundle] ${model} (${dims}d int8, ${catalog.length} items, ${queries.length} queries, exact_tag_boost=${boost})`);
  console.log(
    `  EXACT-GOLD (n=${idStat.groups.all.n}): H@1=${pct(idStat.groups.all, 'h1')} H@5=${pct(idStat.groups.all, 'h5')} MRR@10=${pct(idStat.groups.all, 'rr')}` +
    ` | KO=${pct(idStat.groups.ko, 'h5')} (A=${pct(idStat.groups['ko:direct'], 'h5')} B=${pct(idStat.groups['ko:slang'], 'h5')} C=${pct(idStat.groups['ko:ironic'], 'h5')} D=${pct(idStat.groups['ko:dev'], 'h5')})` +
    ` | EN=${pct(idStat.groups.en, 'h5')} (slang=${pct(idStat.groups['en:slang'], 'h5')})` +
    ` | JA=${pct(idStat.groups.ja, 'h5')} (slang=${pct(idStat.groups['ja:slang'], 'h5')})` +
    ` | ZH-HANS=${pct(idStat.groups['zh-hans'], 'h5')} (slang=${pct(idStat.groups['zh-hans:slang'], 'h5')})` +
    ` | ZH-HANT=${pct(idStat.groups['zh-hant'], 'h5')} (slang=${pct(idStat.groups['zh-hant:slang'], 'h5')})`
  );
  console.log(
    `  CATEGORY   (n=${catStat.groups.all.n}): H@1=${pct(catStat.groups.all, 'h1')} H@5=${pct(catStat.groups.all, 'h5')} MRR@10=${pct(catStat.groups.all, 'rr')}` +
    ` | KO=${pct(catStat.groups.ko, 'h5')} (B=${pct(catStat.groups['ko:slang'], 'h5')} C=${pct(catStat.groups['ko:ironic'], 'h5')})` +
    ` | EN=${pct(catStat.groups.en, 'h5')} | JA=${pct(catStat.groups.ja, 'h5')}` +
    ` | ZH-HANS=${pct(catStat.groups['zh-hans'], 'h5')} | ZH-HANT=${pct(catStat.groups['zh-hant'], 'h5')}`
  );
  const ts = idStat.topScores;
  console.log(`  top1 score quantiles: min=${ts[0].toFixed(3)} p10=${ts[Math.floor(ts.length * 0.1)].toFixed(3)} p50=${ts[Math.floor(ts.length * 0.5)].toFixed(3)} max=${ts.at(-1).toFixed(3)}`);

  if (gate || baselinePath) {
    const base = JSON.parse(fs.readFileSync(baselinePath ?? manifestPath, 'utf8'));
    const previous = base.eval_scores ?? base;
    // Unversioned historical scores may only be compared within the original scope.
    const current = previous.protocol_sha256 ? evalScores : { ...evalScores, protocol_sha256: undefined };
    if (base.embedding && protocol(base.embedding, 'semantic') !== evalScores.protocol_sha256) {
      throw new Error('Incompatible baseline embedding settings');
    }
    checkRegression(previous, current, maxDrop);
    console.log(`  GATE PASS (max_drop=${(maxDrop * 100).toFixed(2)}%p)`);
  }

  if (output) fs.writeFileSync(output, JSON.stringify(evalScores, null, 2) + '\n');
  if (stamp) {
    if (boost !== exact_tag_boost || path.resolve(questions) !== EVAL_PATH) {
      throw new Error('Cannot stamp scores for alternate settings or questions');
    }
    manifest.eval_scores = evalScores;
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
    console.log(`[eval-bundle] Stamped verified eval_scores into ${manifestPath}`);
  }
  return result;
}

if (path.resolve(process.argv[1] ?? '') === import.meta.filename) await evalBundle();
