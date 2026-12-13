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

The catalog includes over 4,900 faces, from a simple wink to `宇宙猫` (Space Cat). The [biweekly update](docs/growth.md#hosted-biweekly-updates) checks that each new meme is searchable both by name and by a description of the scene.

## How it works

Search for `겉으론 웃는데 속으론 빡침` ("smiling on the outside, furious on the inside") and you'll get the same `(◡‿◡)💢` from above. Its caption describes the closed eyes, gentle smile and throbbing vein, while tags like `forced smile` and `passive aggressive` capture the tone.

Kaori uses [Google's EmbeddingGemma 2 on Cloudflare Workers AI](https://developers.cloudflare.com/changelog/post/2026-11-12-embeddinggemma-2-workers-ai/) to match descriptions across languages. The [ranker](apps/api/src/search.ts) adds 0.05 to a face's score when the query matches a whole tag, which helps with shorthand like `ㄱㅅ` (Korean for "thanks"). If Workers AI is unavailable, Kaori searches the tags and captions directly.

In a [benchmark with 500 faces and 168 queries](docs/wave0-summary.md#seed-500--unique-captions-and-the-exact-tag-bonus), EmbeddingGemma 2 reached a **72.6% top-five hit rate**, compared with **64.9%** for Qwen3 Embedding 0.6B. Both models used the same tag boost, and EmbeddingGemma's vectors took up 25% less space.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/architecture-dark.svg">
  <img alt="Kaori embeds the catalog before deployment and compares each new query with the stored vectors in a Cloudflare Worker." src="docs/architecture-light.svg" width="898">
</picture>

Kaori turns each caption and its tags into a 768-byte vector before deployment, so on a cache miss the Worker only needs to embed your query. A [122-byte WebAssembly module](apps/api/src/dot.wat) then uses SIMD to compare that vector with every face in memory.

In a [local benchmark on 4,938 faces](docs/benchmark.md), the median time to rank results in memory was **0.29 ms**, excluding model inference and network time.

## CLI

The first search prints just the face. The second lists three matches for Space Cat with English tags.

```sh
npm install -g @byungi/kaori
kao "happy tears" -1
kao "宇宙猫" --lang en -n 3
```

The package installs both `kao` and `kaori` on Node.js 22+. See the [CLI guide](docs/cli.md) for clipboard and scripting examples.

## Raycast

Open **Search Kaomoji** to browse newly added memes or type `ㄱㅅ` to find a way to say thanks. Press Return to paste the selected face into the active app or ⌘C to copy it.

[Run from source in Raycast 2 for macOS](apps/raycast/README.md#run-from-source) · [Store submission](https://github.com/raycast/extensions/pull/35049)

## HTTP API

Bots and shortcuts can use the [same API as the web app](docs/data-contract.md#http-api) without a key. [See the JSON response for `tysm`](https://kaori.byungi.dev/v1/search?q=tysm&display=localized&lang=en&limit=1).

---

[Architecture](docs/architecture.md) · [Catalog](docs/growth.md) · [Local development](docs/data-contract.md#local-development-and-self-hosting) · [Roadmap](docs/roadmap.md) · [Privacy](docs/data-contract.md#telemetry-and-privacy) · [MIT](LICENSE) · [Source notices](NOTICE)
