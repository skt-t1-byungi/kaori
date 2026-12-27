import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { int8RowNorm, QUANTIZATION_SCALE } from './quantization.js';
import { CatalogSchema, ManifestSchema } from './schemas.js';
import { checkKaomojiHygiene, hasPictographicEmoji } from './text.js';

const bundleDir = process.argv[2]
  ? path.resolve(process.argv[2])
  : path.resolve(import.meta.dirname, '../../../data/published');

const sha256Hex = (buf: Buffer): string => crypto.createHash('sha256').update(buf).digest('hex');

function fail(messages: string[]): never {
  console.error(`[validate-bundle] FAILED (${messages.length} error(s)):`);
  for (const m of messages.slice(0, 40)) console.error(`  - ${m}`);
  if (messages.length > 40) console.error(`  ... and ${messages.length - 40} more`);
  process.exit(1);
}

const errors: string[] = [];
const check = (cond: boolean, msg: string) => {
  if (!cond) errors.push(msg);
};

const manifestPath = path.join(bundleDir, 'manifest.json');
const catalogPath = path.join(bundleDir, 'catalog.json');
if (!fs.existsSync(manifestPath)) fail([`Missing ${manifestPath}`]);
if (!fs.existsSync(catalogPath)) fail([`Missing ${catalogPath}`]);

const manifestRes = ManifestSchema.safeParse(JSON.parse(fs.readFileSync(manifestPath, 'utf8')));
if (!manifestRes.success) {
  fail(manifestRes.error.issues.map((i) => `manifest.${i.path.join('.')}: ${i.message}`));
}
const manifest = manifestRes.data;
const { dims, raw_dims: rawDims } = manifest.embedding;
check(dims <= rawDims, `manifest.embedding.dims (${dims}) > raw_dims (${rawDims})`);

if (manifest.artifacts.vectors_file !== 'vectors_int8.bin') fail(['Worker expects vectors_int8.bin']);
const vectorsPath = path.join(bundleDir, manifest.artifacts.vectors_file);
if (!fs.existsSync(vectorsPath)) fail([`Missing ${vectorsPath}`]);

const catalogBuf = fs.readFileSync(catalogPath);
const vectorsBuf = fs.readFileSync(vectorsPath);
const catalogRes = CatalogSchema.safeParse(JSON.parse(catalogBuf.toString('utf8')));
if (!catalogRes.success) {
  fail(catalogRes.error.issues.map((i) => `catalog.${i.path.join('.')}: ${i.message}`));
}
const catalog = catalogRes.data;

const expectedBytes = catalog.length * dims;
check(catalog.length === manifest.count, `manifest.count (${manifest.count}) !== catalog.length (${catalog.length})`);
check(vectorsBuf.byteLength === expectedBytes, `vectors byteLength (${vectorsBuf.byteLength}) !== expected ${expectedBytes}`);
check(
  manifest.artifacts.vectors_byte_length === vectorsBuf.byteLength,
  `manifest.artifacts.vectors_byte_length (${manifest.artifacts.vectors_byte_length}) !== actual ${vectorsBuf.byteLength}`,
);
check(sha256Hex(catalogBuf) === manifest.artifacts.catalog_sha256, 'catalog_sha256 mismatch');
check(sha256Hex(vectorsBuf) === manifest.artifacts.vectors_sha256, 'vectors_sha256 mismatch');

const seenIds = new Set<string>();
const seenExact = new Set<string>();
const seenNorm = new Set<string>();
const seenCaptions = new Set<string>();

for (const item of catalog) {
  check(!!manifest.taxonomy_version === !!item.topics, `${item.id}: taxonomy_version and browse annotations must be present together`);
  check(!seenIds.has(item.id), `Duplicate id: ${item.id}`);
  seenIds.add(item.id);
  check(!seenExact.has(item.text), `Duplicate exact text (${item.id}): ${item.text}`);
  seenExact.add(item.text);
  const norm = item.text.replace(/\s+/g, '');
  check(!seenNorm.has(norm), `Duplicate whitespace-normalized text (${item.id}): ${item.text}`);
  seenNorm.add(norm);
  const capKey = item.caption.trim().toLowerCase();
  check(!seenCaptions.has(capKey), `Duplicate caption (${item.id}): ${item.caption.slice(0, 60)}`);
  seenCaptions.add(capKey);
  for (const h of checkKaomojiHygiene(item.text)) errors.push(`${item.id} (${item.text}): ${h}`);
  const actualEmoji = hasPictographicEmoji(item.text);
  check(
    item.traits.has_emoji === actualEmoji,
    `${item.id}: traits.has_emoji=${item.traits.has_emoji} does not match actual ${actualEmoji}`,
  );
}

let minNorm = Infinity;
let maxNorm = -Infinity;
if (vectorsBuf.byteLength === expectedBytes) {
  const matrix = new Int8Array(vectorsBuf.buffer, vectorsBuf.byteOffset, vectorsBuf.byteLength);
  for (let i = 0; i < catalog.length; i++) {
    const n = int8RowNorm(matrix, i, dims);
    if (!Number.isFinite(n) || n === 0) {
      errors.push(`Row ${i} (${catalog[i]?.id}) has invalid norm: ${n}`);
      continue;
    }
    minNorm = Math.min(minNorm, n);
    maxNorm = Math.max(maxNorm, n);
    check(
      Math.abs(n - QUANTIZATION_SCALE) <= 16,
      `Row ${i} (${catalog[i]?.id}) norm ${n.toFixed(2)} out of tolerance around ${QUANTIZATION_SCALE}`,
    );
  }
}

if (errors.length > 0) fail(errors);
console.log(
  `[validate-bundle] OK — ${catalog.length} items (${seenCaptions.size} unique captions) | model=${manifest.embedding.model} | dims=${dims} int8 (${vectorsBuf.byteLength} bytes) | norm=[${minNorm.toFixed(2)}, ${maxNorm.toFixed(2)}] | sha256=VERIFIED | hygiene=PASS`,
);
