import { QUANTIZATION_SCALE } from '@kaori/contract';

// Bind the matrix once per isolate. The first row is scratch space. Scoring
// is synchronous, so two requests cannot interleave writes to that row.
export function createSimdScorer(module: WebAssembly.Module, matrix: Int8Array, dims: number) {
  if (dims <= 0 || dims % 8 !== 0 || matrix.length % dims !== 0) return undefined;
  // A signed byte can be -128. The complete dot product must fit in an i32.
  if (dims * 128 ** 2 > 0x7fff_ffff) return undefined;
  const pages = Math.ceil((matrix.length + dims) / 65536);
  const memory = new WebAssembly.Memory({ initial: pages, maximum: pages });
  const bytes = new Int8Array(memory.buffer);
  bytes.set(matrix, dims);
  const instance = new WebAssembly.Instance(module, { env: { memory } });
  const dot = instance.exports.dot as (offset: number, dims: number) => number;
  const scale = 1 / (QUANTIZATION_SCALE * QUANTIZATION_SCALE);
  return (query: Int8Array) => {
    if (query.length !== dims) throw new Error('Mismatched vector dimensions');
    bytes.set(query);
    const scores = new Float32Array(matrix.length / dims);
    for (let i = 0; i < scores.length; i++) scores[i] = dot((i + 1) * dims, dims) * scale;
    return scores;
  };
}
