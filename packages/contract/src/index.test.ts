import { describe, expect, it } from 'vitest';
import { copyEventBody } from './client.js';
import {
  BrowseCopyEventSchema,
  CATEGORY_DESCRIPTIONS,
  CATEGORY_LABELS,
  CatalogItemSchema,
  CatalogSchema,
  ManifestSchema,
  STYLE_DESCRIPTIONS,
  STYLE_LABELS,
  TOPIC_DESCRIPTIONS,
  TOPIC_LABELS,
  boundedUncacheableQuery,
  buildDocText,
  checkKaomojiHygiene,
  chineseScript,
  computeLexicalFallbackScore,
  createSearchIndex,
  hasExactTag,
  int8RowCosine,
  int8RowNorm,
  normalizeQuery,
  quantizeInt8,
  scoreAllInt8,
  scrubTelemetryQuery,
  splitCaption,
  type CatalogItem,
} from './index.js';

const sampleItem: CatalogItem = {
  id: 'kao_0001',
  text: '(=´ω`*=)♥',
  category: 'grateful',
  tags: {
    ko: ['감사', '고마워', 'ㄱㅅ', '감동'],
    en: ['thanks', 'grateful', 'tysm'],
    ja: ['ありがとう', 'あざす'],
  },
  caption: '따뜻하게 고마움을 전하는 고양이 미소. Warm cat smile expressing heartfelt thanks.',
  traits: { has_emoji: false, rich_unicode: false, display_cells: 9, chat_width_px: 90 },
  source: 'wave0a_keep',
};

describe('browse contract', () => {
  it('defines the same 41 options with distinct names and explanations in five languages', () => {
    for (const [labels, descriptions, count] of [
      [CATEGORY_LABELS, CATEGORY_DESCRIPTIONS, 24],
      [TOPIC_LABELS, TOPIC_DESCRIPTIONS, 12],
      [STYLE_LABELS, STYLE_DESCRIPTIONS, 5],
    ] as const) {
      for (const lang of ['ko', 'en', 'ja', 'zh-hans', 'zh-hant'] as const) {
        expect(Object.keys(labels[lang])).toEqual(Object.keys(labels.ko));
        expect(Object.keys(descriptions[lang])).toEqual(Object.keys(labels.ko));
        for (const map of [labels, descriptions]) {
          const texts = Object.values(map[lang]).map(text => text.trim());
          expect(new Set(texts).size).toBe(count);
          expect(texts).not.toContain('');
        }
      }
    }
    expect(CATEGORY_LABELS.en.embarrassed).toBe('flustered');
  });

  it('distinguishes an empty decision from missing annotations and rejects invalid keys or duplicates', () => {
    const annotated = { ...sampleItem, topics: [], styles: [] };
    expect(CatalogItemSchema.parse(annotated)).toEqual(annotated);
    expect(CatalogSchema.safeParse([sampleItem, annotated]).success).toBe(false);
    for (const patch of [
      { topics: undefined }, { styles: undefined }, { category: '__proto__' }, { category: 'cozy' },
      { topics: ['animal', 'animal'] }, { topics: ['other'] }, { styles: ['plain'] },
      { styles: ['short'] }, { styles: ['emoji'] }, { styles: ['multi', 'multi'] },
    ]) expect(CatalogItemSchema.safeParse({ ...annotated, ...patch }).success).toBe(false);
    const rich = { ...sampleItem, category: 'comfort', topics: ['animal', 'interaction'], styles: ['multi', 'decorated'] };
    expect(CatalogItemSchema.parse(rich)).toEqual(rich);
    expect(buildDocText(rich)).toBe(buildDocText(sampleItem));
  });

  it('keeps page and position separate and never serializes free text for browse copies', () => {
    const copy = { surface: 'browse', id: sampleItem.id, page: 80, position: 12, mode: 'lexical-fallback' } as const;
    const extra = { ...copy, query: 'private words', rank: 960 };
    expect(JSON.parse(copyEventBody(extra))).toEqual(copy);
    expect(BrowseCopyEventSchema.safeParse(extra).success).toBe(false);
    for (const patch of [{ page: 0 }, { position: 13 }, { position: 0 }, { page: 1.5 }]) {
      expect(BrowseCopyEventSchema.safeParse({ ...copy, ...patch }).success).toBe(false);
    }
    const legacy = { query: 'THanks', id: sampleItem.id, rank: 960, mode: 'semantic' } as const;
    expect(JSON.parse(copyEventBody(legacy))).toEqual({ ...legacy, rank: 50, query: 'thanks' });
  });
});

