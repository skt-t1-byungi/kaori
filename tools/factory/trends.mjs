import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { parseArgs } from 'node:util';
import { randomUUID } from 'node:crypto';
import { discoverAuth } from './embeddings.mjs';
import { child, directory, fixtures, hash, journal, json, locked, readRecord, saveRecord, write } from './growth/state.mjs';
import { currentBaseline, missingTags, stage } from './growth/baseline.mjs';
import { origins, pool } from './growth/sources.mjs';
import { subscription } from './growth/local.mjs';
import { cloudflare, model } from './growth/providers.mjs';
import { discover, scan, sourcesFor } from './growth/signals.mjs';
import { planScenes, create, checkReferences } from './growth/reactions.mjs';
import { catalogControl, reviewData, writeReview } from './growth/review.mjs';
import { measure } from './growth/exposure.mjs';
import { contests, replay } from './growth/duels.mjs';
import { trial, confirmReferences, reconsider } from './growth/trial.mjs';
import { comparison, nextRound, pairings } from './growth/comparison.mjs';
import { frameReader, ground, planChecks, playback } from './growth/visuals.mjs';

const { values } = parseArgs({ options: {
  mode: { type: 'string', default: 'plan' },
  term: { type: 'string', default: '' },
  compare: { type: 'string' },
  original: { type: 'string' },
  holdout: { type: 'string' },
  ratings: { type: 'string' },
  archive: { type: 'string' },
  focus: { type: 'string', default: 'ko-first' },
  sources: { type: 'string', default: path.join(fixtures, 'trend-links-2026-12.json') },
  'work-dir': { type: 'string' },
} });
assert(['plan', 'run', 'measure'].includes(values.mode));
assert(!values.archive || (values.mode === 'measure' && values.compare), 'Use --archive only when measuring an earlier pair sheet');
assert(values.mode !== 'measure' || values['work-dir'], 'Specify a completed --work-dir');
const base = currentBaseline();
const { focus } = values;
const term = values.term.trim().replace(/\s+/g, ' ');
assert(!(values.compare && values.holdout) && (!(values.compare || values.holdout) || (focus === 'ko-first' && !term)),
  'Use --compare or --holdout without a new term or language focus');
assert(values.compare || !(values.original || values.ratings), 'Use --original and --ratings only with --compare');
const savedReport = dir => readRecord(child(dir, 'report.json'));
const holdout = values.holdout && savedReport(values.holdout).signals;
let prior;
if (values.compare) {
  const report = savedReport(values.compare);
  const votes = json(values.ratings ?? child(values.compare, 'ratings.json'));
  if (report.pairs) {
    const data = json(child(values.compare, 'pairs.json'));
    if (!report.reviewHash) {
      const sheet = fs.readFileSync(child(values.compare, 'review.html'), 'utf8');
      const embedded = sheet.match(/<script id="dataset" type="application\/json">(.+?)<\/script>/s);
      assert(embedded, 'Missing legacy comparison sheet');
      assert.deepEqual(data, JSON.parse(embedded[1]), 'Legacy comparison sheet changed');
    }
    prior = nextRound(report, votes, base.id, data, values.original && savedReport(values.original));
  } else prior = comparison(report, votes, base.id);
}
const extra = prior ? [] : json(values.sources);
const sources = prior ? prior.signals : sourcesFor(Date.now(), extra, focus, term);
console.log({ mode: values.mode, focus, base: base.catalog.length, model,
  ...prior ? { topics: sources.length, pairs: Object.values(prior.previous).flat().length } : { sources: sources.length } });
if (values.mode !== 'plan') {
  const dir = directory(values['work-dir'] ?? path.join(os.homedir(), '.kaori', 'trends', randomUUID()));
  console.log(dir);
  await locked(dir, () => run(dir));
}

