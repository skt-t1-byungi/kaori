import fs from 'node:fs';
import { contextFor } from './duels.mjs';
import { child, hash, write } from './state.mjs';

const reasons = {
  'invalid-review': '자동 심사 답변의 형식을 확인할 수 없었어요.',
  reference: '원본에서 확인한 동작이 뚜렷하지 않았어요.',
  context: '장면의 결정적인 특징을 찾기 어려웠어요.',
  misread: '이름을 가리고 봤을 때 핵심 동작이 잘 드러나지 않았어요.',
  use: '처음 두 대화에서 답장으로 선택되지 않았어요.',
  dialogue: '이전 후보와 비교했을 때 장면과 답장이 모두 맞는다고 보기 어려웠어요.',
  tags: '다섯 언어 중 일부에서 일반 검색어로 찾기 어려웠어요.',
  regression: '기존 검색 결과에 영향을 줬어요.',
  'scene-search': '상황 검색에서 상위 5개에 들지 못했어요.',
  'term-search': '이름 검색 일부에서 상위 5개에 들지 못했어요.',
};
const routes = { pose: '동작과 구도', reply: '일상 답장', play: '기호와 소품 응용', revision: '첫 판독 후 재시도', image: '사진을 보며 다시 그리기', simple: '표정과 동작을 중심으로 단순화' };

// For unseen terms the incumbent is the catalog's first semantic hit for
// the prewritten Korean situation. Do not cherry-pick a weak opponent.
export function catalogControl(scenes, before, catalog) {
  const previous = {}, signals = [];
  for (const { signal } of scenes) {
    const id = before.find(t => t.lang === 'ko' && t.signal === signal.id)?.top[0];
    const glyph = catalog.find(x => x.id === id)?.text;
    if (!glyph || !signal.visual?.core) continue;
    signals.push(signal);
    previous[signal.id] = [{ key: 'C' + signals.length, glyph, scene: signal.visual.core.split(/(?<=[.!?])\s+/u)[0], chat: signal.visual.chats[0] }];
  }
  return { signals, previous };
}

export function reviewSources(visual) {
  const sources = (visual.motion ?? []).map(({ id, steps, unit }) => ({
    url: 'https://www.youtube.com/' + (unit === 'seconds' ? 'watch?v=' + id + '&t=' + steps[0][0] + 's' : 'shorts/' + id),
    label: '동작을 확인한 영상',
  }));
  for (const page of new Set(visual.images.map(i => i.page))) sources.push({ url: page, label: new URL(page).hostname });
  return sources;
}

export function reviewData(config, scenes, previous, selected, result) {
  const ready = selected?.filter(p => p.afterKey);
  if (!ready?.length) return;
  const pairs = ready.map(p => {
    const { signal } = scenes.find(x => x.signal.id === p.signal);
    const { visual, term } = signal;
    const { scene, chat } = contextFor(signal, previous[p.signal], p.key);
    const old = previous[p.signal].find(t => t.key === p.key);
    const r = result.comparisons.find(x => x.key === p.afterKey);
    return {
      id: p.key, term, scene, chat,
      before: old.glyph, after: p.text, afterKey: p.afterKey, accepted: p.accepted, reason: reasons[p.reason],
      sources: reviewSources(visual), cue: visual.cue, seen: p.seen, match: r.matches, checks: visual.chats, uses: r.use.length,
      routes: [routes[p.route]],
    };
  });
  return { id: 'kaori-' + hash([config, pairs]).slice(0, 20), pairs };
}

export function writeReview(dir, data) {
  const template = fs.readFileSync(new URL('review.html', import.meta.url), 'utf8');
  const html = template.replace('DATA_JSON', () => JSON.stringify(data).replaceAll('<', '\\u003c'));
  write(child(dir, 'pairs.json'), data);
  fs.writeFileSync(child(dir, 'review.html'), html, { mode: 0o600 });
}
