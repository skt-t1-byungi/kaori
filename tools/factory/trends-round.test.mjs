import assert from 'node:assert/strict';
import test from 'node:test';
import { nextRound, sides, pairings } from './growth/comparison.mjs';
import { hash, langs } from './growth/state.mjs';
import { duel, replay } from './growth/duels.mjs';
import { catalogControl, reviewData } from './growth/review.mjs';
import { describe, sequences } from './growth/visuals.mjs';
import { unnamed } from './growth/reactions.mjs';
import { reconsider } from './growth/trial.mjs';

const signal = { id: 's', term: '손 흔들기', lookup: ['손 흔들기', '손흔들기'], lang: 'ko', scene: '헤어질 때',
  visual: { core: '손을 흔든다', chats: ['잘 가', '내일 봐!'], cue: '손 흔듦', images: [] } };
const queries = ['안녕', 'bye', 'また', '再见', '再見'];
const before = langs.map((lang, i) => ({ signal: signal.id, lang, query: queries[i], top: ['kao_0032'] }));
const scenes = [{ signal }];
const ask = value => async () => ({ text: JSON.stringify([value]) });

function sheet() {
  const pairs = ['D3', 'D8'].map((key, i) => ({
    key, signal: signal.id, text: 'new' + i, afterKey: 'D' + i, accepted: false, reason: 'use',
  }));
  const previous = { s: pairs.map(({ key }, i) => ({ key, glyph: 'old' + i, scene: '떠남', chat: '또 보자' + i })) };
  const data = reviewData('recipe', scenes, previous, pairs, {
    comparisons: pairs.map(p => ({ key: p.afterKey, use: [], matches: true })),
  });
  const report = { summary: { proposal: null }, base: 'base', pairs, signals: [signal], before,
    drafts: pairs.map(p => ({ glyph: p.text })), reviewHash: hash(data), exclude: ['older'] };
  const layout = sides(data);
  const ratings = data.pairs.map(({ id, term, afterKey, before, after, accepted }, i) => {
    const afterSide = layout.get(id);
    return { id, term, afterKey, before, after, accepted, afterSide, [afterSide]: after, [afterSide === 'A' ? 'B' : 'A']: before,
      scene: i ? 'neither' : 'tie', sceneWinner: i ? 'neither' : 'tie', sceneBlind: !i,
      use: i ? 'neither' : afterSide, useWinner: i ? 'neither' : 'after', useBlind: true, revealed: !!i, complete: true };
  });
  const scene = { before: 0, after: 0, tie: 1, neither: 1, unrated: 0 };
  const review = { id: data.id, version: 1, total: 2, completed: 2, ratings,
    summary: { scene, use: { ...scene, tie: 0, after: 1 } } };
  return { data, report, review };
}
const decode = ({ report, review, data }) => nextRound(report, review, 'base', data);

test('round trip preserves sides, ties, reveal history and previous chats even with no automatic passes', () => {
  const round = sheet();
  const prior = decode(round);
  assert.equal(prior.proposal, round.data.id);
  assert.notEqual(prior.feedback[0].side, prior.feedback[1].side);
  assert.deepEqual(prior.feedback.map(x => x.retain), [['after'], []]);
  assert.equal(prior.feedback[1].scene.blind, false);
  assert.deepEqual(prior.previous.s.map(x => x.chat), ['또 보자0', '또 보자1']);
  assert.deepEqual(prior.previous.s.map(x => x.glyph), ['new0', 'new1']);
  assert.equal(prior.signals[0].visual, undefined);
  assert.deepEqual(prior.questions.s, queries);
  assert.deepEqual(new Set(prior.exclude), new Set(['new0', 'new1', 'older', 'old0', 'old1']));
});

