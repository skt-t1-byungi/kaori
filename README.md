<div align="center">

# Kaori

**A search engine for kaomoji**

Type `smiling politely while screaming inside`<br>
Send **`(◡‿◡)💢`**

**[Try Kaori](https://kaori.byungi.dev/en/)** · [CLI](#cli) · [Raycast](#raycast) · [API](#http-api)

</div>

Describe the moment, name a meme, or type the shorthand you use with friends. Kaori searches over 4,900 faces. Tap one to copy it.

| Try a search | What you might send |
| --- | --- |
| [English](https://kaori.byungi.dev/en/) · `Absolute Cinema` | `🖐(˘▿˘)🤚` |
| [한국어](https://kaori.byungi.dev/) · `이불 밖은 위험해` | `❄️(っ˘ω˘)[▓▓]❄️` |
| [日本語](https://kaori.byungi.dev/ja/) · `おつかれさま` | `( ˘▽˘)っ旦` |
| [简体中文](https://kaori.byungi.dev/zh-hans/) · `地铁老人看手机` | `🚇(ಠ_ಠ)ゞ📱` |
| [繁體中文](https://kaori.byungi.dev/zh-hant/) · `有點尷尬` | `(；・ω・)` |

Prefer the keyboard? Press `/` to search, pick a face with the arrow keys and press Return to copy.

## How it works

Try `겉으론 웃는데 속으론 빡침`. It finds the same smile as the English phrase above. The caption describes the closed eyes and the throbbing vein. Tags like `forced smile` and `킹받네` capture when you might send it.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/architecture-dark.svg">
  <img alt="Kaori embeds the catalog before deployment and compares each new query with the stored vectors in a Cloudflare Worker." src="docs/architecture-light.svg" width="898">
</picture>

Kaori uses [EmbeddingGemma 2](docs/wave0-summary.md#seed-500--unique-captions-and-the-exact-tag-bonus) to turn each caption and its tags into a **768-byte vector** before deployment. On a cache miss, the Worker embeds just your query. A [122-byte WebAssembly module](apps/api/src/dot.wat) scores the entire catalog in memory using SIMD.

An exact tag match gives short searches like `ㄴㅇㄱ` a boost. If the model is unavailable, [keyword search](apps/api/src/search.ts) takes over. The [offline benchmark](docs/benchmark.md) tests both paths, including how well they handle everyday situations in five locales.

## CLI

```sh
npm install -g @byungi/kaori
kao "happy tears" -1
```

Use `kao` or `kaori` on Node.js 22+. [Choose a result language, copy a face or get JSON](docs/cli.md).

## Raycast

[Run Kaori in Raycast 2 for macOS](apps/raycast/README.md#run-from-source). Open **Search Kaomoji** and press Return to paste into the active app or ⌘C to copy.

## HTTP API

[Try a live search for `tysm`](https://kaori.byungi.dev/v1/search?q=tysm&display=localized&lang=en&limit=1) or use the [API](docs/data-contract.md#http-api) in a bot or shortcut. No API key required.

---

[Architecture](docs/architecture.md) · [Catalog](docs/growth.md) · [Local development](docs/data-contract.md#local-development-and-self-hosting) · [Roadmap](docs/roadmap.md) · [Privacy](docs/data-contract.md#telemetry-and-privacy) · [MIT](LICENSE) · [Source notices](NOTICE)
