import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import { buildDocText, CatalogSchema, ManifestSchema, normalizeQuery, quantizeInt8, splitCaption } from '../../../packages/contract/dist/index.js';
import { display, readSource, SOURCE, writeBundle } from '../build-bundle.mjs';
export { display };
import { evaluate, frozenQuestions, rankPacked, rankLexicalFallback } from '../eval-bundle.mjs';
import { checkRegression } from '../eval-gate.mjs';
import { root, fixtures, hash, sha, json, write, langs } from './state.mjs';

const data = path.join(root, 'data');
const published = path.join(data, 'published');
const golden = path.join(data, 'factory/eval_golden.jsonl');
const source = path.join(data, 'factory/seed_500.json');
const seedManifest = path.join(fixtures, 'seed-manifest.json');
const seedVectors = path.join(fixtures, 'seed.int8');
const names = ['catalog.json', 'vectors_int8.bin', 'manifest.json'];
const bytes = f => fs.readFileSync(f);
const bundleHashes = dir => names.map(f => sha(bytes(path.join(dir, f))));
// Trusted original catalog, vectors, settings, hand-written seed and golden questions.
export const fingerprint = () => hash([
  json(seedManifest).artifacts.catalog_sha256, sha(bytes(seedVectors)), sha(bytes(seedManifest)), sha(bytes(source)), sha(bytes(golden)),
]);
const catalogFingerprint = (hashes, sourceHash) => hash([...hashes, sourceHash, sha(bytes(golden))]);
export const currentFingerprint = () => catalogFingerprint(bundleHashes(published), sha(bytes(SOURCE)));
export const exact = text => text.normalize('NFC').replace(/\s/gu, '');
export const lexical = (catalog, q) => rankLexicalFallback({ catalog }, normalizeQuery(q), 5).map(x => x.id);
export const docKey = (item, settings) => hash([settings, buildDocText(item)]);
// A curated catalog may have gaps. Appending at catalog.length can reuse a live ID.
export const lastId = catalog => catalog.reduce((max, { id }) => Math.max(max, Number(/^kao_(\d+)$/.exec(id)?.[1] ?? 0)), 0);
export const script = {
  ko: /[가-힣ㄱ-ㅎㅏ-ㅣ]/u, en: /[a-z]/iu, ja: /[ぁ-ヿ一-鿿]/u,
  'zh-hans': /[一-鿿]/u, 'zh-hant': /[一-鿿]/u,
};

export function missingTags(catalog, entries = catalog) {
  const cache = new Map();
  const missing = [];
  for (const { id, tags } of entries) {
    for (const lang of langs) {
      const found = tags[lang].some(term => {
        if (!script[lang].test(term)) return false;
        const q = normalizeQuery(term);
        if (!cache.has(q)) cache.set(q, lexical(catalog, q));
        return cache.get(q).includes(id);
      });
      if (!found) missing.push({ id, lang });
    }
  }
  return missing;
}

export function inspectCatalog(catalog) {
  CatalogSchema.parse(catalog);
  for (const f of [x => x.id, x => exact(x.text), x => x.caption.trim().toLowerCase()]) {
    assert.equal(new Set(catalog.map(f)).size, catalog.length, 'Duplicate item');
  }
  for (const { tags, caption } of catalog) {
    assert(langs.every(l => tags[l]?.length && tags[l].every(t => t.trim())), 'Incomplete tags');
    const { ko, en } = splitCaption(caption);
    assert(/[가-힣]/u.test(ko) && /[a-z]/i.test(en) && !/[가-힣]/u.test(en), 'Missing caption language');
  }
}

export function baseline() {
  const id = fingerprint();
  assert.equal(id, '142fe7e05b20a3306782022184fbafaf9bdccffb3b272446f7b5bbdb4b2109b7', 'STALE: rebuild and verify baseline fixtures');
  const manifest = json(seedManifest);
  const seed = json(source);
  const catalog = display(seed);
  const vectors = bytes(seedVectors);
  assert.equal(sha(JSON.stringify(catalog, null, 2) + '\n'), manifest.artifacts.catalog_sha256, 'Seed archive changed');
  const { embedding, eval_scores } = manifest;
  const { dims } = embedding;
  const questions = bytes(golden).toString().trim().split(/\r?\n/).map(s => JSON.parse(s));
  const packed = frozenQuestions(questions, embedding);
  assert(packed, 'The seed baseline must match the frozen queries');
  inspectCatalog(catalog);
  const rows = new Map(seed.map((item, i) => [docKey(item, embedding), vectors.subarray(i * dims, (i + 1) * dims)]));
  const bundle = { manifest, catalog, vectors: new Int8Array(vectors) };
  const semantic = evaluate(bundle, questions, packed);
  const literal = evaluate(bundle, questions, null, 'lexical');
  assert.deepEqual(semantic.rankings.map(top => hash(top.map(x => x.id))), json(path.join(fixtures, 'top10-hashes.json')));
  for (const [key, value] of Object.entries(eval_scores)) assert.equal(semantic.evalScores[key], value, key);
  return { id, manifest, catalog, seed, embedding, rows, questions, packed, semantic, literal, vectors };
}

