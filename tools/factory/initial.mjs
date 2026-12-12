import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { MAX_CATALOG_ITEMS } from '../../packages/contract/dist/index.js';
import { discoverAuth } from './embeddings.mjs';
import { subscription } from './growth/local.mjs';
import { alternatives, audit } from './growth/audit.mjs';
import { cloudflare } from './growth/providers.mjs';
import { assemble, baseline, compare, display, docKey, fingerprint, mapping, stage } from './growth/baseline.mjs';
import { pool, origins } from './growth/sources.mjs';
import { withIds } from './growth/batch.mjs';
import { pages, producePage, prepareAll } from './growth/production.mjs';
import { reviewSize, verify } from './growth/verify.mjs';
import { child, directory, fixtures, hash, journal, json, locked, Pause, readRecord, saveRecord, sha, write } from './growth/state.mjs';

export function settings(args) {
  const { values } = parseArgs({
    args,
    options: Object.fromEntries(['mode', 'target', 'jobs', 'work-dir'].map((k) => [k, { type: 'string' }])),
  });
  const mode = values.mode ?? 'plan';
  const target = Number(values.target ?? 600);
  const jobs = Number(values.jobs ?? 2);
  assert(['plan', 'audit', 'run', 'verify'].includes(mode));
  assert(Number.isInteger(target) && target > 500 && target <= MAX_CATALOG_ITEMS);
  assert([1, 2, 3, 4].includes(jobs));
  return { mode, target, jobs, work: values['work-dir'] ?? path.join(os.homedir(), '.kaori/initial') };
}

const notices = () => Object.values(origins)
  .map(x => fs.readFileSync(path.join(fixtures, 'LICENSE.' + x.name), 'utf8')).join('\n');

export async function checkpoint(base, dir, seed, additions) {
  const all = [...seed, ...additions.map((x) => x.item)];
  const bundle = await assemble(base, all, [], () => assert.fail('Missing verified vectors'));
  const scores = compare(base, bundle);
  const name = 'proposal-' + all.length + '-' + randomUUID();
  const out = child(dir, name);
  fs.mkdirSync(out, { mode: 0o700 });
  stage(base, out, all, [], bundle, scores);
  fs.writeFileSync(child(out, 'NOTICE'), notices());
  write(child(out, 'changes.json'), {
    origins,
    additions,
    replacements: seed.filter((x, i) => x.text !== base.seed[i].text),
  });
  return name;
}

// Progress may include unverified rows after the last successful checkpoint.
// Only the verified prefix should occur in that proposal and its receipt.
export function restore(base, dir, state) {
  const { rows, vectors, verified, proposal } = state;
  const count = verified - base.seed.length;
  assert.equal(state.base, base.id, 'STALE');
  assert(Number.isInteger(verified) && count >= 0 && count <= rows.length && rows.length === vectors.length,
    'STALE: inconsistent checkpoint size');
  for (const [i, c] of rows.entries()) {
    const vector = Buffer.from(vectors[i], 'base64');
    assert.equal(vector.length, base.embedding.dims, 'STALE: invalid saved vector');
    base.rows.set(docKey(c.item, base.embedding), vector);
  }
  if (!count) return;
  const out = child(dir, proposal);
  const file = name => child(out, name);
  const receipt = json(file('receipt.json'));
  const manifest = json(file('manifest.json'));
  const additions = rows.slice(0, count);
  const seed = [...base.seed, ...additions.map(c => c.item)];
  const packed = fs.readFileSync(file('vectors_int8.bin'));
  const hashes = ['catalog.json', 'vectors_int8.bin', 'manifest.json'].map(name => sha(fs.readFileSync(file(name))));
  assert.equal(receipt.base, base.id, 'STALE');
  assert.equal(manifest.count, verified, 'STALE');
  assert.deepEqual(receipt.hashes, hashes, 'STALE: altered checkpoint');
  assert.deepEqual(receipt.rows, mapping(base, seed, packed), 'STALE: row mismatch');
  assert.equal(hashes[0], sha(JSON.stringify(display(seed), null, 2) + '\n'), 'STALE: wrong checkpoint catalog');
  assert.equal(hash(json(file('changes.json'))), hash({ origins, additions, replacements: [] }), 'STALE: changes');
  assert.equal(fs.readFileSync(file('NOTICE'), 'utf8'), notices(), 'STALE: notice');
}

async function reviewPage(base, dir, ask, index, state, parts, seed) {
  // All repeated calls reuse the signed journal. Use a separate input budget
  // per block; free capacity is checked again before every external request.
  const auth = await discoverAuth();
  const current = display([...seed, ...state.rows.map((x) => x.item)]);
  const candidates = parts.flatMap((r, group) => r.candidates.map((x) => ({ ...x, sheet: [index, group] })));
  const approved = [],
    held = [];
  const pressure = { ...state.pressure };
  let inputs = 0;
  for (let i = 0; i < candidates.length; i += reviewSize) {
    const book = journal(dir, {
      id: 'review-' + index + '-' + i,
      maxUsd: 0,
      freeInputs: 256,
      deadline: Date.now() + 900000,
    });
    const embed = cloudflare(auth, base.embedding, book);
    const review = await verify(base, current, candidates.slice(i, i + reviewSize), embed, ask, pressure);
    const additions = withIds(review.accepted, current.length);
    current.push(...display(additions.map((x) => x.item)));
    approved.push(...additions);
    held.push(...review.held);
    inputs += book.usage().inputs;
  }
  state.pressure = pressure;
  const vectors = approved.map((x) => base.rows.get(docKey(x.item, base.embedding)).toString('base64'));
  return { approved, vectors, held, inputs };
}

