// Hosted biweekly pipeline: single entry point for S1–S7 (sources, trial, run, publish).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { ManifestSchema } from '../../packages/contract/dist/index.js';
import { SOURCE, readSource, writeBundle } from './build-bundle.mjs';
import { checkCaptions } from './display-captions.mjs';
import { discoverAuth } from './embeddings.mjs';
import {
  child, cloudflare, defaultRouterModel, directory, freeCapacity, hash,
  journal, json, langs, locked, openRouter, root, routerRunLimitUsd, saveRecord, write,
} from './biweekly/io.mjs';
import {
  checkAppend, draftMemes, drawBiweekly, extractMemes, inspectCatalog,
  latestMemes, loadCurrentBundle, mapping, newTopics, qualifyBiweekly,
} from './biweekly/pipeline.mjs';
import { withBrowser } from './biweekly/render.mjs';
import { collectArticles } from './biweekly/sources.mjs';

const files = ['factory/catalog.jsonl', 'factory/display-captions.json', 'factory/latest-memes.json',
  'published/manifest.json', 'published/catalog.json', 'published/vectors_int8.bin'].map(f => 'data/' + f);

async function live(route) {
  const res = await fetch('https://kaori.byungi.dev' + route, {
    headers: { DNT: '1' }, redirect: 'error', signal: AbortSignal.timeout(15000),
  });
  assert(res.ok, 'Production HTTP ' + res.status);
  return res.json();
}

async function health(manifest) {
  const current = await live('/v1/health');
  assert.equal(current.status, 'ok');
  assert.equal(current.bundle_version, manifest.bundle_version);
  assert.equal(current.count, manifest.count);
  assert.equal(current.model, manifest.embedding.model);
  assert.equal(current.dims, manifest.embedding.dims);
  assert(current.ai_binding);
}

async function smoke(manifest) {
  await health(manifest);
  const { memes, bundle_version } = json(path.join(root, 'data/factory/latest-memes.json'));
  assert.equal(bundle_version, manifest.bundle_version);
  for (const lang of langs) {
    const expected = memes.filter(m => m.locale === lang).slice(0, 12);
    const home = await live('/v1/search?display=localized&home=1&limit=12&lang=' + lang);
    assert.equal(home.bundle_version, bundle_version);
    assert.deepEqual(home.results.filter(x => x.meme).map(x => x.id), expected.map(m => m.ids[0]));
    if (!expected.length) continue;
    const { term, ids } = expected[0];
    const result = await live('/v1/search?' + new URLSearchParams({ q: term, lang, display: 'localized', limit: 5 }));
    assert.equal(result.bundle_version, bundle_version);
    assert.equal(result.display_lang, lang);
    assert.equal(result.mode, 'semantic');
    assert(result.results.some(x => x.id === ids[0] && x.caption && x.tags.includes(term)));
  }
}

export async function promote({ deploy, verify, push, rollback }) {
  try {
    await deploy();
    await verify();
    await push();
  } catch (error) {
    await rollback();
    throw error;
  }
}

