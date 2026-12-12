import assert from 'node:assert/strict';
import { initial, Pause } from './state.mjs';
import { validGlyph, verifyAliases } from './sources.mjs';
import { blindSheet, judge, repairRows, replay, resolveIdeas } from './editor.mjs';
import { assemble, compare, display, lastId, lexical, missingTags, queryRanker } from './baseline.mjs';
import { sceneTests, scoreScenes } from './scenes.mjs';

function repairTargets(judged, catalog) {
  const { candidates, held } = judged;
  const combined = [...catalog, ...display(candidates.map(x => x.item))];
  const missing = new Set(missingTags(combined, combined.slice(catalog.length)).map(row => row.id));
  const goals = candidates.filter(x => missing.has(x.item.id));
  return [...goals.map(x => x.blind), ...held.filter(x => x.reason === 'tags').map(x => x.id)];
}

export async function produce({ ask, source, salt, leads, catalog, draw, read, now }) {
  const { items, aliases } = await ask('compose', {
    sources: source.map(({ id, glyph }) => ({ id, glyph })),
    leads: leads.map(({ key, lang, title }) => ({ key, lang, title })),
    nearby: catalog.filter(x => source.some(s => s.glyph.slice(0, 3) === x.text.slice(0, 3))).slice(0, 12).map(x => x.text),
  });
  const drafts = resolveIdeas(items, source);
  const invalid = drafts.filter(x => !validGlyph(x.glyph));
  const sheet = blindSheet(drafts.filter(x => validGlyph(x.glyph)), salt);
  let image;
  try { image = await draw(sheet); } catch { throw new Pause('RENDER_UNAVAILABLE'); }
  const { measured, digest, browser, png } = image;
  const { rows } = await ask('finish', measured.map(x => x.id), png);
  let result = judge(measured, rows, catalog);
  const targets = repairTargets(result, catalog);
  if (targets.length) {
    const problem = rows.filter(x => targets.includes(x.id)).map(({ id, seen, tags }) => ({ id, seen, tags }));
    const extra = await ask('repair', problem);
    result = judge(measured, repairRows(rows, targets, extra), catalog);
  }
  for (const x of invalid) result.held.push({ key: x.key, reason: 'hygiene' });
  const proposals = aliases.filter(a => result.candidates.some(c => c.key === a.draft));
  const supported = await verifyAliases(proposals, leads, read, now);
  return {
    ...result, aliases: supported, unsupported: aliases.length - supported.length,
    sheet: measured, digest, browser, repaired: targets, issued: items.length,
  };
}

export async function recorded(catalog, draw) {
  const result = replay(catalog);
  assert.deepEqual(result.diagnostics, [7, 10]);
  assert.equal(result.candidates.length, 10);
  const { sheet } = result;
  let measurement;
  if (draw) {
    try {
      const { measured, browser, digest } = await draw(sheet);
      measurement = { browser, digest, measured };
    } catch { measurement = { status: 'UNVERIFIED' }; }
  }
  const displayHold = result.candidates.filter(c => !measurement?.measured?.find(x => x.key === c.key)?.ok).map(c => c.key);
  return { ...result, measurement, displayHold, aliases: [], issued: initial.items.length };
}

export function withIds(candidates, offset) {
  return candidates.map((c, i) => ({
    ...c, item: { ...c.item, id: 'kao_' + String(offset + i + 1).padStart(4, '0') },
  }));
}

export async function qualify(base, pending, batch, embed) {
  const before = pending.candidates;
  const offset = lastId(base.seed) + before.length;
  const all = [...before, ...withIds(batch.candidates, offset)];
  const tests = sceneTests(all);
  const queries = tests.flatMap(t => t.questions);
  const rank = await queryRanker(base, embed, [...queries, ...batch.aliases.map(x => x.term), ...pending.aliases.map(x => x.term)]);
  const build = async (candidates, aliases) => {
    const seed = [...base.seed, ...candidates.map(x => x.item)];
    const bundle = await assemble(base, seed, aliases, embed);
    const missing = missingTags(bundle.catalog, bundle.catalog.slice(base.seed.length));
    return { bundle, seed, missing, scenes: scoreScenes(candidates, bundle, rank) };
  };
  const trial = await build(all, pending.aliases);
  const displayHold = all.slice(before.length).filter(c => batch.displayHold?.includes(c.key)).map(c => c.item.id);
  const rejected = [...trial.scenes.failed, ...displayHold, ...trial.missing.map(x => x.id)];
  const diagnostic = { scenes: trial.scenes, displayHold, missing: trial.missing };
  try { diagnostic.comparison = compare(base, trial.bundle); }
  catch (e) { diagnostic.regression = e.message; }
  if (before.some(x => rejected.includes(x.item.id))) return { diagnostic, hold: 'PENDING_CONFLICT' };
  const passed = all.slice(before.length).filter(c => !rejected.includes(c.item.id));
  if (!passed.length) return { diagnostic, hold: trial.missing.length ? 'TAG_VISIBILITY' : 'NO_VERIFIED_SCENE' };
  const additions = withIds(passed, offset);
  const candidates = [...before, ...additions];
  const aliases = [...pending.aliases];
  let result = rejected.length ? await build(candidates, aliases) : trial;
  if (result.missing.length) return { diagnostic, hold: 'TAG_VISIBILITY' };
  if (result.scenes.failed.length) return { diagnostic, hold: 'COMBINED_SCENE_FAILURE' };
  let scores;
  try {
    scores = rejected.length ? compare(base, result.bundle) : diagnostic.comparison;
    if (!scores) return { diagnostic, hold: diagnostic.regression };
  } catch (e) { return { diagnostic, hold: e.message }; }
  const works = (bundle, a) => rank(bundle, a.term, a.lang).includes(a.id) && lexical(bundle.catalog, a.term).includes(a.id);
  if (aliases.some(a => !works(result.bundle, a))) return { diagnostic, hold: 'PENDING_ALIAS_CONFLICT' };
  for (const a of batch.aliases) {
    const id = additions.find(c => c.key === a.draft)?.item.id;
    if (!id || a.proof.length < 2) continue;
    const next = [...aliases, { ...a, id }];
    const trialAlias = await build(candidates, next);
    if (trialAlias.missing.length || trialAlias.scenes.failed.length || !next.every(x => works(trialAlias.bundle, x))) continue;
    try { scores = compare(base, trialAlias.bundle); } catch { continue; }
    result = trialAlias;
    aliases.push({ ...a, id });
  }
  return { diagnostic, ...result, candidates, aliases, scores };
}

