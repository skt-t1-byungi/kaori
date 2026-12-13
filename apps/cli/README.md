# Kaori

Find a kaomoji from your terminal. Try it with Node.js 22+ and no API key.

```console
$ npx @byungi/kaori "smiling politely while screaming inside" -1
(◡‿◡)💢
```

Install once to use `kao` or `kaori` anywhere.

```sh
npm install -g @byungi/kaori
```

| Try it | Example match |
| --- | --- |
| `kao "happy tears" -1` | `ヽ(；▽；)ノ` |
| `kao "ㄴㅇㄱ" -1` | `ㄴ(°ᗝ°)ㄱ` |
| `kao "宇宙猫" -1` | `🌌ฅ(◎ᆽ◎)ฅ🌌` |

Search in English, Korean, Japanese or Chinese. Want English tags for a Japanese meme? Try `kao "宇宙猫" --lang en`.

Pipe results to get one face per line, or use `--json` for scripts. Run `kao --help` for all options.

[Web app](https://kaori.byungi.dev/en/) · [Clipboard examples and CLI reference](https://github.com/skt-t1-byungi/kaori/blob/main/docs/cli.md) · [Source](https://github.com/skt-t1-byungi/kaori)
