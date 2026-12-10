export type Locale = 'ko' | 'en' | 'ja';
export type ChipTone = 'yellow' | 'mint' | 'sky' | 'coral' | 'lilac';
export type MoodChip = { id: string; label: string; tone: ChipTone };

export interface LocaleCopy {
  title: string;
  description: string;
  headline: string;
  placeholder: string;
  searchLabel: string;
  searchSubmitLabel: string;
  clearLabel: string;
  homeLabel: string;
  copyLabel: string;
  copiedBadge: string;
  copyFailed: string;
  searching: string;
  offline: string;
  emptyOffline: string;
  emptyQuery: (query: string) => string;
  emptyHint: string;
  emptyReset: string;
  chips: readonly MoodChip[];
  promoTitle: string;
  promoSub: string;
  cliCmdPreview: string;
  cliKaoPreview: string;
  cliCopy: string;
  apiCmdPreview: string;
  apiKaoPreview: string;
  apiQuery: string;
  apiOpenLabel: string;
  rayCmdPreview: string;
  rayKaoPreview: string;
  rayCopyToast: string;
  cmdCopyToast: string;
}

export const COPY: Record<Locale, LocaleCopy> = {
  ko: {
    title: 'kaori — 말의 기분으로 찾는 카모지',
    description: '기분·반어·초성을 그대로 적으면 어울리는 카모지를 찾아 한 번에 복사해요. Web · CLI · HTTP API · Raycast.',
    headline: '말의 기분으로 찾는 카모지',
    placeholder: '겉으론 웃는데 속으론 빡침',
    searchLabel: '카모지 검색',
    searchSubmitLabel: '검색하기',
    clearLabel: '검색어 지우기',
    homeLabel: '처음으로 돌아가기',
    copyLabel: '복사',
    copiedBadge: '복사됨! ✓',
    copyFailed: '복사 권한을 확인해 주세요',
    searching: '( ˘ω˘ ) 어울리는 얼굴 찾는 중…',
    offline: '(；´Д`) 지금 잠깐 연결이 불안해요',
    emptyOffline: '잠시 연결이 끊겼어요',
    emptyQuery: (q) => `‘${q}’에 딱 맞는 얼굴을 못 찾았어요`,
    emptyHint: '다른 기분이나 짧은 초성으로 다시 찾아볼까요?',
    emptyReset: '기본 얼굴 다시 보기',
    chips: [
      { id: 'happy', label: '기쁨', tone: 'yellow' },
      { id: 'thanks', label: '감사', tone: 'mint' },
      { id: 'shy', label: '머쓱', tone: 'sky' },
      { id: 'ironic', label: '겉으론 웃는데 속으론 빡침', tone: 'coral' },
      { id: 'tired', label: '퇴근하고 싶다', tone: 'lilac' },
    ],
    promoTitle: '어디서든 톡 꺼내 쓰기',
    promoSub: '웹 말고도 자주 쓰는 곳에서 바로 복사해요',
    cliCmdPreview: '$ kaori 퇴근하고 싶다',
    cliKaoPreview: '( ˘ω˘ )zzZ',
    cliCopy: 'kaori "퇴근하고 싶다" -1 | pbcopy',
    apiCmdPreview: 'GET /v1/search?q=감사',
    apiKaoPreview: '(=´ω`*=)♥',
    apiQuery: '감사',
    apiOpenLabel: 'JSON 응답 새 탭에서 열기',
    rayCmdPreview: 'kaori 기쁨',
    rayKaoPreview: '✧(´∀`*)✧',
    rayCopyToast: 'apps/raycast · Import Extension에서 열어주세요',
    cmdCopyToast: '클립보드에 복사했어요',
  },
  en: {
    title: 'kaori — find kaomoji by the vibe',
    description: 'Type a mood, sarcasm, or shorthand and copy the matching kaomoji in one click. Web, CLI, HTTP API, and Raycast.',
    headline: 'Find kaomoji by the vibe',
    placeholder: 'smiling politely while screaming inside',
    searchLabel: 'Search kaomoji',
    searchSubmitLabel: 'Search',
    clearLabel: 'Clear search',
    homeLabel: 'Back to home picks',
    copyLabel: 'Copy',
    copiedBadge: 'Copied! ✓',
    copyFailed: 'Check clipboard permission',
    searching: '( ˘ω˘ ) finding a face…',
    offline: '(；´Д`) having trouble connecting',
    emptyOffline: 'Cannot reach the server right now',
    emptyQuery: (q) => `No face matched “${q}”`,
    emptyHint: 'Try another feeling or pick one of the tags above.',
    emptyReset: 'Show picks again',
    chips: [
      { id: 'happy', label: 'happy', tone: 'yellow' },
      { id: 'thanks', label: 'tysm', tone: 'mint' },
      { id: 'shy', label: 'awkward', tone: 'sky' },
      { id: 'ironic', label: 'smiling politely while screaming inside', tone: 'coral' },
      { id: 'tired', label: 'so tired', tone: 'lilac' },
    ],
    promoTitle: 'Pop it open anywhere',
    promoSub: 'Copy the exact same faces right from your favorite tools',
    cliCmdPreview: '$ kaori "so tired"',
    cliKaoPreview: '( ˘ω˘ )zzZ',
    cliCopy: 'kaori "so tired" -1 | pbcopy',
    apiCmdPreview: 'GET /v1/search?q=tysm',
    apiKaoPreview: '(=´ω`*=)♥',
    apiQuery: 'tysm',
    apiOpenLabel: 'Open JSON response in a new tab',
    rayCmdPreview: 'kaori happy',
    rayKaoPreview: '✧(´∀`*)✧',
    rayCopyToast: 'apps/raycast · open via Import Extension',
    cmdCopyToast: 'copied to clipboard',
  },
  ja: {
    title: 'kaori — 気分のニュアンスで見つける顔文字',
    description: '気分やスラングを入力するだけでぴったりの顔文字をワンクリックコピー。Web・CLI・HTTP API・Raycast対応。',
    headline: '気分のニュアンスで見つける顔文字',
    placeholder: '笑顔だけど内心ブチギレ',
    searchLabel: '顔文字を検索',
    searchSubmitLabel: '検索',
    clearLabel: '検索をクリア',
    homeLabel: 'ホームに戻る',
    copyLabel: 'コピー',
    copiedBadge: 'コピー! ✓',
    copyFailed: 'クリップボード権限を確認してください',
    searching: '( ˘ω˘ ) ぴったりの顔を探し中…',
    offline: '(；´Д`) 今すこしつながりにくいです',
    emptyOffline: 'サーバーに接続できませんでした',
    emptyQuery: (q) => `「${q}」に合う顔文字が見つかりません`,
    emptyHint: 'ちがう気分や上のタグから試してみてください。',
    emptyReset: '最初の顔文字を見る',
    chips: [
      { id: 'happy', label: 'うれしい', tone: 'yellow' },
      { id: 'thanks', label: 'あざす', tone: 'mint' },
      { id: 'shy', label: 'ぴえん', tone: 'sky' },
      { id: 'ironic', label: '笑顔だけど内心ブチギレ', tone: 'coral' },
      { id: 'tired', label: 'おつ', tone: 'lilac' },
    ],
    promoTitle: 'どこからでもサッとコピー',
    promoSub: 'ブラウザ以外でも、いつもの場所からすぐ呼び出せます',
    cliCmdPreview: '$ kaori おつ',
    cliKaoPreview: '( ˘ω˘ )zzZ',
    cliCopy: 'kaori "おつ" -1 | pbcopy',
    apiCmdPreview: 'GET /v1/search?q=あざす',
    apiKaoPreview: '(=´ω`*=)♥',
    apiQuery: 'あざす',
    apiOpenLabel: 'JSONレスポンスを新しいタブで開く',
    rayCmdPreview: 'kaori うれしい',
    rayKaoPreview: '✧(´∀`*)✧',
    rayCopyToast: 'apps/raycast · Import Extensionで開けます',
    cmdCopyToast: 'クリップボードにコピーしました',
  },
};

export function detectInitialLocale(saved: string | null): Locale {
  if (saved === 'ko' || saved === 'en' || saved === 'ja') return saved;
  const nav = (navigator.languages?.[0] ?? navigator.language ?? 'ko').toLowerCase();
  return nav.startsWith('ja') ? 'ja' : nav.startsWith('en') ? 'en' : 'ko';
}
