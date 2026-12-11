<div align="center">

# kaori

**``(=´ω`*=)♥``**

말의 기분으로 찾는 다국어 카모지 검색기  
`한국어` · `English` · `日本語`

**[지금 써보기 → kaori.spanby.workers.dev](https://kaori.spanby.workers.dev)**

</div>

---

정확한 단어가 떠오르지 않아도 괜찮아요. 기분, 반어, 초성, 슬랭을 그대로 적으면 어울리는 카모지를 꺼내줍니다.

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

## Web

[kaori.spanby.workers.dev](https://kaori.spanby.workers.dev) 에서 바로 검색하고, 마음에 드는 얼굴을 눌러 복사할 수 있어요.  
한국어 · English · 日本語를 자유롭게 섞어 써도 됩니다.

## CLI

터미널에서 바로 찾고 파이프로 클립보드에 넘길 수 있어요. *(별칭 `kao`, Node 22+)*

```bash
pnpm install && pnpm build
cd apps/cli && npm link

kaori "고마워" -1 | pbcopy
```

## HTTP API

API 키 없이 바로 호출해서 쓸 수 있어요.

```bash
curl -sG "https://kaori.spanby.workers.dev/v1/search" \
  --data-urlencode "q=눈치 보며 PR 리뷰" \
  --data-urlencode "limit=5"
```

## Raycast

Raycast에서 **Import Extension** → [`apps/raycast`](apps/raycast) 폴더를 열면 `Enter`로 바로 붙여넣을 수 있어요.

## 어떻게 동작하나요

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/architecture-dark.svg">
  <img alt="kaori 임베딩 검색 구조도" src="docs/architecture-light.svg" width="898">
</picture>

> 배포 전과 검색 시에 같은 모델을 써서, 별도 벡터 DB 없이 메모리에서 바로 비슷한 카모지를 찾아요.  
> 이메일·URL·키·전화번호·64자 초과 입력이나 AI 오류 시에는 검색어를 AI로 보내지 않고, 저장된 설명·태그의 글자 일치로 바로 찾아요.

### 임베딩 모델

[`@cf/google/embeddinggemma-2`](https://developers.cloudflare.com/workers-ai/models/embeddinggemma-2/) — [Google 발표](https://blog.google/innovation-and-ai/technology/developers-tools/embeddinggemma-2/) · [Hugging Face](https://huggingface.co/google/embeddinggemma-2)

- **출시 · 라이선스:** 2026-10-06 · Apache 2.0 · Gemma 4 기반 오픈웨이트
- **특징 · 사양:** 전체 멀티모달 740M 중 텍스트 인코더 270M 사용 · 100+ 언어 · 8,192 토큰 · 768차원 *(MRL로 512 / 256 / 128차원 축소 가능)*
- **선택 기준:** Cloudflare Workers AI 내장(별도 서버·API 키 없음, `$0.0017 / 1M` 토큰), `int8` 기준 1,000건당 약 `750 KB`, 자체 한·영·일 평가(168쿼리)에서 `bge-m3` · `qwen3-embedding-0.6b` 대비 정확도·초성 처리 우위

---

[MIT](LICENSE)
