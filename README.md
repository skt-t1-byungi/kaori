<div align="center">

# Kaori

**``(=´ω`*=)♥``**

**Find a kaomoji for the moment.**<br>
Describe how you feel, then tap a face to copy it.

**[Try Kaori](https://kaori.byungi.dev/en/)** · [How it works](#how-it-works) · [Search quality](#search-quality)

[한국어](https://kaori.byungi.dev/) · [English](https://kaori.byungi.dev/en/) · [日本語](https://kaori.byungi.dev/ja/) · [简体中文](https://kaori.byungi.dev/zh-hans/) · [繁體中文](https://kaori.byungi.dev/zh-hant/)

</div>

## Try a search

| What you type | What you might send |
| --- | --- |
| `smiling politely while screaming inside` | `(◡‿◡)💢` |
| `퇴근하고 싶다` | `ᕕ( ᐛ )ᕗ` |
| `おつかれさま` | `( ˘▽˘)っ旦` |
| `偷偷开心` | `(≧ڡ≦*)` |
| `有點尷尬` | `(=・_・;=)` |

Try the first one in Korean, too. `겉으론 웃는데 속으론 빡침` finds the same smile.

## Ways to use Kaori

| Where | Try it |
| --- | --- |
| [Web](https://kaori.byungi.dev/en/) | Press `/` to search, use the arrow keys to pick a face and press Return to copy it. |
| [CLI](#cli) | `kao "waving from behind a door" -1` prints `\|ω･)و ̑̑`. |
| [Raycast](#raycast) | Open **Search Kaomoji**, type `ㄱㅅ` (thanks) and press Return to paste into the active app. |
| [HTTP API](#http-api) | [Search for `tysm`](https://kaori.byungi.dev/v1/search?q=tysm&lang=en&limit=1) from a browser, bot or shortcut without an API key. |

## How it works

Why does “smiling politely while screaming inside” bring up `(◡‿◡)💢`? Its catalog entry describes the calm smile and the bulging vein. Tags like `forced smile` and `this is fine` give Kaori more clues about when you'd use it.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/architecture-dark.svg">
  <img alt="Kaori embeds the catalog before deployment and compares each new query with the stored vectors in a Cloudflare Worker." src="docs/architecture-light.svg" width="898">
</picture>

1. **Index the catalog.** Before deployment, Kaori turns each face's bilingual caption and tags into a vector that represents their meaning.
2. **Rank the faces.** On a cache miss, the Worker embeds your query with the same model and compares it with every vector in memory. Short queries like `ㄱㅅ` give faces with that exact tag a small boost.
3. **Fall back to keywords.** If the input filter flags a query, Kaori skips the model and searches the text directly. It also uses keyword search when Workers AI is unavailable.

### Embedding model

| Setting | Kaori's configuration |
| --- | --- |
| Model | [Google EmbeddingGemma 2](https://developers.cloudflare.com/workers-ai/models/embeddinggemma-2/) on Cloudflare Workers AI (`@cf/google/embeddinggemma-2`) |
| Storage | 768 dimensions packed as `int8`, or 768 bytes per face. The vectors for all 4,842 faces fit in 3.55 MiB. |
| Ranking | [In-memory dot product](apps/api/src/search.ts) with a 0.05 bonus for a whole-tag match in any supported language. |

In our [first comparison on 500 faces and 168 queries](docs/wave0-summary.md#seed-500--unique-captions-and-the-exact-tag-bonus), EmbeddingGemma 2 returned an accepted face in the top five for **72.6%** of queries. Qwen3 Embedding 0.6B reached **64.9%** with the same tag bonus.

### Search quality

We tested both search modes on [4,842 faces](data/published/manifest.json) (2026.12.13.4842) using [216 queries across five locales](data/factory/eval_golden.jsonl). For each query, we checked whether an accepted face came first or appeared anywhere in the top five.

| Search mode | First result | Top five |
| --- | ---: | ---: |
| Semantic search with tag bonus | **167 (77.3%)** | **203 (94.0%)** |
| Keyword fallback | 152 (70.4%) | 195 (90.3%) |

Run `pnpm benchmark` to [reproduce the comparison](tools/factory/benchmark.mjs) offline. The [live service](https://kaori.byungi.dev/v1/health) may use a different catalog.

## Setup and examples

### CLI

Install [@byungi/kaori](https://www.npmjs.com/package/@byungi/kaori) with Node.js 22 or later.

```sh
npm install -g @byungi/kaori
```

```console
$ kao "이불 속에서 나오기 싫어" -1
(¦3[▓▓]

$ kaori "퇴근하고 싶다" -1
ᕕ( ᐛ )ᕗ
```

Both commands support [plain text and JSON](apps/cli/README.md). Pipe the output to get one face per line or use `--json` in a script.

<details>
<summary>Install the CLI from source</summary>

From the repository root, use a current Node.js LTS release and the pnpm version in [package.json](package.json).

```sh
pnpm install --frozen-lockfile
(cd apps/cli && npm pack)
npm install --global ./apps/cli/byungi-kaori-0.1.0.tgz
```

</details>

### Raycast

In [Raycast 2 for macOS](apps/raycast/README.md), press Return to paste or ⌘C to copy.

<details>
<summary>Install the extension from source</summary>

Open Raycast, then run these commands from the repository root.

```sh
pnpm install --frozen-lockfile
pnpm --filter @kaori/contract build
pnpm --filter ./apps/raycast dev
```

</details>

### HTTP API

```sh
curl -G 'https://kaori.byungi.dev/v1/search' -H 'DNT: 1' \
  --data-urlencode 'q=happy tears' -d 'limit=3' -d 'lang=en'
```

All clients send queries to the server. Kaori may send eligible queries to Workers AI and record search and copy events. Avoid sensitive input. Send `DNT: 1` or `Sec-GPC: 1` to opt out of event recording. [API reference](docs/data-contract.md#http-api) · [Privacy](docs/data-contract.md#telemetry)

<details>
<summary>Run the web app and API locally</summary>

```sh
pnpm install --frozen-lockfile
pnpm dev:api
```

Open [localhost on port 8787](http://127.0.0.1:8787/) for keyword search. For hot reload, run `pnpm dev:web` in another terminal and open [port 5173](http://127.0.0.1:5173/).

</details>

---

[Architecture](docs/architecture.md) · [Catalog](docs/catalog-factory.md) · [Roadmap](docs/roadmap.md) · [MIT](LICENSE) · [Source notices](NOTICE)