// S1–S6 core pipeline, dependency-injectable for offline testing.
export async function runBiweekly({
  base, now = Date.now(), recent = [], previousMemes = [], existingCaptions, sourceText, outDir,
  checkHealth, checkCapacity, collect, ask, embed, browser = withBrowser, fetchImage, remaining = () => 20 * 60000,
}) {
  if (checkHealth) await checkHealth(base.manifest);
  if (checkCapacity) await checkCapacity();
  const feeds = await collect(now, remaining);
  const articleCount = feeds.reduce((n, f) => n + (f.pages?.length ?? 0), 0);
  const leadImages = feeds.reduce((n, f) => n + (f.pages ?? []).filter(p => p.image).length, 0);
  if (!articleCount) return { changed: false, acceptedItems: [], heldByReason: {}, summary: { articles: 0, leadImages: 0, topics: 0, accepted: 0 } };

  // S2: extract meme leads from text before fetching any article images.
  const extracted = await extractMemes(feeds, ask, recent);
  const leads = newTopics(extracted, base.catalog);
  if (!leads.length) return { changed: false, acceptedItems: [], heldByReason: {}, summary: { articles: articleCount, leadImages, topics: 0, leadsWithImage: 0, accepted: 0 } };

  // S3 + S4 + S5: one shared Chrome browser for lead-image composition and blind rendering.
  const { topics, draw } = await browser(async ({ draw: drawSheet, composeImages }) => {
    const topics = await draftMemes(leads, ask, { fetchImage, composeImages, remaining });
    const draw = topics.length ? await drawBiweekly(topics, base, ask, drawSheet) : { drafts: [], candidates: [], held: [] };
    return { topics, draw };
  });
  const usedImages = topics.filter(t => t.usedImage).length;
  const countReasons = list => list.reduce((acc, h) => ((acc[h.reason] = (acc[h.reason] ?? 0) + 1), acc), {});
  if (!draw.candidates.length) {
    return {
      changed: false, acceptedItems: [], heldByReason: countReasons(draw.held),
      summary: { articles: articleCount, leadImages, topics: topics.length, leadsWithImage: usedImages, drafts: draw.drafts.length, accepted: 0, held: draw.held.length },
    };
  }

  // S6: editor pick + new-item Top-5 search verification + category disaster guard.
  const result = await qualifyBiweekly(base, topics, draw, embed, ask);
  const { candidates, held } = result;
  assert.deepEqual([...candidates, ...held].map(c => c.key).sort(), draw.drafts.map(d => d.key).sort());
  const heldByReason = countReasons(held);
  if (!candidates.length) {
    return {
      changed: false, acceptedItems: [], heldByReason,
      summary: { articles: articleCount, leadImages, topics: topics.length, leadsWithImage: usedImages, drafts: draw.drafts.length, accepted: 0, held: held.length },
    };
  }

  const { seed, bundle, evalScores } = result;
  checkAppend(base, seed, bundle);
  inspectCatalog(bundle.catalog);
  mapping(base, seed, bundle.vectors);
  checkCaptions(base.catalog, existingCaptions);
  const allCaptions = { ...existingCaptions, ...Object.fromEntries(candidates.map(c => [c.item.id, c.displayCaption])) };
  const captions = Object.fromEntries(seed.map(({ id }) => [id, allCaptions[id]]));
  checkCaptions(seed, captions);

  fs.mkdirSync(outDir, { recursive: true, mode: 0o700 });
  const sourcePath = path.join(outDir, 'catalog.jsonl');
  assert(sourceText.endsWith('\n'));
  const additions = candidates.map(({ item, refs }) => JSON.stringify({ item, ...refs?.length && { refs } }));
  fs.writeFileSync(sourcePath, sourceText + additions.join('\n') + '\n', { flag: 'wx' });
  const verified = readSource(sourcePath);
  assert.deepEqual(verified.seed, seed);
  assert.deepEqual(verified.aliases, base.aliases ?? []);

  const bundleVersion = new Date(now).toISOString().slice(0, 10).replaceAll('-', '.') + '.' + seed.length;
  const vectorsBuf = Buffer.from(bundle.vectors.buffer, bundle.vectors.byteOffset, bundle.vectors.byteLength);
  const manifest = writeBundle(outDir, bundle.catalog, vectorsBuf, {
    ...bundle.manifest,
    bundle_version: bundleVersion,
    eval_scores: evalScores,
  }, verified.sourceHash);
  ManifestSchema.parse(manifest);
  assert.equal(manifest.eval_scores.eval_set_size, base.questions.length);

  write(path.join(outDir, 'latest-memes.json'), latestMemes(bundleVersion, topics, candidates, previousMemes, bundle.catalog));
  write(path.join(outDir, 'display-captions.json'), captions);

  const byLocale = Object.fromEntries(Object.entries(Object.groupBy(candidates, c => c.lang)).map(([l, rows]) => [l, rows.length]));
  const topicById = new Map(topics.map(t => [t.signal.id, t]));
  const acceptedItems = candidates.map(c => {
    const topic = topicById.get(c.signal);
    return {
      id: c.item.id, lang: c.lang, term: topic.signal.term, hasImage: Boolean(topic.usedImage),
      text: c.item.text, caption: c.item.caption, displayCaption: c.displayCaption, tags: c.item.tags[c.lang],
    };
  });
  return {
    changed: true,
    outDir,
    manifest,
    evalScores,
    heldByReason,
    acceptedItems,
    summary: {
      base: base.catalog.length, articles: articleCount, leadImages, topics: topics.length, leadsWithImage: usedImages,
      search: result.search,
      drafts: draw.drafts.length, accepted: candidates.length, total: seed.length, byLocale, held: held.length, bundleVersion,
    },
  };
}

