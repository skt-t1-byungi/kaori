# 데이터 · API 계약 (`v1.0.0`, 데이터 주도)

Track 1(서빙)과 Track 2(팩토리)는 `data/published/`의 불변 파일 3종으로만 연결된다.
스키마는 구조적 불변식(해시·바이트 길이·정규화 노름·렌더 위생·캡션 고유성)만 잠그고, **모델 ID·차원·입력 필드·프롬프트·점수 임계치·카테고리·ID 형식·추가 로케일은 느슨하게 연다.**

## 1. 불변 번들 (`data/published/`)

| 파일 | 역할 | 크기 (500 / 1,500개) |
| :--- | :--- | :--- |
| `manifest.json` | 모델 ID, `input_field`, 프롬프트, 차원, 양자화, 점수 임계치, SHA-256, 실측 `eval_scores` | `<2KB` |
| `catalog.json` | 카모지 본문, 다국어 태그(`ko`·`en`·`ja`·`zh-hans`·`zh-hant` + 확장 로케일), 고유 다국어 캡션, 렌더 폭 메타 | `~520KB` / `~1.6MB` |
| `vectors_int8.bin` | `count × dims` 바이트 연속 `Int8Array` *(차원 무관 고정 파일명)* | `375KB` / `1.1MB` *(768d)* |

### `manifest.json`

```json
{
  "schema_version": "1.0.0",
  "bundle_version": "2026.12.11",
  "count": 500,
  "embedding": {
    "model": "@cf/google/embeddinggemma-2",
    "input_field": "input",
    "doc_instruction": "title: none | text: ",
    "query_instruction": "task: search result | query: ",
    "raw_dims": 768,
    "dims": 768,
    "quantization": {
      "dtype": "int8",
      "scale": 127,
      "renormalize_after_truncate": true
    },
    "score_thresholds": {
      "zero_hit": 0.64,
      "low_score": 0.7
    },
    "exact_tag_boost": 0.05
  },
  "artifacts": {
    "vectors_file": "vectors_int8.bin",
    "catalog_sha256": "<64-hex>",
    "vectors_sha256": "<64-hex>",
    "vectors_byte_length": 384000
  },
  "eval_scores": {
    "scope": "catalog-500-multilingual-exact-gold",
    "eval_set_size": 216,
    "eval_set_sha256": "<64-hex>",
    "hit_at_1": 0.7824,
    "hit_at_5": 0.9306,
    "mrr_at_10": 0.8422,
    "ko_hit_at_5": 0.95,
    "en_hit_at_5": 0.9583,
    "ja_hit_at_5": 0.8333,
    "zh_hans_hit_at_5": 0.9167,
    "zh_hant_hit_at_5": 0.9167,
    "category_hit_at_5": 0.9769,
    "category_mrr_at_10": 0.8759
  }
}
```

- `eval_scores.eval_set_sha256`는 쿼리와 정답을 포함한 평가셋의 SHA-256이다. 회귀 검사에서 비교할 두 평가셋의 동일성을 확인한다.
- `embedding.input_field`: `'text'`(`bge-m3` 등) 또는 `'input'`(`embeddinggemma-2` 등 OpenAI 호환). Worker는 `{ [input_field]: [query_instruction + q] }`로 호출한다.
- `embedding.score_thresholds`: 모델별 코사인 분포 차이를 코드 하드코딩 없이 `manifest.json`에서 선언한다(생략 시 기본 `0.28 / 0.42`).
- `embedding.exact_tag_boost`: 선택적 언어 중립 타이브레이커(`[0, 1]`, 생략 시 `0`, 현재 `0.05`). 정규화된 쿼리 전체가 항목의 임의 로케일 태그 원소와 리터럴 완전 일치할 때만 코사인 점수에 가산한다(자연어 문장·부분 일치 미적용).

### `catalog.json` 항목 스키마

- `id`: `string` (`1..64자`, 형식 비고정)
- `category`: `string` (`1..32자`, 고정 enum 없음 — 카탈로그 데이터로 자유 확장)
- `tags`: `{ ko: string[], en: string[], ja: string[], [locale: string]: string[] }` *(추가 로케일 자동 인덱싱)*. `zh-hans`는 시드(`seed_500.json`)에 직접 쓰고, `zh-hant`는 번들 빌드가 `zh-hans`를 OpenCC(`cn → twp`, 대만식 어휘)로 바꿔 만든다. 시드에 `zh-hant` 태그가 따로 있으면 합친다.
- `caption`: `string` (`8..320자`, **전체 번들 내 100% 고유** `<KO>. <EN>.` 이중언어 뉘앙스 설명)
- `source`: `string` (`1..32자`)

### 양자화 · 순수 코사인 점수 공식

1. 언어 중립 문서 텍스트(`buildDocText`): `<doc_instruction><caption> | <all locale tags joined by ", ">`. 태그는 시드에 있는 것만 쓰고, 빌드가 파생한 `zh-hant`는 넣지 않는다. 간체와 겹치는 사본이라 넣었을 때 평가에서 한국어·일본어 적중이 내려갔다. `zh-hant`는 결과 표시, 완전 일치 가산, 키워드 대체 검색에 쓴다.
2. `manifest.embedding.model`에서 실수 벡터 $v \in \mathbb{R}^{\text{raw\_dims}}$ 추출 (필요 시 상위 `dims` 절단)
3. L2 정규화: $\hat{v} = v / \|v\|_2$
4. `int8` 양자화: $q_i = \operatorname{clamp}(\operatorname{round}(\hat{v}_i \cdot 127), -127, 127)$
5. **코사인 유사도 + 선택적 태그 완전일치 타이브레이커:** $\text{score}_j = \left(\sum_{i=1}^{\text{dims}} q_{\text{query},i} \cdot q_{j,i}\right) / 127^2 + b \cdot \mathbb{1}[q \in \text{tags}_j]$ *(기본 $b=0$, 현 번들 $b=0.05$, 코드 사전·부분일치 가산 없음)*