export async function run(opts) {
  const base = baseline();
  const input = pool(base.catalog);
  const groups = pages(input.entries);
  if (opts.mode === 'plan')
    return {
      mode: opts.mode,
      base: base.seed.length,
      originals: input.entries.length,
      pages: groups.length,
      target: opts.target,
      jobs: opts.jobs,
    };
  const dir = directory(opts.work);
  return locked(dir, async () => {
    if (opts.mode === 'audit') {
      const rows = await audit(base, dir, subscription(dir));
      const changes = await alternatives(base, rows, dir);
      const seed = base.seed.map((x) => changes.find((c) => c.item.id === x.id)?.item ?? x);
      return {
        checked: rows.length,
        flagged: rows.filter((x) => !x.display || x.verdict !== 'ok').length,
        alternatives: changes.length,
        proposal: await checkpoint(base, dir, seed, []),
      };
    }
    const progress = child(dir, 'progress.json');
    const state = fs.existsSync(progress)
      ? readRecord(progress)
      : {
          base: base.id,
          started: Date.now(),
          page: 0,
          pressure: {},
          rows: [],
          vectors: [],
          stats: [],
          verified: 500,
        };
    restore(base, dir, state);
    const seed = base.seed;
    let ask;
    async function checkBundle(count) {
      const name = await checkpoint(base, dir, seed, state.rows.slice(0, count - seed.length));
      state.verified = count;
      state.proposal = name;
      saveRecord(progress, state);
      console.log('Verified', count, name);
    }
    const total = () => seed.length + state.rows.length;
    const update = () =>
      write(child(dir, 'status.json'), {
        base: base.id,
        pid: process.pid,
        target: opts.target,
        started: state.started,
        updated: Date.now(),
        reviewed: state.stats.reduce((n, x) => n + x.originals, 0),
        provisional: total(),
        verified: state.verified,
        proposal: state.proposal,
        pages: state.page,
      });
    update();
    let screened = false;
    while (true) {
      const milestone = [600, 1500, 3000, opts.target]
        .filter((n) => n <= opts.target && n > state.verified && n <= total())
        .sort((a, b) => a - b)[0];
      if (milestone) {
        await checkBundle(milestone);
        update();
        continue;
      }
      if (state.verified >= opts.target) return { status: 'READY', total: state.verified, proposal: state.proposal };
      if (state.page >= groups.length) {
        if (state.verified < total()) await checkBundle(total());
        update();
        return { status: 'EXHAUSTED', total: total() };
      }
      assert.equal(fingerprint(), base.id, 'STALE');
      const index = state.page;
      ask ??= subscription(dir);
      if (!screened && index >= 4 && opts.mode === 'run' && !fs.existsSync(child(dir, 'page-' + index + '.json'))) {
        await prepareAll(base, groups, dir, ask, opts.jobs, index, (count) => {
          write(child(dir, 'screened.json'), { screened: count, all: groups.length });
        });
        screened = true;
      }
      const sources = groups[index];
      if (opts.mode === 'verify') {
        const plan = child(dir, 'page-' + index + '.json');
        if (
          !fs.existsSync(plan) ||
          !readRecord(plan).jobs.every((_, i) => fs.existsSync(child(dir, 'sheet-' + index + '-' + i + '.json')))
        ) {
          return { status: 'AWAITING_SHEETS', total: total() };
        }
      }
      const { parts, selected, queued } = await producePage(base, sources, dir, index, ask, opts.jobs);
      let review;
      try {
        review = await reviewPage(base, dir, ask, index, state, parts, seed);
      } catch (e) {
        if (!(e instanceof Pause) || e.message !== 'FREE_LIMIT') throw e;
        console.log('Daily allowance reached. Retrying after UTC midnight.');
        await delay(86400000 - (Date.now() % 86400000) + 60000);
        continue;
      }
      const { approved, vectors, held, inputs } = review;
      if (parts.length && parts.every((p) => p.error)) throw new Pause('NO_VALID_SHEETS');
      const stats = {
        index,
        originals: sources.length,
        selected,
        queued,
        eligible: approved.length + held.length,
        accepted: approved.length,
        held,
        inputs,
        completed: Date.now(),
      };
      saveRecord(child(dir, 'review-' + index + '.json'), { ...stats, approved, vectors });
      const capacity = MAX_CATALOG_ITEMS - total();
      state.rows.push(...approved.slice(0, capacity));
      state.vectors.push(...vectors.slice(0, capacity));
      state.stats.push(stats);
      state.page++;
      saveRecord(progress, state);
      update();
      console.log('Reviewed', index, stats.eligible, 'accepted', approved.length, 'provisional', total());
    }
  });
}

if (path.resolve(process.argv[1] ?? '') === import.meta.filename)
  run(settings(process.argv.slice(2)))
    .then(console.log)
    .catch((e) => {
      console.error(e.name, e.message.slice(0, 240));
      process.exitCode = 1;
    });
