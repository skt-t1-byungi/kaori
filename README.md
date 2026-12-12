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
$ kaori "겉으론 웃는데 속으론 빡침" -1 | pbcopy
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
pnpm install && pnpm build
cd apps/cli && npm link

kaori "고마워" -1 | pbcopy
```

### Raycast

macOS용 Raycast 2와 Node.js 22.22.2 이상에서 저장소 루트 기준으로 실행하세요.

```bash
pnpm install
pnpm --filter @kaori/contract build
pnpm --filter ./apps/raycast dev
```

Raycast에서 **Search Kaomoji**를 열고 기분을 입력하세요. `Enter`는 붙여넣기, `⌘C`는 복사입니다. 확장 파일은 `pnpm --filter ./apps/raycast run bundle`로 `apps/raycast/dist/kaori.rayext`에 만듭니다.

### HTTP API

```bash
curl -sG "https://kaori.byungi.dev/v1/search" \
  --data-urlencode "q=눈치 보며 PR 리뷰" \
  --data-urlencode "limit=5"
```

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