async function run(dir) {
  const config = hash(['visual-5', base.id, extra, model, focus, term, prior, holdout, playback]);
  const plan = child(dir, 'plan.json');
  if (values.mode === 'measure') assert(fs.existsSync(plan), 'Missing plan');
  if (!fs.existsSync(plan)) saveRecord(plan, { config, now: Date.now() });
  const saved = readRecord(plan);
  assert(saved.config === config, 'Stale inputs. Use a new work directory');
  const report = child(dir, 'report.json');
  if (values.mode === 'run' && fs.existsSync(report)) return console.log(readRecord(report).summary);
  const { now } = saved;
  const book = journal(dir, { id: config, freeInputs: 256, maxUsd: 0, deadline: Date.now() + 15 * 60000 });
  let provider;
  const embed = async texts => {
    provider ??= cloudflare(await discoverAuth(), base.embedding, book);
    return provider(texts);
  };
  if (values.mode === 'measure') {
    const run = readRecord(report);
    assert.equal(run.config, config);
    const earlier = values.compare && savedReport(values.compare);
    const archive = values.archive && readRecord(values.archive).candidates;
    const result = await measure(base, run, embed, earlier, archive);
    saveRecord(child(dir, 'search.json'), { config, ...result, usage: book.usage() });
    return console.log({ before: result.before?.summary, after: result.after.summary, proposal: result.proposal.summary });
  }
  assert(Date.now() - now < 86400000, 'Expired source snapshot. Use a new work directory');
  const ask = subscription(dir);
  async function checkpoint(name, produce) {
    book.remaining();
    const file = child(dir, name + '.json');
    if (!fs.existsSync(file)) saveRecord(file, await produce());
    return readRecord(file);
  }
  const discovery = await checkpoint('signals', async () => prior ? {
    now, signals: prior.signals, comparedTo: prior.proposal, feeds: [],
  } : ({
    now, ...await discover(await scan(now, extra, book.remaining, focus, term), now, ask, focus, term, holdout),
  }));
  assert.equal(discovery.now, now);
  const observed = await checkpoint('grounded', () => ground(discovery.signals, ask, book.remaining));
  const signals = await checkpoint('checks', () => planChecks(observed, ask));
  const inputs = list => list.map(({ visual, ...signal }) => signal);
  assert.deepEqual(inputs(signals), inputs(discovery.signals));
  const scenes = await checkpoint('scenes', () => planScenes(signals, pool(base.catalog).entries, ask, prior));
  assert.deepEqual(scenes.map(x => x.signal), signals);
  if (prior) for (const { signal, questions, previous } of scenes) {
    assert.deepEqual(questions, prior.questions[signal.id]);
    assert.deepEqual(previous, prior.previous[signal.id]);
  }
  const referenceControls = prior?.feedback && await checkpoint('control-images', () =>
    checkReferences(scenes, prior.feedback.flatMap(f => ['before', 'after'].map(side => ({
      key: f.key + '-' + side, signal: f.signal, item: { text: f[side] },
    }))), frameReader(book.remaining), ask));
  const controls = prior?.feedback && await checkpoint('playback-controls', () => replay(prior, scenes, ask, referenceControls));
  const exclude = prior?.exclude;
  const initial = await checkpoint('drafts', () => create(scenes, base, ask, { exclude }));
  const first = await trial(base, scenes, initial, embed, ask, focus);
  const short = (state, { signal }) => state.candidates.filter(c => c.signal === signal.id).length <
    (prior?.previous[signal.id].length ?? 1) && !state.held.some(c => c.reason === 'comparison' && c.signal === signal.id);
  const retry = scenes.filter(x => short(first, x) && (!x.signal.lookup || x.signal.visual?.core));
  let creation = initial, state = first;
  const attempts = [];
  for (const pass of ['revised', 'illustrated', 'simple']) {
    const read = pass === 'illustrated' ? frameReader(book.remaining) : undefined;
    const simple = pass === 'simple';
    const pending = retry.filter(x => {
      if (!short(state, x)) return false;
      if (!simple) return !read || x.signal.visual?.images.length;
      const required = prior?.previous[x.signal.id]?.length;
      return required && (x.signal.visual?.motion?.length ||
        creation.candidates.filter(c => c.signal === x.signal.id).length < required);
    });
    if (!pending.length) continue;
    const previous = creation;
    creation = await checkpoint(pass, () => create(pending, base, ask, { previous, exclude, review: state, read, simple }));
    state = await trial(base, scenes, creation, embed, ask, focus, state.comparisons);
    attempts.push({ pass, signals: pending.map(x => x.signal.id), drafts: creation.drafts.length - previous.drafts.length,
      accepted: state.candidates.map(c => c.key) });
  }
  const reference = await checkpoint('reference', () =>
    checkReferences(scenes, creation.candidates, frameReader(book.remaining), ask));
  const checked = await confirmReferences(base, scenes, creation, state, reference, embed, focus);
  const control = prior ?? (holdout && catalogControl(scenes, first.before, base.catalog));
  const panel = control && scenes.map(x => ({ ...x, previous: control.previous[x.signal.id] ?? [] }));
  const duels = control && await checkpoint('duels', () => contests(panel, creation.candidates, checked, ask));
  const { seed, bundle, ...result } = duels?.length
    ? await reconsider(base, scenes, creation, checked, duels, embed, focus) : checked;
  const { candidates, held } = result;
  assert.deepEqual([...candidates, ...held].map(c => c.key).sort(), creation.drafts.map(d => d.key).sort());
  let proposal;
  if (candidates.length) {
    // This scans all five languages for every incumbent. Only the final
    // combined set can ship, so scan that set once, before staging.
    assert.deepEqual(missingTags(bundle.catalog), [], 'Keyword visibility regression');
    const name = 'proposal-' + randomUUID();
    const out = child(dir, name);
    fs.mkdirSync(out, { mode: 0o700 });
    const hashes = stage(base, out, seed, [], bundle, result.scores);
    fs.copyFileSync(path.join(import.meta.dirname, '../../NOTICE'), child(out, 'NOTICE'));
    write(child(out, 'changes.json'), { origins, candidates, signals, aliases: [],
      tests: result.tests, termTests: result.termTests });
    proposal = { name, hashes };
  }
  const pairs = control && pairings(control, creation, { ...result, duels });
  const data = control && reviewData(config, scenes, control.previous, pairs, result);
  const reviewItems = pairs?.filter(p => p.afterKey).map(p => creation.candidates.find(c => c.key === p.afterKey));
  if (data) writeReview(dir, data);
  const summary = {
    base: base.catalog.length, signals: scenes.length, drafts: creation.drafts.length,
    accepted: candidates.length, held: held.length, proposal: proposal?.name ?? null,
  };
  saveRecord(report, {
    summary, config, focus, base: base.id, model, ...discovery, signals, drafts: creation.drafts, errors: creation.errors,
    initial: { drafts: initial.drafts.length, accepted: first.candidates.map(c => c.key), held: first.held,
      tests: first.tests, termTests: first.termTests, retry: retry.map(x => x.signal.id) },
    ...result, attempts, reference, pairs, proposal, usage: book.usage(),
    reviewId: data?.id, reviewHash: data && hash(data), reviewItems, duels, controls, referenceControls, exclude, feedback: prior?.feedback,
    probes: scenes.map(x => ({ signal: x.signal.id, questions: x.questions, queries: x.probes })), holdout: holdout?.map(s => s.term),
  });
  console.log(summary);
}
