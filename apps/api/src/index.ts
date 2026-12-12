import type { CatalogItem, Manifest } from '@kaori/contract';
import catalogJson from '../../../data/published/catalog.json';
import manifestJson from '../../../data/published/manifest.json';
import vectorsBuffer from '../../../data/published/vectors_int8.bin';
import { createApp } from './app.js';
import dot from './dot.wasm';
import { createSimdScorer } from './simd.js';

const vectors = new Int8Array(vectorsBuffer);
export default createApp({
  manifest: manifestJson as unknown as Manifest,
  catalog: catalogJson as unknown as CatalogItem[],
  vectors,
  scorePacked: createSimdScorer(dot, vectors, manifestJson.embedding.dims),
});