export function formatTrialSummary(outcome, usage, { trial = true } = {}) {
  const s = outcome.summary;
  const lines = [
    trial ? '## Biweekly LLM Trial Report' : '## Biweekly Catalog Refresh Report',
    '',
    `- **Model**: \`${defaultRouterModel}\` · **Cost**: \`$${usage.usd.toFixed(4)}\` / \`$${routerRunLimitUsd}\` · **Embeddings**: ${usage.inputs}`,
    `- **Funnel**: articles=${s.articles} (lead images=${s.leadImages ?? 0}) → new topics=${s.topics} (with image=${s.leadsWithImage ?? 0}) → drafts=${s.drafts ?? 0} → **accepted=${s.accepted}** (held=${s.held ?? 0})`,
  ];
  const reasons = Object.entries(outcome.heldByReason ?? {});
  if (reasons.length) lines.push('- **Held reasons**: ' + reasons.map(([k, n]) => `\`${k}\`=${n}`).join(', '));
  if (outcome.evalScores) {
    lines.push(`- **Eval (info)**: category_hit_at_5=${(outcome.evalScores.category_hit_at_5 * 100).toFixed(2)}%`);
  }
  if (s.search) {
    const { questions, before, after, displacedBy } = s.search;
    lines.push(`- **Semantic search** (${questions} golden queries, info only): Top 1: ${before.top1} → ${after.top1} · Top 5: ${before.top5} → ${after.top5} · MRR@10: ${before.mrr.toFixed(4)} → ${after.mrr.toFixed(4)}`);
    for (const [id, queries] of Object.entries(displacedBy)) {
      lines.push(`  - \`${id}\` displaced a correct Top 1 result (${queries.length}): ${queries.join(', ')}`);
    }
  }
  if (outcome.acceptedItems?.length) {
    lines.push('', '| Locale | Term | Img | Kaomoji | KO/EN Caption | JA | ZH-Hans | ZH-Hant |', '| --- | --- | :---: | --- | --- | --- | --- | --- |');
    const esc = v => String(v ?? '').replaceAll('|', '\\|');
    for (const x of outcome.acceptedItems) {
      lines.push(`| ${x.lang} | ${esc(x.term)} | ${x.hasImage ? 'Y' : '-'} | ${esc(x.text)} | ${esc(x.caption)} | ${esc(x.displayCaption.ja)} | ${esc(x.displayCaption['zh-hans'])} | ${esc(x.displayCaption['zh-hant'])} |`);
    }
  }
  return lines.join('\n') + '\n';
}

