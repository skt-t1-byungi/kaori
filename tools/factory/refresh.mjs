import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { parseArgs } from 'node:util';
import { randomUUID } from 'node:crypto';
import { discoverAuth } from './embeddings.mjs';
import { SOURCE, readSource } from './build-bundle.mjs';
import { child, directory, hash, journal, json, locked, readRecord, root, saveRecord, sha } from './growth/state.mjs';
import { currentBaseline, missingTags, snapshotBaseline, stage } from './growth/baseline.mjs';
import { cloudflare, model } from './growth/providers.mjs';
import { subscription } from './growth/local.mjs';
import { nextRound } from './growth/comparison.mjs';
import { frameReader } from './growth/visuals.mjs';
import { checkReferences } from './growth/reactions.mjs';
import { recallBatch, refreshProbes } from './growth/recall.mjs';
import { loadPrevious, rematchData } from './growth/rematch.mjs';
import { writeReview } from './growth/review.mjs';
import { topicsFrom, drawBatch, shortlist, qualifyBatch } from './growth/refresh.mjs';

const { values } = parseArgs({ options: {
  mode: { type: 'string', default: 'plan' },
  previous: { type: 'string' },
  snapshot: { type: 'string' },
  from: { type: 'string', multiple: true, default: [] },
  ratings: { type: 'string', multiple: true, default: [] },
  'work-dir': { type: 'string' },
} });
assert(['plan', 'run', 'compare'].includes(values.mode));
const comparing = values.mode === 'compare';
assert(comparing ? values.previous && values.snapshot : !values.previous && !values.snapshot,
  'Use --previous and --snapshot together in comparison mode only');
const previousReport = comparing && readRecord(child(values.previous, 'report.json'));
const base = comparing ? snapshotBaseline(values.snapshot, previousReport.base) : currentBaseline();
const reports = values.from.map(dir => readRecord(child(dir, 'report.json')));
const used = new Set();
const feedback = values.ratings.flatMap(file => {
  const votes = json(file);
  const i = reports.findIndex(r => r.reviewHash && r.reviewId === votes.id);
  assert(i !== -1 && !used.has(i), 'Use one export per matching review');
  used.add(i);
  return nextRound(reports[i], votes, base.id, json(child(values.from[i], 'pairs.json'))).feedback;
});
const now = Date.now();
const topics = topicsFrom(reports, base.id, comparing ? previousReport.now : now);
// Reserve names even when a source expired or the footage was unusable.
const keywords = reports.flatMap(r => r.signals.filter(s => s.lang === 'ko' && s.lookup)
  .map(s => ({ lookup: [...new Set([s.term, ...s.lookup])] })));
const previous = comparing ? loadPrevious(values.previous, base, model, topics, keywords, feedback) : undefined;
console.log({ mode: values.mode, base: base.catalog.length, topics: topics.length, ratedPairs: feedback.length, model });
if (values.mode !== 'plan') {
  assert(reports.length, 'Use --from=<completed trends directory>');
  const dir = directory(values['work-dir'] ?? path.join(os.homedir(), '.kaori', 'refresh', randomUUID()));
  console.log(dir);
  await locked(dir, () => run(dir));
}

