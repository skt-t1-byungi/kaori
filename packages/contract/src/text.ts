export * from './query.js';

export interface LexicalItem {
  category: string;
  caption: string;
  tags: Readonly<Record<string, readonly string[]>>;
}

const idOrder = new Intl.Collator('en', { numeric: true });

/** Keep numeric runs in order across digit boundaries and distinguish equivalent spellings. */
export function compareCatalogIds(a: string, b: string): number {
  return idOrder.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0);
}

/** Language-agnostic literal tag equality against a pre-normalized (NFC, lowercase) query. */
export function hasExactTag(normalizedQuery: string, tags: Readonly<Record<string, readonly string[]>>): boolean {
  if (!normalizedQuery) return false;
  return Object.values(tags).some((list) => list.some((t) => t.normalize('NFC').toLowerCase() === normalizedQuery));
}

/**
 * Loop-0 deterministic text hygiene rules from the Wave 0A empirical audit:
 * rejects control chars, PUA, U+0348, >=3 stacked combining marks, and excluded dog/bunny frames.
 */
export function checkKaomojiHygiene(text: string): string[] {
  if (!text?.trim()) return ['empty text'];
  const errors: string[] = [];
  if (/[\p{Cc}\p{Zl}\p{Zp}]/u.test(text)) errors.push('contains newline or control character');
  if (text.includes('\u0348')) errors.push('contains U+0348 combining double vertical line below (broken glyph risk)');
  if (/\p{Mn}{3,}/u.test(text)) errors.push('contains 3+ stacked nonspacing combining marks');
  if (text.includes('૮₍') || (text.includes('૮') && text.includes('ა')) || text.includes('₍ᐢ')) {
    errors.push('contains excluded Wave 0A frame (dog ૮...ა or bunny ₍ᐢ)');
  }
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    if ((cp >= 0xe000 && cp <= 0xf8ff) || (cp >= 0xf0000 && cp <= 0x10ffff)) {
      errors.push(`contains PUA codepoint U+${cp.toString(16)}`);
    }
  }
  return errors;
}

export const hasPictographicEmoji = (text: string): boolean => /\p{Extended_Pictographic}/u.test(text);

/** Any Chinese BCP 47 tag (`zh`, `zh-CN`, `zh_TW`, `zh-Hant-HK`, ...) → the catalog's script locale; `null` otherwise. */
export function chineseScript(tag: string): 'zh-hans' | 'zh-hant' | null {
  const t = tag.trim().toLowerCase().replace(/_/g, '-');
  if (t !== 'zh' && !t.startsWith('zh-')) return null;
  return /^zh-(hant|tw|hk|mo)\b/.test(t) ? 'zh-hant' : 'zh-hans';
}

/**
 * Split a bilingual `<KO>. <EN>.` caption. The English half starts at the first sentence break
 * after which no Hangul remains, so Latin words inside the Korean half ("AI가 …") do not split early.
 */
export function splitCaption(caption: string): { ko: string; en: string } {
  for (const m of caption.matchAll(/\.\s+/g)) {
    const rest = caption.slice(m.index + m[0].length);
    if (!/[ᄀ-ᇿㄱ-ㆎ가-힣]/.test(rest)) {
      return { ko: caption.slice(0, m.index).trim(), en: rest.replace(/\.\s*$/, '').trim() };
    }
  }
  const whole = caption.replace(/\.\s*$/, '').trim();
  return { ko: whole, en: whole };
}

