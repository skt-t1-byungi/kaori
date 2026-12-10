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

# 3언어 168쿼리(KO 120 + EN 24 + JA 24) 평가 및 manifest 기록 (--boost=0으로 순수 코사인 비교 가능)
pnpm factory:eval -- --stamp
pnpm validate:bundle
```

## 3. 로컬 4화면 키보드 워크벤치 (`pnpm review`)

- **실행:** `pnpm review` (`127.0.0.1:4174`, `--candidates=<path>` · `--port=<n>` · `--open` 지원). 인박스가 비어 있어도 읽기 전용 **Seed 500 미리보기** 탭에서 즉시 확인 가능하다.
- **동시 미리보기 4화면:** ① Slack Light(`15px`) ② Slack Dark ③ 좁은 모바일 말풍선(`14px / 220px`, 실측 px 표시) ④ 고정폭 Terminal(`14px`)
- **자동 진단 바:** 표시 폭(셀·실측 px) · 줄 수 · 위생 필터 · 중복 여부 · 최인접 유사 항목(Seed 항목은 `int8` `cosine`, 미임베딩 후보는 `lexical`)
- **이진 판정 단축키 (IME 가드):** `K` 채택 · `1`~`5` 탈락 사유 · `E` 수정 채택 · `Z` 세션 되돌리기 · `Space` 복사. 판정은 `taste_memory.jsonl`에 먼저 기록한 뒤 큐 파일(`inbox.jsonl`)의 외부 추가 항목을 보존하며 원자적으로 갱신한다(`seed_500.json`은 직접 건드리지 않는다).

## 4. 월간 `$0` 취향 플라이휠

- 검수 로그: `data/factory/taste_memory.jsonl` (`Wave 0A` 160건 초기화 완료).
- 입력 소스: ① 자사 `zero_hit`/`low_score` 텔레메트리(`count >= 3`) ② Raycast 1키 인박스(`inbox.jsonl`) ③ 월 ~20회 그라운딩 검색(Tavily Free / Exa).
- 운영 상한: 안정기 월 **50건**(기존 항목 태그·캡션 보강 30 + 신규 후보 20).
