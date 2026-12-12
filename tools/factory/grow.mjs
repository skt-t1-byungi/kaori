import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';
import assert from 'node:assert/strict';
import { baseline, currentBaseline, display, currentFingerprint, lexical, stage } from './growth/baseline.mjs';
import { child, directory, fixtures, hash, journal, locked, Pause, readRecord, saveRecord, sha, write } from './growth/state.mjs';
import { collect, origins, pool, publicReader, sample } from './growth/sources.mjs';
import { providers } from './growth/providers.mjs';
import { MAX_CATALOG_ITEMS } from '../../packages/contract/dist/index.js';
import { render } from './growth/render.mjs';
import { recorded, produce, qualify } from './growth/batch.mjs';

export function options(args) {
  const names = ['resume', 'mode', 'profile', 'fixture', 'batches', 'max-usd', 'minutes', 'work-dir', 'free-inputs'];
  const { values: v, tokens } = parseArgs({
    args, tokens: true, options: Object.fromEntries(names.map(k => [k, { type: 'string' }])),
  });
  assert.equal(tokens.length, Object.keys(v).length, 'Duplicate option');
  if (v.resume !== undefined) {
    assert(/^[a-f0-9-]{36}$/.test(v.resume) && Object.keys(v).every(k => ['work-dir', 'resume'].includes(k)), 'Invalid resume');
    return { resume: v.resume, work: v['work-dir'] };
  }
  const mode = v.mode ?? 'plan';
  const profile = v.profile ?? 'initial';
  assert(['plan', 'run', 'replay'].includes(mode) && ['initial', 'refresh'].includes(profile));
  assert(!('fixture' in v) || (mode === 'replay' && v.fixture === 'initial'));
  const batches = Number(v.batches ?? (profile === 'refresh' ? 1 : 3));
  const maxUsd = Number(v['max-usd'] ?? 0);
  const minutes = Number(v.minutes ?? 15);
  const freeInputs = Number(v['free-inputs'] ?? 256);
  assert(Number.isInteger(batches) && batches >= 1 && batches <= 3);
  assert(maxUsd >= 0 && maxUsd <= 2 && minutes > 0 && minutes <= 15);
  assert(Number.isInteger(freeInputs) && freeInputs >= 0 && freeInputs <= 256);
  return { mode, profile, batches, minutes, maxUsd, freeInputs, work: v['work-dir'] };
}

function version() {
  const lib = path.join(import.meta.dirname, 'growth');
  const files = [import.meta.filename, ...fs.readdirSync(lib).filter(f => f.endsWith('.mjs')).sort().map(f => path.join(lib, f)),
    ...['eval-bundle', 'eval-gate', 'build-bundle', 'embeddings'].map(k => path.join(import.meta.dirname, k + '.mjs')),
    ...fs.readdirSync(fixtures).sort().map(f => path.join(fixtures, f))];
  return hash(files.map(f => sha(fs.readFileSync(f))));
}

function recordHistory(history, source, accepted) {
  for (const x of source) {
    history.seen.push(x.key);
    const { src, cat } = x.refs[0];
    const stats = history.stats[src] ??= { tried: 0, accepted: 0 };
    stats.tried++;
    if (accepted.some(c => c.refs.some(r => r.src === src && r.loc === x.refs[0].loc))) {
      stats.accepted++;
      history.scenes[cat] = (history.scenes[cat] ?? 0) + 1;
    }
  }
}

function preflight(base, index, run) {
  return {
    base: base.id, protocol: base.semantic.evalScores.protocol_sha256, sources: origins,
    input: { total: index.total, eligibleBeforeWidth: index.entries.length, perBatch: 12 },
    current: { count: base.catalog.length, questions: base.questions.length, semantic: base.semantic.evalScores,
      lexicalHits: base.literal.idStat.groups.all.h5, lexical: base.literal.evalScores },
    limits: { batches: run.batches, maxUsd: run.maxUsd, minutes: run.minutes, freeInputs: run.freeInputs },
  };
}

function drawing(dir, n) {
  return async sheet => {
    const image = await render(sheet);
    const name = 'sheet-' + n + '-' + image.digest + '.png';
    const file = child(dir, name);
    if (!fs.existsSync(file)) fs.writeFileSync(file, image.png, { flag: 'wx', mode: 0o600 });
    assert.equal(sha(fs.readFileSync(file)), image.digest);
    return image;
  };
}

function contents(dir) {
  const files = ['catalog.json', 'vectors_int8.bin', 'manifest.json', 'receipt.json', 'NOTICE', 'changes.json'];
  return hash(files.map(f => sha(fs.readFileSync(child(dir, f)))));
}