test('reject foreign, edited, partial, mislabeled, duplicated and inconsistent responses', () => {
  for (const mutate of [
    x => x.data.pairs[0].chat = 'edited', x => x.review.id = 'other', x => x.report.pairs[0].text = 'substitute',
    x => x.review.ratings[0].A = 'edited', x => x.review.ratings[0].useWinner = 'neither',
    x => x.review.ratings[0].complete = false, x => x.review.ratings[0].sceneBlind = false,
    x => x.review.ratings[1].id = 'D3', x => x.review.summary.use.neither = 0,
    x => x.review.ratings.pop(), x => x.review.ratings[0].scene = 'both',
    x => delete x.report.reviewHash,
  ]) {
    const round = sheet();
    mutate(round);
    assert.throws(() => decode(round));
  }
});

test('conflicting evidence triggers a distinct chat with swapped options, without leaking the original scene', async () => {
  const prompts = [];
  const result = await duel({ key: 'D0', afterKey: 'D7', before: '(a)', after: '(b)', scene: '비밀 장면',
    chat: '안녕', alternate: '오랜만', matches: true }, async prompt => {
    const row = JSON.parse(prompt.split('\n').at(-1));
    prompts.push(row);
    if (prompts.length > 1) assert(!prompt.includes('비밀'));
    assert(!prompt.includes('D0') && !prompt.includes('D7'));
    return ask(prompts.length === 2 ? 'neither' : 'both')();
  });
  assert.equal(result.other.use, 'both');
  assert.deepEqual(prompts.map(p => p.message), ['비밀 장면', '안녕', '오랜만']);
  assert.equal(prompts[1].A, prompts[2].B);
  const prior = decode(sheet());
  const controls = await replay(prior, [{ signal, previous: prior.previous.s }], ask('both'));
  assert.deepEqual(controls.map(x => x.retain), [['new0'], []]);
});

test('a successful duel cannot undo mismatched evidence or search and safety holds', async () => {
  const held = ['hygiene', 'duplicate', 'reference', 'misread', 'context', 'tags', 'regression', 'scene-search', 'term-search', 'use']
    .map((reason, i) => ({ key: 'D' + i, reason }));
  const comparisons = held.map(({ key }) => ({ key, fit: true, matches: key !== 'D9', use: [] }));
  const duels = held.map(h => ({ afterKey: h.key, scene: 'both', use: 'both' }));
  const state = { candidates: [], held, comparisons };
  assert.deepEqual(await reconsider({}, [], { candidates: [] }, state, duels, assert.fail, 'ko-first'), state);
});

test('a source match and a successful second chat can only reopen a use hold for full checks', async () => {
  const c = { key: 'D1', signal: 's', item: { text: '(•ω•)' } };
  const state = { candidates: [], held: [{ key: c.key, reason: 'use' }],
    comparisons: [{ key: c.key, fit: true, matches: true, use: [], misread: false }] };
  const duels = [{ afterKey: c.key, scene: 'both', use: 'before', other: { use: 'both' } }];
  await assert.rejects(reconsider({ embedding: { query_instruction: '' } }, [{ signal, questions: queries }],
    { candidates: [c] }, state, duels, async () => { throw new Error('ranking required'); }, 'ko-first'), /ranking required/);
  const prior = { signals: [signal], previous: { s: [{ key: 'D2' }] } };
  const result = pairings(prior, { candidates: [c] }, { ...state, duels: [{ ...duels[0], key: 'D2' }] });
  assert.equal(result[0].accepted, false);
});

test('holdout uses the first catalog hit and situation probes cannot contain the name', () => {
  const control = catalogControl(scenes, before, [{ id: 'kao_0032', text: 'original' }]);
  assert.equal(control.previous.s[0].glyph, 'original');
  for (const q of ['손흔들기', '나 손 흔들기', '손·흔들기!']) assert(!unnamed(q, signal));
  assert(unnamed('헤어지기 아쉬워', signal));
});

