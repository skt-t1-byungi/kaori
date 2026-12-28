import { CATEGORY_LABELS } from '@kaori/contract/client';

export const languages = [
  { code: 'ko', label: '한국어' },
  { code: 'en', label: 'English' },
  { code: 'ja', label: '日本語' },
  { code: 'zh-hans', label: '简体中文' },
  { code: 'zh-hant', label: '繁體中文' },
] as const;

export type Locale = (typeof languages)[number]['code'];
export const localePath = (code: Locale) => code === 'ko' ? '/' : `/${code}/`;
export type ChipTone = 'yellow' | 'mint' | 'sky' | 'coral' | 'lilac';
export type MoodChip = { label: string; tone: ChipTone };
export type ChannelId = 'cli' | 'api' | 'ray';

/** One search hit as a demo window prints it. */
export interface DemoHit {
  text: string;
  category: string;
  tags: readonly string[];
}

/**
 * The three example windows, adapted from the bundled search results for each locale
 * (release candidate 2026.12.13). The terminal's `<apiQuery> -n 1 --plain` line prints `api.top.text`.
 */
export interface LocaleDemo {
  /** `kaori <query> <flags>`: four TTY rows with up to three tags each; then `kaori "<oneQuery>" -1` prints `one`. */
  cli: { query: string; flags: string; rows: readonly DemoHit[]; oneQuery: string; one: string };
  /** `GET /v1/search?q=<apiQuery>&limit=2&display=localized`: the top hit with localized tags, then the runner-up's score. */
  api: { top: DemoHit; next: { text: string; score: number } };
  /** Raycast search for `query`: the top three rows with up to four tags each. */
  ray: { query: string; rows: readonly DemoHit[] };
}

