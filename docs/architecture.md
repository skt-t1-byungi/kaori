# 아키텍처

단일 모노레포 안에서 **Track 1(서빙)**과 **Track 2(생산·검수)**를 엄격히 분리한다.
Track 1은 오직 `data/published/`의 불변 번들 3파일만 읽으며, 모델·차원·프롬프트·점수 임계치·카테고리·언어 로케일을 **코드가 아니라 번들 데이터**로 결정한다.

## 핵심 원칙

1. **모델 우선, 규칙 최소화:** 런타임에 한국어 조사 정규식, 카테고리 별칭, 초성·은어 사전을 두지 않는다. 의미·은어·다국어 뉘앙스는 오프라인에서 `catalog.json`에 녹이고, 런타임 랭킹은 `int8` 코사인 유사도 + 매니페스트 선언형 `exact_tag_boost`(완전 일치 태그 타이브레이커, 언어 중립 1줄, 현재 `0.05`)로 계산한다.
2. **느슨한 계약:** `ManifestSchema`·`CatalogItemSchema`·Web UI 모두 모델 ID·차원·카테고리·ID 형식·추가 로케일을 하드코딩하지 않는다.
3. **최소 구조 (`/lean-code`):** 중복 산출물(`catalog-lite.json`)과 임시 로컬 검색기를 두지 않는다. 키 입력 폭주는 `350ms` 디바운스 + 탭 LRU 캐시만으로 막는다.

## 모노레포 구조

```text
kaori/
├── packages/contract/     # 느슨한 Zod 스키마 · int8 양자화 · PII 정제 · validate-bundle.ts
│                          # (`./text` 무의존 서브패스로 웹 번들에서 Zod 제외)
├── data/
│   ├── published/         # Track 1이 읽는 유일한 경계 (manifest.json · catalog.json · vectors_int8.bin)
│   └── factory/           # Track 2 전용 (seed_500.json · taste_memory.jsonl · eval_golden.jsonl)
├── apps/
│   ├── api/               # Cloudflare Worker (/v1/search · /v1/health · /v1/events/copy · Static Assets)
│   ├── web/               # 얇은 커맨드 팔레트 UI (Astro 7 정적 HTML + TS, 사전·로컬검색기 없음)
│   ├── cli/               # 얇은 터미널 검색 래퍼 (kaori / kao, npm @byungi/kaori)
│   └── raycast/           # 얇은 Raycast 확장 (250ms 디바운스 · 24h 캐시 · Action.Paste · ⌘I 인박스)
├── tools/factory/         # build-bundle.mjs · eval-bundle.mjs · review-workbench.mjs (4화면 검수)
└── docs/                  # 설계 문서 및 Wave 0 / 0B-bis 실측 요약
```

## `$0` 런타임 구조 (Cloudflare Workers Free)

무료 플랜은 한도 초과 시 자동 과금 없이 요청이 차단된다.

| 리소스 | 무료 한도 | `kaori` 설계 |
| :--- | :--- | :--- |
| **Workers 요청** | 일 `100,000`회 | `350ms` 디바운스 + 탭 LRU + 엣지 캐시 |
| **CPU 시간** | 요청당 `10ms` *(네트워크 I/O 제외)* | `768d` `Int8Array` 순수 내적 `<1.6ms`(1,500개 기준, 500개 `<0.6ms`) |
| **번들 용량** | `64MiB` | 500개 `catalog.json`(`~520KB`) + `vectors_int8.bin`(`375KB`) — 벡터 DB 불필요 |
| **Workers AI** | 일 `10,000 Neurons` *(UTC 00:00 초기화)* | 정제 통과한 캐시 미스만 `manifest.embedding.model` 1회 호출 |
| **Static Assets** | 무료·무제한 *(Worker 호출 미차감)* | Web UI 정적 자산(`JS ~45KB` raw · gzip `~17KB`, `Zod` 미포함) |
| **Workers Builds** | 월 `3,000` 빌드분 + PR Preview *(카드 불필요)* | Git PR 원자 배포 + `wrangler rollback` 즉시 복구 |