// Refresh from the deployed candidate, while initial runs and the recorded pilot
// remain reproducible against the untouched 500-item checkpoint.
export function currentBaseline() {
  return loadBaseline(published, SOURCE, currentFingerprint());
}

// Fast loader for biweekly runs: verifies artifact hashes, schemas, and vector row
// alignment without re-scoring 216 golden queries on the already-published bundle.
export function loadCurrentBundle(dir = published, file = SOURCE, opts = {}) {
  const files = names.map(name => bytes(path.join(dir, name)));
  const hashes = files.map(sha);
  const { seed, aliases, sourceHash } = readSource(file);
  const id = catalogFingerprint(hashes, sourceHash);
  if ('expectedId' in opts) assert.equal(id, opts.expectedId, 'STALE: baseline fingerprint mismatch');
  const [catalogBytes, vectors, manifestBytes] = files;
  const manifest = JSON.parse(manifestBytes);
  ManifestSchema.parse(manifest);
  const { embedding, artifacts } = manifest;
  assert.equal(artifacts.source_sha256, sourceHash, 'Stale source');
  assert.equal(artifacts.vectors_file, names[1]);
  assert.equal(artifacts.vectors_byte_length, vectors.length);
  assert.equal(hashes[1], artifacts.vectors_sha256);
  assert.equal(vectors.length, seed.length * embedding.dims);
  assert.equal(seed.length, manifest.count);
  const catalog = display(seed, aliases);
  assert.equal(hashes[0], artifacts.catalog_sha256);
  assert.deepEqual(catalog, JSON.parse(catalogBytes));
  inspectCatalog(catalog);
  const rows = new Map(seed.map((item, i) => [docKey(item, embedding),
    vectors.subarray(i * embedding.dims, (i + 1) * embedding.dims)]));
  const questions = bytes(golden).toString().trim().split(/\r?\n/).map(s => JSON.parse(s));
  const packed = frozenQuestions(questions, embedding);
  assert(packed, 'Missing frozen golden query vectors');
  return { id, manifest, catalog, seed, embedding, rows, aliases, questions, packed, vectors: new Int8Array(vectors) };
}

// Compare against the exact inputs recorded by an earlier run. Never create the
// archive or make it the target of currentFingerprint()'s staging check.
export function snapshotBaseline(dir, expectedId) {
  const target = path.resolve(dir);
  const real = fs.realpathSync(target);
  // macOS resolves /tmp and /var through /private.
  assert(real === target || real === '/private' + target, 'Symlink in snapshot directory');
  for (const name of [...names, 'catalog.jsonl']) {
    assert(fs.lstatSync(path.join(real, name)).isFile(), 'Symlink or non-file in snapshot');
  }
  return loadBaseline(real, path.join(real, 'catalog.jsonl'), expectedId);
}

function loadBaseline(dir, file, expectedId) {
  const loaded = loadCurrentBundle(dir, file, { expectedId });
  const base = baseline();
  assert.deepEqual(loaded.embedding, base.embedding, 'Rebuild the frozen question vectors before changing models');
  const bundle = { manifest: loaded.manifest, catalog: loaded.catalog, vectors: loaded.vectors };
  const semantic = evaluate(bundle, loaded.questions, loaded.packed);
  const literal = evaluate(bundle, loaded.questions, null, 'lexical');
  assert.deepEqual(semantic.evalScores, loaded.manifest.eval_scores, 'Stale evaluation');
  // The benchmark compares against the frozen seed even after multiple
  // releases. Charge earlier MRR losses against the same one-point budget.
  const pressure = {};
  for (const [mode, result] of Object.entries({ semantic, literal })) {
    for (const [field, metric] of [['id', 'mrr_at_10'], ['category', 'category_mrr_at_10']]) {
      const drop = base[mode].evalScores[metric] - result.evalScores[metric];
      pressure[mode + '-' + field] = Math.max(0, drop) * loaded.questions.length;
    }
  }
  return { ...loaded, semantic, literal, pressure };
}

export async function assemble(base, seed, aliases, embed) {
  const { embedding: e } = base;
  const catalog = display(seed, [...(base.aliases ?? []), ...aliases]);
  inspectCatalog(catalog);
  const keys = seed.map(item => docKey(item, e));
  const missing = seed.filter((_, i) => !base.rows.has(keys[i]));
  if (missing.length) {
    const values = await embed(missing.map(x => e.doc_instruction + buildDocText(x)));
    assert.equal(values.length, missing.length);
    for (const [i, item] of missing.entries()) base.rows.set(docKey(item, e), pack(values[i], e));
  }
  const vectors = new Int8Array(Buffer.concat(keys.map(k => base.rows.get(k))));
  const manifest = { ...base.manifest, count: catalog.length };
  return { manifest, catalog, vectors };
}