async function runHosted({ trial = false } = {}) {
  if (process.env.GITHUB_ACTIONS === 'true') {
    assert.equal(process.env.GITHUB_RUN_ATTEMPT, '1', 'Refusing to repeat paid generation on a rerun. Check the previous run first.');
  }
  assert(process.env.OPENROUTER_API_KEY, 'Set OPENROUTER_API_KEY in Actions secrets');
  const dir = directory(process.env.RUN_DIR);
  await locked(dir, async () => {
    const base = loadCurrentBundle();
    const now = Date.now();
    const latest = json(path.join(root, 'data/factory/latest-memes.json'));
    const previousMemes = latest.bundle_version === base.manifest.bundle_version ? latest.memes : [];
    const recent = previousMemes.map(m => m.term);
    const config = hash(['biweekly-v2', trial ? 'trial' : 'run', base.id, defaultRouterModel, recent]);
    const book = journal(dir, { id: config, freeInputs: 256, maxUsd: routerRunLimitUsd, deadline: now + 20 * 60000 });
    const auth = await discoverAuth();
    const ask = openRouter(process.env.OPENROUTER_API_KEY, defaultRouterModel, book);
    const embed = cloudflare(auth, base.embedding, book);
    const outDir = child(dir, 'proposal-' + randomUUID());

    const outcome = await runBiweekly({
      base, now, recent, previousMemes,
      existingCaptions: json(path.join(root, 'data/factory/display-captions.json')),
      sourceText: fs.readFileSync(SOURCE, 'utf8'),
      outDir,
      checkHealth: trial ? undefined : manifest => health(manifest),
      checkCapacity: () => freeCapacity(auth, book.remaining),
      collect: (ts, rem) => collectArticles(ts, rem),
      ask, embed,
      remaining: book.remaining,
    });

    const usage = book.usage();
    assert(Number.isFinite(usage.usd) && usage.usd >= 0 && usage.usd <= routerRunLimitUsd && usage.unknown === 0);
    saveRecord(child(dir, 'report.json'), {
      config, trial, base: base.id, model: defaultRouterModel,
      summary: outcome.summary, heldByReason: outcome.heldByReason, acceptedItems: outcome.acceptedItems, usage,
    });
    const reportMd = formatTrialSummary(outcome, usage, { trial });
    console.log({ ...outcome.summary, openRouterUsd: Number(usage.usd.toFixed(4)), heldByReason: outcome.heldByReason });
    if (trial) console.log('\n' + reportMd);
    if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, reportMd);
    if (!outcome.changed) return console.log('No qualifying additions.');

    if (trial) {
      execFileSync(process.execPath, [path.join(root, 'packages/contract/dist/validate-bundle.js'), outDir], { stdio: 'inherit' });
      console.log('Trial staged and verified in', outDir, '(checkout left untouched).');
      return;
    }

    for (const file of files) fs.copyFileSync(path.join(outDir, path.basename(file)), path.join(root, file));
    const next = loadCurrentBundle();
    assert(next.catalog.length > base.catalog.length);
    assert.deepEqual(next.catalog.slice(0, base.catalog.length), base.catalog);
    assert.deepEqual(next.vectors.subarray(0, base.vectors.length), base.vectors);
    if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, 'changed=true\n');
  });
}

async function publish(next) {
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
  const wrangler = (...args) => execFileSync('./node_modules/.bin/wrangler', [...args, '--env='], {
    cwd: path.join(root, 'apps/api'), encoding: 'utf8', timeout: 150000,
  });
  const remote = () => git('ls-remote', 'origin', 'refs/heads/main').split(/\s/)[0];
  const active = () => {
    const { versions, annotations } = JSON.parse(wrangler('deployments', 'list', '--json')).at(-1);
    assert(versions.length === 1 && versions[0].percentage === 100, 'Unexpected split deployment');
    return { version: versions[0].version_id, message: annotations?.['workers/message'] };
  };
  const prior = JSON.parse(git('show', 'HEAD:data/published/manifest.json'));
  const previous = active().version;
  await health(prior);
  assert.equal(remote(), process.env.GITHUB_SHA, 'main changed during production');
  git('add', '--', ...files);
  git('-c', 'user.name=github-actions[bot]', '-c', 'user.email=41898282+github-actions[bot]@users.noreply.github.com',
    'commit', '-m', 'data: refresh Kaori catalog ' + next.bundle_version, '--', ...files);
  const sha = git('rev-parse', 'HEAD');
  const message = 'Kaori ' + next.bundle_version + ' ' + sha;
  // Wrangler can fail after activation (for example while updating triggers).
  // Identify this run from the live deployment, even with missing CLI output.
  const owned = () => {
    const current = active();
    return current.version !== previous && current.message === message;
  };
  await promote({
    deploy() {
      console.log(wrangler('deploy', '--message=' + message));
    },
    async verify() {
      for (const delay of [3000, 10000, 20000]) {
        await wait(delay);
        try { await smoke(next); return; } catch (error) { console.warn(error.message); }
      }
      throw new Error('Production check failed');
    },
    push() {
      assert(owned(), 'Deployment superseded');
      git('push', 'origin', 'HEAD:refs/heads/main');
    },
    async rollback() {
      if (!owned() || remote() === sha) return;
      console.log(wrangler('rollback', previous, '--yes', '--message=Kaori publication failed'));
      await wait(5000);
      await health(prior);
    },
  });
}

async function main(command) {
  if (command === 'sources') return collectArticles(Date.now(), () => 12000);
  if (command === 'trial') return runHosted({ trial: true });
  assert(process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_REF === 'refs/heads/main' &&
    process.env.PUBLISH === 'true', 'Only a main-branch publish run can apply proposals');
  if (command === 'run') return runHosted();
  assert.equal(command, 'publish');
  return publish(loadCurrentBundle().manifest);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await main(process.argv[2]);
