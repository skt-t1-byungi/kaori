export const TAXONOMY_VERSION = '1' as const;
export const BROWSE_PAGE_SIZE = 12 as const;

export const CATEGORY_LABELS = {
  'ko': {
    happy: '기쁨', playful: '장난', grateful: '감사', begging: '부탁', love: '사랑', shy: '머쓱', blank: '멍', surprised: '놀람',
    work: '일', resolute: '다짐', ironic: '반어', angry: '화남', frustrated: '답답', tired: '피곤', sad: '슬픔', conflicted: '고민',
    celebration: '축하', encouragement: '응원', comfort: '위로', greeting: '인사', apology: '사과', fear: '공포', proud: '뿌듯', embarrassed: '당황',
  },
  'en': {
    happy: 'happy', playful: 'playful', grateful: 'thanks', begging: 'please', love: 'love', shy: 'shy', blank: 'blank', surprised: 'surprised',
    work: 'work', resolute: 'determined', ironic: 'ironic', angry: 'angry', frustrated: 'frustrated', tired: 'tired', sad: 'sad', conflicted: 'torn',
    celebration: 'congrats', encouragement: 'encouragement', comfort: 'comfort', greeting: 'greeting', apology: 'sorry', fear: 'scared', proud: 'proud', embarrassed: 'flustered',
  },
  'ja': {
    happy: 'うれしい', playful: 'おふざけ', grateful: '感謝', begging: 'お願い', love: '好き', shy: '照れ', blank: '無', surprised: '驚き',
    work: '仕事', resolute: '決意', ironic: '皮肉', angry: '怒り', frustrated: 'もやもや', tired: '疲れ', sad: '悲しい', conflicted: '葛藤',
    celebration: 'お祝い', encouragement: '応援', comfort: '慰め', greeting: 'あいさつ', apology: 'お詫び', fear: '恐怖', proud: '得意げ', embarrassed: 'あたふた',
  },
  'zh-hans': {
    happy: '开心', playful: '调皮', grateful: '感谢', begging: '拜托', love: '喜欢', shy: '害羞', blank: '放空', surprised: '惊讶',
    work: '上班', resolute: '决心', ironic: '反讽', angry: '生气', frustrated: '郁闷', tired: '疲惫', sad: '难过', conflicted: '纠结',
    celebration: '祝贺', encouragement: '加油', comfort: '安慰', greeting: '问候', apology: '道歉', fear: '害怕', proud: '自豪', embarrassed: '慌张',
  },
  'zh-hant': {
    happy: '開心', playful: '調皮', grateful: '感謝', begging: '拜託', love: '喜歡', shy: '害羞', blank: '放空', surprised: '驚訝',
    work: '上班', resolute: '決心', ironic: '反諷', angry: '生氣', frustrated: '鬱悶', tired: '疲憊', sad: '難過', conflicted: '糾結',
    celebration: '祝賀', encouragement: '加油', comfort: '安慰', greeting: '問候', apology: '道歉', fear: '害怕', proud: '自豪', embarrassed: '慌張',
  },
} satisfies Record<string, Record<string, string>>;

export type DisplayLocale = keyof typeof CATEGORY_LABELS;
export type BrowseCategory = keyof typeof CATEGORY_LABELS.ko;

export const TOPIC_LABELS = {
  ko: {
    animal: '동물', food: '음식', sleep: '수면', daily: '일상', study: '공부', game: '게임',
    sport: '운동', music: '음악·춤', weather: '계절·날씨', holiday: '기념일', interaction: '상호작용', meme: '밈',
  },
  en: {
    animal: 'animals', food: 'food', sleep: 'sleep', daily: 'daily life', study: 'study', game: 'games',
    sport: 'sports', music: 'music & dance', weather: 'seasons & weather', holiday: 'holidays', interaction: 'interactions', meme: 'memes',
  },
  ja: {
    animal: '動物', food: '食べ物', sleep: '睡眠', daily: '日常', study: '勉強', game: 'ゲーム',
    sport: '運動', music: '音楽・ダンス', weather: '季節・天気', holiday: '記念日', interaction: 'やりとり', meme: 'ミーム',
  },
  'zh-hans': {
    animal: '动物', food: '美食', sleep: '睡眠', daily: '日常', study: '学习', game: '游戏',
    sport: '运动', music: '音乐与舞蹈', weather: '季节与天气', holiday: '节日与纪念日', interaction: '互动', meme: '网络梗',
  },
  'zh-hant': {
    animal: '動物', food: '美食', sleep: '睡眠', daily: '日常', study: '學習', game: '遊戲',
    sport: '運動', music: '音樂與舞蹈', weather: '季節與天氣', holiday: '節日與紀念日', interaction: '互動', meme: '迷因',
  },
} satisfies Record<DisplayLocale, Record<string, string>>;
export type BrowseTopic = keyof typeof TOPIC_LABELS.ko;