> **R2·KV를 쓰지 않는 이유:** R2는 카드 등록이 필요하고, KV는 최종 일관성(최대 60초) 때문에 `catalog.json`과 `vectors_int8.bin` 인덱스가 어긋날 수 있다.

## 4겹 무료 방어 + PII 단락

CLI·Raycast는 브라우저 Turnstile이 동작하지 않으므로 아래 순서로 방어한다.

1. **Pre-Worker WAF (커스텀 도메인):** IP당 과도한 요청을 Worker 실행 전에 차단(`0` 호출).
2. **PII/시크릿 단락:** `scrubTelemetryQuery`를 통과하지 못한 쿼리(이메일·URL·토큰·전화번호·비공백 제어문자·제로폭/서식 문자 `\p{Cf}`·`>64자`)는 **`env.AI.run` 호출·공용 캐시·텔레메트리 모두 건너뛰고** `lexical-fallback` + `Cache-Control: no-store`로 즉시 응답.
3. **정규화 엣지·인스턴스 캐시:** 인스턴스 LRU(`15분`) → `caches.default` 순으로 응답(`0` Neurons).
4. **IP별 미스 전용 제한 + 언어 중립 어휘 폴백 (`HTTP 200`):** 캐시 미스만 `분당 60회` 카운트. 한도 초과·Neurons 소진·AI 오류 시 메모리 내 `tags`/`caption` 부분일치·Unicode NFD 접두 어간 폴백(`X-Kaori-Mode: lexical-fallback`, `no-store`).

## 3종 얇은 래퍼

- **Web:** 1클릭 복사 · 바이브 칩 · `/`·`⌘K` 검색 포커스 · 방향키 선택. 언어는 주소로 정한다. Astro가 한국어(`/`)와 영어·일본어·중국어 간체·번체의 정적 페이지를 만들며, 소개·사용 예시·언어별 링크는 첫 HTML에 포함된다. 헤더에서 언어를 바꾸면 새 주소로 이동한다. 민감 정보 필터를 통과한 검색어만 탭의 `sessionStorage`로 한 번 전달하고 읽은 직후 지운다. 저장소 접근이 차단된 경우에도 언어는 전환된다.
- **검색 UI:** 입력이 `350ms` 멈추면 `/v1/search` 호출(한글·일본어 IME 조합 중에도 화면에 보이는 글자로 검색한다. 한국어 IME는 마지막 음절을 다음 키 입력 전까지 조합 상태로 두므로 `compositionend`를 기다리면 검색이 멈춘다. 중국어 화면에서는 병음·주음부호 조합이 후보를 고르기 전까지 검색어가 아니므로 `compositionend`를 기다린다. 같은 검색어가 이미 예약·전송 중이면 조합 확정 때 다시 보내지 않는다). `lexical-fallback` 응답 시 상태 줄과 빈 화면에 기본 키워드 검색 모드임을 표시한다. 기본 추천과 검색 결과 모두 `12`개로 4×3 그리드 높이를 고정하고, 카드 틀 12개를 재사용해 내용만 바꾼다(요청이 `140ms`를 넘으면 반짝이는 띠·라벨 자리표시가 서서히 나타났다 사라지고, 결과는 도착 즉시 반영되며 얼굴·라벨만 `28ms` 간격으로 등장). 카드에는 카테고리·태그 라벨과 `caption` 설명 말풍선을 붙인다.
- **CLI (`kaori` / `kao`):** 무의존 Node 22 검색 래퍼. 파이프·`-1`·`--plain` 출력 시 ANSI 없는 순수 텍스트.
- **Raycast (`apps/raycast`):** `250ms` 디바운스 + `24h` `Cache`(`lexical-fallback`/`no-store` 제외) + `Action.Paste` + `⌘I` 1키 `~/.kaori/inbox.jsonl` 저장.

## 기술 스택

- TypeScript 단일 스택(`pnpm` 워크스페이스), 코드 `MIT` · 카탈로그 `MIT`.
- `tools/factory/*.mjs`는 `@kaori/contract/dist/*`의 양자화·문서 텍스트·정규화 함수를 직접 import해 중복 구현을 두지 않는다.
