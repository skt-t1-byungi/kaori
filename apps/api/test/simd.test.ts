import { readFileSync } from 'node:fs';
import { scoreAllInt8 } from '@kaori/contract';
import { expect, it } from 'vitest';
import wabt from 'wabt';
import { createSimdScorer } from '../src/simd.js';

const bytes = new Uint8Array(readFileSync(new URL('../src/dot.wasm', import.meta.url)));
const compiled = new WebAssembly.Module(bytes);

it('ships the exact binary built from the readable dot product', async () => {
  const source = readFileSync(new URL('../src/dot.wat', import.meta.url), 'utf8');
  const module = (await wabt()).parseWat('dot.wat', source);
  try {
    expect(module.toBinary({}).buffer).toEqual(bytes);
  } finally {
    module.destroy();
  }
});

it('scores signed bytes exactly across rows, pages and repeated requests', () => {
  const dims = 768;
  const n = 172;
  const matrix = Int8Array.from({ length: dims * n }, (_, i) => (i * 71 + Math.floor(i / dims)) % 255 - 127);
  const score = createSimdScorer(compiled, matrix, dims)!;
  for (const query of [matrix.slice(-dims), new Int8Array(dims).fill(-127), matrix.slice(65, 65 + dims)]) {
    expect(score(query)).toEqual(scoreAllInt8(query, matrix, n, dims));
  }
  expect(() => score(new Int8Array(dims + 1))).toThrow(/dimensions/);
  expect(createSimdScorer(compiled, matrix, 6)).toBeUndefined();
  expect(createSimdScorer(compiled, matrix.subarray(1), dims)).toBeUndefined();
  const tooWide = new Int8Array(131072).fill(-128);
  expect(createSimdScorer(compiled, tooWide, tooWide.length)).toBeUndefined();
});