export const STYLE_LABELS = {
  ko: { plain: '순수 문자', emoji: '이모지 포함', short: '짧음', multi: '여러 얼굴', decorated: '화려한 장식' },
  en: { plain: 'text only', emoji: 'with emoji', short: 'short', multi: 'multiple faces', decorated: 'decorated' },
  ja: { plain: '文字のみ', emoji: '絵文字入り', short: '短め', multi: '複数の顔', decorated: '飾り付き' },
  'zh-hans': { plain: '纯文字', emoji: '含表情符号', short: '简短', multi: '多张脸', decorated: '华丽装饰' },
  'zh-hant': { plain: '純文字', emoji: '含表情符號', short: '簡短', multi: '多張臉', decorated: '華麗裝飾' },
} satisfies Record<DisplayLocale, Record<string, string>>;
export type BrowseStyle = keyof typeof STYLE_LABELS.ko;

export const CATEGORY_DESCRIPTIONS = {
  ko: {
    happy: '신나거나 즐거워서 웃어요', playful: '장난을 치거나 살짝 놀려요', grateful: '도움에 고마움을 전해요',
    begging: '간절히 부탁해요', love: '좋아하는 마음을 표현해요', shy: '쑥스럽거나 멋쩍게 웃어요',
    blank: '넋을 놓고 멍하니 있어요', surprised: '뜻밖의 일에 깜짝 놀라요', work: '일에 몰두하는 모습을 보여 줘요',
    resolute: '해내겠다고 마음먹어요', ironic: '속마음과 반대로 말하며 비꼬아요', angry: '화가 나서 씩씩거려요',
    frustrated: '뜻대로 안 돼 답답해요', tired: '기운이 없거나 지쳐 있어요', sad: '울적하거나 눈물이 나요',
    conflicted: '어떻게 할지 고민해요', celebration: '상대의 좋은 소식을 함께 기뻐해요', encouragement: '상대에게 힘내라고 응원해요',
    comfort: '힘든 상대를 다독여요', greeting: '만나거나 헤어질 때 인사해요', apology: '잘못을 인정하고 미안함을 전해요',
    fear: '무서워서 떨거나 움츠려요', proud: '해낸 일에 뿌듯해해요', embarrassed: '뜻밖의 상황에 어쩔 줄 몰라 해요',
  },
  en: {
    happy: 'A smile of joy or excitement', playful: 'Joking around or teasing someone', grateful: 'Thanking someone for their help',
    begging: 'Asking for a favor', love: 'Showing affection', shy: 'A bashful or sheepish smile',
    blank: 'Staring into space', surprised: 'Reacting to a sudden surprise', work: 'Busy getting a task done',
    resolute: 'Making up your mind to do it', ironic: 'Saying one thing and meaning the opposite', angry: 'Fuming with anger',
    frustrated: 'Feeling stuck when things go wrong', tired: 'Running out of energy', sad: 'Feeling down or close to tears',
    conflicted: 'Trying to decide what to do', celebration: 'Celebrating someone’s good news', encouragement: 'Cheering someone on',
    comfort: 'Consoling someone who’s struggling', greeting: 'Saying hello or goodbye', apology: 'Owning a mistake and saying sorry',
    fear: 'Shaking or shrinking back in fear', proud: 'Taking pride in an achievement', embarrassed: 'Caught off guard and scrambling to react',
  },
  ja: {
    happy: '楽しくて思わずにっこり', playful: '冗談を言ったり、からかったり', grateful: '助けてくれた人にありがとう',
    begging: 'どうしてもとお願いする', love: '大好きな気持ちを伝える', shy: '照れたり、はにかんだり',
    blank: 'ぼんやりと宙を見つめる', surprised: '思いがけないことにびっくり', work: '作業に打ち込む',
    resolute: 'やり遂げると心に決める', ironic: '本音と逆のことを言って皮肉る', angry: '腹を立ててぷんぷん',
    frustrated: '思い通りにいかずもどかしい', tired: '力が抜けてぐったり', sad: '落ち込んだり、涙ぐんだり',
    conflicted: 'どうしようか迷っている', celebration: '相手のうれしい知らせを一緒に喜ぶ', encouragement: 'がんばる人にエールを送る',
    comfort: 'つらい思いをしている人をいたわる', greeting: '出会いや別れのあいさつ', apology: '間違いを認めて謝る',
    fear: '怖くて震えたり、身をすくめたり', proud: 'やり遂げて誇らしげ', embarrassed: '不意を突かれて慌てる',
  },
  'zh-hans': {
    happy: '开心或兴奋得笑起来', playful: '开个玩笑，逗逗对方', grateful: '感谢对方的帮助',
    begging: '恳切地请人帮忙', love: '表达喜欢和爱意', shy: '不好意思地笑了笑',
    blank: '两眼放空，愣愣地发呆', surprised: '突然遇到意外的事，吓了一跳', work: '专心忙着手头的工作',
    resolute: '下定决心要做到', ironic: '故意说反话来调侃', angry: '气得直冒火',
    frustrated: '事情不顺心，憋得难受', tired: '累得没力气了', sad: '心情低落，想掉眼泪',
    conflicted: '拿不定主意', celebration: '和对方一起庆祝好消息', encouragement: '给对方打气',
    comfort: '安慰正在难过的人', greeting: '见面问好或挥手道别', apology: '承认错误，说声对不起',
    fear: '害怕得发抖或缩成一团', proud: '为自己的成果感到自豪', embarrassed: '突发状况让人手忙脚乱',
  },
  'zh-hant': {
    happy: '開心或興奮得笑了出來', playful: '開個玩笑，逗逗對方', grateful: '謝謝對方的幫忙',
    begging: '誠懇地拜託對方幫忙', love: '表達喜歡和愛意', shy: '害羞或不好意思地笑了笑',
    blank: '眼神放空，愣愣地發呆', surprised: '沒想到會這樣，嚇了一跳', work: '專心忙著手邊的工作',
    resolute: '下定決心要做到', ironic: '故意說反話來挖苦人', angry: '氣得直冒火',
    frustrated: '事情不順心，心裡很悶', tired: '累得沒力氣了', sad: '心情低落，想掉眼淚',
    conflicted: '猶豫著該怎麼做', celebration: '和對方一起慶祝好消息', encouragement: '幫對方加油打氣',
    comfort: '安慰正在難過的人', greeting: '見面問好或揮手道別', apology: '承認錯誤，說聲對不起',
    fear: '害怕得發抖或縮成一團', proud: '為自己的成果感到驕傲', embarrassed: '突發狀況讓人手忙腳亂',
  },
} satisfies Record<DisplayLocale, Record<BrowseCategory, string>>;

