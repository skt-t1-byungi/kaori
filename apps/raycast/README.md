# Kaori – Semantic Kaomoji Search

[Install Kaori from the Raycast Store](https://www.raycast.com/byungi/kaori) and open **Search Kaomoji** in Raycast 2 for macOS. Describe the moment in English, Korean, Japanese, or Chinese and press **Return** to paste a face into the active app. No Kaori account or API key is required.

Before you type, **Recently Added Memes** shows up to three named reactions from Kaori's latest catalog update. If there are no new entries in your result language, the list opens on the usual picks.

Try `smiling politely while screaming inside`, `겉으론 웃는데 속으론 빡침`, `笑顔だけど内心ブチギレ`, or `表面微笑内心崩溃`. Kaori can match the meaning of a whole phrase, including slang like `tysm` and `ㄱㅅ`. When semantic search is unavailable, the server can match words in tags and captions.

| Shortcut | Action |
| --- | --- |
| Return | Paste the selected kaomoji. |
| ⌘C | Copy it to the clipboard. |
| ⌘I | Save the selected face and search to your local inbox. With no matches, save just the search. |
| ⇧⌘I | Add a face or a search with an optional note. |

## Run from source

Open Raycast 2 on macOS. From the repository root, use Node.js 22 or later and the pnpm version in [package.json](../../package.json).

```sh
pnpm install --frozen-lockfile
pnpm --filter @kaori/contract build
pnpm --filter ./apps/raycast dev
```

Keep the development command running while you try **Search Kaomoji**. For a local install file, follow the [standalone build instructions](STORE.md#build-a-standalone-copy).

## Preferences and privacy

- **Result Language** controls recent meme picks, categories, tags, and captions. In **Auto**, the opening list uses your Mac’s locale and falls back to English for unsupported languages. As you type, Kaori also considers the language of your query. Choose a specific language to keep it fixed even when searching in another language. Hover over a category to see its caption.
- **API Base URL** defaults to [Kaori](https://kaori.byungi.dev). Searches send your text, result language preference, and device locale to this server as you type, after a short pause. The server can use Cloudflare Workers AI to match the meaning of your search. A server you host yourself must be recent enough to include the `/v1/raycast` route. Use a trusted server and avoid entering sensitive information. Requests include `DNT: 1`. Copying and pasting send no events.
- Kaori caches the opening list locally for up to one hour and search results for up to 24 hours. It skips caching when it detects sensitive text, the server requests `no-store`, or results come from the keyword fallback.
- **Local Inbox File** defaults to `~/.kaori/inbox.jsonl`. Set an absolute path or one starting with `~/` to change it. Each save appends a line of plain text JSON containing a timestamp, source, query, and any face or note you included. The extension keeps these entries on your Mac. You can edit or delete the file at any time.
