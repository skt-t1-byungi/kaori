# Catalog factory

Use this guide to inspect, rebuild or evaluate a catalog. To collect new faces without changing the checked-in source or bundle, see [catalog growth](growth.md).

## Which files to edit

| Path | Purpose |
| --- | --- |
| [`data/factory/catalog.jsonl`](../data/factory/catalog.jsonl) | Current source. Each line contains an `item` and may include `lookup` terms and `refs` pointing to the original source. |
| [`data/published/`](../data/published/) | The Worker imports the catalog, packed vectors and manifest together. Check the [manifest](../data/published/manifest.json) for the version and count in this checkout. |
| [`data/factory/eval_golden.jsonl`](../data/factory/eval_golden.jsonl) | Ordered questions with accepted IDs and categories for Korean, English, Japanese, Simplified Chinese and Traditional Chinese. |
| [`seed_500.json`](../data/factory/seed_500.json) and [fixtures](../tools/factory/growth/fixtures/) | Archived 500-item reference for regression tests, the original expansion and the recorded pilot. Preserve it across routine catalog changes. |

Edit the source JSONL. Keep existing IDs stable even when there are gaps in the numbering. Preserve source references and the [notices](../NOTICE). The [builder](../tools/factory/build-bundle.mjs) hashes the exact source bytes, including line endings. Use LF.

The initial expansion targeted 5,000 faces. The catalog has no fixed item limit. As it grows, check the [benchmark](benchmark.md) and [Worker deployment size](release.md#check-a-clean-checkout) before release.

- Write a distinct Korean sentence followed by an English sentence. Describe what changes the meaning of a face, such as its eyes, posture, intensity or a prop.
- Put colloquial terms such as `ㄱㅅ`, `tysm` and `あざす` in the relevant locale's tags. The embedding uses the caption and original tags. The builder derives Traditional Chinese tags from Simplified Chinese and merges any original Traditional Chinese tags.
- Use `lookup` for a display or search alias. Each entry contains `lang`, `term` and optionally `replace`, which must name an existing tag. These edits apply after the conversion and stay out of the embedding text.
- Check legibility at 14 px in a 220 px chat bubble. The [bundle contract](data-contract.md#integrity-and-evaluation) covers duplicate faces and captions, disallowed characters, rendering metadata and vector integrity.

## Rebuild offline

After installing dependencies, run these commands from the repository root. Use an absolute output path because the validator runs inside the contract package. The temporary build leaves the checkout's data untouched.

```sh
pnpm validate:bundle
pnpm factory:eval -- --gate

bundle=$(mktemp -d)
pnpm factory:bundle -- --output="$bundle"
pnpm validate:bundle "$bundle"
pnpm factory:eval -- --input="$bundle" --baseline=data/published/manifest.json --gate --stamp
pnpm validate:bundle "$bundle"
```

When source and settings match, the builder checks the reconstructed catalog and packed vectors against the manifest and reuses the vectors. The evaluator reuses [frozen query vectors](../tools/factory/growth/fixtures/questions.int8) for matching questions and settings. Otherwise both tools look for a matching local cache and stop on a miss unless you explicitly pass `--live`.

**Without `--output`, the builder writes to `data/published/`.** The evaluator's `--stamp` updates the manifest in `--input`, which also defaults to `data/published/`. Omit `--stamp` to inspect scores without changing the manifest. Use `--out=path.json` for a separate score file.

## Regression checks

The [gate](../tools/factory/eval-gate.mjs) compares exact-item and category Hit@5 and MRR@10. By default, a drop of more than one percentage point in any of these four scores fails the check. The gate runs before stamping.

- `--gate` alone compares the computed scores with the input bundle's own manifest. For a changed catalog, pass the previous scored manifest via `--baseline` as in the example above.
- The ordered questions, answers and evaluation protocol must match. To compare different catalog sizes, both score records need matching `protocol_sha256` values. Re-evaluate older baselines at their original size first.
- To test ranking without the exact-tag bonus, run `pnpm factory:eval -- --boost=0`. Use `--questions=path.jsonl` for another evaluation set with labeled examples in all five locales. The evaluator rejects stamping with a changed bonus or an alternate questions path.

The standalone gate checks semantic ranking. The [growth tools](growth.md) also check keyword search and per-locale results.

## Live embeddings

Only use `--live` with `factory:bundle` or `factory:eval` when you intend to send data to Workers AI and have checked account usage. A cache miss can send the entire document or query set. The growth tools' usage checks do not apply to these commands. The builder's `--no-cache` skips both packed-vector reuse and its local cache.

[Credential discovery](../tools/factory/embeddings.mjs) reads `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` from the environment, then the root `.env`. Without a token it tries an existing [Wrangler session](https://developers.cloudflare.com/workers/wrangler/commands/general/). With no account ID, it selects an account only if exactly one is accessible. Keep credentials out of version control.

For an isolated experiment, pass `--seed=path.jsonl` and `--output` to the builder. It also accepts a JSON array of items. The default preset is `embeddinggemma-2`. Examples of alternate settings include `--model=bge-m3` and `--dims=512`. Assign a distinct `--bundle-version=YYYY.MM.DD` or a version with a numeric suffix when preparing a new release.

<a id="review"></a>

## Review candidates locally

Run `pnpm review` and visit [the workbench](http://127.0.0.1:4174). Use `--open` to launch a browser or `--port=4175` to choose another port. The read-only catalog tab searches the checked-in catalog even when the queue is empty.

The workbench reads the [Raycast inbox](../apps/raycast/README.md) at `~/.kaori/inbox.jsonl` by default. Use `--inbox` for a custom or older path. For example, `pnpm review --inbox=data/factory/inbox.jsonl` opens a legacy repository inbox if you have one. `--candidates` overrides `--inbox` and accepts a JSON array or JSONL rows with fields such as `text`, `query` and `note`.

The four panes simulate light and dark Slack messages, a mobile chat bubble and a monospace terminal. Diagnostics show width, line count, text checks, duplicates and nearby faces. Catalog entries use vector neighbors when available. Unembedded candidates use character pairs and keyword matches.

| Key | Action |
| --- | --- |
| K | Keep |
| 1–5 | Reject as broken, too long, cringe, duplicate or vague, respectively |
| E | Edit, then press Enter to keep or Escape to cancel |
| Z | Undo the last decision in this session |
| Space | Copy the face |

**Review changes the selected queue and decision log.** The workbench appends each decision to `~/.kaori/taste_memory.jsonl` (override with `--memory`) before removing the row from the queue. Undo updates both files. Queries and notes can appear in plain text. Keep these files private. A keep decision leaves the catalog and bundle unchanged.

## Monthly review

The [hosted biweekly update](growth.md#hosted-biweekly-updates) handles meme discovery. Monthly review of search telemetry stays separate. The [telemetry report](../tools/factory/telemetry-report.sql) can identify a query, locale and score bucket with at least three `zero_hit` or `low_score` events in 30 days. Review those gaps separately from inbox submissions and optional public trend leads. The historical [Wave 0A decisions](../data/factory/taste_memory.jsonl) are archived separately from the local log.
