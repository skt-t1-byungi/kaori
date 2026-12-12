import assert from 'node:assert/strict';
import { blindSheet } from './editor.mjs';
import { hash, write, child, langs } from './state.mjs';
import { render } from './render.mjs';
import { decode } from './local.mjs';
import fs from 'node:fs';
import { exact } from './baseline.mjs';
import { validGlyph } from './sources.mjs';
import { estimateDisplayCells, normalizeQuery } from '../../../packages/contract/dist/index.js';

const inspect =
  'Read each numbered image at chat size (left), use right for detail. Without inferring a story, classify every row once. ok = a clear usable face, gesture, nuance or prop (including a tea cup or high five); words = readable words, even attached to a face; unclear = clutter, broken glyph blocks or hard to parse; weak = filler. Keep subtle style and eye variations. Return {"ok":["B01"],"words":[],"unclear":[],"weak":[]} with all row IDs.';

export function classify(sheet, groups) {
  const verdict = new Map();
  for (const label of ['ok', 'words', 'unclear', 'weak']) {
    assert(Array.isArray(groups[label]));
    for (const id of groups[label]) {
      assert(!verdict.has(id), 'Duplicate audit ID');
      verdict.set(id, label);
    }
  }
  assert.equal(verdict.size, sheet.length);
  for (const { id, expected } of sheet) {
    assert(verdict.has(id), 'Unknown audit ID');
    if (expected) assert.equal(verdict.get(id), expected, 'Blind control failed');
  }
  return verdict;
}

export async function audit(base, dir, ask) {
  const input = base.catalog
    .map((x) => ({ key: x.id, glyph: x.text }))
    .sort((a, b) => hash(a.key).localeCompare(hash(b.key)));
  const tags = new Map();
  for (const row of base.catalog)
    for (const tag of new Set(Object.values(row.tags).flat().map(normalizeQuery))) {
      tags.set(tag, (tags.get(tag) ?? 0) + 1);
    }
  const result = [];
  for (let i = 0; i < input.length; i += 25) {
    const batch = input.slice(i, i + 25);
    let saved;
    for (let attempt = 0; attempt < (ask ? 3 : 1); attempt++) {
      const sheet = blindSheet(batch, hash(['audit', i, attempt]));
      const { measured, png } = await render(sheet);
      let verdict;
      if (ask) {
        const reply = await ask(inspect, png);
        try {
          verdict = classify(sheet, decode(reply));
        } catch {
          if (attempt < 2) continue;
        }
      }
      saved = measured
        .filter((x) => !x.expected)
        .map(({ key, ok, px, missingGlyph, id }) => {
          const x = base.catalog.find((item) => item.id === key);
          const sharedTags = langs.filter((l) => x.tags[l].every((t) => tags.get(normalizeQuery(t)) > 5));
          return {
            id: key,
            glyph: x.text,
            display: ok,
            px,
            missingGlyph,
            sharedTags,
            verdict: verdict?.get(id) ?? 'unverified',
          };
        });
      break;
    }
    result.push(...saved);
    write(child(dir, 'audit.json'), { base: base.id, checked: result.length, rows: result });
    console.log('seed', result.length, 'unverified', result.filter((x) => x.verdict === 'unverified').length);
  }
  return result;
}

// Only show alternative glyphs for problematic renderings. Never change a
// published row, the source record, the original tags or the held-out labels.
export async function alternatives(base, rows, dir) {
  const proposed = rows
    .filter((x) => !x.display || (x.verdict === 'unclear' && x.glyph.includes('ﾟ')))
    .sort((a, b) => a.id.localeCompare(b.id))
    .map(({ id, glyph }) => ({ id, glyph: glyph.replaceAll('ﾟ', '°').replaceAll('｡', '。').replaceAll('ｰ̀εｰ́', 'ˋεˊ') }))
    .filter((x) => x.glyph !== base.catalog.find((c) => c.id === x.id).text);
  if (!proposed.length) return [];
  const sheet = proposed.flatMap(({ id, glyph }) => [
    { id: id.slice(4) + ' A', glyph: base.catalog.find((x) => x.id === id).text },
    { id: id.slice(4) + ' B', glyph },
  ]);
  const { measured, png } = await render(sheet);
  const used = new Set(base.catalog.map((x) => exact(x.text)));
  const changes = [];
  for (const [i, { id, glyph }] of proposed.entries()) {
    const { px, ok } = measured[2 * i + 1];
    if (!ok || used.has(exact(glyph)) || !validGlyph(glyph)) continue;
    used.add(exact(glyph));
    const old = base.seed.find((x) => x.id === id);
    const traits = { ...old.traits, chat_width_px: px, display_cells: estimateDisplayCells(glyph) };
    changes.push({ before: old.text, item: { ...old, text: glyph, traits } });
  }
  fs.writeFileSync(child(dir, 'repair-sheet.png'), png);
  write(child(dir, 'repair-proposal.json'), { base: base.id, changes });
  return changes;
}