describe('quantization contract', () => {
  it('L2-normalizes and quantizes to int8 with near-1.0 self-similarity', () => {
    const raw = Array.from({ length: 768 }, (_, i) => Math.sin(i * 0.13) + Math.cos(i * 0.07));
    const q = quantizeInt8(raw, 768);
    expect(q).toBeInstanceOf(Int8Array);
    expect(q.length).toBe(768);
    expect(int8RowNorm(q, 0, 768)).toBeGreaterThan(118);
    expect(int8RowNorm(q, 0, 768)).toBeLessThan(136);
    const self = int8RowCosine(q, q, 0, 768);
    expect(self).toBeGreaterThan(0.98);
    expect(self).toBeLessThan(1.06);
  });

  it('rejects non-finite and zero vectors', () => {
    expect(() => quantizeInt8([0, 0, 0], 3)).toThrow(/zero-norm/);
    expect(() => quantizeInt8([1, Number.NaN, 0], 3)).toThrow(/Non-finite/);
  });

  it('scores rows identically between scoreAllInt8 and int8RowCosine', () => {
    const q = quantizeInt8([1, 2, 3, 4], 4);
    const mat = new Int8Array(8);
    mat.set(quantizeInt8([1, 2, 3, 4], 4), 0);
    mat.set(quantizeInt8([-1, -2, -3, -4], 4), 4);
    const all = scoreAllInt8(q, mat, 2, 4);
    expect(all[0]).toBeCloseTo(int8RowCosine(q, mat, 0, 4), 5);
    expect(all[1]).toBeCloseTo(int8RowCosine(q, mat, 1, 4), 5);
    expect(all[0]!).toBeGreaterThan(0.95);
    expect(all[1]!).toBeLessThan(-0.95);
    expect(() => scoreAllInt8(q.subarray(1), mat, 2, 4)).toThrow(/dimensions/);
    expect(() => scoreAllInt8(q, mat.subarray(1), 2, 4)).toThrow(/dimensions/);
  });
});

it('retains every match and score when filtering lexical candidates', () => {
  const fields = [
    sampleItem,
    { category: 'blank', caption: 'a b. A small teacup.', tags: { en: ['ty', 'thanks', 'Café', 'x y'], ja: ['嬉しい', '茶'] } },
    { category: 'angry', caption: '부글부글. Boiling.', tags: { ko: ['빡침', '화남', '눈'], en: ['MAD', 'mad'] } },
    { category: 'tired', caption: '休息. A break.', tags: { zh: ['累死', '茶'], en: ['💤', 'tea time'] } },
  ];
  const index = createSearchIndex(fields);
  for (const text of [
    '', 'a', 'a b', 'x y', 'x 눈', '茶 ty', '茶 시간을', '茶', '눈', 'blank', 'angry', 'boiling',
    '화나네요', '빡치네요', '超累死了', '嬉しすぎる', 'THANKFUL', 'tear', 'tea time',
    'café'.normalize('NFD'), '💤', 'take a break', 'mad', 'ab'.repeat(32),
  ]) {
    const query = normalizeQuery(text);
    const all = fields.map((row, index) => ({ index, score: computeLexicalFallbackScore(query, row) }));
    expect(index.lexical(query), text).toEqual(all.filter(({ score }) => score > 0));
    const exact = all.filter(({ index }) => hasExactTag(query, fields[index]!.tags));
    expect(index.exact.get(query) ?? [], text).toEqual(exact.map(({ index }) => index));
  }
});

