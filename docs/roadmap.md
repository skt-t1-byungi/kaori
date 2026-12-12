# 로드맵 · 진행 현황

## Wave 0 · 검증 스파이크 — **완료 (`2026-12-07` · `0B-bis 2026-12-08`)**

상세 수치는 [`docs/wave0-summary.md`](wave0-summary.md) 참조.

- **0A (175장 블라인드 스와이프):** `part_combo`(65%) · `wild`(47.5%) · `zeroshot`(45%) 3축, VLM 생략(`$0`), 강아지(`૮...ა`)/토끼(`₍ᐢ`) 제외, `U+0348` 필터.
- **0B → 0B-bis (KO·EN·JA 168쿼리 재검증):** `embeddinggemma-300m`은 공식 프롬프트 시 1위(`H@5 87.5%`)였으나 Cloudflare `2026-11-20` deprecated 확인 → 현행 공식 후속 **`@cf/google/embeddinggemma-2` (`768d int8`, 공식 task prompt) + 언어 중립 `buildDocText` + 순수 코사인(`boost=0`)** 확정.
- **철학 전환:** 코드 내 언어별 사전·조사 정규식·고정 enum을 모두 걷어내고, **고유 다국어 캡션 데이터 + 느슨한 번들 계약**으로 일원화.

## Wave 1A · 코어 수직 슬라이스 — **배포 완료 (`https://kaori.byungi.dev`)**

- `pnpm` 모노레포 + `@kaori/contract` (`v1.0.0`, `./text` 무의존 서브패스, 캡션 고유성 게이트 포함)
- **Seed 500** 전 항목 `500/500` 고유 이중언어(`<KO>. <EN>.`) 캡션 · 은어 태그 + 실 `@cf/google/embeddinggemma-2` `768d int8` 번들(`vectors_int8.bin`, `375KB`)
- `tools/factory`: `build-bundle.mjs`(모델 무관) + `eval-bundle.mjs`(168 3언어 실측, `manifest.json` 직접 기록)
- `apps/api`: `int8` 코사인 + 선언형 `exact_tag_boost: 0.05` `/v1/search` · `/v1/health` · `/v1/events/copy` · PII `AI.run` 단락 · Zero-PII 텔레메트리
- `apps/web`: 얇은 커맨드 팔레트 UI · 바이브 칩 · IME `compositionend` + `250ms` 디바운스 · 디밍 전환(`catalog-lite.json` 제거) · 1클릭 복사 · CSS `light-dark()`

## Wave 1B · 래퍼 · 로컬 워크벤치 — **구현 완료 (로컬 검증 · 스토어/npm 배포 전)**

- `apps/cli` (`kaori` / 별칭 `kao`, npm `@byungi/kaori`) 파이프 무ANSI stdout 검색 검증
- `apps/raycast` (macOS · Raycast 2 · `250ms` 디바운스 · `24h` 캐시 · `Action.Paste` · `⌘I` 1키 `inbox.jsonl`) 타입체크 · 번들 · 단위 테스트 완료 *(스토어 제출은 Wave 3)*
- `tools/factory/review-workbench.mjs` 로컬 4화면 키보드 스와이프 워크벤치(`pnpm review`, `127.0.0.1:4174`) + 독립 `blind-verify`

## Wave 2 · 다국어 검색 평가와 D1 연결 — 완료 (2026-12-12)

- 커스텀 도메인 [kaori.byungi.dev](https://kaori.byungi.dev)과 엣지 캐시를 연결했다.
- 중국어 간체·번체를 추가해 5개 로케일을 지원한다. 배포 번들은 `2026.12.11`이다.
- 216개 평가 쿼리의 정답에 카오모지 500개 중 467개가 포함된다. 이 평가셋에서 정답 항목의 상위 5개 적중률은 93.1%, 정답 카테고리는 97.7%다. [회귀 검사](catalog-factory.md#2-번들-빌드--회귀-평가-cli)로 같은 평가셋에서 지표별 하락 폭을 1%p 이내로 제한한다.
- Worker에 D1 `kaori-telemetry`를 연결했다. 운영에서 일반 검색과 복사 이벤트가 저장되고 이메일 형식의 테스트 입력은 두 이벤트에서 모두 제외되는 것을 확인했다.

## Wave 3 · 카오모지 확충 후 공개

### 먼저 할 일 · 카탈로그 확충

- 현재 500개를 기준으로 감정·상황별 표현이 부족한 곳을 찾고 후보를 모은다. [카탈로그 설계](catalog-factory.md)의 1,500개는 수용 상한이다. 공개에 필요한 수량은 아직 정하지 않았다.
- `pnpm review`로 중복, 비슷한 표정, 모바일 줄바꿈을 확인한다. 채택한 항목에 고유한 한·영 캡션과 다국어 태그를 작성해 원본에 반영한다.
- 번들을 다시 만들고 기존 216개 쿼리로 확충 전후의 검색 품질을 비교한다. 현재 회귀 검사는 카탈로그 크기가 달라지면 비교를 거부하므로, 같은 평가셋으로 크기가 다른 번들을 비교할 수 있게 보완한다. 신규 표현의 평가 쿼리와 정답은 별도로 보강한다.

### 공개 준비 · 배포 보류

- 문서를 영문화하고 확충한 번들의 실측 벤치마크를 정리한다.
- 카탈로그가 충분해진 뒤 새 번들 배포, `@byungi/kaori` npm 공개, Raycast Store 제출과 벤치마크 공개를 진행한다.

## 향후 백로그 · 일정 미정

아래 두 작업은 Wave 2 완료와 Wave 3 공개의 선행 조건에서 제외한다.

- **실사용 기반 검색 개선** — 필요할 때 [리포트](../tools/factory/telemetry-report.sql)에서 같은 검색어·언어·판정으로 3회 이상 발생한 `zero_hit`과 `low_score`를 검토해 캡션·태그를 보강한다. 미등록 신조어나 초성이 반복될 때 쿼리 재작성도 검토한다.
- **월간 자동화 CI** — [월간 검수 계획](catalog-factory.md#4-월간-검수-계획--향후-백로그)에 따라 후보 수집과 회귀 검사를 자동화하고 `--dry-run`으로 검증한다. 외부 트렌드 검색 도입 여부와 제공자는 이때 결정한다.
