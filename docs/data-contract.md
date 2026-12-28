# Bundle and API contract

The factory and Worker share [bundle schema 1.0.0](../packages/contract/src/schemas.ts). The schema version describes the file format. The bundle version identifies a particular release of the data. Read the [checked-in manifest](../data/published/manifest.json) for the local version and query `GET /v1/health` for a running server.

## Serving bundle

Treat the three files in [`data/published/`](../data/published/) as one immutable unit. Changing the order of the catalog without reordering the vector rows would assign scores to the wrong faces.

| File | Contents |
| --- | --- |
| [`manifest.json`](../data/published/manifest.json) | `schema_version`, `bundle_version` (`YYYY.MM.DD` with an optional numeric suffix), `count` (positive integer), embedding settings, artifact hashes and evaluation scores |
| [`catalog.json`](../data/published/catalog.json) | An ordered array of faces with localized tags, captions, rendering metadata and source labels |
| [`vectors_int8.bin`](../data/published/vectors_int8.bin) | A row-major matrix of signed 8-bit integers, exactly `count × embedding.dims` bytes, with no header |

### Source and catalog fields

The [builder](../tools/factory/build-bundle.mjs) reads one record per line from `data/factory/catalog.jsonl`. The record's `item` supplies the embedding text. Its optional `lookup` terms can add or replace tags in the published catalog. The ranker reads the resulting bundle. Presentation also uses [display captions](../data/factory/display-captions.json) keyed by stable ID and the [latest meme groups](../data/factory/latest-memes.json) for the same release. These files are excluded from embedding and lexical indexing.

| Item field | Contract |
| --- | --- |
| `id` | Unique string of 1–64 characters. Treat it as opaque. |
| `text` | The face to copy, 1–64 characters. Both the original text and the text with all whitespace removed must be unique. |
| `category` | One primary intent. Taxonomy `1` defines 24 stable keys. Legacy bundles allow arbitrary labels of 1–32 characters. |
| `topics` | Zero or more distinct subjects from the 12 [topic keys](../packages/contract/src/display.ts). An empty array records a reviewed face with no specific subject. |
| `styles` | Distinct visual labels `multi` (several faces) and/or `decorated` (prominent ornamentation). The other three styles come from traits. |
| `tags` | A map from locale to arrays of nonempty strings. The schema requires nonempty `ko`, `en` and `ja` arrays and accepts additional locales. The builder also requires `zh-hans`. |
| `caption` | A bilingual description in the form `<Korean>. <English>.`, 8–320 characters. The validator checks uniqueness after trimming and lowercasing. |
| `traits` | Boolean `has_emoji` and `rich_unicode`, integer `display_cells` (1–40) and `chat_width_px` (1–220). These describe the expected rendering. Actual width depends on the font. |
| `source` | A source label of 1–32 characters. |

String lengths in the schema use JavaScript UTF-16 code units. The search query limit below uses Unicode code points.

The manifest's `taxonomy_version: "1"` requires both arrays on every item. Older bundles omit the version and both arrays throughout. The original 16 category keys remain valid. Celebration, encouragement, comfort, greeting, apology, fear, pride (`proud`) and being flustered (`embarrassed`) have their own keys. The same ID can now have a different category. Use the ID to identify a face. Categories, topics and styles are excluded from document embeddings.

The builder converts Simplified Chinese tags with OpenCC (`cn → twp`), merges in any original `zh-hant` tags, removes duplicates and then applies lookup terms. The resulting tags are available for display, exact matches and keyword search. Only the original tags go into the document embedding, including any original Traditional Chinese tags.

### Embeddings and ranking

The manifest's `embedding` object specifies the model and input format. The Worker sends a one-element array under `input_field` (`text` by default, or `input`). Both instruction strings default to empty.

- The factory prepends `doc_instruction` to the [document text](../packages/contract/src/quantization.ts), formatted as `<caption> | <comma-separated source tags>`.
- The Worker prepends `query_instruction` to the normalized query.
- For both vectors, keep the first `dims` of `raw_dims`, normalize to unit L2 length, multiply by 127, round and clamp to `[-127, 127]`. The builder records `dtype: int8`, `scale: 127` and `renormalize_after_truncate: true`.

The [semantic ranker](../apps/api/src/search.ts) approximates cosine similarity with `dot(query, row) / 127²`. It adds `exact_tag_boost` once if the entire normalized query equals a tag in any locale after NFC normalization and lowercasing. The bonus ranges from 0 to 1 and defaults to 0. Returned scores are rounded to four decimal places. Scores can exceed 1 and are not probabilities.

