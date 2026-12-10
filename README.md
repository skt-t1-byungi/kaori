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

```mermaid
flowchart LR
    U["Web · CLI · Raycast"] --> W["Cloudflare Worker"]
    W -->|"캐시 미스만"| AI["Workers AI<br/>embeddinggemma-2"]
    W -->|"메모리 코사인 검색"| B[("500개 카모지 번들<br/>768d int8 · 375KB")]
```

- **같은 임베딩 모델로 미리 변환해 두고 메모리에서 바로 비교해요.** 배포 전에 카모지 500개의 다국어 캡션·태그를 `embeddinggemma-2` 모델로 미리 임베딩해 `768d int8` 파일(`375KB`)로 저장해 둡니다. 검색할 때는 사용자 입력만 같은 모델로 1번 임베딩해 500개 벡터와 코사인 유사도를 비교하므로 별도 벡터 DB가 필요 없어요.
- **동의어 사전 대신 의미로 찾아요.** 코드에 언어별 사전이나 조사 정규식을 두지 않고, 초성·슬랭처럼 태그와 글자 그대로 일치하는 입력에만 작은 타이브레이커(`+0.05`)를 더합니다.
- **캐시와 안전한 폴백으로 가볍게 돌려요.** 반복 검색은 캐시에서 바로 응답하고, 한도 초과·오류나 민감한 입력(이메일·URL·API 키·전화번호·64자 초과)은 AI를 부르지 않고 로컬 텍스트 매칭으로 처리합니다.

---

[MIT](LICENSE)
