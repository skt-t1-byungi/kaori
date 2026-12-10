# kaori

말의 뉘앙스로 카모지를 찾는 `$0` 시맨틱 검색 엔진 — ``(=´ω`*=)♥``

> `顔(kao)` + `ri(retrieval)` + `香り(향기·분위기)`
> 규칙이나 동의어 사전 대신, 임베딩 모델과 풍부한 다국어 캡션으로 기분·반어·은어를 꺼낸다.

```bash
$ kaori "겉으론 웃는데 속으론 빡침" -1 | pbcopy
（ˆᴗˆ）#

$ kaori "smiling politely while screaming inside" -1
(◡‿◡)💢
```

> [!NOTE]
> **상태: Wave 1A 배포 완료 ([kaori.spanby.workers.dev](https://kaori.spanby.workers.dev)) · Wave 1B 로컬 구현 완료 (GitHub 푸시 · npm/Raycast 스토어 배포 전).**
> 벡터 DB 없이 `@cf/google/embeddinggemma-2` **`768d int8`** 바이너리(`375KB`)를 Cloudflare Worker 메모리에 통째로 얹어, 코드 내 언어별 사전·조사 정규식 `0줄` · 코사인 내적(`exact_tag_boost: 0.05` 타이브레이커)으로 Web · `/mcp` · CLI · Raycast 4종 접점을 런타임 `$0`에 돌린다.

## 설계 철학

- **모델 우선, 규칙 최소화:** 형태소·조사 정규식, 하드코딩된 초성·은어 사전, 다단계 매직 가중치로 약한 입력을 땜질하지 않는다. 뉘앙스와 신조어는 **항목별 고유 다국어 캡션·태그 데이터**(`catalog.json`)에 넣고, 랭킹은 임베딩 코사인 유사도 + 매니페스트 선언형 `exact_tag_boost`(완전 일치 태그 타이브레이커, 언어 중립 1줄, 기본 `0` · 현재 `0.05`)로 계산한다.
- **느슨한 데이터 주도 계약:** 모델 ID·입력 필드(`text`/`input`)·태스크 프롬프트·차원·점수 임계치·카테고리·ID 형식·언어 로케일을 코드 enum이나 리터럴로 잠그지 않는다. `data/published/manifest.json`과 `catalog.json`이 단일 기준이다.
- **코드가 아니라 번들로 진화:** 모델 교체나 신조어·신규 언어 추가는 런타임 코드 수정 없이 `pnpm factory:bundle --model=...`과 PR 1건으로 끝난다.

## 접점

| 접점 | 방식 | 상태 | 역할 |
| :--- | :--- | :---: | :--- |
| **Web** | Static Assets + `/v1/search` | 배포 완료 | 커맨드 팔레트 검색, 바이브 칩, IME 디바운스, 1클릭 복사, `light-dark()` |
| **MCP** | 원격 `/mcp` (Streamable HTTP) | 배포 완료 | Claude Code · Cursor · Codex · Antigravity URL 한 줄 연동 (`https://kaori.spanby.workers.dev/mcp`) |
| **CLI** | `kaori` *(별칭 `kao`, npm `kaori-cli`)* | 로컬 완료 | 파이프 친화 터미널 검색 + `kaori mcp` 무상태 stdio 브리지 (무의존 Node 22) |
| **Raycast** | `@raycast/api` 얇은 래퍼 | 로컬 완료 | `250ms` 디바운스, `24h` 캐시, `Action.Paste`, 1키 인박스(`⌘I`) 수집 |

```mermaid
flowchart TD
    S["Web · /mcp · CLI · Raycast"] --> API["Cloudflare Worker\n/v1/search · /mcp · Int8 내적"]
    API -->|"캐시 미스만"| AI["Workers AI\nmanifest.embedding.model"]
    API -->|"메모리 번들"| PUB[("data/published/\nmanifest · catalog · vectors_int8.bin")]
    API -.->|"저점수·0건 로그"| TEL[("WAE / D1 Free")]
    TEL -.->|"월간 신호"| FAC["로컬 팩토리 · 캡션/스와이프 검수"]
    FAC -->|"Git PR 원자 배포"| PUB
```

## 로컬 실행

```bash
pnpm install
pnpm validate:bundle
pnpm test
pnpm build
pnpm dev:api
pnpm review     # 로컬 4화면 키보드 검수 워크벤치 (http://127.0.0.1:4174)
node apps/cli/dist/cli.js "겉으론 웃는데 속으론 빡침" -1
```

## 설계 문서

- [`docs/wave0-summary.md`](docs/wave0-summary.md) — Wave 0A 취향 실측 · Wave 0B / 0B-bis 다국어 모델 벤치마크
- [`docs/architecture.md`](docs/architecture.md) — Track 1/2 분리 · `$0` 한도 · 4겹 무료 방어
- [`docs/data-contract.md`](docs/data-contract.md) — 느슨한 불변 번들 계약(`v1.0.0`) · HTTP `/v1/*` · `/mcp`
- [`docs/catalog-factory.md`](docs/catalog-factory.md) — Seed 500 다국어 캡션 · 월간 검수 플라이휠
- [`docs/roadmap.md`](docs/roadmap.md) — Wave 0–3 진행 현황 및 미확정 결정