Both search modes break ties before rounding using the [same ID order](../packages/contract/src/text.ts) as evaluation and review. English collation treats digit runs numerically, so `kao_9999` precedes `kao_10000` and `custom-2` precedes `custom-10`. IDs that collate equally are compared by UTF-16 code unit.

### Integrity and evaluation

Run `pnpm validate:bundle` from the repository root to check the [bundle invariants](../packages/contract/src/validate-bundle.ts).

- The catalog and manifest must pass their schemas. The item counts must agree and `dims` must be no greater than `raw_dims`.
- The validator checks `artifacts.catalog_sha256` and `artifacts.vectors_sha256` against the file bytes, verifies `vectors_byte_length` and requires a nonzero, finite L2 norm within `127 ± 16` for each row.
- It checks unique IDs, faces and captions, and verifies `has_emoji` against Unicode `Extended_Pictographic`. The [text rules](../packages/contract/src/text.ts) reject blank faces, ASCII controls, private-use characters, U+0348, runs of three or more nonspacing marks and the dog and bunny frames excluded in [Wave 0](wave0-summary.md).

The factory separately records `artifacts.source_sha256`, the SHA-256 of the **exact source file bytes**, including line endings and any lookup metadata. Older bundles can omit it. The builder checks the source hash, embedding settings, reconstructed catalog hash and packed vectors before reusing the published rows. The standalone validator only needs the three serving files and does not verify the source file.

The [evaluator](../tools/factory/eval-bundle.mjs) stores exact-item Hit@1, Hit@5 and MRR@10 under `eval_scores`. Locale-specific Hit@5 also uses item IDs. Fields prefixed with `category_` accept any result in a gold category. An `unscored` bundle with zero questions has no measured accuracy.

- `eval_set_sha256` hashes the JSON serialization of the ordered [evaluation records](../data/factory/eval_golden.jsonl), including questions and accepted answers. Taxonomy `1` applies [versioned category answers](../tools/factory/fixtures/category-intents-v1.json) before computing this hash. The query texts, order, ID answers and frozen query vectors stay unchanged. Compare category scores within the same rubric.
- `protocol_sha256` hashes the serialized protocol version, search mode and embedding settings. The [regression check](../tools/factory/eval-gate.mjs) allows different catalog sizes only for matching multilingual evaluation protocols and question sets. Historical scores without a protocol hash require the same scope.

## HTTP API

All routes support cross-origin requests except `/v1/raycast`, which browsers on other sites cannot use. API responses include `X-Content-Type-Options: nosniff`, including preflight responses. The [handler](../apps/api/src/app.ts) exposes `X-Cache`, `X-Kaori-Mode` and `X-Kaori-Bundle` to browser clients.

### `GET /v1/search`

For a local example, start `pnpm dev:api` and run this command in another terminal.

```sh
curl -sG 'http://127.0.0.1:8787/v1/search' \
  --data-urlencode 'q=happy' --data 'limit=3' --data 'lang=en'
```

| Parameter | Behavior |
| --- | --- |
| `q` | Optional. Empty or missing input returns curated suggestions. The Worker normalizes to NFC, replaces ASCII controls with spaces, trims, collapses whitespace, lowercases, takes the first 64 Unicode code points and trims again. |
| `limit` | Defaults to 10. The Worker parses a base-10 integer and clamps it to 1–40. |
| `lang` | Prefers a tag locale without restricting the search. Defaults to `auto`. Simple language codes of 2–8 ASCII letters are accepted. Chinese variants map to `zh-hant` for `zh-Hant`, `zh-TW`, `zh-HK` and `zh-MO` prefixes and otherwise to `zh-hans`. A hyphen or underscore works. |
| `display=localized` | Return one language for tags, the category label and the caption. Leave this parameter out for the original v1 behavior. |
| `locale` | Optional page or device language hint, e.g. `ja-JP` or `zh_TW`. Applies to localized results. |
| `home=1` | For localized empty searches only, put the latest verified meme groups for this language first. |

The original response contains `{ query, mode, bundle_version, results }`. Each result contains `{ id, text, score, category, tags, caption? }`. The API returns up to four distinct tags, preferring the requested locale. In `auto`, it starts with up to two Korean and two English tags, then fills gaps from the remaining tags. The optional caption is Korean for `ko` and `auto`, English otherwise.

With `display=localized`, the response adds `display_lang` and each result adds `category_label`. The `category` key remains stable. Tags are unique within that locale, up to four, without filling from other languages. Missing translations omit `caption`. On the homepage a featured row adds `meme`, the verified title of its group. Only its representative appears at the front. A missing or stale list leaves the usual suggestions in place.

