// GitHub runner only for promotion. Local model comparisons leave the checkout untouched.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { currentBaseline } from './growth/baseline.mjs';
import { collectArticles } from './growth/monthly.mjs';
import { defaultRouterModel, routerRunLimitUsd } from './growth/providers.mjs';
import { render } from './growth/render.mjs';
import { child, json, langs, readRecord, root } from './growth/state.mjs';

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
  const { memes, bundle_version } = json('data/factory/latest-memes.json');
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

function prepare(dir, base) {
  const report = readRecord(child(dir, 'report.json'));
  assert.equal(report.base, base.id);
  assert.equal(report.summary.mode, 'biweekly');
  assert.equal(report.model, defaultRouterModel);
  const { usd, unknown } = report.usage;
  assert(Number.isFinite(usd) && usd >= 0 && usd <= routerRunLimitUsd && unknown === 0);
  if (!report.proposal) return console.log('No qualifying additions.');
  const proposal = child(dir, report.proposal.name);
  for (const file of files) fs.copyFileSync(child(proposal, path.basename(file)), file);
  const next = currentBaseline();
  assert(next.catalog.length > base.catalog.length);
  assert.deepEqual(next.catalog.slice(0, base.catalog.length), base.catalog);
  assert.deepEqual(next.vectors.subarray(0, base.vectors.length), base.vectors);
  fs.appendFileSync(process.env.GITHUB_OUTPUT, 'changed=true\n');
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
  if (command === 'sources') return collectArticles('biweekly', Date.now(), [], () => 12000);
  const base = currentBaseline();
  if (command === 'check') {
    const { measured } = await render([{ id: 'B01', glyph: '(•ᴗ•)👍' }]);
    assert(measured[0].ok, 'Runner needs Chrome and emoji fonts');
    return smoke(base.manifest);
  }
  assert(process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_REF === 'refs/heads/main' &&
    process.env.PUBLISH === 'true', 'Only a main-branch publish run can apply proposals');
  if (command === 'prepare') return prepare(process.env.RUN_DIR, base);
  assert.equal(command, 'publish');
  return publish(base.manifest);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await main(process.argv[2]);
