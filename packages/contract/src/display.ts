export const CATEGORY_LABELS = {
  'ko': {
    happy: '기쁨', playful: '장난', grateful: '감사', begging: '부탁', love: '사랑', shy: '머쓱', blank: '멍', surprised: '놀람',
    work: '일', resolute: '다짐', ironic: '반어', angry: '화남', frustrated: '답답', tired: '피곤', sad: '슬픔', conflicted: '고민',
  },
  'en': {
    happy: 'happy', playful: 'playful', grateful: 'thanks', begging: 'please', love: 'love', shy: 'shy', blank: 'blank', surprised: 'surprised',
    work: 'work', resolute: 'determined', ironic: 'ironic', angry: 'angry', frustrated: 'frustrated', tired: 'tired', sad: 'sad', conflicted: 'torn',
  },
  'ja': {
    happy: 'うれしい', playful: 'おふざけ', grateful: '感謝', begging: 'お願い', love: '好き', shy: '照れ', blank: '無', surprised: '驚き',
    work: '仕事', resolute: '決意', ironic: '皮肉', angry: '怒り', frustrated: 'もやもや', tired: '疲れ', sad: '悲しい', conflicted: '葛藤',
  },
  'zh-hans': {
    happy: '开心', playful: '调皮', grateful: '感谢', begging: '拜托', love: '喜欢', shy: '害羞', blank: '放空', surprised: '惊讶',
    work: '上班', resolute: '决心', ironic: '反讽', angry: '生气', frustrated: '郁闷', tired: '疲惫', sad: '难过', conflicted: '纠结',
  },
  'zh-hant': {
    happy: '開心', playful: '調皮', grateful: '感謝', begging: '拜託', love: '喜歡', shy: '害羞', blank: '放空', surprised: '驚訝',
    work: '上班', resolute: '決心', ironic: '反諷', angry: '生氣', frustrated: '鬱悶', tired: '疲憊', sad: '難過', conflicted: '糾結',
  },
} satisfies Record<string, Record<string, string>>;

export type DisplayLocale = keyof typeof CATEGORY_LABELS;
