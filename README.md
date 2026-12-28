<div align="center">

# Kaori

**A kaomoji search engine for oddly specific feelings.**

`smiling politely while screaming inside` → **`(◡‿◡)💢`**

**[Try Kaori](https://kaori.byungi.dev/en/)** · [How it works](#how-it-works) · [CLI](#cli) · [Raycast](#raycast) · [API](#http-api)

[한국어](https://kaori.byungi.dev/) · [English](https://kaori.byungi.dev/en/) · [日本語](https://kaori.byungi.dev/ja/) · [简体中文](https://kaori.byungi.dev/zh-hans/) · [繁體中文](https://kaori.byungi.dev/zh-hant/)

</div>

## Find the right reaction

You can find **`♪ฅ(=^ω^=)ฅ🎹♫`** by searching for `Keyboard Cat`. If the name slips your mind, `cat playing the piano` works too.

| In English | In another language | Both find |
| --- | --- | --- |
| `tysm` | `ㄱㅅ` | `(づ｡•́ᴗ•̀｡)づ♡` |
| `cat answering the phone` | `電話猫` | `☎️ฅ(=⊙ω⊙=)❓` |
| `squinting at my phone` | `地铁老人看手机` | `🚇(ಠ_ಠ)ゞ📱` |
| `awkward sweat` | `有點尷尬` | `(；・ω・)` |
| `jaw dropped` | `ㄴㅇㄱ` | `ㄴ(°ᗝ°)ㄱ` |

Click or tap a face to copy it. On the keyboard, press `/` to search, use the arrow keys to pick a face and press Return to copy.

The catalog includes 7,000 faces, from a simple wink to `宇宙猫` (Space Cat), with new regional memes added every two weeks.

Open **Browse** above the results to explore 24 moods, 12 topics and five styles. Matching faces peek over the button as you pick, and **Surprise me** picks for you. To thank someone with an animal face, choose **thanks** and **animals**. Add **text only** to leave out emoji. You can page through every match or type a search to rank just the faces in your selection.

## How it works

Search for `겉으론 웃는데 속으론 빡침` ("smiling on the outside, furious on the inside") and you'll get the same `(◡‿◡)💢` from above. Each face is stored with a bilingual caption and multilingual tags so queries match by meaning across languages, while exact tag matches like `ㄱㅅ` (Korean for "thanks") get a small ranking boost.

Before deployment, Kaori turns each face's description into a compact list of numbers (a 768-byte `int8` vector) using [Google's EmbeddingGemma 2 on Cloudflare Workers AI](https://developers.cloudflare.com/changelog/post/2026-11-12-embeddinggemma-2-workers-ai/). The 7,000 vectors occupy 5.376 MB and fit inside one Cloudflare Worker. Browsing without a query needs no AI call. For an uncached search, the Worker embeds the query and uses a [122-byte WebAssembly SIMD module](apps/api/src/dot.wat) to compare several numbers per CPU instruction.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/architecture-dark.svg">
  <img alt="Kaori embeds the catalog before deployment and compares each new query with the stored vectors in a Cloudflare Worker." src="docs/architecture-light.svg" width="898">
</picture>

### Model and speed

Kaori runs on **EmbeddingGemma 2**, Google DeepMind's Gemma 4-based embedding model (270M text core, 768 dimensions) added to Cloudflare Workers AI in November 2026 to replace `embeddinggemma-300m`. On Kaori's own multilingual kaomoji queries, it outperformed `qwen3-embedding-0.6b` (**72.6%** vs **64.9%** top-5 hit rate) while keeping each vector 25% smaller ([model comparison](docs/wave0-summary.md#seed-500--unique-captions-and-the-exact-tag-bonus)).

Once the query vector is ready, a local benchmark ranked all 7,000 faces in a median **0.43 ms**. These [warm timings](docs/benchmark.md) include formatting the first ten results and exclude model inference, startup and network time.

| Path | Median | p95 |
| --- | ---: | ---: |
| **Semantic (122-byte Wasm SIMD)** | **0.43 ms** | **0.53 ms** |
| Keyword search (fallback) | 1.24 ms | 4.56 ms |

On 216 fixed regression queries, the 7,000-face and 4,965-face catalogs both found an accepted ID in the first five results **202 times** with semantic search and **194 times** with keyword search.

### Biweekly meme pipeline

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/biweekly-dark.svg">
  <img alt="Every two weeks, GitHub Actions scans 14 days of five-locale meme feeds and lead images, uses an LLM across four stages (extract memes, draft with reference images, blind 4-language labels, and editor pick), verifies each candidate deterministically with headless Chrome rendering and Top-5 search plus a category drop guard, then deploys the Worker with live smoke checks and commits the updated catalog to main." src="docs/biweekly-light.svg" width="898">
</picture>

Every two weeks, a [GitHub Actions workflow](.github/workflows/biweekly.yml) scans the past **14 days** of five-locale meme feeds via [biweekly.mjs](tools/factory/biweekly.mjs). The 7-stage pipeline separates judgment-heavy LLM steps from deterministic verification ([pipeline details](docs/growth.md#hosted-biweekly-updates)):

**LLM steps (4 stages)**
1. **Extract meme leads** — Pulls distinctive, searchable meme terms from recent dated articles.
2. **Draft with reference images** — Generates compact kaomoji while looking at each article's lead image, capturing the real pose or prop instead of guessing from text.
3. **Blind multilingual labeling** — Writes 4-language captions and 5-locale tags from the rendered image *without* seeing the meme title, so descriptions stay grounded in visible expression rather than meme lore.
4. **Editor pick** — Selects at most one natural reply per topic.

**Deterministic checks & publish**
- **Feed collection** — Scans robots-compliant RSS/article feeds within the 14-day window and extracts safe HTTPS lead images.
- **Headless Chrome render check** — Measures chat width and `.notdef` pixels so every face fits cleanly on one line with no missing-glyph boxes.
- **Search & category gate** — Checks that each candidate appears in the semantic top five for its gesture and in both search modes for its name. The job reports changes in accepted search results and stops if category coverage falls by more than two percentage points.
- **Deploy, smoke test & rollback** — Rebuilds the verified bundle, deploys the Worker, checks live five-locale search, and rolls back automatically if verification fails.

## CLI

Install once on Node.js 22+ to use either `kao` or `kaori`:

```sh
npm install -g @byungi/kaori
```

```console
$ kao "happy tears" -1
ヽ(；▽；)ノ

$ kao "宇宙猫" --lang en -n 1
 1. 🌌ฅ(◎ᆽ◎)ฅ🌌  [blank] galaxy cat stare · mind went blank

$ echo "Thanks for the review $(kao 'tysm' -1)"
Thanks for the review (づ｡•́ᴗ•̀｡)づ♡
```

Piped output prints one face per line, and `--json` returns the full API response. Run `kao --help` or see [docs/cli.md](docs/cli.md) for clipboard snippets and all flags.

## Raycast

[Install Kaori from the Raycast Store](https://www.raycast.com/byungi/kaori) for Raycast 2 on macOS.

While writing a message, open **Search Kaomoji** to browse recent memes or type `ㄱㅅ` to find a thank-you face. Press Return to paste the selected face into the active app, or ⌘C to copy it.

See [shortcuts, language settings and source installation](apps/raycast/README.md).

## HTTP API

No API key is required. Send a query to `/v1/search`:

```sh
curl -sG 'https://kaori.byungi.dev/v1/search' \
  --data-urlencode 'q=tysm' \
  --data 'display=localized' \
  --data 'lang=en' \
  --data 'limit=1'
```

```json
{
  "query": "tysm",
  "bundle_version": "2026.12.28.7000",
  "display_lang": "en",
  "mode": "semantic",
  "results": [
    {
      "id": "kao_0055",
      "text": "(づ｡•́ᴗ•̀｡)づ♡",
      "category": "grateful",
      "score": 0.7515,
      "category_label": "thanks",
      "tags": ["warm hug", "tysm", "sending love", "grateful"],
      "caption": "Tender downturned smile stretching both arms out for a warm heart hug"
    }
  ]
}
```

Use `limit` (1–40) to set the result count, `lang` (`auto`, `ko`, `en`, `ja`, `zh-hans`, `zh-hant`) to pick the display language, and `DNT: 1` to opt out of search telemetry. Full schema and `/v1/health` details are in [docs/data-contract.md](docs/data-contract.md#http-api).

Use `GET /v1/categories?lang=en` for localized labels and counts. To browse the matching faces in groups of 12, call `GET /v1/browse?lang=en&category=grateful&topic=animal&style=plain`. Pass the returned `next` value as `cursor` with the same filters for the next page.

## Local development

Requires Node.js 22+ and pnpm:

```sh
pnpm install --frozen-lockfile
pnpm dev:api
```

Open `http://127.0.0.1:8787` for local keyword search, or run `pnpm dev:web` in another terminal for the hot-reload UI at `http://127.0.0.1:5173`. Run `pnpm benchmark` to reproduce the offline search and timing numbers.

---

[Architecture](docs/architecture.md) · [Catalog](docs/growth.md) · [Roadmap](docs/roadmap.md) · [Privacy](docs/data-contract.md#telemetry-and-privacy) · [MIT](LICENSE) · [Source notices](NOTICE)
