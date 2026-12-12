export const QUANTIZATION_SCALE = 127.0 as const;

const INV_SCALE_SQ = 1 / (QUANTIZATION_SCALE * QUANTIZATION_SCALE);

/** Truncate (if longer), L2-renormalize, and quantize a float vector to int8 [-127, 127]. */
export function quantizeInt8(
  raw: ArrayLike<number>,
  dims: number = raw.length,
  scale: number = QUANTIZATION_SCALE,
): Int8Array {
  if (raw.length < dims) {
    throw new Error(`Vector length ${raw.length} is smaller than target dims ${dims}`);
  }
  let sumSq = 0;
  for (let i = 0; i < dims; i++) {
    const v = raw[i] ?? 0;
    if (!Number.isFinite(v)) throw new Error(`Non-finite float at index ${i}: ${v}`);
    sumSq += v * v;
  }
  const norm = Math.sqrt(sumSq);
  if (norm === 0) throw new Error('Cannot quantize zero-norm vector');

  const out = new Int8Array(dims);
  const inv = scale / norm;
  for (let i = 0; i < dims; i++) {
    out[i] = Math.max(-127, Math.min(127, Math.round((raw[i] ?? 0) * inv)));
  }
  return out;
}

/** Approximate cosine similarity in [-1, 1] for row `rowIndex` of a row-major Int8Array matrix. */
export function int8RowCosine(
  query: Int8Array,
  matrix: Int8Array,
  rowIndex: number,
  dims: number,
): number {
  const off = rowIndex * dims;
  let dot = 0;
  for (let i = 0; i < dims; i++) dot += (query[i] ?? 0) * (matrix[off + i] ?? 0);
  return dot * INV_SCALE_SQ;
}

/** Score all rows of a row-major Int8Array matrix into a Float32Array. */
export function scoreAllInt8(
  query: Int8Array,
  matrix: Int8Array,
  count: number,
  dims: number,
): Float32Array {
  if (query.length !== dims || matrix.length < count * dims) throw new Error('Mismatched vector dimensions');
  const scores = new Float32Array(count);
  for (let row = 0; row < count; row++) {
    const off = row * dims;
    let dot = 0;
    for (let i = 0; i < dims; i++) dot += query[i]! * matrix[off + i]!;
    scores[row] = dot * INV_SCALE_SQ;
  }
  return scores;
}

export function int8RowNorm(matrix: Int8Array, rowIndex: number, dims: number): number {
  const off = rowIndex * dims;
  let sumSq = 0;
  for (let i = 0; i < dims; i++) {
    const v = matrix[off + i] ?? 0;
    sumSq += v * v;
  }
  return Math.sqrt(sumSq);
}

/**
 * Language-neutral indexing text combining each item's unique multilingual caption and all tag locales.
 * Avoids hardcoding a single-language wrapper template so any language or future locale embeds cleanly.
 */
export const buildDocText = (item: {
  caption: string;
  tags: Readonly<Record<string, readonly string[]>>;
}): string => `${item.caption} | ${Object.values(item.tags).flat().join(', ')}`;
