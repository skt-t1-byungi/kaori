import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { readSource } from './build-bundle.mjs';
import { checkCaptions, isValidDisplayCaption, run, toDisplayCaption } from './display-captions.mjs';
import { json, root } from './biweekly/io.mjs';

const source = readSource().seed;
const one = { ja: '目を丸くしてびっくり', 'zh-hans': '吃惊地瞪圆眼睛', 'zh-hant': '吃驚地瞪圓眼睛' };

test('display captions cover the complete published and factory catalogs offline', () => {
  assert.equal(run([]), source.length);
  checkCaptions(source, json(path.join(root, 'data/factory/display-captions.json')));
});

test('toDisplayCaption normalizes quotes, punctuation, and Taiwan terms while validator rejects bad scripts', () => {
  assert.deepEqual(toDisplayCaption('「目を丸くしてびっくり。」', '“眯眼攥紧拳头。”'), {
    ja: '目を丸くしてびっくり', 'zh-hans': '眯眼攥紧拳头', 'zh-hant': '瞇眼握緊拳頭',
  });
  assert.equal(isValidDisplayCaption(one), true);
  const check = value => checkCaptions(source.slice(0, 1), value);
  check({ kao_0001: one });
  for (const value of [
    {}, { kao_0002: one }, { kao_0001: one, kao_0002: one },
    ...[{ ja: '한국어' }, { ja: 'emoji' }, { ja: '星が出た☆' }, { ja: '滿面笑容' }, { 'zh-hans': '' },
      { 'zh-hans': one['zh-hant'] }, { 'zh-hant': one['zh-hans'] }, { en: 'unexpected' }]
      .map(patch => ({ kao_0001: { ...one, ...patch } })),
  ]) assert.throws(() => check(value));
});