interface SearchCopy {
  auto: string;
  resultLang: string;
  newMeme: string;
  showCaptions: string;
  showMore: (n: number) => string;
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
  footerData: (count: number, version: string) => string;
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
  anyTitle: string;
  anySub: string;
  soon: string;
  installFromSource: string;
  channels: Readonly<Record<ChannelId, { name: string; line: string; action: string }>>;
  apiQuery: string;
  rayPaste: string;
  demo: LocaleDemo;
  footerStatus: string;
  credits: string;
  privacy: string;
  dataUse: string;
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
      { label: '신난다', tone: 'yellow' },
      { label: '고마워', tone: 'mint' },
      { label: '머쓱', tone: 'sky' },
      { label: '겉으론 웃는데 속으론 빡침', tone: 'coral' },
      { label: '퇴근하고 싶다', tone: 'lilac' },
    ],
    resultsLabel: '카모지 목록',
    anyTitle: '이렇게도 쓸 수 있어요',
    anySub: '터미널에서도 직접 만든 봇에서도 웹과 똑같이 검색해요. 가입이나 API 키는 필요 없어요.',
    soon: '곧 나와요',
    installFromSource: 'GitHub에서 직접 설치 ↗',
    channels: {
      cli: { name: '터미널', line: '커밋 메시지나 PR 코멘트를 쓰다가, 터미널에서 바로 꺼내요.', action: '설치 명령 복사' },
      api: { name: 'HTTP API', line: '봇이나 앱, 단축어에서 주소 하나만 부르면 돼요.', action: 'curl 명령 복사' },
      ray: { name: 'Raycast', line: '어떤 앱을 쓰다가도 불러내서, ↵ 한 번이면 커서 자리에 들어가요.', action: 'Raycast Store 열기' },
    },
    apiQuery: '고마워',
    rayPaste: '붙여넣기',
    demo: {
      cli: {
        query: '퇴근하고 싶다',
        flags: '-n 4',
        rows: [
          { text: 'ᕕ( ᐛ )ᕗ', category: 'happy', tags: ['퇴근 런', '해방', '신나게 이탈'] },
          { text: '(´ー`)…', category: 'blank', tags: ['해탈', '현타', '멍때림'] },
          { text: '┐(￣ヘ￣;)┌ 💀', category: 'tired', tags: ['좀비', '과로', '영혼 가출'] },
          { text: '（×﹏×）🙏', category: 'begging', tags: ['야근', '멘붕', '장애'] },
        ],
        oneQuery: '笑顔だけど内心ブチギレ',
        one: '(◡‿◡)💢',
      },
      api: {
        top: { text: '(=˘▽˘=)♡', category: 'grateful', tags: ['ㄱㅅ', '감사', '고마워', '감동'] },
        next: { text: '(=⁎ᵕᴗᵕ⁎=)🙏', score: 0.8523 },
      },
      ray: {
        query: '신난다',
        rows: [
          { text: '(＾o＾)ﾉ🎇', category: 'playful', tags: ['손 들고 팡', '신난다'] },
          { text: '＼(☆▽☆)／', category: 'happy', tags: ['눈 반짝 만세', '신난다'] },
          { text: '((ヾ(˘ᗜ˘*)🔌⚡', category: 'playful', tags: ['충전 완료', '신난다'] },
        ],
      },
    },
    footerStatus: '서비스 상태 ↗',
    credits: '데이터 출처',
    privacy: '검색어와 개인정보',
    dataUse: '검색어는 Kaori 서버로 전송되며 의미 검색에 Cloudflare Workers AI를 사용합니다. 검색 품질을 확인하기 위해 일반 검색어와 복사한 항목의 ID를 기록할 수 있습니다. 둘러보기 통계에는 검색어를 저장하지 않습니다. 브라우저에서 DNT 또는 GPC를 켜면 이 통계에서 제외됩니다. 개인정보와 비밀번호는 입력하지 마세요.',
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
      { label: 'so hyped', tone: 'yellow' },
      { label: 'tysm', tone: 'mint' },
      { label: 'awkward', tone: 'sky' },
      { label: 'smiling politely while screaming inside', tone: 'coral' },
      { label: 'wanna go home', tone: 'lilac' },
    ],
    resultsLabel: 'Kaomoji results',
    anyTitle: 'Use it wherever you type',
    anySub: 'Use the same search in your terminal or your own bot. No sign-up or API key needed.',
    soon: 'Coming soon',
    installFromSource: 'Install from source on GitHub ↗',
    channels: {
      cli: { name: 'Terminal', line: 'Grab one mid-commit or mid-review without leaving the terminal.', action: 'Copy install command' },
      api: { name: 'HTTP API', line: 'Call one URL from your bot, app, or shortcut.', action: 'Copy curl command' },
      ray: { name: 'Raycast', line: 'Summon it from any app and hit ↵ to paste at the cursor.', action: 'Open Raycast Store' },
    },
    apiQuery: 'tysm',
    rayPaste: 'Paste',
    demo: {
      cli: {
        query: 'so tired',
        flags: '-n 4 -l en',
        rows: [
          { text: '(｡⊿°」∠)', category: 'tired', tags: ['collapsed flat', 'so tired'] },
          { text: '( ´-ω-`)🪫', category: 'tired', tags: ['drained sigh', 'so tired'] },
          { text: '(:3＿ )= (:3_::..::…', category: 'tired', tags: ['melting flop', 'so tired'] },
          { text: '＿(´･ω･｀)＿', category: 'tired', tags: ['lying flat limp', 'so tired'] },
        ],
        oneQuery: 'smiling politely while screaming inside',
        one: '(◡‿◡)💢',
      },
      api: {
        top: { text: '(づ｡•́ᴗ•̀｡)づ♡', category: 'grateful', tags: ['warm hug', 'tysm', 'sending love', 'grateful'] },
        next: { text: '(づ´ᴗ`)づ♡', score: 0.7543 },
      },
      ray: {
        query: 'so hyped',
        rows: [
          { text: 'ヮ━━ヽ(*´Д｀*)ﾉ━━ｨ!!!!', category: 'happy', tags: ['excited shout', 'so hyped'] },
          { text: 'ू༼ ´⌓` ू༽', category: 'playful', tags: ['excited hand wave', 'so hyped'] },
          { text: '(((╰(*°ㅂ°*)╯)))', category: 'happy', tags: ['excited shaking', 'so hyped'] },
        ],
      },
    },
    footerStatus: 'Service status ↗',
    credits: 'Credits',
    privacy: 'Search and privacy',
    dataUse: 'Kaori sends your query to its server and uses Cloudflare Workers AI for semantic search. To assess search quality, Kaori may record regular searches and the IDs of copied items. Browse analytics exclude search terms. DNT and GPC signals disable this analytics logging. Keep personal details and passwords out of your searches.',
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
      { label: 'テンション上がる', tone: 'yellow' },
      { label: 'あざす', tone: 'mint' },
      { label: '気まずい', tone: 'sky' },
      { label: '笑顔だけど内心ブチギレ', tone: 'coral' },
      { label: '帰りたい', tone: 'lilac' },
    ],
    resultsLabel: '顔文字の一覧',
    anyTitle: 'ほかの場所でも使えます',
    anySub: 'ターミナルや自作のボットでも、Webと同じように検索できます。登録もAPIキーも要りません。',
    soon: 'まもなく公開',
    installFromSource: 'GitHubから手動インストール ↗',
    channels: {
      cli: { name: 'ターミナル', line: 'コミットやPRコメントを書きながら、ターミナルからそのまま。', action: 'インストールコマンドをコピー' },
      api: { name: 'HTTP API', line: 'ボットやアプリ、ショートカットからURLをひとつ呼ぶだけ。', action: 'curlコマンドをコピー' },
      ray: { name: 'Raycast', line: 'どのアプリからでも呼び出して、↵ でカーソル位置に貼り付け。', action: 'Raycast Storeを開く' },
    },
    apiQuery: 'あざす',
    rayPaste: '貼り付け',
    demo: {
      cli: {
        query: '帰りたい',
        flags: '-n 4 -l ja',
        rows: [
          { text: '(´・ω・`)', category: 'sad', tags: ['しょぼん', 'がっかり', '帰りたい'] },
          { text: '(╥_╥)…🚪', category: 'greeting', tags: ['泣いて退場', '帰ります'] },
          { text: '🚪💨(｡>﹏<)ゞ', category: 'greeting', tags: ['泣いて退場', '帰る'] },
          { text: '(´・ω・)っ ⌒⌒⌒ 🚪', category: 'greeting', tags: ['そっと退室', '帰ります'] },
        ],
        oneQuery: '笑顔だけど内心ブチギレ',
        one: '(◡‿◡)💢',
      },
      api: {
        top: { text: '(づ｡•́ᴗ•̀｡)づ🙏', category: 'grateful', tags: ['ありがとう', '感謝', 'あざす', '尊い'] },
        next: { text: '(´•ᴗ•;ก) 💦', score: 0.7476 },
      },
      ray: {
        query: 'テンション上がる',
        rows: [
          { text: '(｢`>ω<)｢', category: 'happy', tags: ['テンション上がる', 'わーい'] },
          { text: '(((╰(*°ㅂ°*)╯)))', category: 'happy', tags: ['興奮ぶるぶる', 'テンション上がる'] },
          { text: 'ヮ━━ヽ(*´Д｀*)ﾉ━━ｨ!!!!', category: 'happy', tags: ['興奮して叫ぶ', 'テンション上がる'] },
        ],
      },
    },
    footerStatus: 'サービス状況 ↗',
    credits: 'データ出典',
    privacy: '検索とプライバシー',
    dataUse: '検索語はKaoriのサーバーに送信され、意味検索にはCloudflare Workers AIを使用します。検索品質の確認のため、通常の検索語やコピーした項目のIDを記録する場合があります。「見て回る」の統計には検索語を保存しません。ブラウザからDNTまたはGPCの信号が送られると、この統計には記録されません。個人情報やパスワードは入力しないでください。',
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
      { label: '好耶', tone: 'yellow' },
      { label: '感恩', tone: 'mint' },
      { label: '尴尬', tone: 'sky' },
      { label: '表面微笑内心崩溃', tone: 'coral' },
      { label: '想下班', tone: 'lilac' },
    ],
    resultsLabel: '颜文字列表',
    anyTitle: '在别处也能用',
    anySub: '在终端或自建机器人里也能像在网页上一样搜索。无需注册，也不用 API 密钥。',
    soon: '即将上线',
    installFromSource: '从 GitHub 手动安装 ↗',
    channels: {
      cli: { name: '终端', line: '写提交信息或 PR 评论时，直接在终端里取用。', action: '复制安装命令' },
      api: { name: 'HTTP API', line: '机器人、应用或快捷指令里调用一个网址就行。', action: '复制 curl 命令' },
      ray: { name: 'Raycast', line: '在任何应用里呼出，按 ↵ 就贴到光标处。', action: '打开 Raycast Store' },
    },
    apiQuery: '感恩',
    rayPaste: '粘贴',
    demo: {
      cli: {
        query: '想下班',
        flags: '-n 4 -l zh-hans',
        rows: [
          { text: 'ᕕ( ᐛ )ᕗ', category: 'happy', tags: ['下班', '下班啦', '准时下班'] },
          { text: '（ ˊ࿁ˋ ）…', category: 'tired', tags: ['累瘫了', '没力气', '不想说话'] },
          { text: '(´ー`)…', category: 'blank', tags: ['看开了', '算了', '随便吧'] },
          { text: '_(._.)_💦', category: 'tired', tags: ['累瘫了', '加班', '精疲力尽'] },
        ],
        oneQuery: '表面微笑内心崩溃',
        one: '( ˆᴗˆ )💢',
      },
      api: {
        top: { text: '( ｡•́ᴗ•̀｡ )♡', category: 'grateful', tags: ['感动', '谢谢你', '比心', '暖心'] },
        next: { text: '( ⁎ᵕᴗᵕ⁎ )🙏', score: 0.7874 },
      },
      ray: {
        query: '好耶',
        rows: [
          { text: 'ヾ(＾∇＾)ﾉ🧁🧁', category: 'celebration', tags: ['纸杯蛋糕', '好耶'] },
          { text: '\\( ˙▿˙ )/🎈', category: 'celebration', tags: ['拿气球欢呼', '好耶'] },
          { text: 'ヽ(´▽`)/', category: 'happy', tags: ['好耶', '解放了', '准时下班', '终于结束了'] },
        ],
      },
    },
    footerStatus: '服务状态 ↗',
    credits: '数据来源',
    privacy: '搜索与隐私',
    dataUse: '搜索词会发送到 Kaori 服务器，语义搜索使用 Cloudflare Workers AI。为了评估搜索质量，Kaori 可能会记录普通搜索词和已复制的条目 ID。“逛一逛”的统计不保存搜索词。浏览器发送 DNT 或 GPC 信号时，这些数据不会计入统计。请勿输入个人信息或密码。',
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
      { label: '好耶', tone: 'yellow' },
      { label: '謝啦', tone: 'mint' },
      { label: '尷尬', tone: 'sky' },
      { label: '表面微笑內心崩潰', tone: 'coral' },
      { label: '想下班', tone: 'lilac' },
    ],
    resultsLabel: '顏文字列表',
    anyTitle: '在其他地方也能用',
    anySub: '在終端機或自製的機器人裡也能像在網頁上一樣搜尋。不用註冊，也不需要 API 金鑰。',
    soon: '即將推出',
    installFromSource: '從 GitHub 手動安裝 ↗',
    channels: {
      cli: { name: '終端機', line: '寫 commit 訊息或 PR 留言時，直接在終端機裡拿來用。', action: '複製安裝指令' },
      api: { name: 'HTTP API', line: '機器人、App 或捷徑裡呼叫一個網址就好。', action: '複製 curl 指令' },
      ray: { name: 'Raycast', line: '在任何 App 裡叫出來，按 ↵ 就貼到游標位置。', action: '開啟 Raycast Store' },
    },
    apiQuery: '謝啦',
    rayPaste: '貼上',
    demo: {
      cli: {
        query: '想下班',
        flags: '-n 4 -l zh-hant',
        rows: [
          { text: 'ᕕ( ᐛ )ᕗ', category: 'happy', tags: ['下班', '下班啦', '準時下班'] },
          { text: '（ ˊ࿁ˋ ）…', category: 'tired', tags: ['累癱了', '沒力氣', '不想說話'] },
          { text: '(´ー`)…', category: 'blank', tags: ['看開了', '算了', '隨便吧'] },
          { text: '_(._.)_💦', category: 'tired', tags: ['累癱了', '加班', '精疲力盡'] },
        ],
        oneQuery: '表面微笑內心崩潰',
        one: '( ◡‿◡ )#',
      },
      api: {
        top: { text: '✧(˘ω˘)✧♡', category: 'grateful', tags: ['感謝', '謝啦', '被溫暖到', '幸福'] },
        next: { text: '(づ´ᴗ`)づ♡', score: 0.7471 },
      },
      ray: {
        query: '好耶',
        rows: [
          { text: 'ヾ(＾∇＾)ﾉ🧁🧁', category: 'celebration', tags: ['紙杯蛋糕', '好耶', '杯子蛋糕'] },
          { text: '\\( ˙▿˙ )/🎈', category: 'celebration', tags: ['拿氣球歡呼', '好耶'] },
          { text: 'ヽ(´▽`)/', category: 'happy', tags: ['好耶', '解放了', '準時下班', '終於結束了'] },
        ],
      },
    },
    footerStatus: '服務狀態 ↗',
    credits: '資料來源',
    privacy: '搜尋與隱私',
    dataUse: '搜尋詞會傳送到 Kaori 伺服器，語意搜尋使用 Cloudflare Workers AI。為了評估搜尋品質，Kaori 可能會記錄一般搜尋詞和已複製的項目 ID。「逛一逛」的統計不會儲存搜尋詞。瀏覽器傳送 DNT 或 GPC 訊號時，這些資料不會納入統計。請勿輸入個人資料或密碼。',
  },
};

