# Kaori

Describe a reaction in your terminal and get a kaomoji you can paste into chat.

```console
$ npx @byungi/kaori "smiling politely while screaming inside" -1
(◡‿◡)💢
```

Search over 4,900 faces in English, Korean, Japanese, Simplified Chinese or Traditional Chinese. The CLI runs on Node.js 22+ and uses the same [search engine](https://github.com/skt-t1-byungi/kaori#how-it-works) as the web app, so you can start without an API key or a local model.

## Find a reaction

Install once to use either `kao` or `kaori`.

```sh
npm install -g @byungi/kaori
```

You can look up `Keyboard Cat` by name or describe what the cat is doing. The `-1` flag prints just the first face.

```console
$ kao "cat playing the piano" -1
♪ฅ(=^ω^=)ฅ🎹♫

$ kao "cat answering the phone" -1
☎️ฅ(=⊙ω⊙=)❓
```

Kaori uses [Google's EmbeddingGemma 2](https://developers.cloudflare.com/changelog/post/2026-11-12-embeddinggemma-2-workers-ai/) to match your words to captions and tags. For shorthand like `tysm`, faces with that exact tag get a small ranking boost.

## Read the results in your language

Kaori uses your query and terminal locale to choose the language for categories and tags. To look up `宇宙猫` (Space Cat) in Japanese and read the results in English, use `--lang en`.

```console
$ kao "宇宙猫" --lang en -n 1
 1. 🌌ฅ(◎ᆽ◎)ฅ🌌  [blank] galaxy cat stare · mind went blank
```

## Use a face in a script

When you pipe the output, you get one face per line. Use `--json` to keep the captions, tags and scores.

```console
$ echo "Tests passed $(kao 'happy tears' -1)"
Tests passed ヽ(；▽；)ノ
```

Run `kao --help` for all options or see the [CLI guide](https://github.com/skt-t1-byungi/kaori/blob/main/docs/cli.md) for clipboard examples.

[Web app](https://kaori.byungi.dev/en/) · [Source](https://github.com/skt-t1-byungi/kaori)
