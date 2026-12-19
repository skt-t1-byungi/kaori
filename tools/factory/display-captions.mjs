// Offline by default. With --write, use only the signed-in subscription with extra usage off.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import * as OpenCC from 'opencc-js/cn2t';
import * as OpenCCReverse from 'opencc-js/t2cn';
import { z } from 'zod';
import { readSource } from './build-bundle.mjs';
import { subscription, askArray } from './growth/local.mjs';
import { mapSheets } from './growth/production.mjs';
import { directory, json, locked, Pause, root, write } from './growth/state.mjs';

const brief = `Write native Japanese and Simplified Chinese display captions for a kaomoji picker. Input [number,face,Korean and English description]. For each face preserve its distinctive visible details, action and mood. Write like a human describing a sticker, not dialogue, keywords, literal translation or usage instructions. No names, invented details, Latin letters, symbols, emoji, copied glyphs or final punctuation. Aim for 9–22 Japanese characters with kana and 7–18 Chinese characters, shorter when simple. Use natural local phrasing. Examples: 「目をまん丸にしてびっくり」「吓得瞪圆了眼睛」,「壁の陰からそっと手を差し出す」「躲在墙后，小心地伸出手」. Check each against its source. Return only a JSON array of [number,Japanese,Simplified Chinese] in order.\n`;

async function translate(batch, ask) {
  const input = batch.map(({ id, text, caption }) => [Number(id.slice(4)), text, caption]);
  try {
    return await askArray(ask, brief + JSON.stringify(input), rows =>
      rows.length === input.length && rows.every((row, i) =>
        Array.isArray(row) && row.length === 3 && row[0] === input[i][0] &&
        row.slice(1).every(x => typeof x === 'string' && x)));
  } catch (error) {
    // Gaps in catalog IDs occasionally trick the model into filling in missing numbers.
    if (!(error instanceof Pause) || error.message !== 'INVALID_ARRAY' || batch.length < 2) throw error;
    const middle = Math.ceil(batch.length / 2);
    return [...await translate(batch.slice(0, middle), ask), ...await translate(batch.slice(middle), ask)];
  }
}

