# Growing the catalog

Four local tools produce proposals. The [hosted workflow](#hosted-biweekly-updates) handles scheduled publication. None applies changes, deploys a bundle, schedules future runs or reads your Raycast inbox, decision log or search telemetry.

| Goal | Tool | Starting point |
| --- | --- | --- |
| Run the initial expansion or inspect the original seed | [`factory:initial`](../tools/factory/initial.mjs) | Archived [500-item seed](../data/factory/seed_500.json) and its frozen vectors |
| Propose a routine update | [`factory:grow --profile=refresh`](../tools/factory/grow.mjs) | Current [source JSONL](../data/factory/catalog.jsonl), [serving bundle](../data/published/) and pending proposals in the work directory |
| Test a current meme in five locales | [`factory:trends`](../tools/factory/trends.mjs) | Current catalog, dated regional sources and the local Claude subscription |
| Add named memes across locales | [`factory:refresh`](../tools/factory/refresh.mjs) | Biweekly discovery, a curated initial list or a detailed trend report |
| Check the original pilot | `factory:grow --mode=replay` | Recorded responses and the archived seed, after validating the current checkout |

## Start offline

From the repository root, use Node.js 22 or later and the pnpm version in [package.json](../package.json). Once dependencies are installed, these commands need no network access, credentials or browser.

```sh
pnpm factory:trends --mode=plan
pnpm factory:refresh --mode=plan
pnpm factory:initial --mode=plan
pnpm factory:grow --mode=plan --profile=refresh
pnpm factory:grow --mode=replay --fixture=initial
```

All four tools default to `plan`. Trends reports the source or comparison count and current catalog size. Initial counts eligible originals and screening pages. Grow checks the [baseline](../tools/factory/growth/baseline.mjs), prints limits and saves an illustrative sample. Replay checks saved decisions, control labels and keyword results. A successful replay reports `DRAFT_ONLY` and exits with code 0. The pilot used 13 handpicked sources and 10 drafts, too few to establish a typical acceptance rate.

**All other modes can contact external services**, including `audit`, `verify` and a live run with a zero generation budget. Resuming an interrupted live run can also make requests.

## Common inputs and checks

The [source loader](../tools/factory/growth/sources.mjs) verifies the decompressed SHA-256 hashes of the December 12, 2026 snapshots of [Kaomojiya's kaomoji-collection 1.0.0](https://registry.npmjs.org/kaomoji-collection/1.0.0) and [Kaomojikan](https://github.com/kaomojikan/kaomoji-data). The [fixtures](../tools/factory/growth/fixtures/) include both archives and their MIT notices. Preserve the [attribution](../NOTICE) when carrying entries forward.

The loader normalizes to NFC, removes whitespace for duplicate checks, skips faces already in the baseline and filters invalid text. `eligibleBeforeWidth` counts remaining originals before browser measurements. Eye shapes, intensity and props can distinguish otherwise similar faces.

Live review uses [headless Google Chrome](../tools/factory/growth/render.mjs) to render a numbered sheet at 14 px and 20 px. The smaller rendering must fit 220 px and the larger 395 px. Font checks compare pixels after substituting an unassigned character, including pairs with half-width voiced marks. Results depend on installed fonts. Six control faces with known labels test whether the reviewer can distinguish usable expressions from words, clutter and filler.

## One local trend run

```sh
pnpm factory:trends --mode=run
```

Use the same subscription login with extra usage disabled and local Chrome as initial expansion. The command prints its private work directory. Each invocation gets a 15-minute window to start new stages and embedding requests. To resume an interruption within 24 hours, pass the same directory as `--work-dir=/absolute/path`. A run uses the subscription for writing and reading, plus up to 256 embedding inputs after free-capacity checks. It has no paid provider fallback. A pending request blocks replay of that call. Start a fresh directory for changed inputs.

The default `--focus=ko-first` selects up to eight Korean terms. With at least four, it can add one comparison from another language, rotated weekly. After screening, at most one foreign reaction can enter a proposal, and only alongside at least four passing Korean reactions. Empty slots stay empty. Use `--term=산타카리나` to check a specific term first. The term must pass the same evidence and visual checks. Use `--focus=global` without a term for the broader situation-based comparison across all five locales.

1. Read headwords from KMeme, Instablank, Trend A Word and Korean short-form listings. Undated dictionaries supply spellings only. A recent story sharing two leading words with a dictionary entry can trigger extra video-title and chart searches, up to three pairs per run. Only dated video titles and matching chart entries count. A page echoing a query does not count. The initial source count excludes follow-up searches.
2. Require the same expression in two distinct texts from different hosts within 28 days. A weekly or monthly list uses the start of its period. A separate model call checks meaning and extracts a specific visual gesture or costume from excerpts. An article or chart can corroborate a term. Neither establishes how often people use it. Multiple hosts can cover one event.
3. For a Korean keyword, inspect public post captures and video thumbnails from the linked sources. Check robots rules, refuse redirects and limit each image to 3 MB. A separate call selects matching stills, describes the defining pose or caption pattern, and proposes two short incoming messages. A separate planning step sets a distinguishing cue and a likely misreading, then chooses one scene-specific message and one different everyday situation. For a linked performance, numbered thumbnails provide extra views. Only [timestamped playback observations](../tools/factory/growth/fixtures/playback-2026-12.json) for the matched video ID supply the movement sequence. Record fixed parts and the positions of the moving part at successive seconds or playback percentages. Stills cannot establish motion. Keep a source link and digest for each selected still. Skip a keyword with no usable visual evidence.
4. Freeze five everyday situation queries. Choose up to 48 references and draw independently in three ways, focusing on the observed gesture, a compact reply, and a playful visual idea. Each call can return zero to four single-line designs. Read the rendered glyphs without names or captions. Compare those readings with the intended action, then check each design against the scene and existing search results.
5. For each incoming message, ask a separate reader which shuffled replies they would send. This reader sees only the message and the options, including catalog results. Multiple replies can work. Hold any design chosen for neither message, even if the scene matches. Require a top-five keyword match in every language using blind labels before adding a name.
6. Append the original and unspaced spellings of verified Korean terms to the proposed item's Korean tags. Require the item in the first five results of both semantic and lexical search for every spelling. Also require a hit in at least one of the five frozen situation searches. For entries without a direct term, require a top-five semantic hit in the source language for its situation question. Allow one redraw of up to four designs on a shortfall. If a keyword still lacks candidates, show only the matching images directly to a new designer for up to six simpler replies. Skip changed image bytes. For a repeated comparison, a final compact redraw can address missing readable pairs or a movement that still has no passing drawing. Preserve earlier judgments and retest combined rankings, tag visibility and frozen regressions.
7. Compare the readable proposals directly with the verified images in a fresh session. Hide previous votes, decisions and search terms. Ask for recognizable matches and separately for the closest examples to inspect. A mismatch can veto a passing keyword proposal. This step cannot promote a held draft. Retest the remaining entries together.
8. Inspect `report.json` for drafts, sources, held items, errors, term rankings and situation results. See `scenes.json` for references and the last available file among drafts.json, revised.json, illustrated.json and simple.json for blind readings. Only a nonempty result creates a private `proposal-*` directory. This command leaves the shipping catalog unchanged.

### Repeat a rated Korean sample

```sh
pnpm factory:trends --mode=plan --compare=/absolute/path/to/previous-review
pnpm factory:trends --mode=run --compare=/absolute/path/to/previous-review
```

Use a fresh work directory and the same base catalog. The first review needs its checksummed report and a complete rating per selected item. Later rounds read the report, generated pairs.json and the browser export. Supply the download path with `--ratings=/path/to/file.json` or place it in the review directory as `ratings.json`. The first legacy A/B sheet also needs `--original=/path/to/first-run` to check its older glyphs. New runs bind the whole sheet to the report. Completed exports work even when the proposal is empty.

The importer verifies A/B sides, both answers, reveal status and tallies. The most recent drawing for each rated slot becomes its next comparator, including held drawings. The historical `retain` field describes agreement across the two axes. It has no effect on production eligibility. Replaying the reader leaves the original answers intact. The designer sees no votes, previous drawings or evaluation prompts. Prior drafts are excluded.

Open `review.html` from the new work directory. The same terms, messages and five original situation questions stay fixed. The model compares each shortlisted drawing one pair at a time in separate scene and dialogue calls. Disagreements trigger a second chat with reversed sides. Only an earlier dialogue hold can reopen when independent reading, context and direct visual match all pass. Recheck search and regression constraints. The sheet can include a readable held example for evaluation. Unavailable slots are recorded separately. The sheet covers only complete pairs.

```sh
pnpm factory:trends --mode=run --holdout=/path/to/first-run --work-dir=/path/to/new-topics
pnpm factory:trends --mode=measure --holdout=/path/to/first-run --work-dir=/path/to/new-topics
pnpm factory:trends --mode=measure --compare=/path/to/previous-review --work-dir=/path/to/current
```

Holdout discovery excludes all terms in the supplied report and selects Korean terms only. The comparison uses the current catalog's top semantic result for the Korean situation. It has no earlier generated version. Keep this sample separate from the repeated terms.

For search diagnostics, repeat the same arguments with `--mode=measure` after generation. The legacy comparison also needs `--archive=/path/to/illustrated.json` from its final drawing stage for the held items' metadata. `search.json` records top-five hits on the same baseline, adding each side's displayed drawings in memory, including holds. The report separates fixed questions, fresh name-free probes written before generation, and exact names required in both lexical and semantic search. For new topics the original questions and name-free probes coincide. A separate proposal measurement includes only the passing items. These diagnostic bundles never ship.

The [December discovery list](../tools/factory/growth/fixtures/trend-links-2026-12.json) supplements the live listings. Use `--sources=/path/to/links.json` to replace it with dated HTTPS articles from the [publisher list](../tools/factory/growth/signals.mjs). These fixed links expire. A locale can have too few sources in a later run.

All model roles use separate calls to the same model. Use the results to evaluate the sample. They are not human votes or an estimate of monthly yield.

## Hosted biweekly updates

[Biweekly memes](../.github/workflows/biweekly.yml) runs on GitHub-hosted Linux runners. A Sunday trigger checks a fixed two-week interval starting on December 13, 2026. The next eligible date is December 27 at 20:17 Korea time. The [GitHub schedule](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule) can run late. On public repositories GitHub disables schedules after 60 days without repository activity.

The workflow uses the default branch and runs through a single entry point ([`tools/factory/biweekly.mjs`](../tools/factory/biweekly.mjs)). Run it manually with **publish** unchecked to scan live 14-day meme sources (including lead image availability) and verify the current bundle, display captions, contract/API/factory tests, web assets build and Worker dry run without a paid model call. For non-destructive live LLM validation on a same-repo PR before merging, attach the `llm-trial` label to trigger [`.github/workflows/biweekly-trial.yml`](../.github/workflows/biweekly-trial.yml), which runs `biweekly.mjs trial` (S1–S6 under the same USD 1 cap, printing results to the job summary without touching `data/` or deploying). Scheduled runs and **publish** runs execute the 7-stage pipeline (`biweekly.mjs run`):

1. **Guard & collect (S1)**: confirm `GITHUB_RUN_ATTEMPT == 1`, match the live `/v1/health` bundle version against `main`, check Workers AI daily neuron capacity, and collect 14-day articles plus safe HTTPS lead image URLs across all five locales. Exit early with zero LLM spend if no articles are found.
2. **Extract leads (S2 · LLM #1)**: extract distinctive new meme terms and verbatim usage excerpts from dated text reports before fetching any images, deduplicating against existing catalog tags.
3. **Image-guided drafting (S3 · LLM #2)**: fetch up to one lead image per extracted meme (silently falling back to text-only if unavailable), compose a contact sheet in a single shared headless Chrome browser, and draft 1–3 single-line kaomoji per meme.
4. **Deterministic render check (S4)**: filter invalid/duplicate glyphs and measure 14 px / 20 px width plus `.notdef` pixel diffs via `getImageData` in the same Chrome session.
5. **Blind 4-language labeling (S5 · LLM #3)**: label rendered contact sheets without meme names, injecting two short reject-only canaries (`S11`, `S13`) on the first chunk only, and generating `ko`, `en`, `ja` and `zh-hans` captions directly from the image (converting Taiwanese `zh-hant` via OpenCC) so no separate translation/proofreading LLM calls are required.
6. **Editor pick & lightweight search gate (S6 · LLM #4)**: pick at most one candidate per topic, verify 5-locale lexical visibility on the new additions, confirm each addition ranks in the Top-5 for both its blind native query and its meme name(s), and run a single semantic evaluation with a catastrophic `category_hit_at_5` drop guard (> 2 percentage points) rather than blocking better new faces against fixed 500-item seed IDs.
7. **Single verification & atomic publish (S7)**: validate the updated bundle, captions, contract/API/factory tests, web assets build and Worker dry run once, then deploy (`biweekly.mjs publish`), verify live `/v1/health` and five-locale search, and push the six catalog files to `main` (rolling back automatically if post-deploy checks or push fail while this run owns the deployment).

### Credentials and budget

1. Set the repository variable `CLOUDFLARE_ACCOUNT_ID`. The hosted workflow uses `openai/gpt-6.3-astra` for every language model call, including image review.
2. When ready to enable generation and deployment, add `OPENROUTER_API_KEY` and `CLOUDFLARE_API_TOKEN` as [Actions secrets](https://github.com/skt-t1-byungi/kaori/settings/secrets/actions). Use a dedicated OpenRouter key with a spending limit. Scope the [Workers deployment token](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/) to the Kaori account and zone, including access to the existing D1 binding, [Workers AI](https://developers.cloudflare.com/workers-ai/get-started/rest-api/) and [Account Analytics read](https://developers.cloudflare.com/analytics/graphql-api/getting-started/authentication/api-token-auth/) for the embedding capacity check. Never copy a local login token into CI.
3. Keep **Actions** enabled and allow the repository token to push catalog commits to `main`. Missing credentials stop the scheduled job before generation. No passing title means no commit or deploy. Each run shares a USD 1 OpenRouter limit across extraction, drafting, blind labeling and editor selection. The runner reserves input at the higher of the regular and cache write prices and reduces the output token limit when necessary. If the budget runs out or a charge cannot be verified, publication stops. Two scheduled runs can spend up to USD 2 in a month and three can spend up to USD 3. GitHub reruns cannot repeat paid generation. A new manual publish starts a new budget. No npm or Raycast publication is performed.

### Try another model locally

Local runs use the Claude subscription by default. To explicitly test an OpenRouter model with `OPENROUTER_API_KEY` set in the process environment, use a new directory for each run. This spends up to USD 1 per run. For a fixed set of drawings, use the same initial topics file across models to compare the review and translation stages.

```sh
pnpm factory:refresh --mode=biweekly --provider=openrouter --model="$MODEL_ID" --work-dir="$(mktemp -d)"
pnpm factory:refresh --mode=initial --sources="$TOPICS" --provider=openrouter --model="$MODEL_ID" --work-dir="$(mktemp -d)"
```

## Produce a local update

Run this on demand from the repository root with local Chrome and the signed-in Claude subscription. Check that extra usage is off. Each step uses its own private directory and checks embedding capacity. No personal ratings or schedule are required.

```sh
run=$(mktemp -d "$HOME/kaori-XXXXXXXX")
mkdir "$run/before"
cp data/factory/catalog.jsonl data/factory/latest-memes.json data/factory/display-captions.json \
  data/published/catalog.json data/published/manifest.json data/published/vectors_int8.bin "$run/before/"
pnpm factory:refresh --mode=biweekly --work-dir="$run/refresh"
```

Use `--mode=biweekly` once every two weeks. Each invocation scans the preceding 14 days with live sources alone. It does not register a schedule or load the monthly link file. The date is the source publication date (the first day of the period for a dated digest), not necessarily the first appearance of a meme. The [collector](../tools/factory/growth/monthly.mjs) considers newer reports first and asks the model to skip translations and year variants of the latest additions. This check can miss aliases. It checks the exact term and usage excerpt against the source. Rankings and undated listings alone do not qualify.

All five locales have automatic sources. Run `node tools/factory/biweekly.mjs sources` after building the contract to check the same 14-day window without generation. The log shows dated article counts by locale and publisher. A count of zero can mean that a feed was quiet, its format changed or the site blocked access. A single article can explain several expressions or supply none.

| Locale | Automatic sources |
| --- | --- |
| Korean | K-Meme, Gogumafarm, HSAD, Creatrend, Trend A Word and LuckyVicky |
| English | [Hello Fellow Kids](https://hellofellowkids.com/) and [Trend Rundown](https://trendrundown.com/) |
| Japanese | [Internet Zukan](https://internet-zukan.com/weekly), [SLANGVERSE](https://slangverse.jp/) and [Zawatto](https://zawatto.com/meme/) |
| Simplified Chinese | [Geng8](https://www.geng8.com/latest/) and [Gengbook](https://www.gengbook.com/) |
| Traditional Chinese | [DailyView](https://dailyview.tw/popular/topic/meme) and the [迷因](https://vocus.cc/tags/迷因) and [網路用語](https://vocus.cc/tags/網路用語) tags on Vocus |

The collector checks each RSS item's publication date. For linked articles it follows up to ten distinct same-site permalinks per listing and checks publication on the article itself. Multiple tags pointing to the same article share one fetch. To supplement the automatic sources, pass `--sources=links.json` with an array of `{lang, url}` entries from [supported publishers](../tools/factory/growth/signals.mjs). The older `--mode=monthly` scans 31 days and defaults to the current month's `trend-links-YYYY-MM.json` if present.

For the initial collection, use `--mode=initial --sources=topics.json` instead of `--mode=biweekly`. Each input row in the JSON array has `lang`, `term`, `usage`, HTTPS `urls` and `faces` (one to three original drawings). Check the sources before supplying the list. Older recognizable memes are eligible here.

All three modes skip names already in the tag index, including differences in spacing, case and Chinese script. A reader labels rendered faces without seeing the names. The editor sees the name and usage and chooses at most one reply per topic. Each face needs a searchable tag in every locale, a semantic top-five hit on a native tag from the blind reading, and top-five hits for the title in both search modes. Korean titles also need the unspaced spelling. These checks measure retrieval using the supplied metadata. They do not measure whether people can guess a title from the drawing. The ranking guard accounts for MRR already lost since the frozen seed.

Each discovery batch can propose up to ten terms from up to 24 articles in any one language. Initial, monthly and biweekly runs keep every title that passes review and combined search checks, including a single title from any locale. There are no language quotas. Check source status and article counts in `inputs.json`. In `report.json`, `summary.supplementalLinks` counts supplied links, and `summary.byLocale` counts accepted names. The report and proposed files stay local until [applied](#apply-or-roll-back-a-local-refresh).

### Optional detailed Korean trials

For comparisons involving reference frames or human ratings, use the following commands in a fresh run directory in place of the biweekly command.

```sh
pnpm factory:trends --mode=run --work-dir="$run/trends"
pnpm factory:refresh --mode=run --from="$run/trends" --work-dir="$run/refresh"
```

Use `factory:trends` for discovery and initial designs. The default focus is Korean with limited international comparisons. `factory:refresh` uses Korean topics with two distinct recent sources, five name-free queries and visual evidence including verified playback for motion. Repeat `--from` for independent reports from the same base. The first occurrence supplies the examples and questions. A change to the source, serving files or evaluation set invalidates that base.

#### How the detailed trial qualifies a drawing

1. Mix the earlier examples with up to eight new drawings per topic. A brief can call for repeated figures, hands in a first-person view, partial occlusion or a fixed anchor for motion. Readers see rendered glyphs without names when creating labels. The editor groups interchangeable replies and keeps differences in expression separate.
2. Check the reference image and title association independently. The title reader sees the Korean name and shuffled glyphs. If it selects a distractor, its positive matches cannot corroborate that name. Either an image match or a reliable association can reopen an editor omission.
3. Ask for a natural query using only the glyph and a locale. If the reader explicitly returns a blank **and** both independent checks matched, ask once more in the same locale without hints. Record the retry in `blind.json`. A remaining blank, unsafe content or a name leak blocks the drawing. A provider failure interrupts the run.
4. Require a top-five keyword hit in every locale before attaching a name. To name a drawing, at least one of two independent chats must accept it. On disagreement, a fresh reader compares the original, glyph, blind description and query. It must confirm the visible scene and title association. An explanation alone cannot establish a match. Require image or title evidence plus support from the scene check, editor or the other independent check. An editor omission can survive only with its name.
5. Test semantic retrieval on the combined catalog using the blind query or a topic question. A name also needs a situation hit and top-five results in both search modes for every spelling. Removing a name triggers a fresh vector and search check. A final reader checks the public labels without the design brief.
6. Among interchangeable passing replies, prefer name qualification and search coverage. Optional blind answers can break a tie. If still tied, keep an earlier trial drawing ahead of a narrower new one. Use `--ratings=/path/to/export.json` for each matching complete version 1 trend export. Only the dialogue vote counts for ordinary replies.

### Apply or roll back a local refresh

Read `data.summary` in `$run/refresh/report.json`. A null proposal means there is nothing to install. Comparison sheets and held choices are never release inputs. Keep private receipts, browser exports, prompts and source captures outside Git.

Each proposal includes [`latest-memes.json`](../data/factory/latest-memes.json) for the homepage. The refresh groups only its final named drawings by locale and original title. The latest addition determines group order, newest first. IDs stay in catalog order, with the first drawing representing the group. A release with only ordinary replies has an empty list. The file contains the staged bundle version, locales, titles and IDs. Review details stay private.

1. Repeat the identical refresh command to verify the current base, proposal hashes and meme list. It can reconstruct a missing list from the verified result. Use the directory named in `data.summary.proposal` under `$run/refresh`. Check its `receipt.json` and `NOTICE`. The staging check preserves the full source, visible catalog and vector prefix of a current-catalog run.
2. Check the [display captions](#display-captions) staged by the run. For proposals created before this step existed, generate them separately in the proposal directory.
3. Confirm that all six originals still match `$run/before`. With local readers stopped, copy `catalog.jsonl`, `latest-memes.json` and `display-captions.json` to `data/factory/` and `catalog.json`, `manifest.json` and `vectors_int8.bin` to `data/published/` as one change. Run the [offline rebuild and validation](catalog-factory.md#rebuild-offline), then `pnpm factory:eval --gate --baseline="$run/before/manifest.json"` and `pnpm benchmark`. Commit the six files together after the checks pass.
4. On a partial copy or failed check, restore all six originals from `$run/before` to the same locations and run `pnpm validate:bundle` before resuming local use. Public release has a [separate checklist](release.md).

Resume an interrupted run with the same arguments and work directory within 24 hours. Each invocation has a 15-minute request window and each run allows up to 256 new embedding inputs. Reconcile pending receipts before replay. A changed recipe needs a new work directory.

### Compare two versions on the same topics

Supply the original refresh directory and its pre-update snapshot containing `catalog.jsonl`, `catalog.json`, `manifest.json` and `vectors_int8.bin`. Repeat the original `--from` and optional `--ratings` arguments in order. The snapshot must match the recorded catalog and current evaluation questions.

```sh
pnpm factory:refresh --mode=compare --from="$run/trends" \
  --previous="$run/refresh" --snapshot="$run/before" --work-dir="$run/comparison"
```

Comparison freezes source eligibility at the original date and keeps the original search questions and chats. Fresh drawings exclude all prior attempts. The earlier examples still participate in the production checks. The comparison never stages a proposal.

Open `review.html` from the comparison directory. Both sides prefer drawings that passed name search. The new side excludes earlier drawings. When no name qualifies, the sheet shows the image reader’s closest example, even if held. The sheet asks about the title first and reveals the scene and chat after that answer. Its version 2 export separates recall, resemblance and reply preference and records edits made after seeing hints. An incomplete export keeps the two sides anonymous. Keep this evaluation separate from the version 1 trend exports used by `--ratings`.

## Initial expansion

The following modes use [the local Claude Code CLI](../tools/factory/growth/local.mjs) with a signed-in subscription. Check that extra usage is disabled before starting. The runner disables built-in tools and session persistence, verifies the provider, model and overage status, and stops on ambiguous receipts. It can wait for a confirmed rate limit to reset. It never switches to an API key.

| Command | Purpose |
| --- | --- |
| `pnpm factory:initial --mode=audit` | Inspect the seed in shuffled groups of 25 plus controls. Record `audit.json` and stage possible glyph repairs separately, retaining IDs, captions and tags. |
| `pnpm factory:initial --mode=run --target=600 --jobs=2` | Screen, label and check additions. The target is the total **including** the seed (at least 501, default 600). Choose 1–4 concurrent jobs, default 2. |
| `pnpm factory:initial --mode=verify --target=600` | Process completed sheets only. Returns `AWAITING_SHEETS` at the first incomplete page. Can still request search phrases and embeddings. |

The audit's `sharedTags` flag identifies locales where every tag occurs on more than five seed entries. It is a review hint. When available, compare `repair-sheet.png` and `repair-proposal.json` before considering replacements. An expansion run starts from the original seed regardless of the audit.

### Selection and verification

1. The [selector](../tools/factory/growth/selection.mjs) groups similar originals without dropping variants. It screens and reviews the first four pages in sequence. If the run needs more unprepared pages, it screens the rest in pages of up to 144 before resuming review.
2. The model returns source numbers with no quota. The queue rotates categories and rechecks up to four skipped originals per page. It excludes long word sequences from direct copies. Each sheet takes up to ten faces. Every fifth sheet within a page is reserved for recombination and new designs.
3. A separate [image review](../tools/factory/growth/label.mjs) assigns descriptions and tags. The verifier removes duplicates of earlier additions. At least one tag per locale must retrieve the face in the top five keyword results.
4. A [separate reader](../tools/factory/growth/verify.mjs) sees glyphs without captions and supplies one query per face, rotating through the five locales. Each face must rank in the semantic top five of a 48-face group. Small groups now include evenly spaced examples from the archived seed as distractors. These examples never count as additions. Early runs used up to 48 candidates without filling short groups. This test alone cannot establish visibility in the full catalog.
5. The tool checks whether additions displace existing answers. It runs full regression checks at 600, 1,500, 3,000 and the requested target as applicable. If sources run out, it checks the remaining additions and reports `EXHAUSTED`.

Search checks require [Cloudflare credentials](catalog-factory.md#live-embeddings) and usage-read access. Each review block has its own allowance of 256 new embedding inputs. A `FREE_LIMIT` during review can pause the process until after midnight UTC.

The default directory is `~/.kaori/initial`. Rerun with the same `--work-dir` to continue. A resume verifies the saved rows, catalog, vectors, manifest, change log and notice against the last completed checkpoint. If they disagree, recover the original files before resuming. In `status.json`, `provisional` includes individually accepted additions and `verified` is the last fully checked total. See `progress.json` for saved state and `proposal-*` for checkpoints. Preserve any `.pending` file until the corresponding request is reconciled.

## Routine updates

For `factory:grow`, `--profile=refresh` defaults to one batch. Omitting the profile selects `initial`, which defaults to three batches. Both profiles sample from the current checkout and share history in the same work directory. Use `factory:initial` for broad screening.

### Live requests and limits

A live update reads public feeds. Generation requires `ANTHROPIC_API_KEY` in the environment or root `.env` and a positive `--max-usd`. If either is missing, the tool can still test the recorded pilot against Workers AI and return `DRAFT_ONLY`. This tool does not use your Claude Code subscription.

This example enables paid generation. Check provider settings and available usage first.

```sh
pnpm factory:grow --mode=run --profile=refresh --batches=1 --max-usd=2 --minutes=15
```

- The API runner accepts 1–3 batches, a request deadline of up to 15 minutes and a generation budget of USD 0–2 per run, default 0. The [provider adapter](../tools/factory/growth/providers.mjs) estimates Claude Opus 5.5 charges at USD 4 per million input tokens and USD 20 per million output tokens. It reserves an estimate before sending and calculates `usage.usd` from returned token counts. Check [provider pricing](https://platform.claude.com/docs/en/about-claude/pricing) and actual billing separately.
- `--free-inputs` limits new embedding inputs to 0–256 per run, default 256. Zero disables Workers AI for the update. For all growth tools, new embedding requests require a successful daily usage check and at most 7,900 neurons already used on the UTC date. These checks cannot reserve capacity against concurrent account activity. Review [Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/) before running.

### What gets sampled

The [sampler](../tools/factory/growth/sources.mjs) picks one face from each of up to six target categories, weighted by previous outcomes. It adds up to three faces with pictographs, gestures or props, then fills the remaining slots from shuffled, unseen originals, up to 12 in all. These trial settings give no quality ranking across the full pool. The editor may suggest zero to ten picks, combinations or original faces. The early budget assumed two accepted faces per batch. The pilot could not establish that average, and the tool sets no minimum.

The runner collects up to five new titles per locale from Gogumafarm, Internet Zukan, Hello Fellow Kids, Geng8 and Google Trends Taiwan. It checks robots rules and restricts requests to known hosts. A title is a lead. Regional aliases need two [public Bluesky replies](https://docs.bsky.app/docs/api/app-bsky-feed-search-posts) within 28 days with distinct authors, threads and wording. Ambiguous Chinese locale labels do not qualify. Evidence stores dates and hashes instead of reply text and author names.

The editor reconstructs exact picks by reference. A separate image reviewer sees randomized IDs and renderings. Weak tags can receive one repair pass. The [nine held-out scenes](../tools/factory/growth/scenes.mjs) use the reviewer's Korean descriptions to group candidates. Every tested scene needs a semantic top-five hit in all five locales, and each candidate must appear at least once. A recognized opposite in first place in either search mode fails the scene. Candidates outside these rules can be held even if useful.

## Proposals and recovery

The tools stage proposals outside the checkout. Choose a private `--work-dir` without symlinks or `..` components. A lock prevents a second process from using the same directory. The initial 5,000 faces were a collection goal. There is no fixed catalog size limit. Each run still respects its own budget and requested target. Keyword and semantic rankings must each pass the [regression checks](catalog-factory.md#regression-checks), with no net loss of exact-item Hit@5 in any locale.

For initial, grow and trends, a `proposal-*` directory contains the three serving files, `NOTICE`, `changes.json` and a `receipt.json` with row hashes and evaluation results. A proposal is for review. It omits the curated JSONL source and its final hash. Reconcile the source, provenance and lookup terms before [rebuilding a release bundle](catalog-factory.md#rebuild-offline).

For routine updates, read `data` inside `~/.kaori/factory/<run-id>/report.json`. The last successful proposal includes previous pending additions. Use `pnpm factory:grow --resume="$RUN_ID"` with the ID from the command output or `plan.json`. Repeat a custom `--work-dir` if used. A completed run returns its saved report after integrity checks. Resuming does not extend the original budget or deadline.

| Update state | Next action |
| --- | --- |
| `PLAN`, `READY`, `NO_CHANGE` | Review the plan, staged additions or zero additions. Exit code 0. |
| `DRAFT_ONLY` | Check missing live verification. Replay exits 0, live runs exit 2. |
| `BUDGET`, `TIME_LIMIT`, `FREE_LIMIT` | Check usage before starting a new run in the same directory. A pending batch can carry over. |
| `UNKNOWN` | Reconcile the provider receipt before continuing. The tool will not automatically repeat a request with an uncertain outcome. |
| `RENDER_UNAVAILABLE`, `PARTIAL_INPUT`, `NO_INPUT` | Check Chrome, feed status and remaining unused sources. |
| `HOLD`, `STALE` | Inspect failed checks or a changed baseline or recipe. Revalidate pending work against the new baseline. |
| `FAILED` | Inspect the failure reason. Exit code 1. Other incomplete live states exit 2. |

Preserve `requests.json`, cached receipts and `queue.json`. They prevent duplicate requests and track unfinished batches, seen sources and leads. Keep the original seed, question vectors and top-ten ranking hashes together. A model or evaluation change requires revalidating the archived fixtures before growth can continue.

## Display captions

A new `factory:refresh` proposal includes translations for the appended IDs. The report records their file content hash. Resuming a completed proposal verifies that hash offline. Comparisons, plans and zero-addition runs do not generate captions. The report counts named drawings under `named` and distinct named topics under `namedTerms`. Initial, monthly and biweekly proposals count names by source locale in `byLocale`.

The [caption tool](../tools/factory/display-captions.mjs) asks the signed-in Claude subscription to describe the face in Japanese and Simplified Chinese, converts the latter to Taiwanese Traditional Chinese with OpenCC and submits all three to a separate proofreading pass. It checks each response against the expected IDs, validates scripts and rejects missing entries. The existing Korean and English descriptions stay in the search catalog. Search requests incur no translation calls.

Run the first command to check the current files offline. To check a proposal, set `proposal` to its directory and use the second command.

```sh
node tools/factory/display-captions.mjs
node tools/factory/display-captions.mjs --catalog="$proposal/catalog.json" --output="$proposal/display-captions.json"
```

For an older proposal without translations, append `--write` to the second command. This can contact Claude using the subscription checks above. Use a separate output for each proposal. The tool reuses existing IDs, so when intentionally replacing a face or changing its source description, explicitly request regeneration, e.g. `--write --refresh=kao_0001,kao_0002`. A new proposal needs its own reviewed files if a recorded hash changes. The default standalone checkpoint directory is `~/.kaori/display-captions`. Use `--work-dir` for a private alternative and `--jobs` for concurrency (1–10, default 4).
