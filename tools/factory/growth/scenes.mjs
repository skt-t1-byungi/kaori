// Independent of compose, blind labeling and tag repair. Never interpolate these
// questions or expected IDs into a model prompt.
import { langs } from './state.mjs';
import { lexical } from './baseline.mjs';

const scenes = [
  [/차를 건|찻잔|차 한 잔/, /거절|내던/, ['따뜻한 음료 드릴게요', 'pour you a warm brew', '温かい飲み物を差し出す', '递来一杯热饮', '奉上一杯熱飲']],
  [/팝콘|영화.*보/, /눈.*감|잠든/, ['흥미진진하게 구경 중', 'watching the drama unfold', '騒ぎを見物中', '坐等围观好戏', '坐著等好戲上場']],
  [/잠든|자는|졸린|졸고/, /번쩍|기상/, ['꾸벅 잠들었어', 'dozing off quietly', 'うとうと眠る', '迷迷糊糊睡着了', '不小心睡著了']],
  [/손.*맞|하이파이브/, /외면|거절/, ['우리 둘이 해냈다', 'slap hands to celebrate', '二人でやったね', '两个人击掌庆祝', '兩人一起擊掌慶祝']],
  [/선물|리본.*건/, /버리|거절/, ['널 위해 준비했어', 'a little present for you', '贈り物を渡す', '送你一份小礼物', '送你一份小禮物']],
  [/엿보|숨어.*보|내밀고 지켜/, /외면|눈.*감/, ['살짝 몰래 볼게', 'peeking around a corner', 'こっそり覗く', '偷偷探头看看', '偷偷探頭看一下']],
  [/달리|뛰어/, /멈춰|주저앉/, ['신나게 뛰어가는 중', 'running over excitedly', '元気に駆け出す', '开心地跑过去', '開心地奔過去']],
  [/달력.*놀|일정.*놀/, /여유|태연/, ['헉 날짜 까먹었다', 'oh no I forgot the date', '予定を忘れて焦る', '糟了忘了日期', '糟糕忘記日期了']],
  [/주먹.*쥐|응원/, /포기|좌절/, ['힘내라고 응원할게', 'rooting for you', 'そっと応援する', '悄悄给你加油', '默默幫你加油']],
];

export function sceneTests(candidates) {
  const tests = [];
  for (const [positive, negative, questions] of scenes) {
    const ids = candidates.filter(x => positive.test(x.seen) && !negative.test(x.seen)).map(x => x.item.id);
    if (!ids.length) continue;
    const opposite = candidates.filter(x => negative.test(x.seen)).map(x => x.item.id);
    tests.push({ ids, opposite, questions });
  }
  return tests;
}

export function scoreScenes(candidates, bundle, rank) {
  const tests = sceneTests(candidates);
  const failed = new Set();
  const exposed = new Set();
  const results = [];
  for (const { ids, opposite, questions } of tests) {
    for (const [i, q] of questions.entries()) {
      const top = rank(bundle, q, langs[i]).slice(0, 5);
      const literal = lexical(bundle.catalog, q);
      const matches = top.filter(id => ids.includes(id));
      const ok = matches.length > 0 && !opposite.includes(top[0]) && !opposite.includes(literal[0]);
      if (!ok) ids.forEach(id => failed.add(id));
      matches.forEach(id => exposed.add(id));
      results.push({ lang: langs[i], q, ids, top, literal, ok });
    }
  }
  for (const { item } of candidates) if (!exposed.has(item.id)) failed.add(item.id);
  return { results, failed: [...failed] };
}

