export type Locale = 'ko' | 'en' | 'ja';
export type VibeChip = { id: string; label: string; reset?: true };

export interface LocaleCopy {
  title: string;
  description: string;
  headline: string;
  subline: string;
  placeholder: string;
  searchLabel: string;
  clearLabel: string;
  homeLabel: string;
  toLight: string;
  toDark: string;
  recentLabel: string;
  recentClear: string;
  copyWord: string;
  copiedWord: string;
  copiedToast: string;
  snippetCopiedToast: string;
  copyFailed: string;
  searching: string;
  loading: string;
  offlineNote: string;
  featuredNote: (shown: number, total: number) => string;
  resultsNote: (query: string, count: number) => string;
  emptyOffline: string;
  emptyQuery: (query: string) => string;
  emptyHint: string;
  emptyExamples: readonly [string, string, string];
  emptyReset: string;
  chips: readonly VibeChip[];
  promoTitle: string;
  promoSub: string;
  promoLangPill: string;
  cliDesc: string;
  cliQuery: string;
  cliResult: string;
  cliMeta: string;
  apiDesc: string;
  apiQuery: string;
  apiTry: string;
  apiMeta: string;
  rayDesc: string;
  rayQuery: string;
  rayResult: string;
  rayResultTags: string;
  rayPaste: string;
  rayCopyLabel: string;
  rayMeta: string;
  footerGloss: string;
}

