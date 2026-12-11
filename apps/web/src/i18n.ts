import { chineseScript } from '@kaori/contract/text';

export type Locale = 'ko' | 'en' | 'ja' | 'zh-hans' | 'zh-hant';
export type ChipTone = 'yellow' | 'mint' | 'sky' | 'coral' | 'lilac';
export type MoodChip = { id: string; label: string; tone: ChipTone };
export type ChannelId = 'cli' | 'api' | 'ray';

/** One search hit as a demo window prints it. */
export interface DemoHit {
  text: string;
  category: string;
  tags: readonly string[];
}

/**
 * The three example windows, copied from real CLI and API output for this locale's queries
 * (en/ja: production bundle 2026.12.08; zh-hans/zh-hant: bundle 2026.12.11). The terminal's `<apiQuery> -1 | pbcopy` line prints `api.top.text`.
 */
export interface LocaleDemo {
  /** `kaori <query> <flags>`: four TTY rows with three tags each; then `kaori "<oneQuery>" -1` prints `one`. */
  cli: { query: string; flags: string; rows: readonly DemoHit[]; oneQuery: string; one: string };
  /** `GET /v1/search?q=<apiQuery>&limit=2[&lang=]`: the top hit with three tags, then the runner-up's score. */
  api: { lang?: string; top: DemoHit; next: { text: string; score: number } };
  /** Raycast search for `query`: the top three rows with four tags each. */
  ray: { query: string; rows: readonly DemoHit[] };
}

export interface LocaleCopy {
  title: string;
  description: string;
  homeLabel: string;
  navLabel: string;
  headline: string;
  sub: string;
  placeholder: string;
  searchLabel: string;
  searchSubmitLabel: string;
  clearLabel: string;
  chips: readonly MoodChip[];
  resultsLabel: string;
  statusIdle: string;
  statusSearching: (q: string) => string;
  statusDone: (q: string, n: number) => string;
  statusNone: (q: string) => string;
  statusFallbackDone: (q: string, n: number) => string;
  statusFallbackNone: (q: string) => string;
  statusOffline: string;
  resetLabel: string;
  /** Alternating text / key-cap pieces: text, key, text, key. */
  hint: readonly [string, string, string, string];
  copyHint: string;
  copyLabel: string;
  copiedBadge: string;
  copyFailed: string;
  copiedToast: string;
  emptyTitle: (q: string) => string;
  emptyOffline: string;
  emptyHint: string;
  fallbackHint: string;
  offlineHint: string;
  retryLabel: string;
  srCopied: (text: string) => string;
  categories: Readonly<Record<string, string>>;
  anyTitle: string;
  anySub: string;
  live: string;
  soon: string;
  installFromSource: string;
  channels: Readonly<Record<ChannelId, { name: string; line: string; action: string }>>;
  rayChip: string;
  apiQuery: string;
  termNote: string;
  rayPaste: string;
  rayCopy: string;
  demo: LocaleDemo;
  footerData: (count: number, version: string) => string;
  footerStatus: string;
}

