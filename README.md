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
flowchart TB
    subgraph build["배포 전 (카탈로그 변경 시 1회)"]
        direction LR
        C["카모지 500개<br/>catalog.json"] --> M1["임베딩 모델<br/>embeddinggemma-2"]
        M1 -->|"int8 압축"| F[("vectors_int8.bin<br/>375KB 정적 파일")]
    end

    subgraph runtime["검색 시 (요청 처리)"]
        direction LR
        Q["사용자 검색어<br/>Web · CLI · Raycast"] --> CA{"캐시 확인"}
        CA -->|"HIT"| R["상위 카모지 반환"]
        CA -->|"MISS"| M2["임베딩 모델<br/>embeddinggemma-2"]
        M2 --> D["코사인 유사도 비교<br/>(500×768 내적)"]
        D --> R
    end

    F -.->|"Worker 부팅 시<br/>메모리 로드"| D
```

> 배포 전·검색 시 모두 같은 Google `embeddinggemma-2`(Workers AI)를 쓰며, 동의어 사전·벡터 DB 없이 태그 완전일치(`+0.05`)만 더해요.  
> 민감 입력(이메일·URL·키·전화번호·64자 초과)이나 AI 오류·한도 초과 시에는 임베딩 호출 없이 로컬 텍스트 매칭으로 응답합니다.

---

[MIT](LICENSE)