async function run(dir) {
  const recipe = ['refresh-5', base.id, model, topics, keywords, feedback];
  const config = hash(previous ? [...recipe, hash(previous)] : recipe);
  const plan = child(dir, 'plan.json');
  if (!fs.existsSync(plan)) {
    assert(!['inputs', 'draw', 'reference', 'shortlist', 'recall', 'comparison', 'blind', 'report'].some(f => fs.existsSync(child(dir, f + '.json'))),
      'Found checkpoints without a plan. Use a fresh directory');
    saveRecord(plan, { config, now });
  }
  const saved = readRecord(plan);
  assert.equal(saved.config, config, 'Stale inputs. Use a fresh directory');
  const file = child(dir, 'report.json');
  if (fs.existsSync(file)) {
    const report = readRecord(file);
    assert.equal(report.config, config);
    if (report.proposal) {
      const { name, hashes, source } = report.proposal;
      const out = child(dir, name);
      const files = ['catalog.json', 'vectors_int8.bin', 'manifest.json', 'catalog.jsonl'];
      assert.deepEqual(files.map(f => sha(fs.readFileSync(child(out, f)))), [...hashes, source], 'Staged files changed');
    }
    if (comparing) {
      const data = json(child(dir, 'pairs.json'));
      assert.equal(hash(data), report.reviewHash, 'Changed comparison');
      writeReview(dir, data);
    }
    return console.log(report.summary);
  }
  assert(now >= saved.now && now - saved.now < 86400000, 'Expired snapshot');
  const book = journal(dir, { id: config, freeInputs: 256, maxUsd: 0, deadline: now + 15 * 60000 });
  let provider, session;
  const embed = async texts => {
    provider ??= cloudflare(await discoverAuth(), base.embedding, book);
    return provider(texts);
  };
  const ask = (...args) => (session ??= subscription(dir))(...args);
  async function checkpoint(name, produce) {
    book.remaining();
    const target = child(dir, name + '.json');
    if (!fs.existsSync(target)) saveRecord(target, await produce());
    return readRecord(target);
  }
  const inputs = await checkpoint('inputs', () => ({ now: saved.now, topics }));
  assert.deepEqual(inputs.topics, topics);
  const read = frameReader(book.remaining);
  const draw = await checkpoint('draw', () => drawBatch(topics, base, ask, { previous: previous?.draw.drafts }));
  const fresh = draw.candidates.filter(c => c.route !== 'trial');
  if (comparing) {
    const absent = topics.filter(t => !fresh.some(c => c.signal === t.signal.id)).map(t => t.signal.term);
    assert(!absent.length, 'No readable new drawing for ' + absent.join(', '));
  }
  const reference = await checkpoint('reference', () => checkReferences(topics, draw.candidates, read, ask));
  const picks = await checkpoint('shortlist', () => shortlist(topics, draw.candidates, ask));
  const recall = await checkpoint('recall', () => recallBatch(topics, draw.candidates, ask));
  const checks = { shortlist: picks, reference, recall, keywords, read };
  const blind = await checkpoint('blind', () => refreshProbes(draw.candidates, checks, ask));
  const { seed, bundle, ...result } = await qualifyBatch(base, topics, draw,
    { ...checks, blind }, feedback, embed, ask);
  const { candidates, held } = result;
  assert.deepEqual([...candidates, ...held].map(c => c.key).sort(), draw.drafts.map(d => d.key).sort());
  let proposal, review;
  if (candidates.length) {
    console.log('Verifying keyword visibility for', seed.length, 'entries');
    assert.deepEqual(missingTags(bundle.catalog), [], 'Keyword visibility regression');
  }
  if (candidates.length && !comparing) {
    const name = 'proposal-' + randomUUID();
    const out = child(dir, name);
    fs.mkdirSync(out, { mode: 0o700 });
    const source = child(out, 'catalog.jsonl');
    const additions = candidates.map(({ item, refs }) => {
      const lookup = result.aliases.filter(a => a.id === item.id).map(({ id, ...term }) => term);
      return JSON.stringify({ item, ...refs?.length && { refs }, ...lookup.length && { lookup } });
    });
    const prior = fs.readFileSync(SOURCE, 'utf8');
    assert(prior.endsWith('\n'));
    fs.writeFileSync(source, prior + additions.join('\n') + '\n', { flag: 'wx' });
    const verified = readSource(source);
    assert.deepEqual(verified.seed, seed);
    assert.deepEqual(verified.aliases, [...base.aliases, ...result.aliases]);
    const hashes = stage(base, out, seed, result.aliases, bundle, result.scores, verified.sourceHash);
    fs.copyFileSync(path.join(root, 'NOTICE'), child(out, 'NOTICE'));
    proposal = { name, hashes, source: verified.sourceHash };
  }
  if (comparing) {
    const comparison = await checkpoint('comparison', async () => {
      // If a carried drawing won, repeat the same comparison with fresh art only.
      const missing = topics.filter(({ signal }) => !reference.some(r => r.signal === signal.id &&
        fresh.some(c => c.signal === signal.id && c.key === r.closest[0])));
      const repeat = await checkReferences(missing, fresh, read, ask);
      return reference.map(r => repeat.find(x => x.signal === r.signal) ?? r);
    });
    review = rematchData(config, topics, previous, { draw, report: result, reference: comparison });
    writeReview(dir, review);
  }
  const summary = { base: base.catalog.length, topics: topics.length, drafts: draw.drafts.length,
    accepted: candidates.length, named: candidates.filter(c => c.named).length, total: seed?.length ?? base.catalog.length,
    ratedPairs: feedback.length, comparisons: review?.pairs.length, held: held.length, proposal: proposal?.name ?? null };
  saveRecord(file, { config, base: base.id, now: saved.now, model, summary, proposal,
    ...review && { reviewId: review.id, reviewHash: hash(review), comparedTo: previous.report.config },
    ...result, usage: book.usage() });
  console.log(summary);
}
