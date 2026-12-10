<div align="center">

# kaori

**``(=´ω`*=)♥``**

말의 기분으로 꺼내는 다국어 카모지 검색기  
`顔(얼굴)` + `ri(검색)` + `香り(분위기)`

**[라이브 웹 열어보기 → kaori.spanby.workers.dev](https://kaori.spanby.workers.dev)**

`한국어` · `English` · `日本語` · **Web · CLI · HTTP API · Raycast** · 런타임 `$0`

</div>

---

키워드가 정확히 떠오르지 않아도 괜찮다. 기분, 반어, 초성, 슬랭을 그대로 적으면 어울리는 카모지를 찾아준다.

```bash
$ kaori "겉으론 웃는데 속으론 빡침" -1 | pbcopy
（ˆᴗˆ）#

$ kaori "smiling politely while screaming inside" -1
(◡‿◡)💢

$ kaori "笑顔だけど内心ブチギレ" -1
( ◡‿◡ )#

$ kaori "ㅇㅇ" -1
(o^-^)b
```

## 어디서나 쓰기

| 표면 | 상태 | 설명 |
| :--- | :---: | :--- |
| **Web** | 라이브 | [kaori.spanby.workers.dev](https://kaori.spanby.workers.dev) — `한 / EN / 日` 전환, 바이브 칩, 한글 IME 안전 디바운스, 1클릭 복사 |
| **HTTP API** | 라이브 | API 키 없는 공개 JSON 검색 (`GET /v1/search`) |
| **CLI** | 로컬 사용 | `kaori` *(별칭 `kao`)* — 파이프 시 ANSI 없는 순수 텍스트 출력, 무의존 Node 22 |
| **Raycast** | 로컬 불러오기 | `250ms` 디바운스, `24h` 캐시, `Enter` 바로 붙여넣기, `⌘I` 후보 인박스 저장 |

### HTTP API

```bash
curl -sG "https://kaori.spanby.workers.dev/v1/search" \
  --data-urlencode "q=눈치 보며 PR 리뷰" \
  --data-urlencode "limit=5" \
  --data-urlencode "lang=ko"
```

### CLI (로컬 설치)

```bash
pnpm install && pnpm build
cd apps/cli && npm link
kaori "고마워" -1 | pbcopy
```

### Raycast (로컬 불러오기)

Raycast에서 **Import Extension**을 열고 [`apps/raycast`](apps/raycast) 폴더를 선택하면 바로 쓸 수 있다.  
*(npm 배포와 Raycast Store 등록은 Wave 3 예정)*

## 특징

- **모델 우선, 규칙 최소화:** 코드 안에 언어별 동의어 사전이나 조사 정규식이 없다. 500개 카모지의 고유 이중언어 캡션·태그 데이터와 임베딩 코사인 유사도(+ `manifest.json`의 태그 완전일치 타이브레이커 `exact_tag_boost: 0.05`)로 동작한다.
- **벡터 DB 없이 `$0` 운영:** `@cf/google/embeddinggemma-2` `768d int8` 번들(`375KB`)을 Cloudflare Worker 메모리에 올려 무료 한도 안에서 바로 응답한다.
- **느슨한 데이터 계약:** 모델 ID, 입력 필드, 차원, 프롬프트, 점수 임계치, 카테고리를 코드에 고정하지 않는다. 번들 교체만으로 검색기를 진화시킨다.
- **프라이버시 단락:** 이메일, URL, API 키·토큰, 전화번호, 제어·서식 문자(`\p{Cf}`), 64자 초과 입력은 AI 호출·공용 캐시·텔레메트리를 건너뛰고 로컬 어휘 폴백(`no-store`)으로 응답한다.

## 로컬 개발 · 검수

```bash
pnpm install
pnpm validate:bundle   # 500건 번들 해시 · 노름 · 위생 · 캡션 고유성 검사
pnpm test              # 전 워크스페이스 자동 테스트
pnpm build             # contract · web · cli · raycast 빌드
pnpm dev:api           # 로컬 Worker 실행
pnpm review -- --open  # 4화면 키보드 후보 검수기 (Slack L/D · 220px 모바일 · 터미널)
```

## 설계 문서

- [`docs/wave0-summary.md`](docs/wave0-summary.md) — 취향 스와이프 PoC 및 3언어 모델 벤치마크
- [`docs/architecture.md`](docs/architecture.md) — 서빙/팩토리 분리 · `$0` 무료 방어 구조
- [`docs/data-contract.md`](docs/data-contract.md) — 번들 계약(`v1.0.0`) · HTTP API · Zero-PII 정제
- [`docs/catalog-factory.md`](docs/catalog-factory.md) — Seed 500 캡션 규칙 · 4화면 검수 워크벤치
- [`docs/roadmap.md`](docs/roadmap.md) — Wave별 진행 현황

## 라이선스

[MIT](LICENSE)