function emitBundle(dir, n, base, result) {
  const name = 'proposal-' + n + '-' + randomUUID();
  const out = child(dir, name);
  fs.mkdirSync(out, { mode: 0o700 });
  const hashes = stage(base, out, result.seed, result.aliases, result.bundle, result.scores);
  const notices = Object.values(origins).map(x => fs.readFileSync(path.join(fixtures, 'LICENSE.' + x.name), 'utf8'));
  fs.writeFileSync(path.join(out, 'NOTICE'), notices.join('\n'));
  write(path.join(out, 'changes.json'), { origins, candidates: result.candidates, aliases: result.aliases, evaluation: result.scenes });
  return { name, hashes, digest: contents(out) };
}

function replayStats(base, batch) {
  const catalog = display([...base.seed, ...batch.candidates.map(x => x.item)]);
  const hits = base.questions.filter(q => lexical(catalog, q.query).some(id => q.gold_ids.includes(id))).length;
  assert.equal(hits, base.literal.idStat.groups.all.h5, 'Replay differs from recorded baseline');
  return hits;
}

async function live(dir, work, run, base, index, report, book) {
  const stateFile = child(work, 'queue.json');
  const state = fs.existsSync(stateFile) ? readRecord(stateFile) : {
    base: base.id, recipe: run.recipe, history: { seen: [], scenes: {}, stats: {}, leads: [] },
    candidates: [], aliases: [], completed: {},
  };
  if (state.base !== base.id || (state.candidates.length && state.recipe !== run.recipe)) throw new Pause('STALE');
  state.recipe = run.recipe;
  const { history } = state;
  const read = publicReader(book.remaining);
  const feeds = child(dir, 'leads.json');
  if (!fs.existsSync(feeds)) saveRecord(feeds, await collect(read, history.leads));
  const { state: status, leads: fresh } = readRecord(feeds);
  report.feeds = status;
  const { ask, embed, services } = await providers(run, base, book);
  report.services = services;
  const allDown = Object.values(status).every(x => x.status !== 'OK');
  const summary = state.completed[run.id] ??= [];
  if (state.inflight && state.inflight.recipe !== run.recipe) throw new Pause('STALE');
  report.batches = summary;
  const count = () => {
    report.pool = { processed: history.seen.length, remaining: index.entries.length - history.seen.length, sources: history.stats };
    report.pending = state.candidates.length;
    report.added = summary.reduce((s, b) => s + b.accepted, 0);
  };
  count();
  if (!ask) {
    // Independent integration check. The fixture can never enter the live queue.
    const fixture = baseline();
    const saved = await recorded(fixture.catalog, drawing(dir, 0));
    report.recorded = { ...saved, lexicalHits: replayStats(fixture, saved) };
    if (embed) {
      const result = await qualify(fixture, { candidates: [], aliases: [] }, saved, embed);
      report.recorded.evaluation = result.diagnostic;
      report.recorded.hold = result.hold;
      if (!result.hold) {
        report.recorded.afterFiltering = { count: result.candidates.length, scores: result.scores, scenes: result.scenes };
      }
    }
    return 'DRAFT_ONLY';
  }
  for (let n = summary.length; n < run.batches; n++) {
    book.remaining();
    assert.equal(currentFingerprint(), base.id, 'STALE');
    const catalog = display([...base.seed, ...state.candidates.map(c => c.item)], [...base.aliases, ...state.aliases]);
    if (catalog.length === MAX_CATALOG_ITEMS) return 'CAPACITY';
    // Freeze the sample and blind IDs across a budget handoff.
    // A queued response is retrieved from the journal before calling a provider.
    if (!state.inflight) {
      const salt = hash([run.id, n]);
      const source = sample(index.entries, history, salt);
      if (!source.length) return 'NO_INPUT';
      const leads = fresh.filter(x => !history.leads.includes(x.key));
      state.inflight = { recipe: run.recipe, salt, source, leads, baseCount: catalog.length };
      saveRecord(stateFile, state);
    }
    const { salt, source, leads } = state.inflight;
    if (state.inflight.baseCount !== catalog.length) throw new Pause('STALE');
    const batch = await produce({ ask, source, salt, leads, catalog, draw: drawing(dir, n), read, now: run.start });
    const record = { ...batch, source, accepted: 0 };
    write(child(dir, 'draft-' + n + '.json'), record);
    if (catalog.length + batch.candidates.length > MAX_CATALOG_ITEMS) return 'CAPACITY';
    if (batch.candidates.length && !embed) {
      report.draft = record;
      return 'DRAFT_ONLY';
    }
    let accepted = [];
    if (batch.candidates.length) {
      const result = await qualify(base, state, batch, embed);
      record.evaluation = result.diagnostic;
      if (result.hold) {
        report.held = { ...record, reason: result.hold };
        recordHistory(history, source, []);
        delete state.inflight;
        saveRecord(stateFile, state);
        return 'HOLD';
      }
      accepted = result.candidates.slice(state.candidates.length);
      record.accepted = accepted.length;
      record.proposal = emitBundle(dir, n, base, result);
      state.candidates = result.candidates;
      state.aliases = result.aliases;
    }
    assert.equal(currentFingerprint(), base.id, 'STALE');
    recordHistory(history, source, accepted);
    history.leads = [...new Set([...history.leads, ...leads.map(x => x.key)])];
    delete state.inflight;
    summary.push(record);
    count();
    saveRecord(stateFile, state);
  }
  if (allDown) return 'PARTIAL_INPUT';
  return report.added ? 'READY' : 'NO_CHANGE';
}

