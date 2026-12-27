/**
 * tools/factory/build-bundle.mjs
 *
 * Data-driven Track 2 bundle builder. Reads the curated JSONL and reuses its verified packed vectors, or embeds it with a
 * Cloudflare Workers AI embedding model (preset or custom `--model=@cf/...`) and writes
 * the atomic immutable bundle under `data/published/`:
 *   - manifest.json
 *   - catalog.json
 *   - vectors_int8.bin   (dimension-agnostic filename; `manifest.json` owns `dims`)
 * `tags.zh-hant` is derived here from the hand-written `tags.zh-hans` (OpenCC, Taiwan phrasing),
 * plus any extra handwritten `zh-hant` tags. Only derived tags are excluded from embeddings.
 *
 * Usage:
 *   pnpm factory:bundle [--model=embeddinggemma-2|bge-m3|@cf/...] [--dims=N] [--bundle-version=YYYY.MM.DD] [--eval=path.json] [--no-cache]
 */

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { discoverAuth, embedBatch } from './embeddings.mjs';
import * as OpenCC from 'opencc-js/cn2t';
import { QUANTIZATION_SCALE, buildDocText, quantizeInt8 } from '../../packages/contract/dist/quantization.js';
import { TAXONOMY_VERSION } from '../../packages/contract/dist/display.js';

const PRESETS = {
  'embeddinggemma-2': {
    model: '@cf/google/embeddinggemma-2',
    inputField: 'input',
    docInstruction: 'title: none | text: ',
    queryInstruction: 'task: search result | query: ',
    rawDims: 768,
    scoreThresholds: { zero_hit: 0.64, low_score: 0.7 },
    exactTagBoost: 0.05,
  },
  'bge-m3': {
    model: '@cf/baai/bge-m3',
    inputField: 'text',
    docInstruction: '',
    queryInstruction: '',
    rawDims: 1024,
    scoreThresholds: { zero_hit: 0.34, low_score: 0.45 },
  },
};

const ROOT = path.resolve(import.meta.dirname, '../..');
const CACHE_DIR = path.join(import.meta.dirname, '.cache');
export const SOURCE = path.join(ROOT, 'data/factory/catalog.jsonl');
const PUB_DIR = path.join(ROOT, 'data/published');
const VECTORS_FILE = 'vectors_int8.bin';
const BATCH_SIZE = 16;

const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const noCache = process.argv.includes('--no-cache');
const modelKey = arg('model') ?? 'embeddinggemma-2';
const preset = PRESETS[modelKey] ?? {
  model: modelKey,
  inputField: arg('input-field') ?? 'text',
  docInstruction: arg('doc-inst') ?? '',
  queryInstruction: arg('query-inst') ?? '',
  rawDims: Number(arg('raw-dims') ?? 0),
};
const bundleVersion = arg('bundle-version') ?? new Date().toISOString().slice(0, 10).replace(/-/g, '.');
const exactTagBoost = arg('exact-tag-boost') !== undefined ? Number(arg('exact-tag-boost')) : (preset.exactTagBoost ?? 0);
const evalPath = arg('eval');

const toTraditional = OpenCC.Converter({ from: 'cn', to: 'twp' });

export function withTraditionalTags(item) {
  const hans = item.tags['zh-hans'];
  if (!hans?.length) throw new Error(`${item.id}: missing tags.zh-hans`);
  const hant = [...new Set([...hans.map(toTraditional), ...(item.tags['zh-hant'] ?? [])])];
  return { ...item, tags: { ...item.tags, 'zh-hant': hant } };
}

const sha256Hex = (input) => crypto.createHash('sha256').update(input).digest('hex');

