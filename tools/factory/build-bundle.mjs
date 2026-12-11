/**
 * tools/factory/build-bundle.mjs
 *
 * Data-driven Track 2 bundle builder. Embeds `data/factory/seed_500.json` using any
 * Cloudflare Workers AI embedding model (preset or custom `--model=@cf/...`) and writes
 * the atomic immutable bundle under `data/published/`:
 *   - manifest.json
 *   - catalog.json
 *   - vectors_int8.bin   (dimension-agnostic filename; `manifest.json` owns `dims`)
 * `tags.zh-hant` is derived here from the hand-written `tags.zh-hans` (OpenCC, Taiwan phrasing),
 * plus any extra `zh-hant` tags the seed carries; it serves display and exact/lexical matching, not embeddings.
 *
 * Usage:
 *   pnpm factory:bundle [--model=embeddinggemma-2|bge-m3|@cf/...] [--dims=N] [--bundle-version=YYYY.MM.DD] [--eval=path.json] [--no-cache]
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as OpenCC from 'opencc-js/cn2t';
import { QUANTIZATION_SCALE, buildDocText, quantizeInt8 } from '../../packages/contract/dist/quantization.js';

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

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const CACHE_DIR = path.join(__dirname, '.cache');
const SEED_PATH = path.join(ROOT, 'data/factory/seed_500.json');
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

function withTraditionalTags(item) {
  const hans = item.tags['zh-hans'];
  if (!hans?.length) throw new Error(`${item.id}: missing tags.zh-hans`);
  const hant = [...new Set([...hans.map(toTraditional), ...(item.tags['zh-hant'] ?? [])])];
  return { ...item, tags: { ...item.tags, 'zh-hant': hant } };
}

const sha256Hex = (input) => crypto.createHash('sha256').update(input).digest('hex');

function parseEnvFile(file) {
  if (!fs.existsSync(file)) return {};
  const out = {};
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return out;
}

async function discoverAuth() {
  const env = { ...parseEnvFile(path.join(ROOT, '.env')), ...process.env };
  let token = env.CLOUDFLARE_API_TOKEN || '';
  let accountId = env.CLOUDFLARE_ACCOUNT_ID || '';
  let source = token ? 'env' : '';

  if (!token) {
    for (const rel of ['Library/Preferences/.wrangler/config/default.toml', '.config/.wrangler/config/default.toml']) {
      const cfg = path.join(os.homedir(), rel);
      if (!fs.existsSync(cfg)) continue;
      const m = fs.readFileSync(cfg, 'utf8').match(/oauth_token\s*=\s*"([^"]+)"/);
      if (m) {
        token = m[1];
        source = 'wrangler-oauth';
        break;
      }
    }
  }
  if (!token) throw new Error('Cloudflare credentials not found. Run `npx wrangler login` or set CLOUDFLARE_API_TOKEN.');

  if (!accountId) {
    const res = await fetch('https://api.cloudflare.com/client/v4/accounts', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) throw new Error(`Failed to fetch Cloudflare accounts: HTTP ${res.status}`);
    accountId = (await res.json())?.result?.[0]?.id ?? '';
    if (!accountId) throw new Error('No Cloudflare account found for token');
  }
  return { token, accountId, source };
}

async function embedBatch(auth, texts, attempt = 1) {
  const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${auth.accountId}/ai/run/${preset.model}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${auth.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ [preset.inputField]: texts }),
    signal: AbortSignal.timeout(45000),
  });
  if ((res.status === 429 || res.status >= 500) && attempt <= 4) {
    await new Promise((r) => setTimeout(r, 800 * 2 ** (attempt - 1)));
    return embedBatch(auth, texts, attempt + 1);
  }
  if (!res.ok) throw new Error(`Workers AI HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const json = await res.json();
  const data = json?.result?.data ?? json?.data;
  if (!Array.isArray(data) || data.length !== texts.length) {
    throw new Error(`Unexpected batch response len: got ${data?.length}, expected ${texts.length}`);
  }
  return data.map((row) => (Array.isArray(row) ? row : row.embedding));
}

async function main() {
  if (!fs.existsSync(SEED_PATH)) throw new Error(`Missing ${SEED_PATH}.`);
  const seed = JSON.parse(fs.readFileSync(SEED_PATH, 'utf8'));
  // Embed hand-written tags only: the derived zh-hant copy of zh-hans lowered ko/ja recall in eval.
  const docTexts = seed.map((it) => `${preset.docInstruction}${buildDocText(it)}`);
  const catalog = seed.map(withTraditionalTags);
  const contentHash = sha256Hex(JSON.stringify({ model: preset.model, docTexts })).slice(0, 16);
  const slug = preset.model.split('/').at(-1).replace(/[^a-z0-9_-]/gi, '_');
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const cachePath = path.join(CACHE_DIR, `${slug}_${catalog.length}_${contentHash}.json`);

  let rawVectors;
  if (!noCache && fs.existsSync(cachePath)) {
    console.log(`[build-bundle] Cache hit: ${path.basename(cachePath)}`);
    rawVectors = JSON.parse(fs.readFileSync(cachePath, 'utf8')).vectors;
  } else {
    const auth = await discoverAuth();
    console.log(`[build-bundle] Embedding ${catalog.length} items via ${preset.model} (field=${preset.inputField}, auth=${auth.source})...`);
    rawVectors = [];
    for (let i = 0; i < docTexts.length; i += BATCH_SIZE) {
      rawVectors.push(...(await embedBatch(auth, docTexts.slice(i, i + BATCH_SIZE))));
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
  const catalogBuf = Buffer.from(JSON.stringify(catalog, null, 2) + '\n', 'utf8');

  const evalScores = evalPath && fs.existsSync(evalPath)
    ? JSON.parse(fs.readFileSync(evalPath, 'utf8'))
    : { scope: 'unscored', eval_set_size: 0, hit_at_1: 0, hit_at_5: 0, mrr_at_10: 0 };

  const manifest = {
    schema_version: '1.0.0',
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
    artifacts: {
      vectors_file: VECTORS_FILE,
      catalog_sha256: sha256Hex(catalogBuf),
      vectors_sha256: sha256Hex(vectorsBuf),
      vectors_byte_length: vectorsBuf.byteLength,
    },
    eval_scores: evalScores,
  };

  fs.mkdirSync(PUB_DIR, { recursive: true });
  fs.writeFileSync(path.join(PUB_DIR, 'catalog.json'), catalogBuf);
  fs.writeFileSync(path.join(PUB_DIR, VECTORS_FILE), vectorsBuf);
  fs.writeFileSync(path.join(PUB_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

  console.log(`[build-bundle] OK — v${bundleVersion} | ${preset.model} (${dims}d int8)`);
  console.log(`  data/published/catalog.json     ${(catalogBuf.byteLength / 1024).toFixed(1)} KB`);
  console.log(`  data/published/${VECTORS_FILE} ${(vectorsBuf.byteLength / 1024).toFixed(1)} KB`);
}

main().catch((err) => {
  console.error('[build-bundle] ERROR:', err);
  process.exit(1);
});