export const TOPIC_DESCRIPTIONS = {
  ko: {
    animal: '고양이와 곰처럼 동물 모습이 보여요', food: '먹고 마시거나 요리해요', sleep: '졸거나 잠을 자요',
    daily: '출퇴근, 쇼핑, 집안일 같은 생활 장면이에요', study: '책을 읽거나 공부해요', game: '게임을 하거나 게임 장면을 흉내 내요',
    sport: '운동하거나 경기를 해요', music: '노래하고 연주하거나 춤춰요', weather: '계절이나 날씨를 표현해요',
    holiday: '생일이나 명절 같은 특별한 날이에요', interaction: '포옹이나 하이파이브를 주고받아요', meme: '이름이나 유래가 알려진 인터넷 밈이에요',
  },
  en: {
    animal: 'Cats, bears and other animals', food: 'Eating, drinking or cooking', sleep: 'Dozing off or sleeping',
    daily: 'Everyday scenes like commuting, shopping and chores', study: 'Reading or studying', game: 'Playing a game or acting out a game scene',
    sport: 'Exercising or competing in sports', music: 'Singing, playing music or dancing', weather: 'The seasons and the weather',
    holiday: 'Birthdays, holidays and special occasions', interaction: 'Sharing a hug, a high five or another gesture', meme: 'Internet memes with a known name or origin',
  },
  ja: {
    animal: '猫やクマなどの動物', food: '食べたり、飲んだり、料理したり', sleep: 'うとうとしたり、眠ったり',
    daily: '通勤や買い物、家事などの日常風景', study: '読書や勉強', game: 'ゲームで遊んだり、場面を再現したり',
    sport: '運動やスポーツの試合', music: '歌や楽器の演奏、ダンス', weather: '季節や天気の様子',
    holiday: '誕生日や年中行事などの特別な日', interaction: 'ハグやハイタッチなどのやりとり', meme: '名前や由来が知られているネットミーム',
  },
  'zh-hans': {
    animal: '猫、熊等动物的模样', food: '吃东西、喝饮料或做饭', sleep: '打瞌睡或睡觉',
    daily: '通勤、购物、做家务等生活场景', study: '读书或学习', game: '玩游戏或模仿游戏场景',
    sport: '锻炼身体或参加体育比赛', music: '唱歌、演奏乐器或跳舞', weather: '表现季节或天气',
    holiday: '生日、节日等特别的日子', interaction: '拥抱、击掌等互动', meme: '有明确名称或出处的网络梗',
  },
  'zh-hant': {
    animal: '貓、熊等動物的模樣', food: '吃東西、喝飲料或做菜', sleep: '打瞌睡或睡覺',
    daily: '通勤、購物、做家事等生活場景', study: '閱讀或學習', game: '玩遊戲或模仿遊戲場景',
    sport: '運動健身或參加體育比賽', music: '唱歌、演奏樂器或跳舞', weather: '呈現季節或天氣',
    holiday: '生日、節日等特別的日子', interaction: '擁抱、擊掌等互動', meme: '有明確名稱或出處的網路迷因',
  },
} satisfies Record<DisplayLocale, Record<BrowseTopic, string>>;