For example, `/v1/search?q=ありがとう&display=localized&locale=ko` returns Japanese metadata. Set `lang=ko` to override this. Explicit supported locales take precedence, including regional forms. For auto, the Worker uses the query script, matching tags, and Han character evidence from the catalog. Detection is approximate. Ambiguous terms, single Han characters and empty queries can use the supplied locale, with English as the default hint. A Chinese term shared by both scripts defaults to Simplified unless the hint prefers Traditional. The display options do not affect scoring or the query sent to the embedding model.

| Mode | When it applies | HTTP cache policy |
| --- | --- | --- |
| `default` | Empty normalized query. The Worker reports `X-Cache: HIT` and assigns each result a score of 1. | `public, max-age=300` |
| `semantic` | A cached response or a successful embedding and ranking pass. | `public, max-age=300` |
| `lexical-fallback` | The input filter flags the query, or AI is missing, throttled, invalid or takes longer than five seconds. Results can be empty. | `no-store` |

All three modes return HTTP 200. Read `X-Kaori-Mode` or the body to distinguish them. `X-Cache` is `HIT` or `MISS`, and `X-Kaori-Bundle` identifies the serving version.

A hit can reuse a pending or completed query vector in the same Worker isolate or from the [edge cache](architecture.md#how-the-worker-handles-a-search). Ranking, tag selection, captions, result count and telemetry opt-out are specific to each request. A timeout drops the pending entry and lets a later search retry. It cannot guarantee cancellation of work at the model provider.

### `GET /v1/categories` and `GET /v1/browse`

Use the first route to preview filter counts and the second to get those counts plus a page of localized results. Both routes return 503 for a legacy catalog without taxonomy version `1`. Existing search routes still work with that catalog.

```sh
curl -sG 'http://127.0.0.1:8787/v1/browse' \
  --data 'lang=ko' --data 'category=grateful' --data 'topic=animal' \
  --data 'style=plain' --data 'style=short' -H 'DNT: 1'
```

Both endpoints accept the localized search parameters `q`, `lang` and `locale`. Omit any unwanted filter. Select at most one `category` and one `topic`. Combine multiple `style` keys with repeated parameters or commas. Criteria intersect. Use `style=plain` to exclude emoji or `style=emoji` to require them. The `short` option includes up to 12 display cells with or without emoji. Use `multi` and `decorated` independently. Unknown keys, conflicting emoji filters and repeated scalar parameters return 400.

The optional flags `entry` and `dnt` accept only `0` and `1`. Send `dnt=1` to opt out of telemetry. On a page request, `entry=1` identifies an entry into browse and `entry=0` or omission identifies a view.

The response contains `bundle_version`, `taxonomy_version`, `display_lang`, `total`, `categories`, `topics` and `styles`. Each option has a key, localized label and description, a count and an optional illustrative example from the catalog. A category or topic count replaces the current choice on that axis. The two emoji choices replace each other. Other style counts include all current criteria plus that style. The `category_total`, `topic_total` and `style_total` fields each clear that entire axis while retaining other selections. Counts refer to unique faces. Topic counts can overlap.

An empty search rotates among categories and shapes without calling AI. A semantic search ranks every matching ID, including those outside the first 40 global results. Its total counts the full selection, without a similarity cutoff. A keyword fallback counts only lexical matches among the selected IDs. The routes share query vectors with search and send `Cache-Control: no-store`.

`/v1/browse` adds `mode`, `page`, `page_size` (12), `results` and optional `prev` and `next` cursors. Repeat the same search and filters, passing a cursor unchanged as `cursor`. Alternatively use a one-based `page` to reopen a position in the current catalog. Invalid pages, an incompatible cursor or both pagination parameters together return 400. A new bundle, taxonomy or recomputed vector can invalidate the ranking (409). Restart at page one with the same filters. A semantic continuation with no available vector returns 503. A keyword cursor continues in keyword mode.

### `GET /v1/raycast`

Internal to the [Raycast extension](../apps/raycast/README.md). Extension updates wait for Store review, so the Worker decides the page size, how to group and title the faces, and where the list ends. Other clients should use `/v1/search`.

The Worker returns 403 unless the request has `X-Kaori-Client: raycast`. The CORS policy does not allow this header, so browsers stop other sites from sending it. The header is not a secret, and scripts can still send it. AI limits, input filtering, modes and response headers match `/v1/search`.

`q`, `lang` and `locale` work as they do for localized searches. There is no `limit`. The response contains `{ mode, bundle_version, sections, next? }`, and each section has a `title` and nonempty `items` in the localized result format. A page has up to 40 faces in ranking order, and a search ends after 200 because later matches are mostly off topic. An empty query puts up to three named memes above the first page and continues through the rest of the catalog.

To load the following page, repeat the request with `next` as `cursor`. The last page omits `next`. Treat the value as opaque. It keeps the list in the order it started, so a semantic list returns 503 if the query vector is gone and AI is unavailable, and a keyword list never switches to AI. An unknown cursor returns 400. A catalog update between pages can repeat or skip a face.

Installed versions depend on these fields, so add fields without renaming or removing them.

### `GET /v1/health`

Returns `{ status, bundle_version, count, model, dims, ai_binding }` with `Cache-Control: no-store`. A true `ai_binding` means the Worker has an AI binding with a callable `run` method. The health check makes no model call.

### `POST /v1/events/copy`

Send a JSON body with a known catalog `id`, an integer `rank` from 1 to 50 and optional `query` (up to 128 UTF-16 code units, default empty) and `mode` (default `semantic`). Invalid JSON, invalid fields and unknown IDs return 400. Bodies larger than 4,096 bytes return 413. A valid request returns 204 even if the Worker skips or fails to store the event.

Browse copies use a separate strict body with only `surface: "browse"`, `id`, `mode`, one-based `page` and `position` (1–12). A position beyond the full catalog is invalid.

<a id="telemetry"></a>

## Telemetry and privacy

**Avoid entering personal information and secrets.** Search text travels in the GET URL. The Worker can send eligible queries to Workers AI and store normalized queries as text. Filtering is best effort.

Send `DNT: 1`, `Sec-GPC: 1` or the `dnt=1` parameter to suppress Kaori's search, browse or copy telemetry for that request. These leave search processing, AI and caching unchanged. The CLI sends `DNT: 1` when `DO_NOT_TRACK=1`. Raycast 2 always sends it and issues no copy events.

The separate [browse table](../apps/api/migrations/0002_browse.sql) records entries (`entry=1`), page views and copies. View data includes filters, locale and total. Copy data includes the item ID and page position. Neither includes the query or cursor. Preview counts generate no event. Each copy goes to exactly one event stream. Search text can still travel in API requests even though the web page URL contains only filters and page number.

- The [filter](../packages/contract/src/query.ts) checks the original NFC input for hidden control and format characters, then checks the trimmed length against 64 code points. It tests patterns for emails, URLs, phone numbers and common credentials, including a second pass without tabs and line breaks. Flagged nonempty searches bypass Workers AI, shared caches and search telemetry.
- A nonempty copy query that fails the filter causes the Worker to skip that event. Empty copy queries are allowed for suggestions. The [web client](../packages/contract/src/client.ts) replaces flagged copy queries with an empty string, so an event can still record the item and rank.
- The [telemetry writer](../apps/api/src/telemetry.ts) omits IP addresses, cookies, authorization headers and user agents. The rate limiter uses IP addresses in transient memory. The [D1 schema](../apps/api/migrations/0001_telemetry.sql) stores UTC timestamps, query, mode and bundle version. Searches also record locale, result count, top score, cache status and score bucket. Copies record item ID and rank.
- `zero_hit`, `low_score` and `ok` classify searches for reporting. Semantic search uses `embedding.score_thresholds` when present. The default cutoffs are 0.28 and 0.42. An empty result always counts as `zero_hit`. The cutoffs do not remove results.

### Local development and self-hosting

From the repository root, use Node.js 22 or later and the pnpm version in [package.json](../package.json).

```sh
pnpm install --frozen-lockfile
pnpm dev:api
```

Open [localhost on port 8787](http://127.0.0.1:8787/) for keyword search. For hot reload, run `pnpm dev:web` in another terminal and open [port 5173](http://127.0.0.1:5173/).

`pnpm dev:api` uses the [local Wrangler environment](../apps/api/wrangler.jsonc) without AI or D1. To run a deployment without Kaori telemetry, remove the `d1_databases` binding and leave `TELEMETRY` unbound. If both are configured, the Analytics Engine binding `TELEMETRY` takes precedence over D1.

For D1, check the target account and database name before deploying. The configuration names `kaori-telemetry` and binds it as `TELEMETRY_DB`. Review [Wrangler automatic provisioning](https://developers.cloudflare.com/workers/wrangler/configuration/#automatic-provisioning), apply the [D1 migrations](https://developers.cloudflare.com/d1/reference/migrations/) from [the migrations directory](../apps/api/migrations/) to the intended database and keep account-specific `database_id` values out of public changes.
