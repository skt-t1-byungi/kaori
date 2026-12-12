# kaori 웹 렌더링 선택안

2026-12-12 검토

**다섯 언어를 각각 검색 결과에 노출하려면 Astro 7로 소개 페이지를 정적 생성하고, 검색은 기존 TypeScript로 유지하는 방안을 추천한다.** 한국어 주소 한 개만 운영한다면 현재 Vite 구성으로도 충분하다.

## 현재 웹에서 줄일 코드

[초기 HTML](../apps/web/index.html)은 한국어 제목·설명과 소개를 담는다. [Vite 설정](../apps/web/vite.config.ts)이 [번역 사전](../apps/web/src/i18n.ts)의 한국어 문구를 넣고, 브라우저는 저장된 언어와 사용자 언어를 바탕으로 같은 URL에서 문구를 바꾼다. 언어를 바꿔도 공유 주소와 Open Graph 정보는 한국어로 남는다.

[main.ts](../apps/web/src/main.ts)의 `renderDemo`·`renderAnywhere`는 정적인 사용 예시를 브라우저에서 DOM으로 조립한다. 언어별 HTML을 생성하면 이 부분과 `applyLocale`의 정적 문구 교체를 템플릿으로 옮길 수 있다. [검색 클라이언트](../apps/web/src/search-client.ts)의 입력기 처리, 요청 취소, 캐시와 카드 키보드 조작은 유지할 가치가 크다.

동일한 Node 26.13.0과 Vite 6.4.6으로 변경 전과 후를 빌드해 파일별 gzip 크기를 비교했다. JS는 17,173 → 16,393바이트로 줄었고, HTML·CSS·JS 합계는 27,271 → 26,996바이트로 약 1% 줄었다. 소개 문구와 SVG 일부가 HTML·CSS로 이동했다. 외부 폰트와 API 응답은 제외했다. 프레임워크 도입의 주된 근거는 다국어 페이지 생성과 DOM 조립 코드 감소다.

## 후보 비교

