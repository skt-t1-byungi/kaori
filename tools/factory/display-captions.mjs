// Offline localized display-caption normalizer and validator (ja / zh-hans / zh-hant).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import * as OpenCC from 'opencc-js/cn2t';
import * as OpenCCReverse from 'opencc-js/t2cn';
import { z } from 'zod';
import { readSource } from './build-bundle.mjs';

const root = path.resolve(import.meta.dirname, '../..');
const taiwan = OpenCC.Converter({ from: 'cn', to: 'twp' });
const localTerms = OpenCC.CustomConverter([
  ['眯', '瞇'], ['攥緊', '握緊'], ['攥拳', '握拳'], ['胳膊', '手臂'],
  ['耷拉著', '垂著'], ['耷拉', '下垂'], ['犯困', '打瞌睡'],
]);
const simplified = OpenCCReverse.Converter({ from: 'tw', to: 'cn' });
const traditional = OpenCC.Converter({ from: 'cn', to: 'tw' });

const stripQuoteEnd = s => s.trim().replace(/[。．.！!？?]+$/u, '').replace(/^[「『"'“‘]+|[」』"'”’]+$/gu, '').trim().replace(/[。．.！!？?]+$/u, '');

export function toDisplayCaption(ja, zhHans, zhHant = taiwan(zhHans)) {
  const cleanJa = stripQuoteEnd(ja).replaceAll(',', '、').replace(/\s+/gu, '');
  const cleanCn = stripQuoteEnd(zhHans).replaceAll(',', '，').replace(/\s+/gu, '');
  const cleanTw = stripQuoteEnd(zhHant).replaceAll(',', '，').replace(/\s+/gu, '');
  return { ja: cleanJa, 'zh-hans': cleanCn, 'zh-hant': localTerms(cleanTw) };
}

const chinese = z.string().min(3).max(40).regex(/^\p{sc=Han}+(?:[，、]\p{sc=Han}+)*$/u);
const captionSchema = z.strictObject({
  ja: z.string().min(3).max(40).regex(/[\p{sc=Hiragana}\p{sc=Katakana}]/u)
    .regex(/^[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}ー々、]+$/u),
  'zh-hans': chinese,
  'zh-hant': chinese,
});

export function isValidDisplayCaption(entry) {
  if (!captionSchema.safeParse(entry).success) return false;
  const { 'zh-hans': cn, 'zh-hant': tw } = entry;
  return (simplified(cn) === cn || (cn !== tw && simplified(tw) !== tw)) &&
    (traditional(tw) === tw || (cn !== tw && traditional(cn) !== cn));
}

export function checkCaptions(items, captions) {
  assert.deepEqual(Object.keys(captions).sort(), items.map(x => x.id).sort(), 'Caption IDs differ from catalog');
  for (const { id } of items) {
    assert(captionSchema.safeParse(captions[id]).success, 'Invalid display caption for ' + id);
    const { 'zh-hans': cn, 'zh-hant': tw } = captions[id];
    assert(simplified(cn) === cn || (cn !== tw && simplified(tw) !== tw), 'Check Simplified Chinese for ' + id);
    assert(traditional(tw) === tw || (cn !== tw && traditional(cn) !== cn), 'Check Traditional Chinese for ' + id);
  }
}

export function run(args) {
  const { values } = parseArgs({ args, options: { catalog: { type: 'string' }, output: { type: 'string' } } });
  const catalog = path.resolve(values.catalog ?? path.join(root, 'data/published/catalog.json'));
  const output = path.resolve(values.output ?? path.join(root, 'data/factory/display-captions.json'));
  const { seed: items } = readSource(catalog);
  checkCaptions(items, JSON.parse(fs.readFileSync(output, 'utf8')));
  return items.length;
}

if (path.resolve(process.argv[1] ?? '') === import.meta.filename) {
  console.log(run(process.argv.slice(2)), 'display captions verified in Japanese and both Chinese scripts');
}