test('only a verified video links to its playback notes, never an unrelated still or a lookalike host', () => {
  const video = 'https://i.ytimg.com/vi/hP05yvB1T78/hq';
  const frames = ['1', '2', '3'].map(n => ({ url: video + n + '.jpg' }));
  const notes = sequences(frames);
  assert.equal(notes.length, 1);
  assert.deepEqual(notes[0].steps.map(x => x[0]), [0, 9, 13, 19]);
  assert.deepEqual(sequences([{ url: video.replace('i.ytimg.com', 'example.com') + '1.jpg' }]), []);
  assert.deepEqual(sequences([{ url: video.replace('hP05yvB1T78', '00000000000') + '1.jpg' }]), []);
  const chats = ['어서 와', '오늘 날씨 좋네'];
  const fact = [[1], 'pose', '한 손을 흔든다', '손바닥을 편다'];
  assert.deepEqual(describe([...fact, JSON.stringify(chats)], frames).chats, chats);
  assert(!describe([...fact, '["이름","이름"]'], frames));
});

test('a direct scene disagreement triggers a retry even when the image and chat readers agree', async () => {
  for (const matches of [true, false]) {
    const votes = matches ? ['neither', 'both', 'both'] : ['both', 'neither', 'neither'];
    const result = await duel({ before: 'a', after: 'b', scene: 'scene',
      chat: 'one', alternate: 'two', matches }, async () => ask(votes.shift())());
    assert.equal(result.other.chat, 'two');
    assert.equal(votes.length, 0);
  }
});

test('situation search also excludes parenthesized spelling alternatives', () => {
  const names = { lookup: ['책 제목 맞추기(맞히기)', '책제목맞추기(맞히기)'] };
  assert(!unnamed('책 제목 맞히기', names));
  assert(!unnamed('책제목 맞추기', names));
  assert(unnamed('책을 내밀고 정답을 묻는 얼굴', names));
});

test('a picture of a time-dependent action requires matching playback evidence', async () => {
  const { motionReady } = await import('./growth/visuals.mjs');
  const { create } = await import('./growth/reactions.mjs');
  const frame = { url: 'https://i.ytimg.com/vi/hP05yvB1T78/hq1.jpg' };
  const moving = { ...signal, scene: '아랫부분만 좌우로 움직이는 장면', visual: { ...signal.visual, images: [frame] } };
  assert(!motionReady(moving));
  const empty = await create([{ signal: moving }], { catalog: [] }, assert.fail);
  assert.equal(empty.errors[0].reason, 'NO_MOTION');
  moving.visual.motion = sequences([frame]);
  assert(motionReady(moving));
  moving.visual.images = [{ url: frame.url.replace('hP05yvB1T78', '00000000000') }];
  assert(!motionReady(moving));
});

test('assigning one expression to two possible replies leaves the constrained chat its only match', () => {
  const prior = { signals: [signal], previous: { s: [{ key: 'A' }, { key: 'B' }] } };
  const candidates = ['x', 'y'].map((key, i) => ({ signal: 's', key, item: { text: key, traits: { chat_width_px: 10 + i } } }));
  const duels = ['Ax', 'Ay', 'Bx', 'By'].map(([key, afterKey]) => ({
    key, afterKey, scene: 'after', use: key === 'B' && afterKey === 'y' ? 'before' : 'both',
  }));
  const comparisons = candidates.map(c => ({ key: c.key, fit: true, matches: true, use: [0] }));
  const pairs = pairings(prior, { candidates }, { candidates, comparisons, duels, held: [] });
  assert.deepEqual(pairs.map(p => p.afterKey), ['y', 'x']);
});

test('one unavailable slot does not erase complete pairs', () => {
  const round = sheet();
  const previous = { s: [{ key: 'D3', glyph: 'old0' }] };
  const pairs = [round.report.pairs[0], { key: 'D8', reason: 'unavailable' }];
  const data = reviewData('id', scenes, previous, pairs, { comparisons: [{ key: 'D0', use: [] }] });
  assert.equal(data.pairs.length, 1);
});

