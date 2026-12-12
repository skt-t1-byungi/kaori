<div align="center">

# kaori

**``(=´ω`*=)♥``**

기분을 적으면, 카모지가 찾아와요  
`한국어` · `English` · `日本語` · `简体中文` · `繁體中文`

**[지금 써보기 → kaori.byungi.dev](https://kaori.byungi.dev)**

</div>

---

길게 풀어 써도, ‘ㄱㅅ’처럼 초성만 써도 알아들어요. 기분과 반어, 슬랭을 그대로 적으면 어울리는 카모지를 찾아줘요.

```bash
$ kaori "겉으론 웃는데 속으론 빡침" -1
(◡‿◡)💢

$ kaori "smiling politely while screaming inside" -1
(◡‿◡)💢

$ kaori "笑顔だけど内心ブチギレ" -1
(◡‿◡)💢

$ kaori "表面微笑内心崩溃" -1
( ˆᴗˆ )💢

$ kaori "ㅇㅇ" -1
(o^-^)b
```

## 사용하기

| 채널 | 바로 쓰기 | 설명 |
| --- | --- | --- |
| **Web** | [kaori.byungi.dev](https://kaori.byungi.dev) | 바로 검색하고 클릭해서 복사 *(한·영·일·중 혼용)* |
| **CLI** | `kaori` / `kao` *(Node 22+)* | 터미널 검색 & 파이프 복사 → [설치](#cli) |
| **HTTP API** | `GET /v1/search` | API 키 없이 바로 호출 → [예시](#http-api) |
| **Raycast** | [Raycast 2 설치](#raycast) · macOS | 검색 후 `Enter`로 바로 붙여넣기 |

### CLI

npm 패키지명은 `@byungi/kaori`이고 실행 명령은 `kaori`와 `kao`입니다. npm 공개 전에는 저장소 루트에서 설치하세요.

```bash
pnpm install
pnpm --filter @byungi/kaori build
cd apps/cli
npm link

kaori "고마워" -1
```

첫 결과를 복사하려면 뒤에 macOS는 `| pbcopy`, Linux Wayland는 `| wl-copy`(wl-clipboard), Windows PowerShell은 `| Set-Clipboard`를 붙이세요. 자체 API는 `--url` 또는 `KAORI_API_URL` 환경변수로 지정합니다.

### Raycast

macOS용 Raycast 2와 Node.js 22.22.2 이상에서 저장소 루트 기준으로 실행하세요.

```bash
pnpm install
pnpm --filter @kaori/contract build
pnpm --filter ./apps/raycast dev
```

Raycast에서 **Search Kaomoji**를 열고 기분을 입력하세요. `Enter`는 붙여넣기, `⌘C`는 복사입니다. 확장 파일은 `pnpm --filter ./apps/raycast run bundle`로 `apps/raycast/dist/kaori.rayext`에 만듭니다.

`⌘I`로 저장한 후보는 사용자 홈의 `~/.kaori/inbox.jsonl`에 쌓입니다. 검색어와 메모가 그대로 저장되므로 민감한 내용은 저장하지 마세요. **Local Inbox File**에 절대 경로나 `~/`로 시작하는 경로를 지정할 수 있습니다. [기존 인박스 열기와 검수 방법](docs/catalog-factory.md#review)

### HTTP API

```bash
curl -sG "https://kaori.byungi.dev/v1/search" \
  --data-urlencode "q=눈치 보며 PR 리뷰" \
  --data-urlencode "limit=5"
```

## 로컬에서 개발하기

Astro 7을 포함한 전체 워크스페이스에는 Node.js 22.23.4 이상과 `package.json`에 지정된 pnpm이 필요합니다. 저장소 루트에서 `pnpm install` 후 실행하세요.

| 명령 | 동작 |
| --- | --- |
| `pnpm dev:api` | 웹을 빌드한 뒤 로컬 Worker에서 웹과 API를 함께 제공합니다. 기본 주소는 `http://127.0.0.1:8787`입니다. |
| `pnpm dev:web` | 별도 터미널에서 실행하면 Astro 개발 서버가 변경을 반영하고 `/v1`을 로컬 Worker로 전달합니다. |
| `pnpm test` · `pnpm typecheck` · `pnpm build` | 테스트, 타입 검사, 전체 빌드를 각각 실행합니다. |
| `pnpm validate:bundle` | 저장소에 포함된 카탈로그와 벡터의 무결성을 확인합니다. |

로컬 Worker는 Cloudflare 로그인 없이 기본 추천과 키워드 검색을 제공합니다. 이때 `/v1/health`의 `ai_binding`은 `false`입니다. Wrangler가 로컬 환경의 AI·D1 바인딩 누락을 경고할 수 있습니다. 해당 환경에서는 두 서비스를 사용하지 않습니다.

웹은 Astro로 한국어(`/`), 영어(`/en/`), 일본어(`/ja/`), 중국어 간체(`/zh-hans/`)와 번체(`/zh-hant/`) 페이지를 미리 만듭니다. 언어별 주소를 그대로 공유할 수 있습니다. 정적 파일 서버는 하위 디렉터리의 `index.html`을 제공하고, 없는 경로에는 404를 반환해야 합니다. 사이트맵은 `/sitemap-index.xml`에 생성됩니다.

자체 호스팅 시 루트 `.env`에 `KAORI_SITE_URL=https://kaori.example.org`를 지정하면 canonical, hreflang, Open Graph, 사이트맵과 robots.txt에 해당 주소를 사용합니다. 사이트는 도메인 루트에 배포하세요. `KAORI_API_URL`은 개발 프록시 대상을 바꿉니다. 배포한 웹은 같은 도메인의 `/v1`을 사용합니다. Cloudflare에 배포하려면 [Worker 설정](apps/api/wrangler.jsonc)의 `routes`를 본인 도메인으로 바꾸거나 제거하고, [D1 바인딩과 마이그레이션](docs/data-contract.md#telemetry)을 확인하세요.

## 어떻게 동작하나요

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/architecture-dark.svg">
  <img alt="kaori 임베딩 검색 구조도" src="docs/architecture-light.svg" width="898">
</picture>

- **인메모리 임베딩 검색:** 배포 전과 검색 시에 같은 모델을 써서, 별도 벡터 DB 없이 메모리에서 바로 비슷한 카모지를 찾아요.
- **로컬 폴백:** 이메일·URL·키·전화번호·64자 초과 입력이나 AI 오류 시에는 검색어를 AI로 보내지 않고, 저장된 설명·태그의 글자 일치로 바로 찾아요.
- **번체 자동 변환:** 중국어 태그는 간체로만 쓰고, 번체 태그는 배포 전에 OpenCC로 바꿔 만들어요. 视频 → 影片처럼 대만식 단어까지 바꿔서 번체 화면에서도 어색하지 않아요.

### 임베딩 모델

[`@cf/google/embeddinggemma-2`](https://developers.cloudflare.com/workers-ai/models/embeddinggemma-2/) — [Google 발표](https://blog.google/innovation-and-ai/technology/developers-tools/embeddinggemma-2/) · [Hugging Face](https://huggingface.co/google/embeddinggemma-2)

| 항목 | 내용 |
| --- | --- |
| **출시 · 라이선스** | 2026-10-06 · Apache 2.0 · Gemma 4 기반 오픈웨이트 |
| **사양** | 텍스트 인코더 270M *(전체 멀티모달 740M)* · 100+ 언어 · 8,192 토큰 · 768차원 *(MRL 512 / 256 / 128)* |
| **운영 비용 · 크기** | Cloudflare Workers AI 내장 *(별도 서버·API 키 없음, `$0.0017 / 1M` 토큰)* · `int8` 1,000건당 약 `750 KB` |
| **선정 근거** | 자체 한·영·일 평가(168쿼리)에서 `bge-m3` · `qwen3-embedding-0.6b` 대비 정확도·초성 처리 우위 |

---

[MIT](LICENSE)