export function pack(values, settings) {
  assert.equal(values.length, settings.raw_dims, 'Unexpected vector size');
  return Buffer.from(quantizeInt8(values, settings.dims, settings.quantization.scale));
}

export function mapping(base, seed, vectors) {
  const rows = seed.map((item, i) => {
    const input = docKey(item, base.embedding);
    const row = base.rows.get(input);
    const d = base.embedding.dims;
    assert(row && row.equals(Buffer.from(vectors.buffer, vectors.byteOffset + i * d, d)), 'Vector row mismatch');
    return [item.id, input, sha(row)];
  });
  assert.equal(vectors.length, rows.length * base.embedding.dims);
  return rows;
}

export function compare(base, bundle) {
  const changes = {};
  for (const [key, mode] of [['literal', 'lexical'], ['semantic', 'semantic']]) {
    const before = base[key];
    const current = evaluate(bundle, base.questions, base.packed, mode);
    checkRegression(before.evalScores, current.evalScores);
    const locales = Object.fromEntries(langs.map(l => [l, { lost: [], gained: [] }]));
    base.questions.forEach((q, i) => {
      const hit = r => r.rankings[i].slice(0, 5).some(x => q.gold_ids.includes(x.id));
      if (hit(before) !== hit(current)) locales[q.lang][hit(before) ? 'lost' : 'gained'].push(q.id);
    });
    for (const [lang, { lost, gained }] of Object.entries(locales)) {
      assert(lost.length <= gained.length, `Regression in ${mode} ${lang}: ${lost.join(',')}`);
    }
    changes[key] = { scores: current.evalScores, locales };
  }
  return changes;
}

export async function queryRanker(base, embed, phrases) {
  const e = base.embedding;
  const missing = [...new Set(phrases.map(normalizeQuery))];
  const vectors = await embed(missing.map(q => e.query_instruction + q));
  assert.equal(missing.length, vectors.length);
  const lookup = new Map(missing.map((q, i) => [q, new Int8Array(pack(vectors[i], e))]));
  return (bundle, query, lang) => {
    const q = normalizeQuery(query);
    return rankPacked(bundle, lookup.get(q), 5, lang, q).map(x => x.id);
  };
}

// Current-catalog runs may only append. The original seed audit can still
// repair an entry before its first release.
export function checkAppend(base, seed, bundle) {
  assert(isDeepStrictEqual(seed.slice(0, base.seed.length), base.seed), 'Existing source changed');
  assert(isDeepStrictEqual(bundle.catalog.slice(0, base.catalog.length), base.catalog), 'Existing lookup changed');
  const prefix = bundle.vectors.subarray(0, base.vectors.length);
  assert(Buffer.from(prefix).equals(Buffer.from(base.vectors)), 'Existing vectors changed');
}

// Serialize to a new temporary directory, then read back exactly what would ship.
export function stage(base, dir, seed, aliases, bundle, scores, sourceHash) {
  assert.equal(base.aliases ? currentFingerprint() : fingerprint(), base.id, 'STALE');
  if (base.aliases) checkAppend(base, seed, bundle);
  assert.deepEqual(bundle.catalog, display(seed, [...(base.aliases ?? []), ...aliases]));
  assert.deepEqual(bundle.manifest.embedding, base.embedding);
  const rows = mapping(base, seed, bundle.vectors);
  inspectCatalog(bundle.catalog);
  const verified = compare(base, bundle);
  assert.deepEqual(scores, verified, 'Stale evaluation');
  const manifest = writeBundle(dir, bundle.catalog, Buffer.from(bundle.vectors), {
    ...bundle.manifest,
    bundle_version: new Date().toISOString().slice(0, 10).replaceAll('-', '.') + '.' + seed.length,
    eval_scores: scores.semantic.scores,
  }, sourceHash);
  ManifestSchema.parse(manifest);
  assert.equal(manifest.eval_scores.eval_set_size, base.questions.length);
  execFileSync(process.execPath, [path.join(root, 'packages/contract/dist/validate-bundle.js'), dir], { stdio: 'pipe' });
  const hashes = bundleHashes(dir);
  assert.equal(hashes[0], manifest.artifacts.catalog_sha256);
  assert.equal(hashes[1], manifest.artifacts.vectors_sha256);
  assert.deepEqual(json(path.join(dir, names[0])), bundle.catalog);
  assert.deepEqual(json(path.join(dir, names[2])), manifest);
  mapping(base, seed, bytes(path.join(dir, names[1])));
  write(path.join(dir, 'receipt.json'), { base: base.id, rows, hashes, scores });
  return hashes;
}