describe('text normalization, hygiene, PII scrubbing, and loose contracts', () => {
  it('rejects line breaks and controls that would break a single-row client', () => {
    for (const ch of ['\u2028', '\u2029', '\u009b']) {
      expect(checkKaomojiHygiene(`(•${ch}•)`)).toContain('contains newline or control character');
    }
  });

  it('still signals overlong queries after normalization and client-side truncation', () => {
    for (const raw of ['가'.repeat(80).normalize('NFD'), ' '.repeat(30) + 'a'.repeat(64) + ' b']) {
      const wire = boundedUncacheableQuery(raw);
      expect([...wire]).toHaveLength(65);
      expect(scrubTelemetryQuery(wire)).toBeNull();
      expect(normalizeQuery(wire)).toBe(normalizeQuery(raw));
    }
  });
  it('normalizes whitespace, control chars, case, and NFC and truncates at 64 chars', () => {
    expect(normalizeQuery('  LGTM\t\n  Nice!  ')).toBe('lgtm nice!');
    expect(normalizeQuery('CAFÉ')).toBe('café');
    expect(normalizeQuery('hello\x00\x07\x1bworld\x7f!')).toBe('hello world !');
    expect(normalizeQuery('\x00\x1f\x7f')).toBe('');
    expect([...normalizeQuery('가'.repeat(100))].length).toBe(64);
  });

  it('drops PII, URLs, secrets, control-char obfuscation, and >64 char queries', () => {
    expect(scrubTelemetryQuery('억울한데 참는 중')).toBe('억울한데 참는 중');
    expect(scrubTelemetryQuery('  LGTM\t\n  ')).toBe('lgtm');
    expect(scrubTelemetryQuery('foo\nbar')).toBe('foo bar');
    expect(scrubTelemetryQuery('2026-12-08')).toBe('2026-12-08');
    for (const secret of [
      'test@example.com',
      'https://secret.internal/abc',
      'ftp://files.internal/dump',
      'sk-1234567890abcdef1234',
      'SK-1234567890ABCDEF1234',
      'PK-1234567890ABCDEF1234',
      'sk_live_1234567890abcdef',
      'RK_TEST_1234567890ABCDEF',
      'ghp_1234567890abcdef123456',
      'GHP_1234567890ABCDEF123456',
      'github_pat_1234567890abcdef_123456',
      'xoxb-1234567890-abcdef1234',
      'xoxe-2-123456-abcdef1234',
      'key_sk-1234567890abcdef',
      'foo\x00sk-\x001234567890abcdef',
      'sk-\u200b1234567890abcdef1234',
      'sk-\u20601234567890abcdef1234',
      'sk-\u00ad1234567890abcdef1234',
      'sk-\n1234567890abcdef1234',
      'sk-\t1234567890abcdef1234',
      '\x0bhello',
      '\x0chello',
      'foo\ufeffbar',
      'AKIAIOSFODNN7EXAMPLE',
      'aizaSyD-1234567890abcdef12345',
      '010-1234-5678',
      '02-1234-5678',
      '+82-10-1234-5678',
      'a'.repeat(65),
      '\x00\x07',
    ]) {
      expect(scrubTelemetryQuery(secret), secret).toBeNull();
    }
  });

  it('maps any Chinese locale tag to its script and leaves other tags alone', () => {
    expect(['zh', 'zh-CN', 'zh_SG', 'zh-Hans-HK', ' ZH '].map(chineseScript)).toEqual(Array(5).fill('zh-hans'));
    expect(['zh-TW', 'zh_hk', 'zh-MO', 'zh-Hant', 'zh-Hant-CN'].map(chineseScript)).toEqual(Array(5).fill('zh-hant'));
    expect(['ja', 'en-US', 'zhx', 'ko', ''].map(chineseScript)).toEqual(Array(5).fill(null));
  });

  it('enforces Wave 0A hygiene filters while preserving clean accents', () => {
    expect(checkKaomojiHygiene('（•́ω•̀;）')).toEqual([]);
    expect(checkKaomojiHygiene('ʕ •̀ω•́ ʔ')).toEqual([]);
    expect(checkKaomojiHygiene('(=´ω`*=)♥')).toEqual([]);
    expect(checkKaomojiHygiene('line1\nline2').length).toBeGreaterThan(0);
    expect(checkKaomojiHygiene('( ´͈ ᵕ `͈ )◞♡').length).toBeGreaterThan(0); // U+0348
    expect(checkKaomojiHygiene('૮₍ ˃ ⤙ ˂ ₎ა').length).toBeGreaterThan(0);
    expect(checkKaomojiHygiene('૮꒰ ˶• ༝ •˶꒱ა ✨').length).toBeGreaterThan(0);
    expect(checkKaomojiHygiene('₍ᐢ.ˬ.ᐢ₎').length).toBeGreaterThan(0);
  });

  it('keeps ManifestSchema and CatalogItemSchema data-driven across models, dims, categories, and locales', () => {
    const item = CatalogItemSchema.parse({
      ...sampleItem,
      id: 'cat-warm-thanks-10001',
      category: 'cozy',
      tags: { ...sampleItem.tags, es: ['gracias'] },
      source: 'community',
    });
    expect(buildDocText(item)).toContain('gracias');
    expect(buildDocText(item)).not.toContain('카모지 용도:');

    const m = ManifestSchema.parse({
      schema_version: '1.0.0',
      bundle_version: '2026.12.08',
      count: 1,
      embedding: {
        model: '@cf/google/embeddinggemma-2',
        input_field: 'input',
        doc_instruction: 'title: none | text: ',
        query_instruction: 'task: search result | query: ',
        raw_dims: 768,
        dims: 768,
        quantization: { dtype: 'int8', scale: 127.0, renormalize_after_truncate: true },
      },
      artifacts: {
        catalog_sha256: '0'.repeat(64),
        vectors_sha256: '0'.repeat(64),
        vectors_byte_length: 768,
      },
      eval_scores: {
        scope: 'seed500-trilingual-168',
        eval_set_size: 168,
        hit_at_1: 0.72,
        hit_at_5: 0.88,
        mrr_at_10: 0.79,
      },
    });
    expect(m.artifacts.vectors_file).toBe('vectors_int8.bin');
    expect(m.embedding.exact_tag_boost).toBe(0);
    expect(hasExactTag('ㄱㅅ', sampleItem.tags)).toBe(true);
    expect(hasExactTag('あざす', sampleItem.tags)).toBe(true);
    expect(hasExactTag(normalizeQuery('CAFÉ'), { fr: ['café'] })).toBe(true);
    expect(hasExactTag('감사합니다', sampleItem.tags)).toBe(false);
    expect(hasExactTag('', sampleItem.tags)).toBe(false);
  });

  it('scores data-driven lexical fallback without code dictionaries or prototype crashes', () => {
    expect(computeLexicalFallbackScore('ㄱㅅ', sampleItem)).toBeGreaterThan(0.8);
    expect(computeLexicalFallbackScore('tysm', sampleItem)).toBeGreaterThan(0.8);
    expect(computeLexicalFallbackScore('あざす', sampleItem)).toBeGreaterThan(0.8);
    // Reverse tag containment and Unicode NFD stem-prefix overlap handle inflections across KO/EN/JA.
    expect(computeLexicalFallbackScore('감사합니다', sampleItem)).toBeGreaterThan(0.1);
    expect(computeLexicalFallbackScore('고맙습니다', sampleItem)).toBeGreaterThan(0.05);
    expect(computeLexicalFallbackScore('thankful', sampleItem)).toBeGreaterThan(0.1);
    expect(computeLexicalFallbackScore('ありがとうございます', sampleItem)).toBeGreaterThan(0.1);
    expect(computeLexicalFallbackScore('고마워', sampleItem)).toBeGreaterThan(
      computeLexicalFallbackScore('고맙습니다', sampleItem),
    );
    const angryItem = {
      category: 'angry',
      tags: { ko: ['빡침', '화남'], en: ['angry'], ja: ['嬉しい'] },
      caption: '화가 날 때. When furious.',
    };
    expect(computeLexicalFallbackScore('빡치네요', angryItem)).toBeGreaterThan(0.1);
    expect(computeLexicalFallbackScore('화나네요', angryItem)).toBeGreaterThan(0.1);
    expect(computeLexicalFallbackScore('嬉しすぎる', angryItem)).toBeGreaterThan(0.05);
    // Unrelated words sharing only 1 syllable/2 jamo must not false-match.
    expect(computeLexicalFallbackScore('화면', angryItem)).toBe(0);
    expect(computeLexicalFallbackScore('고양이', sampleItem)).toBeGreaterThan(0); // in caption, not via stem
    expect(computeLexicalFallbackScore('고구마', sampleItem)).toBe(0);
    for (const key of ['constructor', '__proto__', 'toString', 'valueOf', 'hasOwnProperty']) {
      expect(() => computeLexicalFallbackScore(key, sampleItem)).not.toThrow();
      expect(computeLexicalFallbackScore(key, sampleItem)).toBe(0);
    }
  });

  it('splits bilingual captions at the last Korean sentence, not at Latin words inside it', () => {
    expect(splitCaption('따뜻한 고양이 미소. Warm cat smile.')).toEqual({ ko: '따뜻한 고양이 미소', en: 'Warm cat smile' });
    expect(splitCaption('한숨 쉬는 모습. AI가 코드를 고쳤을 때 쓴다. Weary facepalm over bugs.')).toEqual({
      ko: '한숨 쉬는 모습. AI가 코드를 고쳤을 때 쓴다',
      en: 'Weary facepalm over bugs',
    });
    expect(splitCaption('Only English here.')).toEqual({ ko: 'Only English here', en: 'Only English here' });
  });
});