const taiwan = OpenCC.Converter({ from: 'cn', to: 'twp' });
const localTerms = OpenCC.CustomConverter([
  ['眯', '瞇'], ['攥緊', '握緊'], ['攥拳', '握拳'], ['胳膊', '手臂'],
  ['耷拉著', '垂著'], ['耷拉', '下垂'], ['犯困', '打瞌睡'],
]);
const stripQuoteEnd = s => s.trim().replace(/[。．.！!？?]+$/u, '').replace(/^[「『"'“‘]+|[」』"'”’]+$/gu, '').trim().replace(/[。．.！!？?]+$/u, '');
export function toDisplayCaption(ja, zhHans, zhHant = taiwan(zhHans)) {
  const cleanJa = stripQuoteEnd(ja).replaceAll(',', '、').replace(/\s+/gu, '');
  const cleanCn = stripQuoteEnd(zhHans).replaceAll(',', '，').replace(/\s+/gu, '');
  const cleanTw = stripQuoteEnd(zhHant).replaceAll(',', '，').replace(/\s+/gu, '');
  return {
    ja: cleanJa,
    'zh-hans': cleanCn,
    'zh-hant': localTerms(cleanTw),
  };
}
const reviewBrief = `Independently proofread every row of kaomoji sticker descriptions for native Japanese, Simplified Chinese and Taiwanese Traditional Chinese readers. Input [number,face,original Korean and English description,ja,zh-Hans,zh-Hant]. Preserve visible details, action and emotion. Fix real errors only: missing or invented key details, unnatural or ungrammatical wording, wrong scripts, mistranslated traditional characters or mainland terms that sound odd in Taiwan. Ignore minor style preferences. Keep natural concise descriptions, not dialogue, tags or usage suggestions. Include kana in Japanese. Only local scripts and commas, no Latin letters, emoji, markup or final punctuation. Return just a JSON array of corrections: [number,ja,zh-Hans,zh-Hant] with complete corrected captions in all 3 languages for each row that needs a fix. Omit good rows. Return [] if already good.\n`;

async function review(batch, drafts, ask) {
  const input = drafts.map(([n, ja, cn], i) => [n, batch[i].text, batch[i].caption, ja, cn, taiwan(cn)]);
  const edits = await askArray(ask, reviewBrief + JSON.stringify(input), rows =>
    rows.every(row => Array.isArray(row) && row.length === 4 && input.some(([n]) => n === row[0]) &&
      row.slice(1).every(x => typeof x === 'string' && x)) &&
    new Set(rows.map(([n]) => n)).size === rows.length);
  const byId = new Map(edits.map(row => [row[0], row]));
  return input.map(([n, , , ja, cn, tw]) => byId.get(n) ?? [n, ja, cn, tw]);
}

const simplified = OpenCCReverse.Converter({ from: 'tw', to: 'cn' });
const traditional = OpenCC.Converter({ from: 'cn', to: 'tw' });
const chinese = z.string().min(3).max(40).regex(/^\p{sc=Han}+(?:[，、]\p{sc=Han}+)*$/u);
const caption = z.strictObject({
  ja: z.string().min(3).max(40).regex(/[\p{sc=Hiragana}\p{sc=Katakana}]/u)
    .regex(/^[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}ー々、]+$/u),
  'zh-hans': chinese,
  'zh-hant': chinese,
});

export function isValidDisplayCaption(entry) {
  if (!caption.safeParse(entry).success) return false;
  const { 'zh-hans': cn, 'zh-hant': tw } = entry;
  return (simplified(cn) === cn || (cn !== tw && simplified(tw) !== tw)) &&
    (traditional(tw) === tw || (cn !== tw && traditional(cn) !== cn));
}

export function checkCaptions(items, captions) {
  assert.deepEqual(Object.keys(captions).sort(), items.map(x => x.id).sort(), 'Caption IDs differ from catalog');
  for (const { id } of items) {
    assert(caption.safeParse(captions[id]).success, 'Invalid display caption for ' + id);
    const { 'zh-hans': cn, 'zh-hant': tw } = captions[id];
    // Accept shared spellings and local edits. Flag obvious swaps between scripts.
    assert(simplified(cn) === cn || (cn !== tw && simplified(tw) !== tw), 'Check Simplified Chinese for ' + id);
    assert(traditional(tw) === tw || (cn !== tw && traditional(cn) !== cn), 'Check Traditional Chinese for ' + id);
  }
}

export async function generate(items, existing, ask, jobs = 4) {
  const missing = items.filter(({ id }) => !Object.hasOwn(existing, id));
  const batches = Array.from({ length: Math.ceil(missing.length / 32) }, (_, i) => missing.slice(i * 32, i * 32 + 32));
  const additions = await mapSheets(batches, jobs, async batch => {
    const rows = await review(batch, await translate(batch, ask), ask);
    return rows.map(([, ja, cn, tw], i) => [batch[i].id, toDisplayCaption(ja, cn, tw)]);
  });
  const all = { ...existing, ...Object.fromEntries(additions.flat()) };
  const captions = Object.fromEntries(items.map(({ id }) => [id, all[id]]));
  checkCaptions(items, captions);
  return captions;
}

const published = path.join(root, 'data/published/catalog.json');
const defaults = path.join(root, 'data/factory/display-captions.json');

export async function run(args, connect = subscription) {
  const { values } = parseArgs({ args, options: {
    write: { type: 'boolean' },
    ...Object.fromEntries(['catalog', 'output', 'work-dir', 'jobs', 'refresh'].map(k => [k, { type: 'string' }])),
  } });
  const catalog = path.resolve(values.catalog ?? published);
  const output = path.resolve(values.output ?? defaults);
  const { seed: items } = readSource(catalog);
  if (!values.write) {
    assert(!values.refresh, '--refresh requires --write');
    checkCaptions(items, json(output));
    return items.length;
  }

  assert(output !== catalog && output !== published && output.endsWith('.json'), 'Use a separate JSON output');
  assert(catalog === published || output !== defaults, 'Specify a separate --output for a proposal');
  const jobs = Number(values.jobs ?? 4);
  assert(Number.isInteger(jobs) && jobs >= 1 && jobs <= 10, 'Choose 1 to 10 jobs');
  const ids = new Set(items.map(x => x.id));
  assert(items.length && ids.size === items.length && items.every(x => /^kao_(?:\d{4}|[1-9]\d{4,8})$/.test(x.id)), 'Invalid catalog IDs');
  const dir = directory(values['work-dir'] ?? path.join(os.homedir(), '.kaori/display-captions'));
  return locked(dir, async () => {
    const base = fs.existsSync(output) ? output : defaults;
    const existing = fs.existsSync(base) ? json(base) : {};
    for (const id of values.refresh?.split(',') ?? []) {
      assert(ids.has(id), 'Unknown catalog ID ' + id);
      delete existing[id];
    }
    let ask;
    const captions = await generate(items, existing, prompt => (ask ??= connect(dir))(prompt), jobs);
    write(output, captions);
    return items.length;
  });
}

if (path.resolve(process.argv[1] ?? '') === import.meta.filename)
  console.log(await run(process.argv.slice(2)), 'display captions verified in Japanese and both Chinese scripts');