### 번들 무결성 게이트 (`validate-bundle.ts`)

- 느슨한 Zod 스키마 통과 + `dims <= raw_dims`
- `id` · 정확 `text` · 공백 제거 `text` · **`caption` 중복 0건**
- `vectors_int8.bin`의 `byteLength === catalog.length * dims` 및 SHA-256 일치
- `NaN` · 영벡터 0건, 모든 행 L2 노름 `127.0 ± 16` 이내
- Wave 0A 위생 규칙 통과: 제어문자·개행·PUA·`U+0348`(`͈`)·`\p{Mn}{3,}`·제외 프레임(`૮...ა`, `₍ᐢ`) 0건, `traits.has_emoji` 일치, `chat_width_px <= 220`

## 2. HTTP API (`/v1/*`)

| 경로 | 용도 |
| :--- | :--- |
| `GET /v1/search?q=<query>&limit=10&lang=<auto\|locale>` | 시맨틱 검색 (빈 쿼리는 기본 추천 `default`, 한도 초과·오류·민감 쿼리는 `lexical-fallback` `HTTP 200`, `limit` 1~20) |
| `GET /v1/health` | 번들 버전, 항목 수, 모델 ID, 차원, AI 바인딩 활성 여부 |
| `POST /v1/events/copy` | `{ id, rank, query?, mode? }` Zero-PII 복사 이벤트 기록 (최대 `4KB`, 미등록 `id`는 `400`) |

- **`lang`:** 생략하거나 잘못된 값이면 `auto`다. 중국어 태그(`zh`, `zh-CN`, `zh_TW`, `zh-Hant-HK` 등)는 `zh-hans`·`zh-hant`로 맞춘다. `zh-TW`·`zh-HK`·`zh-MO`·`zh-Hant*`는 번체, 나머지는 간체다.
- **검색 결과 항목:** `{ id, text, score, category, tags, caption? }`. `tags`는 `lang` 우선 지역화 태그 최대 4개, `caption`은 카탈로그 이중언어 캡션 중 한 언어 절반(`ko`·`auto`는 한국어, 그 밖의 로케일은 영어)이다. 한국어 절반은 "뒤에 한글이 남지 않는 첫 문장 경계"에서 자르므로 한국어 문장 안의 영문 단어(`AI가` 등)에서 끊기지 않는다. `caption`은 선택 필드라 이전 응답·클라이언트와 호환된다.
- **응답 헤더:** `X-Cache: HIT | MISS`, `X-Kaori-Mode: semantic | lexical-fallback | default`, `X-Kaori-Bundle: <version>`, `X-Content-Type-Options: nosniff` (`OPTIONS` 포함)
- **쿼리 정규화:** Unicode `NFC` → C0/DEL 제어문자(`[\x00-\x1f\x7f]`) 공백 치환 → `trim` → 연속 공백 축약 → Unicode 소문자(`.toLowerCase()`) → 최대 `64` 코드포인트 절단.

<a id="telemetry"></a>

## 3. 검색·복사 텔레메트리

`pnpm dev:api`의 `local` 환경에서는 AI와 D1을 연결하지 않는다. 배포 설정에는 D1 이름과 바인딩만 둔다. 자체 배포 시 계정의 기존 DB 이름을 확인한다. DB가 없으면 [Wrangler 자동 프로비저닝](https://developers.cloudflare.com/workers/wrangler/configuration/#automatic-provisioning)으로 새 DB가 생길 수 있다. 생성 후에는 [마이그레이션](https://developers.cloudflare.com/d1/reference/migrations/)을 적용하고, Wrangler가 설정에 쓴 계정별 `database_id`는 공개 변경에서 제외한다. 검색 기록을 수집하지 않는 배포에서는 `d1_databases` 설정을 제거한다.

- Worker의 `TELEMETRY_DB`가 Cloudflare D1 `kaori-telemetry`에 연결된다. [스키마](../apps/api/migrations/0001_telemetry.sql)에 따라 필터를 통과한 검색어와 검색·복사 정보를 저장한다. 시각은 UTC ISO 8601 형식으로 기록한다.
- 검색 점수 구간은 `zero_hit`, `low_score`, `ok`로 구분한다. 시맨틱 검색은 `manifest.embedding.score_thresholds`를 사용한다.
- **프라이버시 정제 (쓰기·캐시·AI 호출 전 수행):** IP·쿠키·인증 헤더·전체 UA 미수집. `64` 코드포인트 초과, 비공백 제어문자·제로폭/서식 문자(`[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u00ad\u034f\p{Cf}]`, `trim` 전 검사), 개행·탭 분할 시크릿 포함 이메일, URL(`http`/`https`/`ftp`), 전화번호(`02-`·`010-`·`+82-`·10~11자리), 토큰(`sk-`/`pk-`/`rk-`, `(?:sk|pk|rk)_(?:live|test)_`, `gh[pousr]_`, `github_pat_`, `xox[a-z]-`, `AKIA`, `AIza`, JWT — 대소문자 무관, `_` 접두 포함) 즉시 폐기 + `env.AI.run` 미호출 + `Cache-Control: no-store`.
