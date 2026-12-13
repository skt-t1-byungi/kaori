# Preparing Kaori for the Raycast Store

## Build a standalone copy

Run these commands from the repository root with the workspace dependencies installed. The default output is `apps/raycast/dist/store`. To use a different directory, pass an absolute path after `run store`.

```sh
pnpm --filter ./apps/raycast run store
cd apps/raycast/dist/store
npm ci
npm run lint
npm run build
npm test
npm run bundle
```

The [exporter](store.mjs) includes readable TypeScript for the three shared modules, flattens the TypeScript configuration and creates an npm lockfile. Reusing a generated directory refreshes those files and preserves captures in `metadata/`. Keep the lockfile, English README, changelog, license, assets, configuration, tests and code in the submission. Exclude `dist/`, `node_modules/` and `raycast-env.d.ts`.

Use `dist/kaori.rayext` from the standalone directory for a local install. The bundle script scopes its temporary directory to the project to keep local user paths out of source maps. The Store reviews the source.

## Confirm in Raycast 2 on macOS

1. Compare the manifest author, `byungi`, to the account that will submit the extension. `ray lint` can check that a username exists. To confirm ownership, sign in and check `npx ray profile`. See [preparing an extension](https://developers.raycast.com/basics/prepare-an-extension-for-store).
2. In the standalone directory, run `npm run dev` to open the command in Raycast. The isolated build above uses `-o dist`. Stop development mode and run `npx ray build -e dist` to check a [production build](https://developers.raycast.com/information/developer-tools/cli) in the app.
3. Open **Search Kaomoji**. Check suggestions on empty input, language preferences and sample searches from the [README](README.md). Paste into a scratch document with Return, then check ⌘C. Use a temporary **Local Inbox File** for ⌘I and ⇧⌘I and inspect the resulting JSONL. Restore the preference afterward.
4. Capture the real window in development mode with **Capture Window → Save to Metadata**. Good views include a sentence search, the actions menu and the note form. Remove personal details and rerun `npm run lint`. Include a brief recording or screenshots of the interaction as described in the [pull request template](https://github.com/raycast/extensions/blob/main/.github/pull_request_template.md).

## Submission notes

Check the [extension guidelines](https://manual.raycast.com/extensions-guidelines) and related work such as [Kaomoji Search](https://www.raycast.com/yalishanda/kaomoji-search) and [this proposal](https://github.com/raycast/extensions/pull/32738). Include real examples and explain the searches the command supports.

> Kaori matches a description of a situation to Japanese text faces. Try “smiling politely while screaming inside” or “겉으론 웃는데 속으론 빡침”. The Kaori API supports English, Korean, Japanese and both Chinese scripts. Users can choose a language for categories, tags and captions and save missing searches, faces or notes to a local JSONL inbox. Searches send Do Not Track. Copying and pasting send no events. No Kaori account or API key is required.

[Publishing](https://developers.raycast.com/basics/publish-an-extension) creates a public GitHub pull request. After approval to submit, use a clean, committed standalone checkout and run `npm run publish` there, or submit the source under `extensions/kaori/` in a fork of the official extensions repository. Wait for Store approval and verify the actual listing before enabling its link on the site.