// The JSONL retains hand-authored tags separately from search-only aliases and
// provenance. An explicit JSON seed remains supported for isolated experiments.
export function readSource(file = SOURCE) {
  const raw = fs.readFileSync(file);
  const sourceHash = sha256Hex(raw);
  if (!file.endsWith('.jsonl')) return { seed: JSON.parse(raw), aliases: [], sourceHash };
  const seed = [];
  const aliases = [];
  for (const line of raw.toString().trim().split(/\r?\n/)) {
    const { item, lookup = [] } = JSON.parse(line);
    seed.push(item);
    for (const alias of lookup) aliases.push({ ...alias, id: item.id });
  }
  return { seed, aliases, sourceHash };
}

export function display(seed, aliases = []) {
  const catalog = seed.map(withTraditionalTags);
  const byId = new Map(catalog.map(x => [x.id, x]));
  for (const { id, lang, term, replace } of aliases) {
    const item = byId.get(id);
    assert(item && Object.hasOwn(item.tags, lang) && term.trim(), 'Invalid search alias');
    const tags = item.tags[lang];
    if (replace) assert(tags.includes(replace), 'Missing alias target');
    item.tags[lang] = [...new Set([...tags.filter(t => t !== replace), term])];
  }
  return catalog;
}

function reusePublished(sourceHash, catalog, output) {
  const file = path.join(PUB_DIR, 'manifest.json');
  if (!fs.existsSync(file)) return false;
  const previous = JSON.parse(fs.readFileSync(file));
  const { embedding, artifacts } = previous;
  if (artifacts.source_sha256 !== sourceHash || embedding.model !== preset.model ||
      embedding.dims !== Number(arg('dims') ?? preset.rawDims) ||
      embedding.exact_tag_boost !== exactTagBoost || embedding.input_field !== preset.inputField ||
      embedding.doc_instruction !== preset.docInstruction || embedding.query_instruction !== preset.queryInstruction) return false;
  const vectors = fs.readFileSync(path.join(PUB_DIR, VECTORS_FILE));
  assert.equal(sha256Hex(vectors), artifacts.vectors_sha256, 'Packed vectors do not match the manifest');
  assert.equal(vectors.length, catalog.length * embedding.dims);
  assert.equal(sha256Hex(JSON.stringify(catalog, null, 2) + '\n'), artifacts.catalog_sha256, 'Source no longer reproduces catalog');
  if (arg('bundle-version')) previous.bundle_version = bundleVersion;
  if (evalPath) previous.eval_scores = JSON.parse(fs.readFileSync(evalPath));
  console.log('[build-bundle] Reusing verified int8 rows for ' + catalog.length + ' items');
  return writeBundle(output, catalog, vectors, previous, sourceHash);
}


