# Architecture

Kaori builds its catalog before deployment and serves it from a Cloudflare Worker. The web app, CLI and Raycast extension use one [HTTP API](data-contract.md#http-api). Clients send a query and receive ranked faces. The model and catalog stay on the server side.

## From a catalog entry to a search result

1. **Prepare the catalog.** The [factory](catalog-factory.md) reads `data/factory/catalog.jsonl`. Each entry has a face, a bilingual caption and tags that describe its uses, including slang. [Initial collection and routine updates](growth.md) have separate workflows. Both can be evaluated locally before replacing the serving bundle.
2. **Build the index.** The [builder](../tools/factory/build-bundle.mjs) embeds each source caption and its original tags, or reuses verified vectors. It separately adds Traditional Chinese tags and lookup aliases to the display catalog. These extra terms can match a search without duplicating text in the embedding input.
3. **Ship one version.** The [Worker entry point](../apps/api/src/index.ts) imports three files from [`data/published/`](../data/published/). Row `i` of `vectors_int8.bin` belongs to entry `i` of `catalog.json`. The [manifest](../data/published/manifest.json) identifies the bundle, model, prompts, dimensions, ranking settings and file hashes. Deploying the files together keeps these rows aligned.
4. **Rank in memory.** For an eligible cache miss, the Worker asks Workers AI for one query vector using the same model. It scores every packed row, adds the configured bonus for a whole-tag match in any language and returns the top results. There is no separate vector database. The [evaluator](../tools/factory/eval-bundle.mjs) uses the same [ranking code](../apps/api/src/search.ts).

The Worker uses [WebAssembly SIMD](https://developers.cloudflare.com/workers/runtime-apis/webassembly/) to multiply eight signed bytes at a time. The [122-byte module](../apps/api/src/dot.wat) reads one query and the packed matrix in memory allocated once per isolate. The [adapter](../apps/api/src/simd.ts) finishes each scan synchronously. It selects the portable scorer for incomplete groups of eight or when the dot product could exceed a signed 32-bit integer. The [benchmark](benchmark.md) compares every score with that implementation before timing the accelerated path.

The checked-in bundle can be a release candidate. To identify the bundle a particular server is using, check its `GET /v1/health` response.

## Browsing the full catalog

The [browse index](../apps/api/src/browse.ts) is built once on first use in each Worker isolate. It stores the catalog position, one category, zero or more topics and a bit mask for the five styles. A rotation over category, first topic and style groups gives the no-query list a stable order. Each position appears once. The same pass that filters this list also computes [option counts](data-contract.md#get-v1categories-and-get-v1browse) as the user changes a selection.

For a query, the Worker reuses the search vector and limits ranking to the filter intersection before choosing the page. Keyword fallback intersects the lexical hits with the same filters. Cursors bind the page to the catalog, taxonomy, filters, effective display language, query, mode and, for semantic results, the packed vector. Browse responses are never cached.

## How the Worker handles a search

The [request handler](../apps/api/src/app.ts) normalizes the query and follows these steps in order.

1. An empty query returns curated suggestions, rotating through categories and drawing from `wave0a_keep` first. The localized web home prepends one representative per verified meme in the latest matching release and locale. It fills the remaining slots from the original suggestions. This path skips AI and search telemetry.
2. For nonempty queries, the [input filter](../packages/contract/src/query.ts) checks the original input for excessive length, hidden characters and patterns such as email addresses or tokens. A flagged query goes straight to keyword search. The Worker skips shared caches, AI and search telemetry for it. The filter can miss sensitive information.
3. A Worker isolate keeps up to 512 query vectors for 15 minutes. Requests for the same normalized query can share a pending model call. On a local miss the Worker looks for the vector in the edge cache, keyed by bundle version and normalized query. Each request ranks the catalog itself and selects its own language, result count and page.
4. On a miss, a [sliding window](../apps/api/src/cache.ts) limits AI attempts to 60 per IP per minute **within one Worker isolate**. Each isolate keeps its own counters for up to 4,096 keys. When a request passes this check, the Worker embeds the query and caches the vector.
5. If AI is unavailable, throttled, gives an unusable vector or takes longer than five seconds, the Worker falls back to keyword search. It checks tags, captions, categories and shared prefixes after Unicode decomposition. This path returns HTTP 200 with `X-Kaori-Mode: lexical-fallback` and `Cache-Control: no-store`. An empty result list is possible.

These controls reduce model calls. They do not cap account spending or guarantee availability. Before deploying a larger catalog, check the Worker size, memory use, startup and request CPU time against the target account's limits. The vector file alone takes `count × dims` bytes. The catalog, code and in-memory search index also consume resources.

## Clients

| Client | Search and display | Local behavior |
| --- | --- | --- |
| [Web](../apps/web/src/search-client.ts) | Astro serves static pages in five locales. The browser waits 350 ms after typing stops, requests up to 40 results, shows the first 12 until you select the show-more button, and labels keyword fallback. | Keeps up to 120 eligible responses in a per-tab cache. Click a card to copy, or use the arrow keys and Enter. |
| [CLI](cli.md) | `kaori` and `kao` run on Node.js 22 or later. `string-width` aligns terminal columns. | Piping, `-1` or `--plain` prints one face per line. `--json` takes precedence. Set `DO_NOT_TRACK=1` to send `DNT: 1`. |
| [Raycast 2 for macOS](../apps/raycast/README.md) | Waits 250 ms for nonempty input, then shows the sections returned by [its own route](data-contract.md#get-v1raycast), loading the next page as you scroll. Every search request sends `DNT: 1`. | Caches eligible results for up to 24 hours. Return pastes, ⌘C copies and ⌘I appends to a local inbox, by default `~/.kaori/inbox.jsonl`. Copy and paste send no events. |

The web and Raycast clients share a lightweight [response parser](../packages/contract/src/search-client.ts). Both skip caching keyword results and responses marked `no-store`. The [shared contract](../packages/contract/src/) also supplies text normalization, validation and vector math. The client-side imports keep Zod out of the browser bundle.

### Web input and navigation

The web, Raycast and CLI request [localized results](data-contract.md#http-api). The Worker selects labels, tags and captions independently of ranking. The user's selection takes precedence over the query, with a page or device language hint for ambiguous input. The web control changes only the results. On touch screens the details button shows captions before copying. No translation model runs on the search path.

Korean is served at `/`, with `/en/`, `/ja/`, `/zh-hans/` and `/zh-hant/` for the other locales. On a language switch, the page passes the selected result language and a query that clears the input filter through `sessionStorage`. The destination consumes the handoff on read. During browse, one return record for that same search and its page positions lets Back restore a discarded document for up to five minutes. A later language switch replaces that record. With storage disabled, filter keys and page numbers still travel in the URL.

The [browse panel](../apps/web/src/browse-panel.ts) edits a draft and previews counts and the first matching faces without replacing the current page. Previews call `/v1/browse` with `dnt=1`, so only applied selections enter the browse statistics. Applying a selection switches to 12 results per page. Links preserve filter keys and page numbers across locales. Free text and opaque cursors stay out of the page URL. Closing the panel with Escape discards the draft. Browser history restores the previous selection, scroll position and focus.

Korean input methods can leave the last syllable in composition until the next keystroke. The client searches visible Hangul and kana after the usual pause. On Chinese pages, it waits for pinyin or Zhuyin composition to finish before sending a search. It reuses matching pending requests and cancels superseded ones.

Press `/`, ⌘K or Ctrl+K to focus the search box. The [interface](../apps/web/src/main.ts) reuses 40 card buttons, shows 12 of them until you ask for more, adapts the layout for wide faces and delays the loading indicator by 140 ms for nonempty searches. After a successful copy it can send a copy event. See [telemetry and privacy](data-contract.md#telemetry-and-privacy) for filtering, opt-out headers and local development settings.
