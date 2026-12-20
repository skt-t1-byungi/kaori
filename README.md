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

The catalog includes over 4,900 faces, from a simple wink to `宇宙猫` (Space Cat), with new regional memes added every two weeks.

## How it works

Search for `겉으론 웃는데 속으론 빡침` ("smiling on the outside, furious on the inside") and you'll get the same `(◡‿◡)💢` from above. Each face is stored with a bilingual caption and multilingual tags so queries match by meaning across languages, while exact tag matches like `ㄱㅅ` (Korean for "thanks") get a small ranking boost.

Before deployment, Kaori turns each face's description into a compact list of numbers (a 768-byte `int8` vector) using [Google's EmbeddingGemma 2 on Cloudflare Workers AI](https://developers.cloudflare.com/changelog/post/2026-11-12-embeddinggemma-2-workers-ai/). At 768 bytes per face, the current catalog is about 3.8 MB, leaving room to grow to roughly 15,000 faces inside a single Cloudflare Worker with no external vector database. When a search isn't already cached, the Worker embeds just that query and uses a [122-byte WebAssembly SIMD module](apps/api/src/dot.wat) to compare several numbers per CPU instruction across the whole catalog.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/architecture-dark.svg">
  <img alt="Kaori embeds the catalog before deployment and compares each new query with the stored vectors in a Cloudflare Worker." src="docs/architecture-light.svg" width="898">
</picture>

### Model and speed

Kaori runs on **EmbeddingGemma 2**, Google DeepMind's Gemma 4-based embedding model (270M text core, 768 dimensions) added to Cloudflare Workers AI in November 2026 to replace `embeddinggemma-300m`. On Kaori's own multilingual kaomoji queries, it outperformed `qwen3-embedding-0.6b` (**72.6%** vs **64.9%** top-5 hit rate) while keeping each vector 25% smaller ([model comparison](docs/wave0-summary.md#seed-500--unique-captions-and-the-exact-tag-bonus)).

Once the query vector is ready, scoring all 4,938 packed vectors in memory takes less than a millisecond (local benchmark, excluding model inference and network time; [details](docs/benchmark.md)):

| Path | Median | p95 |
| --- | ---: | ---: |
| **Semantic (122-byte Wasm SIMD)** | **0.29 ms** | **0.32 ms** |
| Keyword search (fallback) | 0.73 ms | 2.55 ms |

In a local Worker CPU trial (216 uncached requests), the Wasm SIMD scorer cut average request CPU time from **4.86 ms** (plain JS) to **1.99 ms**.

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
- **Search & category gate** — Embeds candidates with `EmbeddingGemma 2`, keeps only faces that rank in Top-5 for both their gesture description and meme name, and runs a regression check so new additions do not push existing results out of Top-5.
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
  "bundle_version": "2026.12.20.4947",
  "display_lang": "en",
  "mode": "semantic",
  "results": [
    {
      "id": "kao_0055",
      "text": "(づ｡•́ᴗ•̀｡)づ♡",
      "category": "grateful",
      "score": 0.7551,
      "category_label": "thanks",
      "tags": ["warm hug", "tysm", "sending love", "grateful"],
      "caption": "Tender downturned smile stretching both arms out for a warm heart hug"
    }
  ]
}
```

Use `limit` (1–40) to set the result count, `lang` (`auto`, `ko`, `en`, `ja`, `zh-hans`, `zh-hant`) to pick the display language, and `DNT: 1` to opt out of search telemetry. Full schema and `/v1/health` details are in [docs/data-contract.md](docs/data-contract.md#http-api).

## Local development

Requires Node.js 22+ and pnpm:

```sh
pnpm install --frozen-lockfile
pnpm dev:api
```

Open `http://127.0.0.1:8787` for local keyword search, or run `pnpm dev:web` in another terminal for the hot-reload UI at `http://127.0.0.1:5173`. Run `pnpm benchmark` to reproduce the offline search and timing numbers.

---

[Architecture](docs/architecture.md) · [Catalog](docs/growth.md) · [Roadmap](docs/roadmap.md) · [Privacy](docs/data-contract.md#telemetry-and-privacy) · [MIT](LICENSE) · [Source notices](NOTICE)
