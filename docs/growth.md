# Hosted Biweekly Meme Pipeline

Kaori refreshes its catalog every two weeks via a single 7-stage hosted pipeline in [`tools/factory/biweekly.mjs`](../tools/factory/biweekly.mjs) and [`tools/factory/biweekly/`](../tools/factory/biweekly/).

## Pipeline Architecture (S1–S7)

| Stage | Module | Role |
| --- | --- | --- |
| **S1 · Precheck & Live Feed Scan** | [`biweekly/sources.mjs`](../tools/factory/biweekly/sources.mjs), [`biweekly/pipeline.mjs`](../tools/factory/biweekly/pipeline.mjs) | Verifies the published bundle hashes (`loadCurrentBundle()`), production `/v1/health`, and Cloudflare Workers AI free-tier capacity (`<= 7,900` neurons), then scans 5-locale public meme feeds (14-day window, robots-compliant, decomposing per-meme `kmeme` cards and following dated detail pages), extracts safe HTTPS lead image URLs, and balances articles round-robin across hosts up to `24` per locale. |
| **S2 · Meme Extraction (LLM #1, text)** | [`biweekly/pipeline.mjs`](../tools/factory/biweekly/pipeline.mjs) | Scans every report in 16-page batches to extract up to 10 distinctive, searchable meme terms + verbatim usage excerpts per batch, filtering out templates (`~`, `OO`, `POV:`), emoji headlines, duplicates, and recently published memes, capped at `12` new leads per locale. |
| **S3 · Image-Guided Drafting (LLM #2, vision)** | [`biweekly/pipeline.mjs`](../tools/factory/biweekly/pipeline.mjs), [`biweekly/render.mjs`](../tools/factory/biweekly/render.mjs) | Lazily fetches missing lead images for single-topic RSS/digest articles (robots-compliant, SSRF-guarded, skipping shared roundup banners), composes `640×240*rows` thumbnail contact sheets (`T1..TN`), and drafts 1–2 compact single-line kaomoji per topic (balancing 1 pure emoji-free kaomoji and 1 integrated-prop variant while avoiding literal word-to-emoji clichés). Falls back cleanly to text-only if an image is unavailable. |
| **S4 · Single-Chrome Blind Render** | [`biweekly/render.mjs`](../tools/factory/biweekly/render.mjs) | Reuses the same headless Chrome session to verify 14 px (`<= 220px`) / 20 px (`<= 395px`) chat widths, raw RGBA `.notdef` substitution checks, and platform font inspection. |
| **S5 · Blind 4-Language Labeling (LLM #3, vision)** | [`biweekly/pipeline.mjs`](../tools/factory/biweekly/pipeline.mjs), [`display-captions.mjs`](../tools/factory/display-captions.mjs) | Runs two reject-only controls (`S11`, `S13`) in the first sheet. Missing either stops the run. Remaining sheets of 14 run in parallel. The model rejects unreadable glyphs, text and implausible anatomy, then labels the image in `ko`, `en`, `ja` and `zh-hans`. Taxonomy `1` requires one of 24 intents plus explicit topic and style lists. The pipeline adds `meme` from the verified source, uses OpenCC and Taiwan terms for `zh-hant`, and checks localized captions. |
| **S6 · Editor & Search Qualification (LLM #4, text)** | [`biweekly/pipeline.mjs`](../tools/factory/biweekly/pipeline.mjs) | Chooses at most one face per topic and ten per locale. Each candidate must be reachable by a tag in every locale. Its gesture must rank in the semantic top five, and each native title or alias must rank in both the semantic and keyword top five. The job reports changes to accepted IDs and stops if category Hit@5 falls more than two percentage points across the 216 questions under the same rubric. The latest list keeps up to 12 names per locale, newest first, retaining earlier entries where space allows. |
| **S7 · Verify, Deploy & Publish** | [`biweekly.mjs`](../tools/factory/biweekly.mjs), [`.github/workflows/biweekly.yml`](../.github/workflows/biweekly.yml) | Runs bundle validation, caption verification, contract/API/factory tests, web build + `wrangler deploy --dry-run`, then deploys to Cloudflare Workers, smoke-tests live endpoints across all 5 locales, pushes updated `data/` to `main`, and automatically rolls back the Worker if verification or push fails. |

## Workflows & Commands

### Local dry run (no LLM spend)
```sh
pnpm factory:biweekly sources
```

### Hosted biweekly updates
[`.github/workflows/biweekly.yml`](../.github/workflows/biweekly.yml) runs on alternate Sundays (`17 11 * * 0` UTC) and via `workflow_dispatch`:
- `publish=false` (default manual dispatch): runs `sources` + verification checks with zero LLM spend.
- `publish=true` or scheduled run: runs `run` (S1–S6, USD 2 cap) → verification → `publish` (S7).

### Non-destructive PR LLM trial
Attach the `llm-trial` label to a same-repository pull request to trigger [`.github/workflows/biweekly-trial.yml`](../.github/workflows/biweekly-trial.yml):
- Runs `node tools/factory/biweekly.mjs trial` with `contents: read` (never mutates `data/`, commits, or deploys).
- Stages the proposal in `$RUNNER_TEMP`, runs `validate-bundle.js`, and prints the full funnel, cost, held reasons, and generated 4-language kaomoji table to logs and `$GITHUB_STEP_SUMMARY`.
- Refuses reruns (`GITHUB_RUN_ATTEMPT != 1`); remove and re-add `llm-trial` to intentionally re-trial a new commit.

## Credentials and Budget

- **Secrets**: `OPENROUTER_API_KEY`, `CLOUDFLARE_API_TOKEN`
- **Variables**: `CLOUDFLARE_ACCOUNT_ID`
- **Model & caps**: `openai/gpt-6.3-astra` with a hard **USD 2** spend cap, **256** Workers AI embedding inputs, and 20-minute deadline per run, tracked in a persistent journal (`requests.json`) outside the repository checkout.

## Attribution

Preserved source attribution for historical catalog entries lives in [`NOTICE`](../NOTICE). Frozen golden query vectors (`questions.int8` and `seed-manifest.json`) live in [`tools/factory/fixtures/`](../tools/factory/fixtures/).