test('malformed reviews stay local to one topic and provider failures still interrupt the run', async () => {
  const { trial } = await import('./growth/trial.mjs');
  const embedding = { dims: 1, raw_dims: 1, quantization: { scale: 1 }, query_instruction: '' };
  const base = { embedding, manifest: { embedding }, vectors: [], catalog: [] };
  const topics = ['s', 't'].map(id => ({ signal: { id, scene: id, usage: id }, questions: queries }));
  const candidates = topics.map(({ signal: s }) => ({ key: s.id, signal: s.id, item: { text: 'face-' + s.id } }));
  const run = ask => trial(base, topics, { held: [], candidates }, async rows => rows.map(() => [1]), ask, 'ko-first');
  const state = await run(async prompt => ({ text: prompt.includes('face-s') ? 'bad reply' : '[]' }));
  assert.deepEqual(state.held.map(h => [h.key, h.reason]), [['s', 'invalid-review'], ['t', 'context']]);
  await assert.rejects(run(async () => { throw new Error('CHECK_USAGE_CREDITS'); }), /CHECK_USAGE_CREDITS/);
});

test('equal-exposure search excludes missing pairs while reporting the full proposal coverage', async () => {
  const { baseline } = await import('./growth/baseline.mjs');
  const { measure } = await import('./growth/exposure.mjs');
  const base = baseline();
  const other = { ...signal, id: 'another', term: '원본 없음', lookup: ['원본 없음'] };
  const item = { ...base.seed[0], text: '( ◔▿◔)◜', caption: '유일한 손인사를 보낸다. Unique wave greeting.' };
  const comparison = { base: base.id, before: [...before, ...before.map(t => ({ ...t, signal: other.id }))],
    signals: [signal, other], probes: [signal, other].map(s => ({ signal: s.id, queries })),
    candidates: [], pairs: [{ key: 'D1', signal: signal.id, afterKey: 'D8', text: item.text },
      { key: 'D2', signal: other.id, reason: 'unavailable' }],
    reviewItems: [{ signal: signal.id, key: 'D8', item }] };
  const result = await measure(base, comparison, async rows => rows.map(() => Array(base.embedding.raw_dims).fill(0.5)));
  assert.equal(result.after.summary.unnamed[1], 5);
  assert.equal(result.after.summary.names[1], 2);
  assert.equal(result.proposal.summary.unnamed[1], 10);
  assert.deepEqual(result.unavailable, ['D2']);
  const empty = await measure(base, { ...comparison, before: [], pairs: [], reviewItems: [] },
    async rows => rows.map(() => Array(base.embedding.raw_dims).fill(0.5)));
  assert.deepEqual(empty.after.summary.unnamed, [0, 0]);
  assert.deepEqual(empty.proposal.summary.unnamed, [0, 10]);
});

test('an isolated pose cannot verify a repeated nod or a sequence of hand movements', async () => {
  const { motionReady } = await import('./growth/visuals.mjs');
  for (const [scene, core] of [
    ['고개를 연속으로 끄덕이는 장면', '고개를 세 번 끄덕인다'],
    ['손을 앞뒤로 계속 흔드는 장면', '손바닥을 편 채 한쪽 손을 든다'],
    ['인사', '두 번 끄덕이는 표정'],
    ['고개 끄덕임 반복', '인사'],
    ['고개를 끄덕이고 또 끄덕인다', '인사'],
    ['고개를 끄덕끄덕', '인사'],
    ['앞 뒤로 손을 흔든다', '정지 자세'],
  ]) assert(!motionReady({ scene, visual: { type: 'pose', core, images: [] } }));
});

test('the first A/B round gives repeated topics different dialogue and later rounds retain it', async () => {
  const { contextFor } = await import('./growth/duels.mjs');
  const previous = [{ key: 'D1' }, { key: 'D2' }, { key: 'D3', chat: '원래 대화' }];
  assert.deepEqual(previous.map(x => contextFor(signal, previous, x.key).chat), [...signal.visual.chats, '원래 대화']);
});
