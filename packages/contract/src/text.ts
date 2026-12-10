export const MAX_QUERY_LENGTH = 64 as const;

export interface LexicalItem {
  category: string;
  caption: string;
  tags: Readonly<Record<string, readonly string[]>>;
}

/** Deterministic query normalization for cache keys, fallback lookup, and embedding input. */
export function normalizeQuery(raw: string): string {
  const cleaned = raw
    .normalize('NFC')
    .replace(/[\x00-\x1f\x7f]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
  return [...cleaned].slice(0, MAX_QUERY_LENGTH).join('').trim();
}

const CONTROL_OBFUSCATION_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u00ad\u034f\p{Cf}]/u;
const SECRET_OR_PII_PATTERNS: readonly RegExp[] = [
  /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i, // email
  /(?:https?|ftp):\/\/\S+/i, // URL
  /(?<![A-Za-z0-9])(?:sk|pk|rk)-[A-Za-z0-9_-]{12,}\b/i, // OpenAI / Anthropic / Stripe dash keys
  /(?<![A-Za-z0-9])(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{12,}\b/i, // Stripe underscore keys
  /(?<![A-Za-z0-9])(?:gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{20,})\b/i, // GitHub tokens
  /(?<![A-Za-z0-9])xox[a-z]-[A-Za-z0-9-]{10,}\b/i, // Slack tokens (incl. xoxe-)
  /(?<![A-Za-z0-9])AKIA[0-9A-Z]{16}\b/i, // AWS access key IDs
  /(?<![A-Za-z0-9])AIza[0-9A-Za-z_-]{20,}\b/i, // Google API keys
  /(?<![A-Za-z0-9])eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/i, // JWT
  /(?<!\d)(?:\+\d{1,3}[-.\s]?)?\d{2,3}[-.\s]\d{3,4}[-.\s]\d{4}(?!\d)|\b\d{10,11}\b/, // phone numbers
];

/**
 * Zero-PII scrubbing before telemetry write, shared cache storage, or external AI calls.
 * Returns null when the query contains secrets/PII, control-char obfuscation, or exceeds 64 chars.
 */
export function scrubTelemetryQuery(raw: string): string | null {
  const nfc = raw.normalize('NFC');
  if (CONTROL_OBFUSCATION_RE.test(nfc)) return null;
  const trimmed = nfc.trim();
  if (!trimmed || [...trimmed].length > MAX_QUERY_LENGTH) return null;
  const collapsed = trimmed.replace(/[\r\n\t]+/g, '');
  if (SECRET_OR_PII_PATTERNS.some((pat) => pat.test(trimmed) || pat.test(collapsed))) return null;
  return normalizeQuery(trimmed) || null;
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
  if (/[\x00-\x1f\x7f]/.test(text)) errors.push('contains newline or control character');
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

/**
 * Language-agnostic lexical fallback scorer in [0, 1].
 * Used only when Workers AI is unavailable, rate-limited, or bypassed for sensitive queries.
 * Slang, initialisms, and shorthand live in catalog data (`tags` / `caption`), not in runtime code.
 */
export function computeLexicalFallbackScore(normalizedQuery: string, item: LexicalItem): number {
  if (!normalizedQuery) return 0;
  const tags = Object.values(item.tags).flatMap((list) => list.map((t) => t.toLowerCase()));
  const caption = item.caption.toLowerCase();

  let score = hasExactTag(normalizedQuery, item.tags)
    ? 0.9
    : tags.some((t) => t.includes(normalizedQuery))
      ? 0.65
      : item.category.toLowerCase() === normalizedQuery
        ? 0.6
        : 0;
  if (caption.includes(normalizedQuery)) score += 0.35;

  for (const tok of normalizedQuery.split(' ')) {
    if (!tok) continue;
    score += tags.includes(tok)
      ? 0.3
      : tok.length >= 2 && tags.some((t) => t.includes(tok))
        ? 0.18
        : tok.length >= 2 && caption.includes(tok)
          ? 0.1
          : 0;
  }
  return Math.min(1, Number(score.toFixed(4)));
}
