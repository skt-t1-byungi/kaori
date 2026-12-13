import assert from 'node:assert/strict';
import { child, hash, readRecord } from './state.mjs';
import { exact } from './baseline.mjs';
import { reviewSources } from './review.mjs';

// Verify the recipe that produced the old drawings, including any tie breaks.
export function loadPrevious(dir, base, model, topics, keywords, feedback) {
  const load = name => readRecord(child(dir, name + '.json'));
  const report = load('report');
  const { now, topics: frozen } = load('inputs');
  assert.deepEqual(frozen, topics, 'Different topics, questions or examples');
  assert.equal(report.now, now);
  assert.equal(report.base, base.id);
  assert.equal(report.model, model);
  const config = version => hash([version, base.id, model, topics, keywords, feedback]);
  assert(['refresh-3', 'refresh-4', 'refresh-5'].some(v => config(v) === report.config), 'Different refresh inputs');
  const draw = load('draw'), reference = load('reference');
  assert.deepEqual([...report.candidates, ...report.held].map(c => c.key).sort(), draw.drafts.map(d => d.key).sort());
  return { report, draw, reference };
}

function note(report, key) {
  const c = report.candidates.find(c => c.key === key);
  const r = report.reviews?.find(r => r.key === key);
  const status = !c ? '보류' : c.named ? '밈 이름으로 검색 가능' : '일상 답장으로만 통과';
  const cue = r?.association === undefined ? '' : r.association ? '이름만 보고 연상' : '이름만으로는 선택되지 않음';
  return [status, cue, r?.joint?.why].filter(Boolean).join(' · ');
}

// Use the result a name search could retrieve on each side. Favor the image
// reader's closest example within that set, or overall if none qualified.
export function rematchData(config, topics, previous, next) {
  const earlier = new Set(previous.draw.drafts.map(d => exact(d.glyph)));
  const pairs = topics.map(({ signal }, i) => {
    const { term, visual, id } = signal;
    const pick = ({ draw, reference, report }, freshOnly) => {
      const ref = reference.find(r => r.signal === id);
      assert(ref?.sheet && !ref.error, 'Missing comparison for ' + term);
      const named = report.candidates.filter(c => c.signal === id && c.named && (!freshOnly || c.route !== 'trial'));
      const closest = ref.closest[0];
      const best = named.find(c => c.key === closest) ?? named.sort((a, b) => b.hits - a.hits)[0];
      const candidate = draw.candidates.find(c => c.signal === id && c.key === (best?.key ?? closest));
      assert(candidate, 'Missing comparison for ' + term);
      return { ref, candidate };
    };
    const old = pick(previous, false), fresh = pick(next, true);
    assert.equal(old.ref.sheet, fresh.ref.sheet, 'Reference changed for ' + term);
    const { key, item, route, seen } = fresh.candidate;
    assert(route !== 'trial' && !earlier.has(exact(item.text)), 'A rematch requires a new drawing');
    const review = next.report.reviews?.find(r => r.key === key);
    return {
      id: 'T' + (i + 1), term, scene: visual.core, cue: visual.cue, chat: visual.chats[0],
      before: old.candidate.item.text, beforeKey: old.candidate.key, after: item.text, afterKey: key,
      beforeNote: note(previous.report, old.candidate.key), afterNote: note(next.report, key),
      accepted: next.report.candidates.some(c => c.key === key), seen,
      checks: visual.chats, uses: review?.use?.length, sources: reviewSources(visual),
      alternatives: next.draw.candidates.filter(c => c.signal === id && c.key !== key && c.route !== 'trial')
        .map(c => ({ glyph: c.item.text, reason: note(next.report, c.key) })),
    };
  });
  assert(pairs.length && new Set(pairs.map(p => p.term)).size === pairs.length, 'Expected distinct terms');
  return { kind: 'refresh', id: 'kaori-' + hash([config, pairs]).slice(0, 20), pairs };
}
