# 로드맵 · 진행 현황

## Wave 0 · 검증 스파이크 — **완료 (`2026-12-07` · `0B-bis 2026-12-08`)**

상세 수치는 [`docs/wave0-summary.md`](wave0-summary.md) 참조.

- **0A (175장 블라인드 스와이프):** `part_combo`(65%) · `wild`(47.5%) · `zeroshot`(45%) 3축, VLM 생략(`$0`), 강아지(`૮...ა`)/토끼(`₍ᐢ`) 제외, `U+0348` 필터.
- **0B → 0B-bis (KO·EN·JA 168쿼리 재검증):** `embeddinggemma-300m`은 공식 프롬프트 시 1위(`H@5 87.5%`)였으나 Cloudflare `2026-11-20` deprecated 확인 → 현행 공식 후속 **`@cf/google/embeddinggemma-2` (`768d int8`, 공식 task prompt) + 언어 중립 `buildDocText` + 순수 코사인(`boost=0`)** 확정.
- **철학 전환:** 코드 내 언어별 사전·조사 정규식·고정 enum을 모두 걷어내고, **고유 다국어 캡션 데이터 + 느슨한 번들 계약**으로 일원화.

## Wave 1A · 코어 수직 슬라이스 — **배포 완료 (`https://kaori.spanby.workers.dev`)**

- `pnpm` 모노레포 + `@kaori/contract` (`v1.0.0`, `./text` 무의존 서브패스, 캡션 고유성 게이트 포함)
- **Seed 500** 전 항목 `500/500` 고유 이중언어(`<KO>. <EN>.`) 캡션 · 은어 태그 + 실 `@cf/google/embeddinggemma-2` `768d int8` 번들(`vectors_int8.bin`, `375KB`)
- `tools/factory`: `build-bundle.mjs`(모델 무관) + `eval-bundle.mjs`(168 3언어 실측, `manifest.json` 직접 기록)
- `apps/api`: `int8` 코사인 + 선언형 `exact_tag_boost: 0.05` `/v1/search` · 동적 카테고리 `/v1/random` · `/v1/health` · `/v1/events/copy` · `/mcp` · PII `AI.run` 단락 · Zero-PII 텔레메트리
- `apps/web`: 얇은 커맨드 팔레트 UI · 바이브 칩 · IME `compositionend` + `250ms` 디바운스 · 디밍 전환(`catalog-lite.json` 제거) · 1클릭 복사 · CSS `light-dark()`

## Wave 1B · 래퍼 · 로컬 워크벤치 — **구현 완료 (로컬 검증 · 스토어/npm 배포 전)**

- `apps/cli` (`kaori` / 별칭 `kao`, npm `kaori-cli` + `kaori mcp` 무상태 stdio 브리지) 파이프 무ANSI stdout · stdio 브리지 검증
- `apps/raycast` (`250ms` 디바운스 · `24h` 캐시 · `Action.Paste` · `⌘I` 1키 `inbox.jsonl`) 타입체크 · 번들 · 단위 테스트 완료 *(스토어 제출은 Wave 3)*
- `tools/factory/review-workbench.mjs` 로컬 4화면 키보드 스와이프 워크벤치(`pnpm review`, `127.0.0.1:4174`) + 독립 `blind-verify`

## Wave 2 · 실사용 · 커스텀 도메인 전환

- 3~5일 실제 채팅·PR 실사용 후 텔레메트리(`zero_hit`/`low_score`) 기반 캡션·태그 보정
- 500건 기준 다국어 평가셋 확장(신규 채택 항목 `gold_ids` 보강 포함, 회귀 허용 `≤1%p`)
- **커스텀 도메인 연결**로 Pre-Worker WAF 및 `caches.default` 엣지 캐시 활성화
- 미등록 신조어·초성 유입이 실제 로그로 확인되면 조건부 `@cf/google/gemma-4-26b-a4b-it` 쿼리 재작성(`/mcp` 제외) 검토

## Wave 3 · 자동화 · 공개

- 월간 플라이휠 CI(`--dry-run` 통과) + `factory:eval` 골든 회귀 게이트
- 문서 영문화, `kaori-cli` npm · Raycast Store 제출 · 실측 벤치마크 기반 공개

## 남은 미확정 결정

| 항목 | 선택지 | 결정 시점 |
| :--- | :--- | :--- |
| **텔레메트리 저장소** | Workers Analytics Engine vs D1 Free *(현재 미연결, `wrangler.jsonc` 주석 보관)* | Wave 2 실사용 로그 수집 시작 시 |
| **커스텀 도메인** | 도메인 선정 및 Cloudflare DNS 연결 | Wave 2 공개 전환 전 |
| **월간 트렌드 검색** | Tavily Free / Exa / 초기 미사용 | Wave 3 공개 전 |