export const STYLE_DESCRIPTIONS = {
  ko: {
    plain: '그림 이모지 없이 문자로만 만들었어요', emoji: '그림 이모지가 들어 있어요', short: '고정폭 글꼴 기준으로 12칸 이내예요',
    multi: '구분되는 얼굴이 두 개 이상이에요', decorated: '반복 장식이나 테두리가 돋보여요',
  },
  en: {
    plain: 'Characters without pictographic emoji', emoji: 'Includes pictographic emoji', short: 'Up to 12 columns in a monospace font',
    multi: 'Two or more distinct faces', decorated: 'Prominent borders or repeated ornaments',
  },
  ja: {
    plain: '絵文字を使わず文字だけで表現', emoji: '絵文字を含む顔文字', short: '等幅フォントで半角12文字分以内',
    multi: '見分けられる顔が二つ以上', decorated: '繰り返し模様や縁飾りが目立つ顔文字',
  },
  'zh-hans': {
    plain: '仅含文字和符号，不带图形表情', emoji: '含有图形表情', short: '等宽字体下不超过12个半角字符的宽度',
    multi: '有两张或更多可辨认的脸', decorated: '有醒目的边框或重复装饰',
  },
  'zh-hant': {
    plain: '只有文字和符號，不含圖像表情', emoji: '含有圖像表情', short: '等寬字型下不超過12個半形字元的寬度',
    multi: '有兩張以上可辨識的臉', decorated: '有醒目的邊框或重複裝飾',
  },
} satisfies Record<DisplayLocale, Record<BrowseStyle, string>>;