export const COPY: Record<Locale, LocaleCopy> = {
  ko: {
    title: 'kaori — 말의 기분으로 찾는 카모지',
    description: '단어를 몰라도 기분·반어·초성으로 카모지를 찾고 바로 복사하세요. 웹 · CLI · HTTP API · Raycast 지원.',
    headline: '말의 기분으로 찾는 카모지',
    subline: '한국어 · English · 日本語 — 지금 느낌을 적고 한 번 눌러 복사해요',
    placeholder: '예: 겉으론 웃는데 속으론 빡침, ㅈㅅ, tysm, おつ',
    searchLabel: '카모지 검색',
    clearLabel: '검색어 지우기',
    homeLabel: '처음으로 돌아가기',
    toLight: '라이트 모드로 전환',
    toDark: '다크 모드로 전환',
    recentLabel: '최근',
    recentClear: '비우기',
    copyWord: '복사',
    copiedWord: '복사됨',
    copiedToast: '복사했어요!',
    snippetCopiedToast: '명령을 복사했어요',
    copyFailed: '복사 권한을 확인해 주세요',
    searching: '( ˘ω˘ ) 어울리는 얼굴 찾는 중…',
    loading: '( ˘ω˘ ) 카모지 꺼내는 중…',
    offlineNote: '(；´Д`) 지금 잠깐 연결이 매끄럽지 않아요',
    featuredNote: (shown, total) => (total > shown ? `${total}개의 얼굴 중 ${shown}개 미리보기` : `${shown}개의 얼굴`),
    resultsNote: (query, count) => `‘${query}’ · ${count}개`,
    emptyOffline: '잠시 연결이 끊겼어요',
    emptyQuery: (query) => `‘${query}’에 맞는 얼굴을 못 찾았어요`,
    emptyHint: '다른 말투나 짧은 표현으로 다시 적어 볼까요?',
    emptyExamples: ['ㅈㅅ', '고마워', 'lgtm'],
    emptyReset: '추천 다시 보기',
    chips: [
      { id: 'all', label: '추천', reset: true },
      { id: 'happy', label: '기쁨' },
      { id: 'grateful', label: '감사' },
      { id: 'shy', label: '머쓱' },
      { id: 'frustrated', label: '억울' },
      { id: 'ironic', label: '겉으론 웃는데 속으론 빡침' },
      { id: 'pr', label: '눈치 보며 PR 리뷰' },
      { id: 'home', label: '퇴근하고 싶다' },
    ],
    promoTitle: '웹 밖에서도 바로 꺼내 쓰세요',
    promoSub: '브라우저를 열지 않아도 터미널, Raycast, 어떤 앱에서든 같은 다국어 검색을 쓸 수 있어요.',
    promoLangPill: '한 · EN · 日 섞어 써도 OK',
    cliDesc: '파이프에 바로 넘겨 클립보드에 쏙 넣는 가벼운 터미널 명령어.',
    cliQuery: '겉으론 웃는데 속으론 빡침',
    cliResult: '（ˆᴗˆ）#',
    cliMeta: 'kaori / kao · 무의존 Node 22',
    apiDesc: 'API 키 없이 바로 불러 쓰는 깔끔한 공개 JSON 검색 엔드포인트.',
    apiQuery: '눈치 보며 PR 리뷰',
    apiTry: '응답 열어보기 ↗',
    apiMeta: 'GET /v1/search · 무료 공개',
    rayDesc: '검색 후 Enter로 바로 붙여넣고, ⌘I로 새 후보를 인박스에 남겨요.',
    rayQuery: '겉으론 웃는데 속으론 빡침',
    rayResult: '（ˆᴗˆ）#',
    rayResultTags: '억지미소 · 킹받네',
    rayPaste: '↵ 붙여넣기',
    rayCopyLabel: '경로 복사',
    rayMeta: 'macOS · Import Extension',
    footerGloss: '顔 (얼굴) + 香り (분위기)',
  },
  en: {
    title: 'kaori — find kaomoji by the vibe',
    description: 'Type a mood, sarcasm, or shorthand in Korean, English, or Japanese and copy in one click. Web, CLI, HTTP API, and Raycast.',
    headline: 'Find kaomoji by the vibe',
    subline: 'English · 한국어 · 日本語 — describe how it feels and click to copy',
    placeholder: 'Try: smiling politely while screaming inside, tysm, ㅈㅅ, あざす',
    searchLabel: 'Search kaomoji',
    clearLabel: 'Clear search',
    homeLabel: 'Back to featured kaomoji',
    toLight: 'Switch to light mode',
    toDark: 'Switch to dark mode',
    recentLabel: 'Recent',
    recentClear: 'Clear',
    copyWord: 'Copy',
    copiedWord: 'Copied',
    copiedToast: 'copied!',
    snippetCopiedToast: 'snippet copied!',
    copyFailed: 'Please check clipboard permissions',
    searching: '( ˘ω˘ ) finding the right face…',
    loading: '( ˘ω˘ ) warming up faces…',
    offlineNote: '(；´Д`) having trouble reaching kaori right now',
    featuredNote: (shown, total) => (total > shown ? `Showing ${shown} picks from ${total} faces` : `${shown} faces`),
    resultsNote: (query, count) => `${count} faces for “${query}”`,
    emptyOffline: 'Cannot reach the server right now',
    emptyQuery: (query) => `No face matched “${query}”`,
    emptyHint: 'Try describing the feeling another way, or a quick word like',
    emptyExamples: ['tysm', 'lgtm', 'cozy'],
    emptyReset: 'Back to picks',
    chips: [
      { id: 'all', label: 'Featured', reset: true },
      { id: 'happy', label: 'happy' },
      { id: 'grateful', label: 'tysm' },
      { id: 'shy', label: 'awkward' },
      { id: 'ironic', label: 'smiling politely while screaming inside' },
      { id: 'lgtm', label: 'lgtm' },
      { id: 'tired', label: 'so tired' },
      { id: 'cozy', label: 'cozy' },
    ],
    promoTitle: 'Take kaori everywhere',
    promoSub: 'Use the exact same multilingual search straight from your terminal, Raycast, or any app.',
    promoLangPill: 'Mix EN · 한 · 日 freely',
    cliDesc: 'Pipe-friendly terminal lookup that prints clean text with zero escape codes.',
    cliQuery: 'smiling politely while screaming inside',
    cliResult: '(◡‿◡)💢',
    cliMeta: 'kaori / kao · zero-dep Node 22',
    apiDesc: 'Public JSON search endpoint you can call right away with no API key.',
    apiQuery: 'warm thank you',
    apiTry: 'Open JSON ↗',
    apiMeta: 'GET /v1/search · no key needed',
    rayDesc: 'Search in any language, press Enter to paste inline, and hit ⌘I to save ideas.',
    rayQuery: 'smiling politely while screaming inside',
    rayResult: '(◡‿◡)💢',
    rayResultTags: 'ironic · this is fine',
    rayPaste: '↵ Paste',
    rayCopyLabel: 'Copy path',
    rayMeta: 'macOS · Import Extension',
    footerGloss: '顔 (face) + 香り (nuance)',
  },
  ja: {
    title: 'kaori — 気分のニュアンスで見つける顔文字',
    description: '言葉にできなくても、気分やツッコミ、スラングからぴったりの顔文字をワンクリックでコピー。Web・CLI・HTTP API・Raycast対応。',
    headline: '気分のニュアンスで見つける顔文字',
    subline: '日本語 · 한국어 · English — 今の気持ちを打ってクリックでコピー',
    placeholder: '例: 笑顔だけど内心ブチギレ、あざす、ぴえん、tysm',
    searchLabel: '顔文字を検索',
    clearLabel: '検索をクリア',
    homeLabel: 'おすすめに戻る',
    toLight: 'ライトモードに切替',
    toDark: 'ダークモードに切替',
    recentLabel: '最近',
    recentClear: '消す',
    copyWord: 'コピー',
    copiedWord: '完了',
    copiedToast: 'コピーしました!',
    snippetCopiedToast: 'コマンドをコピーしました',
    copyFailed: 'クリップボード権限を確認してください',
    searching: '( ˘ω˘ ) ぴったりの顔を探し中…',
    loading: '( ˘ω˘ ) 顔文字を並べています…',
    offlineNote: '(；´Д`) 今すこし接続が不安定みたいです',
    featuredNote: (shown, total) => (total > shown ? `${total}個の顔文字から${shown}個を表示中` : `${shown}個の顔文字`),
    resultsNote: (query, count) => `「${query}」· ${count}件`,
    emptyOffline: 'サーバーにつながりませんでした',
    emptyQuery: (query) => `「${query}」に合う顔文字が見つかりません`,
    emptyHint: '少し言い換えるか、短いことばで試してみてください',
    emptyExamples: ['あざす', 'おつ', 'lgtm'],
    emptyReset: 'おすすめを見る',
    chips: [
      { id: 'all', label: 'おすすめ', reset: true },
      { id: 'happy', label: 'うれしい' },
      { id: 'grateful', label: 'あざす' },
      { id: 'shy', label: 'てれる' },
      { id: 'pien', label: 'ぴえん' },
      { id: 'ironic', label: '笑顔だけど内心ブチギレ' },
      { id: 'lgtm', label: '了解' },
      { id: 'tired', label: 'おつ' },
    ],
    promoTitle: 'どこからでも、すぐ呼び出せます',
    promoSub: 'ブラウザを開かなくても、ターミナル・Raycast・お好みのアプリから同じ検索が使えます。',
    promoLangPill: '日 · EN · 한 混ぜてOK',
    cliDesc: 'パイプに渡すだけで余計な装飾なしにコピーできる軽量CLI。',
    cliQuery: '笑顔だけど内心ブチギレ',
    cliResult: '( ◡‿◡ )#',
    cliMeta: 'kaori / kao · 依存ゼロ Node 22',
    apiDesc: 'APIキー不要ですぐ呼べる、シンプルな公開JSON検索エンドポイント。',
    apiQuery: 'ありがとう',
    apiTry: 'JSONを開く ↗',
    apiMeta: 'GET /v1/search · キー不要',
    rayDesc: 'どの言語でも検索してEnterでそのまま貼り付け。⌘Iで候補メモも保存。',
    rayQuery: '笑顔だけど内心ブチギレ',
    rayResult: '( ◡‿◡ )#',
    rayResultTags: '皮肉 · 作り笑い',
    rayPaste: '↵ 貼り付け',
    rayCopyLabel: 'パスをコピー',
    rayMeta: 'macOS · Import Extension',
    footerGloss: '顔 + 香り (ニュアンス)',
  },
};

export function detectInitialLocale(saved: string | null): Locale {
  if (saved === 'ko' || saved === 'en' || saved === 'ja') return saved;
  const nav = (navigator.languages?.[0] ?? navigator.language ?? 'en').toLowerCase();
  return nav.startsWith('ko') ? 'ko' : nav.startsWith('ja') ? 'ja' : 'en';
}