export const SEARCH: Record<Locale, SearchCopy> = {
  ko: {
    auto: '자동', resultLang: '결과 언어', newMeme: '새 밈', showCaptions: '설명 보기',
    showMore: (n) => `${n}개 더 보기`,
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
    categories: CATEGORY_LABELS['ko'],
    footerData: (count, version) => `카모지 ${count}개 · 데이터 ${version}`,
  },
  en: {
    auto: 'Auto', resultLang: 'Result language', newMeme: 'New meme', showCaptions: 'Show details',
    showMore: (n) => `Show ${n} more`,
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
    categories: CATEGORY_LABELS['en'],
    footerData: (count, version) => `${count} kaomoji · data ${version}`,
  },
  ja: {
    auto: '自動', resultLang: '検索結果の言語', newMeme: '新着ミーム', showCaptions: '説明を表示',
    showMore: (n) => `あと${n}件を表示`,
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
    categories: CATEGORY_LABELS['ja'],
    footerData: (count, version) => `顔文字 ${count}件 · データ ${version}`,
  },
  'zh-hans': {
    auto: '自动', resultLang: '结果语言', newMeme: '新梗', showCaptions: '显示说明',
    showMore: (n) => `再显示 ${n} 个`,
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
    categories: CATEGORY_LABELS['zh-hans'],
    footerData: (count, version) => `颜文字 ${count} 个 · 数据 ${version}`,
  },
  'zh-hant': {
    auto: '自動', resultLang: '結果語言', newMeme: '新梗', showCaptions: '顯示說明',
    showMore: (n) => `再顯示 ${n} 個`,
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
    categories: CATEGORY_LABELS['zh-hant'],
    footerData: (count, version) => `顏文字 ${count} 個 · 資料 ${version}`,
  },
};