| 후보 | kaori에서 줄일 수 있는 일 | 비용과 도입 조건 |
| --- | --- | --- |
| **[Astro 7](https://docs.astro.build/en/basics/astro-components/)** | [정적 경로](https://docs.astro.build/en/guides/routing/)와 템플릿으로 소개·예시·메타데이터를 생성한다. [기존 TS 스크립트](https://docs.astro.build/en/guides/client-side-scripts/)로 검색을 붙일 수 있다. | Vite 설정을 Astro로 옮겨야 한다. 7.5.1 패키지의 Node 요구 버전은 22.23.4 이상이다. 브라우저에서도 전체 번역 사전을 가져오면 JS 절감 폭이 작다. |
| **[SvelteKit + adapter-static](https://svelte.dev/docs/kit/adapter-static)** | [언어별 경로를 미리 생성](https://svelte.dev/docs/kit/page-options)하고 카드·토스트·검색 중 표시를 선언적으로 관리한다. | 기존 DOM 조작을 Svelte로 옮기는 비용이 크다. 즐겨찾기나 필터처럼 상호작용이 늘어날 때 유리하다. |
| **[Marko 6 + Marko Run](https://markojs.com/docs/marko-run/adapters)** | [컴파일러가 상호작용에 필요한 코드만 선별](https://markojs.com/docs/explanation/fine-grained-bundling)한다. 정적 예시와 동적 카드가 섞여 있는 화면에 맞는다. | 컴파일러의 이점을 얻으려면 상태와 이벤트를 Marko 템플릿에 맞춰 다시 작성해야 한다. 카드 한 영역부터 검증할 후보이다. |
| **[Eleventy](https://www.11ty.dev/docs/plugins/i18n/)** | 내장 다국어 플러그인이 언어별 페이지 사이의 링크 생성을 돕는다. 현재 검색 스크립트를 유지할 수 있다. | TS·CSS 번들 처리와 정적 생성 과정을 연결해야 한다. 문서와 예시 페이지가 늘어날 때 검토한다. |
| **[Hono SSG](https://hono.dev/docs/helpers/ssg)** | API가 이미 사용하는 Hono와 [JSX](https://hono.dev/docs/guides/jsx)로 언어별 HTML을 파일로 만든다. | 웹 전용 경로, Vite 자산 연결, 개발 중 재생성을 직접 관리한다. API 런타임이 정적 빌드에 딸려 들어오지 않도록 분리해야 한다. |
| **[Vite 유지](https://vite.dev/guide/build#multi-page-app)** | 현재의 얇은 TS와 CSS를 보존한다. 한국어 초기 문구와 메타데이터는 이미 정적으로 제공한다. | 언어별 HTML을 늘릴 경우 템플릿 중복이나 자체 생성기 유지 비용이 생긴다. |

개발 도구도 비교했다. [Astro 7](https://astro.build/blog/astro-7/)은 코딩 에이전트 감지와 구조화된 JSON 로그를 제공하며 [7.5](https://astro.build/blog/astro-750/)는 12월 10일 발표됐다. [Svelte의 공식 AI 도구](https://svelte.dev/docs/ai/overview)는 문서 조회와 정적 분석을 통한 코드 수정을 지원한다. [Marko의 11월 개발 소식](https://markojs.com/docs/newsletter/november-2026)도 확인했다. 이 프로젝트에서는 도구가 코드를 얼마나 잘 생성하는지와 함께, 생성 후 직접 관리할 상태·라우팅·빌드 코드의 양을 고려했다.

## Astro로 확인한 범위

별도 프로젝트에서 Astro 7.5.1과 현재 `COPY`를 사용했다. `src/pages/[...lang].astro`의 경로 생성은 다음 정도로 충분했다.

```ts
export function getStaticPaths() {
  return Object.keys(COPY).map(locale => ({
    params: { lang: locale === 'ko' ? undefined : locale },
    props: { locale },
  }));
}
```

빌드한 `/`, `/en/`, `/ja/`, `/zh-hans/`, `/zh-hant/`의 HTML 5개에서 언어, 제목, 설명, 소개 본문, 자기 주소를 가리키는 canonical·OG URL, 언어별 대체 링크 5개와 `x-default`를 검사했다. 정적 소개와 예시는 JS 없이 표시됐다. 시제품에는 실제 검색·클립보드·전체 스타일을 포함하지 않았다. 페이지 성능 우위와 검색 순위 효과는 측정하지 않았다.

## 전환 순서와 완료 조건

1. 기존 `/`를 한국어로 유지하고 나머지 4개 경로를 추가한다. 현재 URL의 언어가 저장된 설정보다 우선한다. 언어 선택은 실제 링크로 제공하고 자동 강제 이동을 피한다. [Google 다국어 사이트 가이드](https://developers.google.com/search/docs/specialty/international/managing-multi-regional-sites)
2. 각 페이지가 자신과 다른 언어 페이지를 모두 절대 URL의 `hreflang`으로 연결한다. `zh-Hans`와 `zh-Hant`를 구분하고 기본 주소를 `x-default`로 둔다. 사이트맵에는 공개 페이지 경로만 넣는다. 개인 검색어는 URL 전환이나 사이트맵에 포함하지 않는다. [Google 지역화 페이지 가이드](https://developers.google.com/search/docs/specialty/international/localized-versions)
3. 데모와 채널 설명을 정적 템플릿으로 옮기고 검색에 필요한 해당 언어의 문구만 브라우저로 보낸다. 클립보드에 넣을 API 주소는 실제 서비스 주소를 사용한다. 언어 전환 중 입력 보존, 한중일 입력기, 키보드 탐색, 복사, 오프라인 표시를 다시 검증한다.
4. `apps/web/dist`와 `/v1/*` 우선 처리는 유지한다. [Cloudflare SPA 설정](https://developers.cloudflare.com/workers/static-assets/routing/single-page-application/)은 잘못된 경로에도 첫 페이지를 200으로 반환할 수 있다. 전환 시 실제 404를 제공하고 다섯 경로·API·미등록 경로의 HTTP 상태를 함께 확인한다.
5. 동일한 화면과 데이터로 첫 화면에 전송되는 JS, LCP, INP, CLS를 비교한다. 언어별 HTML이 JS 없이 읽히고, 검색과 복사가 그대로 동작하며, 브라우저에서 관리하는 렌더링 코드가 줄었을 때 전환한다.
