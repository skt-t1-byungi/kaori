import { askArray } from './local.mjs';
import { mapSheets } from './production.mjs';
import { hash, Pause } from './state.mjs';

const visual = '장면을 말 없이 그린 답장 중 제시한 동작이나 말투의 특징을 알아볼 수 있는 것을 골라라. 소재나 흔한 반응만 같으면 제외하고 눈이나 표정의 차이는 허용한다.';
const useful = '친구가 보낸 메시지에 설명 없이 그대로 보내고 싶은 답장을 골라라. 작게 봐도 알아볼 수 있고 대화와 감정이 자연스러워야 한다.';

// One pair per call. The chat reader never sees the scene, names, labels,
// source, earlier votes or the output of the other readers.
export async function duel({ key, afterKey, before, after, scene, chat, alternate, matches, conflict }, ask) {
  const flipped = parseInt(hash([chat, before, after])[0], 16) % 2 === 0;
  async function pick(instruction, message, reverse = flipped) {
    const prompt = instruction + ' 둘 다 좋으면 둘 다, 둘 다 어색하면 없음. JSON 배열 ["A"], ["B"], ["both"], ["neither"] 중 하나만 출력한다.\n' +
      JSON.stringify({ message, A: reverse ? after : before, B: reverse ? before : after });
    const [value] = await askArray(ask, prompt, a => a.length === 1 && ['A', 'B', 'both', 'neither'].includes(a[0]));
    return ['both', 'neither'].includes(value) ? value : value === (reverse ? 'A' : 'B') ? 'after' : 'before';
  }
  const row = { key, afterKey, chat, flipped };
  try {
    row.scene = await pick(visual, scene);
    row.use = await pick(useful, chat);
    const disagreement = includesAfter(row.use) !== includesAfter(row.scene) ||
      (matches !== undefined && includesAfter(row.use) !== matches);
    if ((conflict || disagreement) && alternate && alternate !== chat) {
      row.other = { chat: alternate, use: await pick(useful, alternate, !flipped) };
    }
  } catch (error) {
    if (!(error instanceof Pause && error.message === 'INVALID_ARRAY')) throw error;
    row.error = error.message;
  }
  return row;
}

export const includesAfter = v => v === 'after' || v === 'both';
export const sendable = d => !d.error && (includesAfter(d.use) || includesAfter(d.other?.use));

export async function replay(prior, scenes, ask, reference = []) {
  return mapSheets(prior.feedback, 2, async item => {
    const { signal, previous } = scenes.find(x => x.signal.id === item.signal);
    const { scene, chat } = previous.find(x => x.key === item.key);
    const alternate = signal.visual.chats?.find(t => t !== chat);
    const check = reference.find(r => r.signal === item.signal);
    const matches = check?.matching.includes(item.key + '-after');
    const result = await duel({ ...item, scene, chat, alternate, matches, conflict: !item.accepted }, ask);
    // Preserve the historical answers for analysis only. Production
    // never uses this summary to accept or reject a drawing.
    return { ...result, matches, retain: item.retain.map(option => item[option]) };
  });
}

// Legacy single-item ratings do not include a chat. Assign the two
// prewritten messages in order and freeze the same text for the sheet.
export function contextFor(signal, previous, key) {
  const index = previous.findIndex(x => x.key === key);
  const old = previous[index];
  const { chats } = signal.visual;
  const chat = old.chat ?? chats[index % chats.length];
  return { scene: old.scene ?? signal.scene, chat, alternate: chats.find(t => t !== chat) };
}

export async function contests(scenes, candidates, state, ask) {
  const jobs = [];
  for (const { signal, previous } of scenes) {
    const entries = candidates.filter(c => c.signal === signal.id);
    const reviews = new Map(state.comparisons.map(r => [r.key, r]));
    const rank = c => {
      const r = reviews.get(c.key);
      return 8 * Number(!!r.matches) + 4 * Number(!!r.closest) + 2 * Number(r.fit && !r.misread) + Number(!!r.use?.length);
    };
    const sorted = entries.sort((a, b) => rank(b) - rank(a));
    // Compare every image match plus at least one fallback per slot if a
    // whole topic misses. A closest example alone cannot pass the gate.
    const shortlist = sorted.filter((c, i) => i < previous.length || reviews.get(c.key).matches || reviews.get(c.key).closest ||
      (c.route === 'simple' && reviews.get(c.key).fit && reviews.get(c.key).use?.length));
    for (const { key, glyph } of previous) {
      const context = contextFor(signal, previous, key);
      for (const c of shortlist) {
        const r = reviews.get(c.key);
        jobs.push({ key, afterKey: c.key, before: glyph, after: c.item.text,
          ...context, matches: r.matches,
          conflict: r.matches && (!r.fit || r.misread || !r.use?.length) });
      }
    }
  }
  return mapSheets(jobs, 2, x => duel(x, ask));
}