interface BrowseCopy {
  /** Button above the results. */
  open: string;
  title: string;
  guide: string;
  category: string;
  topic: string;
  style: string;
  all: string;
  close: string;
  reset: string;
  shuffle: string;
  /** Replaces the counter when nothing matches. */
  undo: string;
  clear: string;
  loading: string;
  apply: (n: string) => string;
  applyAll: (n: string) => string;
  within: string;
  remove: (label: string) => string;
  count: (n: string) => string;
  ranked: (query: string, n: string) => string;
  pages: string;
  prev: string;
  next: string;
  empty: string;
  hint: string;
  restarted: string;
}

export const BROWSE: Record<Locale, BrowseCopy> = {
  ko: {
    open: '둘러보기', title: '어떤 카모지를 만나 볼까요?', guide: '마음 가는 얼굴을 골라 보세요. 섞어도 좋아요.',
    category: '기분', topic: '주제', style: '스타일', all: '전체', close: '닫기',
    reset: '다시 고르기', shuffle: '아무거나', undo: '마지막 선택 빼기', clear: '모두 해제', loading: '카모지를 부르는 중…',
    apply: n => `${n}개 구경하기`, applyAll: n => `전체 ${n}개 구경하기`,
    within: '선택한 조건 안에서 검색', remove: label => `${label} 해제`, count: n => `카모지 ${n}개`,
    ranked: (q, n) => `${n}개 중 ‘${q}’에 가까운 순`,
    pages: '페이지 이동', prev: '이전', next: '다음',
    empty: '조건에 맞는 카모지가 없어요', hint: '조건을 하나 빼거나 처음부터 다시 골라 보세요.',
    restarted: '목록이 바뀌어 첫 페이지로 돌아왔어요',
  },
  en: {
    open: 'Browse', title: 'Which faces will you meet?', guide: 'Pick any face you like, or mix and match.',
    category: 'Mood', topic: 'Topic', style: 'Style', all: 'All', close: 'Close',
    reset: 'Reset', shuffle: 'Surprise me', undo: 'Undo last pick', clear: 'Clear all', loading: 'Calling the kaomoji…',
    apply: n => `Meet ${n} kaomoji`, applyAll: n => `Meet all ${n}`,
    within: 'Search these kaomoji', remove: label => `Remove ${label}`, count: n => `${n} kaomoji`,
    ranked: (q, n) => `${n} kaomoji sorted by relevance to “${q}”`,
    pages: 'Browse pages', prev: 'Previous', next: 'Next',
    empty: 'No kaomoji match these filters', hint: 'Remove a filter or start over.',
    restarted: 'The list changed, so you’re back on the first page',
  },
  ja: {
    open: '見て回る', title: 'どんな顔文字に会いたい？', guide: '気になる顔をどうぞ。組み合わせも自由です。',
    category: '気分', topic: 'テーマ', style: 'スタイル', all: 'すべて', close: '閉じる',
    reset: '選び直す', shuffle: 'おまかせ', undo: '最後の選択を外す', clear: 'すべて解除', loading: '顔文字を呼んでいます…',
    apply: n => `${n}件を見にいく`, applyAll: n => `全${n}件を見にいく`,
    within: 'この条件で検索', remove: label => `「${label}」を解除`, count: n => `顔文字 ${n}件`,
    ranked: (q, n) => `${n}件を「${q}」に近い順に表示`,
    pages: 'ページ移動', prev: '前へ', next: '次へ',
    empty: '条件に合う顔文字がありません', hint: '条件をひとつ外すか、最初から選び直してください。',
    restarted: '一覧が変わったため、最初のページに戻りました',
  },
  'zh-hans': {
    open: '逛一逛', title: '想遇见哪种颜文字？', guide: '喜欢哪张脸就点哪张，也可以混搭。',
    category: '心情', topic: '主题', style: '风格', all: '全部', close: '关闭',
    reset: '重新选', shuffle: '随机看看', undo: '取消上一个选择', clear: '全部清除', loading: '正在召集颜文字…',
    apply: n => `去看看这 ${n} 个`, applyAll: n => `全部 ${n} 个都看看`,
    within: '在筛选结果中搜索', remove: label => `移除“${label}”`, count: n => `${n} 个颜文字`,
    ranked: (q, n) => `${n} 个颜文字按与“${q}”的相关性排序`,
    pages: '翻页', prev: '上一页', next: '下一页',
    empty: '没有符合条件的颜文字', hint: '移除一个条件或重新选择。',
    restarted: '列表已更新，已返回第一页',
  },
  'zh-hant': {
    open: '逛一逛', title: '想遇見哪種顏文字？', guide: '喜歡哪張臉就點哪張，也可以混搭。',
    category: '心情', topic: '主題', style: '風格', all: '全部', close: '關閉',
    reset: '重新選', shuffle: '隨機看看', undo: '取消上一個選擇', clear: '全部清除', loading: '正在召集顏文字…',
    apply: n => `去看看這 ${n} 個`, applyAll: n => `全部 ${n} 個都看看`,
    within: '在篩選結果中搜尋', remove: label => `移除「${label}」`, count: n => `${n} 個顏文字`,
    ranked: (q, n) => `${n} 個顏文字依「${q}」的相關程度排序`,
    pages: '翻頁', prev: '上一頁', next: '下一頁',
    empty: '沒有符合條件的顏文字', hint: '移除一個條件或重新選擇。',
    restarted: '清單已更新，已回到第一頁',
  },
};