export async function execute(args) {
  const opts = options(args);
  const work = directory(opts.work);
  return locked(work, async () => {
    const id = opts.resume ?? randomUUID();
    const dir = child(work, id);
    if (!opts.resume) fs.mkdirSync(dir, { mode: 0o700 });
    const plan = child(dir, 'plan.json');
    const file = child(dir, 'report.json');
    const start = Date.now();
    const run = opts.resume ? readRecord(plan) : {
      ...opts, id, start, deadline: start + opts.minutes * 60000, base: currentFingerprint(), recipe: version(),
    };
    assert.equal(run.id, id);
    const stale = { id, dir, state: 'STALE', code: 2 };
    if (run.base !== currentFingerprint()) return stale;
    if (!opts.resume) saveRecord(plan, run);
    if (fs.existsSync(file)) {
      const finished = readRecord(file);
      if (finished.added) {
        if (run.recipe !== version()) return stale;
        for (const { proposal } of finished.batches) {
          if (proposal) assert.equal(contents(child(dir, proposal.name)), proposal.digest, 'Changed proposal');
        }
      }
      return finished;
    }
    if (run.recipe !== version()) return stale;
    const base = currentBaseline();
    const index = pool(base.catalog);
    const report = { id, dir, mode: run.mode, profile: run.profile, ...preflight(base, index, run), added: 0 };
    const book = run.mode === 'run' ? journal(work, run) : null;
    try {
      if (run.mode === 'plan') {
        report.state = 'PLAN';
        report.services = { model: 'ANTHROPIC_API_KEY', embedding: 'Workers AI + usage read', live: false };
        report.plan = { maximumModelRequests: run.batches * 3, maximumNewItems: run.batches * 10,
          sources: sample(index.entries, { seen: [], scenes: {}, stats: {} }, hash([id, 0])) };
      } else if (run.mode === 'replay') {
        const fixture = baseline();
        const batch = await recorded(fixture.catalog);
        report.recorded = { ...batch, lexicalHits: replayStats(fixture, batch) };
        report.state = 'DRAFT_ONLY';
      } else {
        report.state = await live(dir, work, run, base, index, report, book);
      }
      report.code = run.mode !== 'run' || ['READY', 'NO_CHANGE'].includes(report.state) ? 0 : 2;
    } catch (e) {
      report.state = e instanceof Pause ? e.message : 'FAILED';
      report.code = e instanceof Pause ? 2 : 1;
      if (report.code === 1) {
        report.reason = e.code === 'ERR_ASSERTION' ? e.message.split('\n')[0].slice(0, 120) : e.name;
        // Reject a malformed answer once, but do not strand future runs on it.
        const queue = child(work, 'queue.json');
        if (run.mode === 'run' && fs.existsSync(queue)) {
          const state = readRecord(queue);
          if (state.inflight) {
            report.quarantined = state.inflight.salt;
            delete state.inflight;
            saveRecord(queue, state);
          }
        }
      }
    }
    assert.equal(currentFingerprint(), base.id, 'STALE');
    report.usage = book?.usage() ?? { requests: 0, usd: 0, reserved: 0, inputs: 0, unknown: 0 };
    report.ended = Date.now();
    saveRecord(file, report);
    return readRecord(file);
  });
}

if (path.resolve(process.argv[1] ?? '') === import.meta.filename) {
  try {
    const r = await execute(process.argv.slice(2));
    console.log(JSON.stringify({
      id: r.id, state: r.state, reason: r.reason, mode: r.mode, dir: r.dir, added: r.added, pending: r.pending,
      input: r.input, limits: r.limits, usage: r.usage, services: r.services, feeds: r.feeds,
      recorded: r.recorded && { count: r.recorded.candidates.length, controls: r.recorded.controls,
        diagnostics: r.recorded.diagnostics, lexicalHits: r.recorded.lexicalHits },
    }, null, 2));
    process.exitCode = r.code;
  } catch (e) {
    console.error('[factory:grow]', e.message.split('\n')[0].slice(0, 160));
    process.exitCode = 1;
  }
}

