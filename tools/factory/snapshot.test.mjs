import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { writeBundle } from './build-bundle.mjs';
import { checkAppend, baseline, snapshotBaseline, stage } from './growth/baseline.mjs';
import { hash, json, root, sha } from './growth/state.mjs';

const base = baseline();
const names = ['catalog.json', 'vectors_int8.bin', 'manifest.json', 'catalog.jsonl'];
const golden = sha(fs.readFileSync(path.join(root, 'data/factory/eval_golden.jsonl')));

function snapshot(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kaori-snapshot-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = name => path.join(dir, name);
  const fingerprint = (questions = golden) => hash([...names.map(name => sha(fs.readFileSync(file(name)))), questions]);
  const alias = { lang: 'ko', term: base.seed[0].tags.ko[0] };
  const source = base.seed.map((item, i) => JSON.stringify({ item, lookup: i ? [] : [alias] })).join('\n');
  fs.writeFileSync(file('catalog.jsonl'), source);
  writeBundle(dir, base.catalog, base.vectors, { ...base.manifest, eval_scores: base.semantic.evalScores }, sha(source));
  return { dir, file, fingerprint, id: fingerprint(), alias };
}

test('archived baseline restores aliases, vectors and evaluations but cannot stage over a different current base', t => {
  const { dir, file, fingerprint, id, alias } = snapshot(t);
  const saved = snapshotBaseline(dir, id);
  assert.equal(saved.id, id);
  assert.deepEqual(saved.aliases, [{ ...alias, id: base.seed[0].id }]);
  assert.deepEqual(saved.catalog, base.catalog);
  assert.deepEqual(saved.rows, base.rows);
  assert.deepEqual(saved.semantic.evalScores, base.semantic.evalScores);
  assert.deepEqual(saved.literal.evalScores, base.literal.evalScores);
  assert.throws(() => stage(saved, file('out'), saved.seed, [], saved), /STALE/);
  assert(!fs.existsSync(file('out')));
  assert.equal(fingerprint(), id);
});

test('snapshot requires the recorded fingerprint for all four files and the current golden set', t => {
  const { dir, file, id, fingerprint } = snapshot(t);
  assert.throws(() => snapshotBaseline(dir), /fingerprint/);
  assert.throws(() => snapshotBaseline(dir, fingerprint(sha('other questions'))), /fingerprint/);
  for (const name of names) {
    const bytes = fs.readFileSync(file(name));
    fs.appendFileSync(file(name), '\n');
    assert.throws(() => snapshotBaseline(dir, id), /fingerprint/);
    fs.writeFileSync(file(name), bytes);
  }
});

test('a matching fingerprint cannot excuse a stale source or evaluation', t => {
  const { dir, file, fingerprint } = snapshot(t);
  const manifest = json(file('manifest.json'));
  manifest.eval_scores.hit_at_5 = 0;
  fs.writeFileSync(file('manifest.json'), JSON.stringify(manifest));
  assert.throws(() => snapshotBaseline(dir, fingerprint()), /Stale evaluation/);
  manifest.eval_scores = base.semantic.evalScores;
  fs.writeFileSync(file('manifest.json'), JSON.stringify(manifest));
  fs.appendFileSync(file('catalog.jsonl'), '\n');
  assert.throws(() => snapshotBaseline(dir, fingerprint()), /Stale source/);
});

test('snapshot never creates a missing archive or follows directory or file symlinks', t => {
  const { dir, file, id } = snapshot(t);
  assert.throws(() => snapshotBaseline(file('missing'), id), { code: 'ENOENT' });
  assert(!fs.existsSync(file('missing')));
  fs.symlinkSync(dir, file('link'), 'dir');
  assert.throws(() => snapshotBaseline(file('link'), id), /Symlink/);
  for (const name of names) {
    const original = file(name + '.original');
    fs.renameSync(file(name), original);
    fs.symlinkSync(original, file(name));
    assert.throws(() => snapshotBaseline(dir, id), /Symlink/);
    fs.unlinkSync(file(name));
    fs.renameSync(original, file(name));
  }
});

test('a refresh cannot drop, reorder, retag or re-embed an existing face', () => {
  const { seed, catalog, vectors } = base;
  const next = { catalog: [...catalog, catalog[0]], vectors: Buffer.concat([vectors, vectors.subarray(0, 768)]) };
  checkAppend(base, [...seed, seed[0]], next);
  assert.throws(() => checkAppend(base, seed.slice(1), next), /source changed/);
  assert.throws(() => checkAppend(base, seed.toReversed(), next), /source changed/);
  const edited = structuredClone(catalog);
  edited[0].tags.ko.push('다른 검색어');
  assert.throws(() => checkAppend(base, seed, { ...next, catalog: edited }), /lookup changed/);
  next.vectors[0] ^= 1;
  assert.throws(() => checkAppend(base, seed, next), /vectors changed/);
});
