/**
 * tools/factory/eval-bundle.mjs
 *
 * Scores the published bundle (`data/published/`) using `int8` cosine similarity plus
 * `manifest.embedding.exact_tag_boost` (override with `--boost=0` for pure cosine) against `data/factory/eval_golden.jsonl`.
 * Optionally writes the verified `eval_scores` JSON (`--out=path.json`) or updates
 * `data/published/manifest.json` in place (`--stamp`).
 *
 * Reports both:
 *   - Strict exact-item match (`gold_ids`: surviving gold glyphs across all 500 items)
 *   - Category match (`gold_categories`: accounts for valid newly added items in 500-item pool)
 */

import crypto from 'node:crypto';
import { checkRegression } from './eval-gate.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { quantizeInt8, scoreAllInt8 } from '../../packages/contract/dist/quantization.js';
import { hasExactTag, normalizeQuery } from '../../packages/contract/dist/text.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const PUB_DIR = path.join(ROOT, 'data/published');
const EVAL_PATH = path.join(ROOT, 'data/factory/eval_golden.jsonl');
const CACHE_DIR = path.join(__dirname, '.cache');
const BATCH_SIZE = 24;

const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const stamp = process.argv.includes('--stamp');
const gate = process.argv.includes('--gate');
const baselinePath = arg('baseline');
const maxDrop = arg('max-drop') !== undefined ? Number(arg('max-drop')) : 0.01;
const boostArg = arg('boost');
const outPath = arg('out');
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);

async function discoverAuth() {
  let token = process.env.CLOUDFLARE_API_TOKEN || '';
  let accountId = process.env.CLOUDFLARE_ACCOUNT_ID || '';
  if (!token) {
    for (const rel of ['Library/Preferences/.wrangler/config/default.toml', '.config/.wrangler/config/default.toml']) {
      const cfg = path.join(os.homedir(), rel);
      if (!fs.existsSync(cfg)) continue;
      const m = fs.readFileSync(cfg, 'utf8').match(/oauth_token\s*=\s*"([^"]+)"/);
      if (m) { token = m[1]; break; }
    }
  }
  if (!token) throw new Error('Cloudflare credentials not found. Run `npx wrangler login` or set CLOUDFLARE_API_TOKEN.');
  if (!accountId) {
    const res = await fetch('https://api.cloudflare.com/client/v4/accounts', { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) throw new Error(`Cloudflare accounts HTTP ${res.status}`);
    accountId = (await res.json())?.result?.[0]?.id ?? '';
  }
  return { token, accountId };
}

async function embedBatch(auth, model, field, texts, attempt = 1) {
  const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${auth.accountId}/ai/run/${model}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${auth.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ [field]: texts }),
    signal: AbortSignal.timeout(45000),
  });
  if ((res.status === 429 || res.status >= 500) && attempt <= 4) {
    await new Promise((r) => setTimeout(r, 800 * 2 ** (attempt - 1)));
    return embedBatch(auth, model, field, texts, attempt + 1);
  }
  if (!res.ok) throw new Error(`Workers AI HTTP ${res.status}: ${(await res.text()).slice(0, 240)}`);
  const json = await res.json();
  const data = json?.result?.data ?? json?.data;
  return data.map((row) => (Array.isArray(row) ? row : row.embedding));
}

const manifestPath = path.join(PUB_DIR, 'manifest.json');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const catalog = JSON.parse(fs.readFileSync(path.join(PUB_DIR, 'catalog.json'), 'utf8'));
const vecBuf = fs.readFileSync(path.join(PUB_DIR, manifest.artifacts.vectors_file ?? 'vectors_int8.bin'));
const matrix = new Int8Array(vecBuf.buffer, vecBuf.byteOffset, vecBuf.byteLength);
const { model, input_field: field = 'text', query_instruction: inst = '', dims, quantization, exact_tag_boost = 0 } = manifest.embedding;
const boost = boostArg !== undefined ? Number(boostArg) : exact_tag_boost;

const queries = fs.readFileSync(EVAL_PATH, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
const qTexts = queries.map((q) => `${inst}${normalizeQuery(q.query)}`);
const slug = model.split('/').at(-1).replace(/[^a-z0-9_-]/gi, '_');
fs.mkdirSync(CACHE_DIR, { recursive: true });
const cacheFile = path.join(CACHE_DIR, `eval_q_${slug}_${queries.length}_${sha(JSON.stringify({ model, qTexts }))}.json`);

let qVecs;
if (fs.existsSync(cacheFile)) {
  qVecs = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
} else {
  const auth = await discoverAuth();
  qVecs = [];
  for (let i = 0; i < qTexts.length; i += BATCH_SIZE) {
    qVecs.push(...(await embedBatch(auth, model, field, qTexts.slice(i, i + BATCH_SIZE))));
  }
  fs.writeFileSync(cacheFile, JSON.stringify(qVecs));
}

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
    const nq = normalizeQuery(q.query);
    const scores = scoreAllInt8(quantizeInt8(qVecs[qi], dims, quantization.scale), matrix, catalog.length, dims);
    const ranked = catalog
      .map((it, i) => ({ it, s: scores[i] + (boost > 0 && hasExactTag(nq, it.tags) ? boost : 0) }))
      .sort((a, b) => b.s - a.s || a.it.id.localeCompare(b.it.id));
    topScores.push(ranked[0].s);
    const rank = ranked.findIndex((r) => target.has(mode === 'id' ? r.it.id : r.it.category)) + 1;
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
const pct = (g, k) => `${((g[k] / g.n) * 100).toFixed(1)}%`;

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

// Stamp strict exact-gold metrics with explicit scope so manifest never overstates quality
const evalScores = {
  scope: `catalog-${catalog.length}-multilingual-exact-gold`,
  eval_set_size: idStat.groups.all.n,
  eval_set_sha256: crypto.createHash('sha256').update(JSON.stringify(queries)).digest('hex'),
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

if (gate || baselinePath) {
  const base = JSON.parse(fs.readFileSync(baselinePath ?? manifestPath, 'utf8'));
  checkRegression(base.eval_scores ?? base, evalScores, maxDrop);
  console.log(`  GATE PASS (max_drop=${(maxDrop * 100).toFixed(2)}%p)`);
}

if (outPath) fs.writeFileSync(outPath, JSON.stringify(evalScores, null, 2) + '\n');
if (stamp) {
  manifest.eval_scores = evalScores;
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
  console.log(`[eval-bundle] Stamped verified eval_scores into ${manifestPath}`);
}