export const COPY: Record<Locale, LocaleCopy> = {
  ko: {
    title: 'kaori — 기분을 적으면 찾아오는 카모지',
    description: '기분·반어·초성을 그대로 적으면 딱 맞는 카모지를 찾아 바로 복사해요. 웹·터미널·HTTP API·Raycast에서 써요.',
    homeLabel: 'kaori 처음으로',
    navLabel: '터미널 · API · Raycast',
    headline: '기분을 적으면, 카모지가 찾아와요',
    sub: '길게 풀어 써도, ‘ㄱㅅ’처럼 초성만 써도 알아들어요. 마음에 드는 카모지를 누르면 바로 복사돼요.',
    placeholder: '예) 겉으론 웃는데 속으론 빡침',
    searchLabel: '지금 기분 검색',
    searchSubmitLabel: '찾기',
    clearLabel: '검색어 지우기',
    chips: [
      { id: 'excited', label: '신난다', tone: 'yellow' },
      { id: 'thanks', label: '고마워', tone: 'mint' },
      { id: 'shy', label: '머쓱', tone: 'sky' },
      { id: 'ironic', label: '겉으론 웃는데 속으론 빡침', tone: 'coral' },
      { id: 'tired', label: '퇴근하고 싶다', tone: 'lilac' },
    ],
    resultsLabel: '카모지 목록',
    statusIdle: '이런 카모지는 어때요?',
    statusSearching: (q) => `‘${q}’ 느낌 찾는 중`,
    statusDone: (q, n) => `‘${q}’ 느낌 카모지 ${n}개`,
    statusNone: (q) => `‘${q}’에 맞는 카모지를 못 찾았어요`,
    statusFallbackDone: (q, n) => `‘${q}’ 키워드 검색 ${n}개 (기본 모드)`,
    statusFallbackNone: (q) => `‘${q}’ 키워드 검색 결과를 못 찾았어요`,
    statusOffline: '연결이 잠깐 끊겼어요. 보던 카모지는 그대로 복사할 수 있어요',
    resetLabel: '처음으로',
    hint: ['누르면 바로 복사돼요 · ', '방향키', '로 고르고 ', '↵'],
    copyHint: '복사',
    copyLabel: '복사',
    copiedBadge: '복사했어요 ✓',
    copyFailed: '복사가 막혀 있어요. 브라우저의 클립보드 권한을 확인해 주세요',
    copiedToast: '클립보드에 복사했어요',
    emptyTitle: (q) => `‘${q}’… 어떤 기분인지 아직 모르겠어요`,
    emptyOffline: '연결이 잠깐 끊겼어요',
    emptyHint: '조금 더 풀어 쓰거나, 아래 기분을 눌러 보세요',
    fallbackHint: '지금은 기본 키워드 검색으로 동작 중이에요. 짧은 단어로 찾거나 잠시 뒤 다시 시도해 보세요',
    offlineHint: '잠시 뒤 다시 시도해 주세요',
    retryLabel: '다시 시도',
    srCopied: (text) => `${text} 복사했어요`,
    categories: {
      happy: '기쁨', playful: '장난', grateful: '감사', begging: '부탁', love: '사랑', shy: '머쓱', blank: '멍', surprised: '놀람',
      work: '일', resolute: '다짐', ironic: '반어', angry: '화남', frustrated: '답답', tired: '피곤', sad: '슬픔', conflicted: '고민',
    },
    anyTitle: '이렇게도 쓸 수 있어요',
    anySub: '직접 만든 봇에서는 지금 바로, 터미널과 런처에서는 곧 웹과 똑같이 찾을 수 있어요. 가입이나 API 키는 필요 없어요.',
    live: '바로 써요',
    soon: '곧 나와요',
    installFromSource: 'GitHub에서 직접 설치 ↗',
    channels: {
      cli: { name: '터미널', line: '커밋 메시지나 PR 코멘트를 쓰다가, 터미널에서 바로 꺼내요.', action: '설치 명령 복사' },
      api: { name: 'HTTP API', line: '봇이나 앱, 단축어에서 주소 하나만 부르면 돼요.', action: 'curl 명령 복사' },
      ray: { name: 'Raycast', line: '어떤 앱을 쓰다가도 불러내서, ↵ 한 번이면 커서 자리에 들어가요.', action: 'Raycast Store 열기' },
    },
    rayChip: 'Raycast Store › kaori',
    apiQuery: '고마워',
    termNote: '# 첫 결과만 클립보드로',
    rayPaste: '붙여넣기',
    rayCopy: '복사',
    demo: {
      cli: {
        query: '퇴근하고 싶다',
        flags: '-n 4',
        rows: [
          { text: 'ᕕ( ᐛ )ᕗ', category: 'work', tags: ['퇴근 런', '해방', 'leaving work'] },
          { text: '(´ー`)…', category: 'blank', tags: ['해탈', '현타', 'resigned'] },
          { text: '（×﹏×）🙏', category: 'work', tags: ['야근', '멘붕', 'ded'] },
          { text: '（ ˊ࿁ˋ ）…', category: 'tired', tags: ['기진맥진', '지침', 'drained'] },
        ],
        oneQuery: '笑顔だけど内心ブチギレ',
        one: '( ◡‿◡ )#',
      },
      api: {
        top: { text: '(=⁎ᵕᴗᵕ⁎=)🙏', category: 'grateful', tags: ['고양이', '감사', 'ㄱㅅ'] },
        next: { text: '(_ _*) ✨', score: 0.8624 },
      },
      ray: {
        query: '신난다',
        rows: [
          { text: 'ヾ(≧▽≦)ﾉ', category: 'happy', tags: ['신남', 'ㄴㅇㅅ', 'ㅊㅋ', '칼퇴'] },
          { text: '(≧▽≦)', category: 'happy', tags: ['신남', '최고', '행복', '대박'] },
          { text: '٩( ᐛ )و', category: 'happy', tags: ['씐나', '야호', '신남', '유쾌'] },
        ],
      },
    },
    footerData: (count, version) => `카모지 ${count}개 · 데이터 ${version}`,
    footerStatus: '서비스 상태 ↗',
  },
  en: {
    title: 'kaori — type the mood, get the kaomoji',
    description: 'Type a mood, sarcasm, or slang and copy the kaomoji that fits. Web, terminal, HTTP API, and Raycast.',
    homeLabel: 'kaori home',
    navLabel: 'Terminal · API · Raycast',
    headline: 'Type the mood, the kaomoji finds you',
    sub: 'Spell it out or use slang, it gets it. Click any kaomoji to copy it.',
    placeholder: 'e.g. smiling politely while screaming inside',
    searchLabel: 'Search by mood',
    searchSubmitLabel: 'Search',
    clearLabel: 'Clear search',
    chips: [
      { id: 'excited', label: 'so hyped', tone: 'yellow' },
      { id: 'thanks', label: 'tysm', tone: 'mint' },
      { id: 'shy', label: 'awkward', tone: 'sky' },
      { id: 'ironic', label: 'smiling politely while screaming inside', tone: 'coral' },
      { id: 'tired', label: 'wanna go home', tone: 'lilac' },
    ],
    resultsLabel: 'Kaomoji results',
    statusIdle: 'How about these?',
    statusSearching: (q) => `Finding “${q}” vibes`,
    statusDone: (q, n) => `${n} kaomoji for “${q}”`,
    statusNone: (q) => `No kaomoji for “${q}” yet`,
    statusFallbackDone: (q, n) => `${n} keyword matches for “${q}” (basic mode)`,
    statusFallbackNone: (q) => `No keyword matches for “${q}”`,
    statusOffline: 'Connection dropped for a moment. You can still copy what you see',
    resetLabel: 'Start over',
    hint: ['Click to copy · ', 'Arrows', ' to pick, ', '↵'],
    copyHint: 'Copy',
    copyLabel: 'Copy',
    copiedBadge: 'Copied ✓',
    copyFailed: 'Copy was blocked. Check your browser’s clipboard permission',
    copiedToast: 'Copied to clipboard',
    emptyTitle: (q) => `“${q}”… not sure what mood that is yet`,
    emptyOffline: 'Connection dropped for a moment',
    emptyHint: 'Try describing it a bit more, or tap a mood below',
    fallbackHint: 'Using basic keyword matching right now. Try a shorter keyword or try again in a moment',
    offlineHint: 'Please try again in a moment',
    retryLabel: 'Try again',
    srCopied: (text) => `Copied ${text}`,
    categories: {
      happy: 'happy', playful: 'playful', grateful: 'thanks', begging: 'please', love: 'love', shy: 'shy', blank: 'blank', surprised: 'surprised',
      work: 'work', resolute: 'determined', ironic: 'ironic', angry: 'angry', frustrated: 'frustrated', tired: 'tired', sad: 'sad', conflicted: 'torn',
    },
    anyTitle: 'Use it wherever you type',
    anySub: 'Use the same search from your own bot today, and from the terminal and your launcher soon. No sign-up, no API key.',
    live: 'Live',
    soon: 'Coming soon',
    installFromSource: 'Install from source on GitHub ↗',
    channels: {
      cli: { name: 'Terminal', line: 'Grab one mid-commit or mid-review without leaving the terminal.', action: 'Copy install command' },
      api: { name: 'HTTP API', line: 'Call one URL from your bot, app, or shortcut.', action: 'Copy curl command' },
      ray: { name: 'Raycast', line: 'Summon it from any app and hit ↵ to paste at the cursor.', action: 'Open Raycast Store' },
    },
    rayChip: 'Raycast Store › kaori',
    apiQuery: 'tysm',
    termNote: '# top result to the clipboard',
    rayPaste: 'Paste',
    rayCopy: 'Copy',
    demo: {
      cli: {
        query: 'so tired',
        flags: '-n 4 -l en',
        rows: [
          { text: '( ´△｀)💨', category: 'tired', tags: ['weary', 'sigh', 'tired'] },
          { text: '(－_－)zz', category: 'tired', tags: ['exhausted', 'sleepy', 'knocked out'] },
          { text: '(=_=)', category: 'tired', tags: ['tired', 'sleepy', 'unamused'] },
          { text: '（ ˊ࿁ˋ ）…', category: 'tired', tags: ['drained', 'exhausted', 'no energy'] },
        ],
        oneQuery: 'smiling politely while screaming inside',
        one: '(◡‿◡)💢',
      },
      api: {
        lang: 'en',
        top: { text: '(づ´ᴗ`)づ♡', category: 'grateful', tags: ['tysm', 'thanks', 'hug'] },
        next: { text: '(⁎˃ᴗ˂⁎)♡', score: 0.7603 },
      },
      ray: {
        query: 'so hyped',
        rows: [
          { text: 'ヾ(≧∇≦)ﾉ☆', category: 'happy', tags: ['ecstatic', 'so happy', 'fangirl', 'yay'] },
          { text: 'ヾ(≧▽≦)ﾉ', category: 'happy', tags: ['yay', 'hype', 'happy', 'celebrate'] },
          { text: 'ヾ(˃̀ᴗ˂́)ﾉ🔥', category: 'resolute', tags: ['cheering', 'hype', 'fighting', 'fired up'] },
        ],
      },
    },
    footerData: (count, version) => `${count} kaomoji · data ${version}`,
    footerStatus: 'Service status ↗',
  },
  ja: {
    title: 'kaori — 気分を書けば、顔文字がやってくる',
    description: '気分や皮肉、スラングをそのまま書けば、ぴったりの顔文字をすぐコピー。Web・ターミナル・HTTP API・Raycast対応。',
    homeLabel: 'kaori ホーム',
    navLabel: 'ターミナル · API · Raycast',
    headline: '気分を書けば、顔文字がやってくる',
    sub: '長く書いても、略語だけでも大丈夫。気に入った顔文字を押せばすぐコピーされます。',
    placeholder: '例）笑顔だけど内心ブチギレ',
    searchLabel: '気分で検索',
    searchSubmitLabel: '検索',
    clearLabel: '検索をクリア',
    chips: [
      { id: 'excited', label: 'テンション上がる', tone: 'yellow' },
      { id: 'thanks', label: 'あざす', tone: 'mint' },
      { id: 'shy', label: '気まずい', tone: 'sky' },
      { id: 'ironic', label: '笑顔だけど内心ブチギレ', tone: 'coral' },
      { id: 'tired', label: '帰りたい', tone: 'lilac' },
    ],
    resultsLabel: '顔文字の一覧',
    statusIdle: 'こんな顔文字はいかが？',
    statusSearching: (q) => `「${q}」っぽい顔を探し中`,
    statusDone: (q, n) => `「${q}」の顔文字 ${n}件`,
    statusNone: (q) => `「${q}」に合う顔文字が見つかりません`,
    statusFallbackDone: (q, n) => `「${q}」キーワード検索 ${n}件（簡易モード）`,
    statusFallbackNone: (q) => `「${q}」に一致するキーワードが見つかりません`,
    statusOffline: '接続が一瞬切れました。表示中の顔文字はそのままコピーできます',
    resetLabel: '最初に戻る',
    hint: ['押すとすぐコピー · ', '矢印キー', 'で選んで ', '↵'],
    copyHint: 'コピー',
    copyLabel: 'コピー',
    copiedBadge: 'コピーしました ✓',
    copyFailed: 'コピーがブロックされました。クリップボードの権限を確認してください',
    copiedToast: 'クリップボードにコピーしました',
    emptyTitle: (q) => `「${q}」…どんな気分かまだ分かりません`,
    emptyOffline: '接続が一瞬切れました',
    emptyHint: 'もう少し詳しく書くか、下の気分を押してみてください',
    fallbackHint: '現在は簡易キーワード検索で動作しています。短い言葉で探すか、少し待ってからもう一度お試しください',
    offlineHint: '少し待ってからもう一度お試しください',
    retryLabel: 'もう一度',
    srCopied: (text) => `${text} をコピーしました`,
    categories: {
      happy: 'うれしい', playful: 'おふざけ', grateful: '感謝', begging: 'お願い', love: '好き', shy: '照れ', blank: '無', surprised: '驚き',
      work: '仕事', resolute: '決意', ironic: '皮肉', angry: '怒り', frustrated: 'もやもや', tired: '疲れ', sad: '悲しい', conflicted: '葛藤',
    },
    anyTitle: 'ほかの場所でも使えます',
    anySub: '自作のボットからは今すぐ、ターミナルとランチャーからはまもなく、Webと同じように検索できます。登録もAPIキーも要りません。',
    live: '利用できます',
    soon: 'まもなく公開',
    installFromSource: 'GitHubから手動インストール ↗',
    channels: {
      cli: { name: 'ターミナル', line: 'コミットやPRコメントを書きながら、ターミナルからそのまま。', action: 'インストールコマンドをコピー' },
      api: { name: 'HTTP API', line: 'ボットやアプリ、ショートカットからURLをひとつ呼ぶだけ。', action: 'curlコマンドをコピー' },
      ray: { name: 'Raycast', line: 'どのアプリからでも呼び出して、↵ でカーソル位置に貼り付け。', action: 'Raycast Storeを開く' },
    },
    rayChip: 'Raycast Store › kaori',
    apiQuery: 'あざす',
    termNote: '# 先頭だけクリップボードへ',
    rayPaste: '貼り付け',
    rayCopy: 'コピー',
    demo: {
      cli: {
        query: '帰りたい',
        flags: '-n 4 -l ja',
        rows: [
          { text: '(´・ω・`)', category: 'blank', tags: ['しょぼん', 'がっかり', '帰りたい'] },
          { text: '（ ˊ࿁ˋ ）…', category: 'tired', tags: ['疲れた', 'しんどい', 'ぐったり'] },
          { text: 'ᕕ( ᐛ )ᕗ', category: 'work', tags: ['定時退社', '帰宅', '退勤'] },
          { text: '(´ー`)…', category: 'blank', tags: ['虚無', '遠い目', 'おつ'] },
        ],
        oneQuery: '笑顔だけど内心ブチギレ',
        one: '( ◡‿◡ )#',
      },
      api: {
        lang: 'ja',
        top: { text: '(´•ᴗ•;ก) 💦', category: 'conflicted', tags: ['恐縮', 'ありがたいけど重い', 'あざす'] },
        next: { text: '✧(˘ω˘)✧♡', score: 0.7564 },
      },
      ray: {
        query: 'テンション上がる',
        rows: [
          { text: 'ヾ(≧▽≦)ﾉ', category: 'happy', tags: ['わーい', '嬉しい', 'やったー', 'yay'] },
          { text: '( •̀ᴗ•́ )🔥', category: 'resolute', tags: ['気合', 'ファイト', 'よっしゃ', 'motivated'] },
          { text: 'ヾ(≧∇≦)ﾉ☆', category: 'happy', tags: ['きゃー', 'やったー', 'テンション高い', '嬉しい'] },
        ],
      },
    },
    footerData: (count, version) => `顔文字 ${count}件 · データ ${version}`,
    footerStatus: 'サービス状況 ↗',
  },
  'zh-hans': {
    title: 'kaori — 写下心情，颜文字就来找你',
    description: '把心情、反话、网络热梗直接写下来，就能找到合适的颜文字并一键复制。支持网页、终端、HTTP API 和 Raycast。',
    homeLabel: 'kaori 首页',
    navLabel: '终端 · API · Raycast',
    headline: '写下心情，颜文字就来找你',
    sub: '长篇大论也好，“xswl”这种缩写也行，都能看懂。喜欢哪个就点一下，马上复制。',
    placeholder: '例：表面微笑内心崩溃',
    searchLabel: '按心情搜索',
    searchSubmitLabel: '搜索',
    clearLabel: '清空搜索',
    chips: [
      { id: 'excited', label: '好耶', tone: 'yellow' },
      { id: 'thanks', label: '感恩', tone: 'mint' },
      { id: 'shy', label: '尴尬', tone: 'sky' },
      { id: 'ironic', label: '表面微笑内心崩溃', tone: 'coral' },
      { id: 'tired', label: '想下班', tone: 'lilac' },
    ],
    resultsLabel: '颜文字列表',
    statusIdle: '这些颜文字怎么样？',
    statusSearching: (q) => `正在找“${q}”的感觉`,
    statusDone: (q, n) => `“${q}”的颜文字 ${n} 个`,
    statusNone: (q) => `没找到适合“${q}”的颜文字`,
    statusFallbackDone: (q, n) => `“${q}”关键词搜索 ${n} 个（基础模式）`,
    statusFallbackNone: (q) => `没有找到匹配“${q}”的关键词`,
    statusOffline: '连接暂时断开了。已经显示的颜文字照样可以复制',
    resetLabel: '回到开头',
    hint: ['点一下就复制 · ', '方向键', ' 选择，', '↵'],
    copyHint: '复制',
    copyLabel: '复制',
    copiedBadge: '已复制 ✓',
    copyFailed: '复制被拦截了。请检查浏览器的剪贴板权限',
    copiedToast: '已复制到剪贴板',
    emptyTitle: (q) => `“${q}”……还看不出是什么心情`,
    emptyOffline: '连接暂时断开了',
    emptyHint: '再多描述一点，或者点下面的心情试试',
    fallbackHint: '现在是基础关键词搜索模式。试试更短的词，或者稍后再试',
    offlineHint: '请稍后再试',
    retryLabel: '重试',
    srCopied: (text) => `已复制 ${text}`,
    categories: {
      happy: '开心', playful: '调皮', grateful: '感谢', begging: '拜托', love: '喜欢', shy: '害羞', blank: '放空', surprised: '惊讶',
      work: '上班', resolute: '决心', ironic: '反讽', angry: '生气', frustrated: '郁闷', tired: '疲惫', sad: '难过', conflicted: '纠结',
    },
    anyTitle: '在别处也能用',
    anySub: '自己做的机器人现在就能接入，终端和启动器也即将上线，搜索效果和网页一样。无需注册，也不用 API 密钥。',
    live: '现在可用',
    soon: '即将上线',
    installFromSource: '从 GitHub 手动安装 ↗',
    channels: {
      cli: { name: '终端', line: '写提交信息或 PR 评论时，直接在终端里取用。', action: '复制安装命令' },
      api: { name: 'HTTP API', line: '机器人、应用或快捷指令里调用一个网址就行。', action: '复制 curl 命令' },
      ray: { name: 'Raycast', line: '在任何应用里呼出，按 ↵ 就贴到光标处。', action: '打开 Raycast Store' },
    },
    rayChip: 'Raycast Store › kaori',
    apiQuery: '感恩',
    termNote: '# 只把第一个结果复制到剪贴板',
    rayPaste: '粘贴',
    rayCopy: '复制',
    demo: {
      cli: {
        query: '想下班',
        flags: '-n 4 -l zh-hans',
        rows: [
          { text: '（ ˊ࿁ˋ ）…', category: 'tired', tags: ['累瘫了', '没力气', '不想说话'] },
          { text: 'ᕕ( ᐛ )ᕗ', category: 'work', tags: ['下班', '下班啦', '准时下班'] },
          { text: '_(._.)_💦', category: 'tired', tags: ['累瘫了', '加班', '精疲力尽'] },
          { text: '(´ー`)…', category: 'blank', tags: ['看开了', '算了', '随便吧'] },
        ],
        oneQuery: '表面微笑内心崩溃',
        one: '( ˆᴗˆ )💢',
      },
      api: {
        lang: 'zh-hans',
        top: { text: '( ｡•́ᴗ•̀｡ )♡', category: 'grateful', tags: ['感动', '谢谢你', '比心'] },
        next: { text: '( ⁎ᵕᴗᵕ⁎ )🙏', score: 0.7895 },
      },
      ray: {
        query: '好耶',
        rows: [
          { text: 'ヽ(´▽`)/', category: 'happy', tags: ['好耶', '解放了', '准时下班', '终于结束了'] },
          { text: 'ヾ(≧▽≦)ﾉ', category: 'happy', tags: ['好耶', '下班啦', '万岁', '庆祝'] },
          { text: '(=≧▽≦=)♪', category: 'happy', tags: ['猫猫', '太开心了', '恭喜恭喜', '运气爆棚'] },
        ],
      },
    },
    footerData: (count, version) => `颜文字 ${count} 个 · 数据 ${version}`,
    footerStatus: '服务状态 ↗',
  },
  'zh-hant': {
    title: 'kaori — 寫下心情，顏文字就來找你',
    description: '把心情、反話、網路梗直接寫下來，就能找到合適的顏文字並一鍵複製。支援網頁、終端機、HTTP API 和 Raycast。',
    homeLabel: 'kaori 首頁',
    navLabel: '終端機 · API · Raycast',
    headline: '寫下心情，顏文字就來找你',
    sub: '長篇大論也好，只打「笑死」兩個字也行，都看得懂。喜歡哪個就點一下，馬上複製。',
    placeholder: '例：表面微笑內心崩潰',
    searchLabel: '用心情搜尋',
    searchSubmitLabel: '搜尋',
    clearLabel: '清除搜尋',
    chips: [
      { id: 'excited', label: '好耶', tone: 'yellow' },
      { id: 'thanks', label: '謝啦', tone: 'mint' },
      { id: 'shy', label: '尷尬', tone: 'sky' },
      { id: 'ironic', label: '表面微笑內心崩潰', tone: 'coral' },
      { id: 'tired', label: '想下班', tone: 'lilac' },
    ],
    resultsLabel: '顏文字列表',
    statusIdle: '這些顏文字如何？',
    statusSearching: (q) => `正在找「${q}」的感覺`,
    statusDone: (q, n) => `「${q}」的顏文字 ${n} 個`,
    statusNone: (q) => `找不到適合「${q}」的顏文字`,
    statusFallbackDone: (q, n) => `「${q}」關鍵字搜尋 ${n} 個（基本模式）`,
    statusFallbackNone: (q) => `找不到符合「${q}」的關鍵字`,
    statusOffline: '連線暫時中斷了。畫面上的顏文字還是可以複製',
    resetLabel: '回到開頭',
    hint: ['點一下就複製 · ', '方向鍵', ' 選擇，', '↵'],
    copyHint: '複製',
    copyLabel: '複製',
    copiedBadge: '已複製 ✓',
    copyFailed: '複製被擋下了。請檢查瀏覽器的剪貼簿權限',
    copiedToast: '已複製到剪貼簿',
    emptyTitle: (q) => `「${q}」……還看不出是什麼心情`,
    emptyOffline: '連線暫時中斷了',
    emptyHint: '再多描述一點，或點下面的心情試試看',
    fallbackHint: '目前使用基本關鍵字搜尋。試試更短的詞，或稍後再試一次',
    offlineHint: '請稍後再試一次',
    retryLabel: '再試一次',
    srCopied: (text) => `已複製 ${text}`,
    categories: {
      happy: '開心', playful: '調皮', grateful: '感謝', begging: '拜託', love: '喜歡', shy: '害羞', blank: '放空', surprised: '驚訝',
      work: '上班', resolute: '決心', ironic: '反諷', angry: '生氣', frustrated: '鬱悶', tired: '疲憊', sad: '難過', conflicted: '糾結',
    },
    anyTitle: '在其他地方也能用',
    anySub: '自己做的機器人現在就能串接，終端機和啟動器也即將推出，搜尋結果和網頁一樣。不用註冊，也不需要 API 金鑰。',
    live: '現在可用',
    soon: '即將推出',
    installFromSource: '從 GitHub 手動安裝 ↗',
    channels: {
      cli: { name: '終端機', line: '寫 commit 訊息或 PR 留言時，直接在終端機裡拿來用。', action: '複製安裝指令' },
      api: { name: 'HTTP API', line: '機器人、App 或捷徑裡呼叫一個網址就好。', action: '複製 curl 指令' },
      ray: { name: 'Raycast', line: '在任何 App 裡叫出來，按 ↵ 就貼到游標位置。', action: '開啟 Raycast Store' },
    },
    rayChip: 'Raycast Store › kaori',
    apiQuery: '謝啦',
    termNote: '# 只把第一個結果複製到剪貼簿',
    rayPaste: '貼上',
    rayCopy: '複製',
    demo: {
      cli: {
        query: '想下班',
        flags: '-n 4 -l zh-hant',
        rows: [
          { text: '（ ˊ࿁ˋ ）…', category: 'tired', tags: ['累癱了', '沒力氣', '不想說話'] },
          { text: 'ᕕ( ᐛ )ᕗ', category: 'work', tags: ['下班', '下班啦', '準時下班'] },
          { text: '_(._.)_💦', category: 'tired', tags: ['累癱了', '加班', '精疲力盡'] },
          { text: '(´ー`)…', category: 'blank', tags: ['看開了', '算了', '隨便吧'] },
        ],
        oneQuery: '表面微笑內心崩潰',
        one: '( ˆᴗˆ )💢',
      },
      api: {
        lang: 'zh-hant',
        top: { text: '✧(˘ω˘)✧♡', category: 'grateful', tags: ['感謝', '謝啦', '被溫暖到'] },
        next: { text: '(づ´ᴗ`)づ♡', score: 0.7454 },
      },
      ray: {
        query: '好耶',
        rows: [
          { text: 'ヽ(´▽`)/', category: 'happy', tags: ['好耶', '解放了', '準時下班', '終於結束了'] },
          { text: 'ヾ(≧▽≦)ﾉ', category: 'happy', tags: ['好耶', '下班啦', '萬歲', '慶祝'] },
          { text: '(=≧▽≦=)♪', category: 'happy', tags: ['貓貓', '太開心了', '恭喜恭喜', '運氣爆棚'] },
        ],
      },
    },
    footerData: (count, version) => `顏文字 ${count} 個 · 資料 ${version}`,
    footerStatus: '服務狀態 ↗',
  },
};

export const isLocale = (value: string | null | undefined): value is Locale => !!value && Object.hasOwn(COPY, value);

export function detectInitialLocale(saved: string | null): Locale {
  if (isLocale(saved)) return saved;
  const nav = (navigator.languages?.[0] ?? navigator.language ?? 'ko').toLowerCase();
  return chineseScript(nav) ?? (nav.startsWith('ja') ? 'ja' : nav.startsWith('en') ? 'en' : 'ko');
}