/** Approximate monospace cell width for length buckets & 1-line chat bubble safety. */
export function estimateDisplayCells(text: string): number {
  let cells = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    if (/\p{Mn}/u.test(ch) || cp === 0xfe0f || cp === 0x200d) continue;
    cells +=
      (cp >= 0x1100 && cp <= 0x115f) ||
      (cp >= 0x2e80 && cp <= 0xa4cf) ||
      (cp >= 0xac00 && cp <= 0xd7a3) ||
      (cp >= 0xf900 && cp <= 0xfaff) ||
      (cp >= 0xfe10 && cp <= 0xfe6f) ||
      (cp >= 0xff00 && cp <= 0xff60) ||
      (cp >= 0x1f300 && cp <= 0x1faff) ||
      cp === 0x2600 ||
      cp === 0x26a0 ||
      cp === 0x2728 ||
      cp === 0x2764
        ? 2
        : 1;
  }
  return Math.max(1, cells);
}

const isAscii = (s: string): boolean => /^[\x00-\x7f]+$/.test(s);

/**
 * Language-agnostic Unicode NFD stem-prefix overlap in [0, 1] between a query token and a tag.
 * Handles agglutinative inflections (e.g. `빡치네요`/`빡침`, `화나네요`/`화남`, `嬉しすぎる`/`嬉しい`,
 * `thankful`/`thanks`) via canonical decomposition without any language-specific regexes or dictionaries.
 */
function stemMatchRatio(tokNfd: string, tokFirstCode: number, tag: string): number {
  if (!tag) return 0;
  const tagFirstCode = tag.charCodeAt(0);
  // Skip cross-script comparisons (CJK/Hangul/Kana >= U+3000 vs Latin/other < U+3000) before normalizing.
  if ((tokFirstCode >= 0x3000) !== (tagFirstCode >= 0x3000)) return 0;
  const tagAscii = tagFirstCode < 128 && isAscii(tag);
  if (tagAscii && tokFirstCode < 128 && tokNfd.charCodeAt(0) !== tagFirstCode) return 0;
  const tagNfd = tagAscii ? tag : tag.normalize('NFD');
  const limit = Math.min(tokNfd.length, tagNfd.length);
  let prefix = 0;
  while (prefix < limit && tokNfd.charCodeAt(prefix) === tagNfd.charCodeAt(prefix)) prefix++;
  if (prefix === 0) return 0;
  const ratio = prefix / tagNfd.length;
  if (ratio < 0.6) return 0;
  // Non-decomposing non-ASCII scripts (Kanji/Kana/Han) need >=2 chars; decomposing/Latin scripts need >=4 NFD units.
  const minPrefix = !tagAscii && tagNfd.length === tag.length ? 2 : 4;
  return prefix >= minPrefix ? ratio : 0;
}

function prepareLexicalItem(item: LexicalItem) {
  const tags = [...new Set(Object.values(item.tags).flat().map((t) => t.normalize('NFC').toLowerCase()))];
  const caption = item.caption.normalize('NFC').toLowerCase();
  const category = item.category.toLowerCase();
  return { tags, caption, category };
}

type PreparedItem = ReturnType<typeof prepareLexicalItem>;

export function computeLexicalFallbackScore(normalizedQuery: string, item: LexicalItem): number {
  if (!normalizedQuery) return 0;
  return lexicalScore(normalizedQuery, normalizedQuery.split(' '), prepareLexicalItem(item));
}