export async function buildBundle({ input = arg('seed') ?? SOURCE, output = arg('output') ?? PUB_DIR, embed } = {}) {
  if (embed && path.resolve(output) === PUB_DIR) throw new Error('Injected embeddings require an isolated output');
  if (!fs.existsSync(input)) throw new Error(`Missing ${input}.`);
  const { seed, aliases, sourceHash } = readSource(input);
  const catalog = display(seed, aliases);
  if (!embed && !noCache && path.resolve(input) === SOURCE) {
    const reused = reusePublished(sourceHash, catalog, output);
    if (reused) return reused;
  }
  // Embed hand-written tags only: the derived zh-hant copy of zh-hans lowered ko/ja recall in eval.
  const docTexts = seed.map((it) => `${preset.docInstruction}${buildDocText(it)}`);
  const contentHash = sha256Hex(JSON.stringify({ model: preset.model, docTexts })).slice(0, 16);
  const slug = preset.model.split('/').at(-1).replace(/[^a-z0-9_-]/gi, '_');
  if (!embed) fs.mkdirSync(CACHE_DIR, { recursive: true });
  const cachePath = path.join(CACHE_DIR, `${slug}_${catalog.length}_${contentHash}.json`);

  let rawVectors;
  if (embed) {
    rawVectors = await embed(docTexts);
  } else if (!noCache && fs.existsSync(cachePath)) {
    console.log(`[build-bundle] Cache hit: ${path.basename(cachePath)}`);
    rawVectors = JSON.parse(fs.readFileSync(cachePath, 'utf8')).vectors;
  } else {
    if (!process.argv.includes('--live')) {
      throw new Error('No matching vector cache. Pass --live to request Workers AI embeddings.');
    }
    const auth = await discoverAuth();
    console.log(`[build-bundle] Embedding ${catalog.length} items via ${preset.model} (field=${preset.inputField})...`);
    rawVectors = [];
    for (let i = 0; i < docTexts.length; i += BATCH_SIZE) {
      rawVectors.push(...(await embedBatch(auth, preset.model, preset.inputField, docTexts.slice(i, i + BATCH_SIZE))));
      if ((i / BATCH_SIZE) % 6 === 0 || i + BATCH_SIZE >= docTexts.length) {
        console.log(`  embedded ${rawVectors.length} / ${docTexts.length}`);
      }
    }
    fs.writeFileSync(cachePath, JSON.stringify({ model: preset.model, count: rawVectors.length, vectors: rawVectors }));
  }

  const rawDims = preset.rawDims || rawVectors[0].length;
  const dims = Number(arg('dims') ?? rawDims);
  const packed = new Int8Array(catalog.length * dims);
  for (let i = 0; i < catalog.length; i++) {
    packed.set(quantizeInt8(rawVectors[i], dims, QUANTIZATION_SCALE), i * dims);
  }

  const vectorsBuf = Buffer.from(packed.buffer, packed.byteOffset, packed.byteLength);
  const evalScores = evalPath && fs.existsSync(evalPath)
    ? JSON.parse(fs.readFileSync(evalPath, 'utf8'))
    : { scope: 'unscored', eval_set_size: 0, hit_at_1: 0, hit_at_5: 0, mrr_at_10: 0 };

  const metadata = {
    schema_version: '1.0.0',
    ...(catalog[0]?.topics && { taxonomy_version: TAXONOMY_VERSION }),
    bundle_version: bundleVersion,
    count: catalog.length,
    embedding: {
      model: preset.model,
      input_field: preset.inputField,
      doc_instruction: preset.docInstruction,
      query_instruction: preset.queryInstruction,
      raw_dims: rawDims,
      dims,
      quantization: { dtype: 'int8', scale: QUANTIZATION_SCALE, renormalize_after_truncate: true },
      ...(preset.scoreThresholds ? { score_thresholds: preset.scoreThresholds } : {}),
      exact_tag_boost: exactTagBoost,
    },
    eval_scores: evalScores,
  };
  const manifest = writeBundle(output, catalog, vectorsBuf, metadata, sourceHash);
  if (embed) return manifest;
  console.log(`[build-bundle] OK — v${bundleVersion} | ${preset.model} (${dims}d int8)`);
  console.log(`  ${path.join(output, 'catalog.json')}     ${(fs.statSync(path.join(output, 'catalog.json')).size / 1024).toFixed(1)} KB`);
  console.log(`  ${path.join(output, VECTORS_FILE)} ${(vectorsBuf.byteLength / 1024).toFixed(1)} KB`);
}

export function writeBundle(output, catalog, vectorsBuf, metadata, sourceHash) {
  const catalogBuf = Buffer.from(JSON.stringify(catalog, null, 2) + '\n', 'utf8');

  const manifest = {
    ...metadata,
    artifacts: {
      ...(sourceHash && { source_sha256: sourceHash }),
      vectors_file: VECTORS_FILE,
      catalog_sha256: sha256Hex(catalogBuf),
      vectors_sha256: sha256Hex(vectorsBuf),
      vectors_byte_length: vectorsBuf.byteLength,
    },
  };

  fs.mkdirSync(output, { recursive: true });
  fs.writeFileSync(path.join(output, 'catalog.json'), catalogBuf);
  fs.writeFileSync(path.join(output, VECTORS_FILE), vectorsBuf);
  fs.writeFileSync(path.join(output, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

  return manifest;
}

if (path.resolve(process.argv[1] ?? '') === import.meta.filename) buildBundle().catch((err) => {
  console.error('[build-bundle] ERROR:', err);
  process.exit(1);
});
