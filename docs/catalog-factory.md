# 카탈로그 · 팩토리

시맨틱 검색 품질은 코드의 규칙이 아니라 **카탈로그 순도와 개별 캡션의 해상도**가 가른다.

## 1. 규모 · 기준 · 단일 원본

- **단일 원본:** `data/factory/seed_500.json` (`500`건 정예 → 성숙 상한 `1,500`건 롤링 캡). 일회성 템플릿 생성기(`build-seed500.mjs`)는 제거했다.
- **구성:** `wave0a_keep` 69 · `wild` 234 · `part_combo` 153 · `zeroshot` 44 (`25.8%` 소량 이모지).
- **캡션 규칙 (`validate-bundle.ts` 강제):** 500건 **전 항목 100% 고유** `<KO>. <EN>.` 이중언어 설명(`76–137자`). 글리프의 눈·입·프레임·소품(`💢` `凸` `🙏` `🚨` `💻` `☕` `✨` 등)과 강도 차이를 구체적으로 서술한다.
- **은어·신조어는 데이터로:** `ㅈㅅ`, `ㄱㅅ`, `월루`, `갓생`, `tysm`, `smh`, `fr fr`, `lgtm`, `あざす`, `ぴえん`, `草`, `おつ` 같은 구어 약어는 런타임 코드 사전이 아니라 해당 카모지의 `tags`에 자연스럽게 넣는다.
- **물리 위생 · 취향 기준 (Wave 0A 확정):** `14px / 220px` 1줄 렌더, `U+0348`(`͈`) · `\p{Mn}{3,}` · 제어문자 · PUA 차단, 강아지(`૮...ა`) · 토끼(`₍ᐢ...ᐢ₎`) 제외, VLM 심판 생략(`$0`).

## 2. 번들 빌드 · 회귀 평가 CLI

```bash
# 기본 프리셋(@cf/google/embeddinggemma-2, 768d int8) 빌드
pnpm factory:bundle -- --bundle-version=YYYY.MM.DD

# 다른 모델·차원으로 코드 수정 없이 전환
pnpm factory:bundle -- --model=bge-m3 --bundle-version=YYYY.MM.DD
pnpm factory:bundle -- --model=embeddinggemma-2 --dims=512

# 3언어 168쿼리(KO 120 + EN 24 + JA 24) 순수 벡터(boost=0) 평가 및 manifest 기록
pnpm factory:eval -- --stamp
pnpm validate:bundle
```

## 3. 로컬 4화면 키보드 워크벤치 (`pnpm review`, Wave 1B)

- **동시 미리보기 4화면:** ① Slack Light(`15px`) ② Slack Dark ③ 좁은 모바일 말풍선(`14px / 220px`) ④ 고정폭 Terminal(`14px`)
- **자동 진단 바:** 표시 폭(셀·px) · 줄 수 · 위생 필터 · 최인접 코사인 유사도(중복 경고)
- **이진 판정 단축키:** `K` 채택 · `1`~`5` 탈락 사유 · `E` 수정 채택 · `Z` 되돌리기 · `Space` 복사

## 4. 월간 `$0` 취향 플라이휠

- 검수 로그: `data/factory/taste_memory.jsonl` (`Wave 0A` 160건 초기화 완료).
- 입력 소스: ① 자사 `zero_hit`/`low_score` 텔레메트리(`count >= 3`) ② Raycast 1키 인박스(`inbox.jsonl`) ③ 월 ~20회 그라운딩 검색(Tavily Free / Exa).
- 운영 상한: 안정기 월 **50건**(기존 항목 태그·캡션 보강 30 + 신규 후보 20).