/** A tag can occur in several languages on the same face. Index its row only once. */
export function createSearchIndex(items: readonly LexicalItem[]) {
  const exact = new Map<string, number[]>();
  const heads = new Map<string, string[]>();
  const rows = items.map((item, i) => {
    const { tags, caption, category } = prepareLexicalItem(item);
    for (const tag of tags) {
      const hits = exact.get(tag);
      if (hits) {
        hits.push(i);
        continue;
      }
      exact.set(tag, [i]);
      const key = tag.normalize('NFD').slice(0, 2);
      const group = heads.get(key);
      if (group) group.push(tag);
      else heads.set(key, [tag]);
    }
    // A normalized query cannot contain a NUL, so substrings never cross tags.
    return { tags: tags.join('\0'), caption, category };
  });

  // Collect reverse containment and inflected stems once per token, not once
  // per matching row. The first two NFD units are shared by every valid stem.
  function tokenMatches(token: string, gains: Float64Array) {
    gains.fill(0);
    const ascii = isAscii(token);
    for (let start = 0; start < (ascii ? 1 : token.length - 1); start++) {
      for (let end = start + 2; end <= token.length; end++) {
        const sub = token.slice(start, end);
        const matches = exact.get(sub);
        if (!matches || (isAscii(sub) && (start !== 0 || sub.length < 3))) continue;
        for (const i of matches) gains[i] = 0.18;
      }
    }
    const nfd = ascii ? token : token.normalize('NFD');
    for (const tag of heads.get(nfd.slice(0, 2)) ?? []) {
      const gain = 0.15 * stemMatchRatio(nfd, token.charCodeAt(0), tag);
      if (!gain) continue;
      for (const i of exact.get(tag)!) gains[i] = Math.max(gains[i]!, gain);
    }
    for (const i of exact.get(token) ?? []) gains[i] = 0.3;
  }

  function lexical(query: string) {
    if (!query) return [];
    const scores = new Float64Array(rows.length);
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i]!;
      scores[i] = row.tags.includes(query) ? 0.65 : row.category === query ? 0.6 : 0;
      if (row.caption.includes(query)) scores[i]! += 0.35;
    }
    for (const i of exact.get(query) ?? []) scores[i] = 0.9 + (rows[i]!.caption.includes(query) ? 0.35 : 0);
    const gains = new Float64Array(rows.length);
    for (const token of query.split(' ')) {
      if (token.length < 2) {
        for (const i of exact.get(token) ?? []) scores[i]! += 0.3;
        continue;
      }
      tokenMatches(token, gains);
      for (let i = 0; i < rows.length; i++) {
        if (scores[i]! >= 1) continue;
        const row = rows[i]!;
        const gain = gains[i]!;
        if (gain >= 0.18) scores[i]! += gain;
        else if (row.tags.includes(token)) scores[i]! += 0.18;
        else if (gain) scores[i]! += gain;
        else if (row.caption.includes(token)) scores[i]! += 0.1;
      }
    }
    const matches: { index: number; score: number }[] = [];
    for (let i = 0; i < rows.length; i++) {
      if (scores[i]! > 0) matches.push({ index: i, score: Math.min(1, Number(scores[i]!.toFixed(4))) });
    }
    return matches;
  }
  return { exact, lexical, count: rows.length };
}

function lexicalScore(normalizedQuery: string, tokens: string[], { tags, caption, category }: PreparedItem): number {
  let score = tags.includes(normalizedQuery)
    ? 0.9
    : tags.some((t) => t.includes(normalizedQuery))
      ? 0.65
      : category === normalizedQuery
        ? 0.6
        : 0;
  if (caption.includes(normalizedQuery)) score += 0.35;

  for (const tok of tokens) {
    if (score >= 1) return 1;
    if (!tok) continue;
    if (tags.includes(tok)) {
      score += 0.3;
      continue;
    }
    if (tok.length >= 2 && tags.some((t) => t.includes(tok))) {
      score += 0.18;
      continue;
    }
    if (
      tok.length >= 2 &&
      tags.some((t) => (isAscii(t) ? t.length >= 3 && tok.startsWith(t) : t.length >= 2 && tok.includes(t)))
    ) {
      score += 0.18;
      continue;
    }
    let bestStem = 0;
    if (tok.length >= 2) {
      const tokFirstCode = tok.charCodeAt(0);
      const tokNfd = tokFirstCode < 128 && isAscii(tok) ? tok : tok.normalize('NFD');
      for (const t of tags) {
        const r = stemMatchRatio(tokNfd, tokFirstCode, t);
        if (r > bestStem) bestStem = r;
      }
    }
    if (bestStem > 0) score += 0.15 * bestStem;
    else if (tok.length >= 2 && caption.includes(tok)) score += 0.1;
  }
  return score ? Math.min(1, Number(score.toFixed(4))) : 0;
}
