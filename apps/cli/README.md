# @byungi/kaori

Find a kaomoji for a mood, a joke or an awkward moment. Describe it in English, Korean, Japanese, Simplified Chinese or Traditional Chinese. [Kaori](https://kaori.byungi.dev) searches its catalog and returns faces you can paste into a message.

```console
$ kaori "smiling politely while screaming inside" -1
(◡‿◡)💢
```

Results can change as the catalog grows.

## Install

Use Node.js 22 or later. One install gives you two equivalent commands, `kaori` and `kao`.

```sh
npm install --global @byungi/kaori
kaori --version
kao "trying not to laugh"
```

For a single search, run `npx @byungi/kaori "happy tears" -1`. The public API needs no API key.

## Search

```sh
kaori "waving from behind a door" -n 3
kao "겉으론 웃는데 속으론 빡침" -1
kao "おつかれさま" --lang ja
kao "偷偷开心" --lang zh-hans
kao "有點尷尬" --lang zh-hant
kao "" -n 5
kao -- "-_-"
```

An empty string requests suggestions. Running the command without a query prints help. Use `--` before a query that starts with a dash.

In a terminal, each row shows the result number, face, category and up to three tags. Set `NO_COLOR=1` to keep the columns without styling. When you pipe or redirect the output, you get one face per line.

By default, the API uses your query and terminal locale to choose a language for categories, tags and captions. Use `--lang` to fix the result language. For example, `kao "おつかれさま" --lang en` shows English labels for a Japanese search.

| Option | Effect |
| --- | --- |
| `-1`, `--first` | Request one result and print just the face. Overrides the result count. |
| `-n`, `--limit <count>` | Request 1–20 results. The default is 8. |
| `-l`, `--lang <locale>` | Choose `auto` (default), `ko`, `en`, `ja`, `zh-hans` or `zh-hant`. You can search in any supported language. |
| `-p`, `--plain` | Print just the faces, one per line, even in a terminal. |
| `-j`, `--json` | Print the full API response. Takes precedence over plain text output, including with `-1`. |
| `-u`, `--url <base>` | Choose the API base URL for this request. |
| `-h`, `--help` | Show help and examples. |
| `-v`, `--version` | Print the installed version. |

## Use a result in another app

Kaori writes to standard output. For a clipboard copy, pass a match to your system's clipboard tool. These examples leave the clipboard alone if the search fails or finds nothing.

```sh
# macOS
face=$(kao "thank you" -1) && [ -n "$face" ] && printf '%s' "$face" | pbcopy

# Linux on Wayland, with wl-clipboard installed
face=$(kao "thank you" -1) && [ -n "$face" ] && printf '%s' "$face" | wl-copy
```

```powershell
# Windows PowerShell
$face = kao "thank you" -1
if ($LASTEXITCODE -eq 0 -and $face) { Set-Clipboard -Value $face }
```

## Script a search

```sh
kaori "good morning" --json -n 3
kaori "good morning" -1 --json | jq -r '.results[0].text // empty'
```

JSON includes `query`, `mode`, `bundle_version` and `results`. The search mode is `semantic`, `lexical-fallback` (keyword matches) or `default` (suggestions). Each result includes `id`, `text`, `score`, `category` and `tags`, and may include a `caption`. Use the stable `category` key in scripts. Servers with localization support also return `display_lang` for the whole response and can provide a translated `category_label` for each result.

- Exit code **0** means success, including no matches. An empty result produces no plain text or an empty `results` array in JSON.
- Exit code **1** indicates a network failure, a 15-second timeout, an HTTP error or an invalid response.
- Exit code **2** indicates invalid arguments or API configuration.

Diagnostics go to standard error. Scripts can read standard output directly.

## API and privacy

The CLI sends the query, result limit, language preference and available locale hint to `https://kaori.byungi.dev/v1/search` in a GET request by default. It reads the first nonempty value of `LC_ALL`, `LC_MESSAGES` and `LANG`, omitting the encoding and any modifier. For example, `ja_JP.UTF-8` becomes `ja-JP`. The CLI skips the locale hint for `C` and `POSIX`.

The server may use an embedding model for search and record search telemetry. Avoid secrets and personal information. Your shell may also retain the command in its history.

Set `DO_NOT_TRACK=1` to send a `DNT: 1` header asking the API to skip search telemetry. Your query still goes to the server for processing.

To use a local or self-hosted API, give the base URL without `/v1/search`. The `--url` flag takes precedence over `KAORI_API_URL`. Use HTTP or HTTPS without embedded credentials, query parameters or a fragment.

```sh
kaori "happy" --url http://127.0.0.1:8787
KAORI_API_URL=http://127.0.0.1:8787 kao "happy" --json
```

## License

[MIT](https://github.com/skt-t1-byungi/kaori/blob/main/LICENSE)
