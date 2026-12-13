import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { readSource } from './build-bundle.mjs';
import { checkCaptions, generate, run } from './display-captions.mjs';
import { json, root } from './growth/state.mjs';

const source = readSource().seed;
const one = { ja: '目を丸くしてびっくり', 'zh-hans': '吃惊地瞪圆眼睛', 'zh-hant': '吃驚地瞪圓眼睛' };
const answer = rows => ({ text: JSON.stringify(rows) });

test('display captions cover the complete published and factory catalogs offline', async () => {
  assert.equal(await run([]), source.length);
  checkCaptions(source, json(path.join(root, 'data/factory/display-captions.json')));
});

test('validation rejects missing or unexpected IDs, fields, mixed languages and incorrect scripts', () => {
  const check = value => checkCaptions(source.slice(0, 1), value);
  check({ kao_0001: one });
  for (const value of [
    {}, { kao_0002: one }, { kao_0001: one, kao_0002: one },
    ...[{ ja: '한국어' }, { ja: 'emoji' }, { ja: '星が出た☆' }, { ja: '滿面笑容' }, { 'zh-hans': '' },
      { 'zh-hans': one['zh-hant'] }, { 'zh-hant': one['zh-hans'] }, { en: 'unexpected' }]
      .map(patch => ({ kao_0001: { ...one, ...patch } })),
  ]) assert.throws(() => check(value));
});

test('generation keeps prior edits, drops removed IDs and reviews Taiwan phrasing separately', async () => {
  const prompts = [];
  const result = await generate(source.slice(0, 2), { kao_0001: one, kao_9999: one }, async prompt => {
    prompts.push(prompt);
    return prompts.length === 1
      ? answer([[2, 'パソコンが爆発して大慌て', '电脑爆炸了，好慌']])
      : answer([[2, 'パソコンが爆発して大慌て', '电脑爆炸了，好慌', '電腦爆炸了，嚇了一跳']]);
  });
  assert.deepEqual(Object.keys(result), ['kao_0001', 'kao_0002']);
  assert.deepEqual(result.kao_0001, one);
  assert.deepEqual(JSON.parse(prompts[0].split('\n').at(-1)).map(x => x[0]), [2]);
  assert.match(prompts[1], /電腦爆炸了，好慌/);
  assert.equal(result.kao_0002['zh-hant'], '電腦爆炸了，嚇了一跳');
});

test('a hallucinated ID triggers smaller batches, never a positional shift', async () => {
  const items = [source[0], source[2]];
  const result = await generate(items, {}, async prompt => {
    if (prompt.startsWith('Independently')) return answer([]);
    const rows = JSON.parse(prompt.split('\n')[1]);
    return answer(rows.map(([n], i) => [i ? 2 : n, one.ja, one['zh-hans']]));
  });
  assert.deepEqual(result, { kao_0001: one, kao_0003: one });
});

test('a proposal reuses checked-in captions without CLI access and never overwrites its catalog', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kaori-captions-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const input = path.join(dir, 'catalog.json');
  const output = path.join(dir, 'display-captions.json');
  fs.writeFileSync(input, JSON.stringify(source.slice(0, 2)));
  const args = ['--write', '--catalog=' + input, '--work-dir=' + dir];
  await assert.rejects(run(args), /separate --output/);
  await assert.rejects(run([...args, '--output=' + input]), /separate JSON output/);
  await run([...args, '--output=' + output], () => assert.fail('Unexpected subscription request'));
  assert.deepEqual(Object.keys(json(output)), ['kao_0001', 'kao_0002']);
  assert.deepEqual(json(input), source.slice(0, 2));
});
