# Growing the catalog

Two local tools produce proposals. Neither applies changes, deploys a bundle, schedules future runs or reads your Raycast inbox, decision log or search telemetry.

| Goal | Tool | Starting point |
| --- | --- | --- |
| Run the initial expansion or inspect the original seed | [`factory:initial`](../tools/factory/initial.mjs) | Archived [500-item seed](../data/factory/seed_500.json) and its frozen vectors |
| Propose a routine update | [`factory:grow --profile=refresh`](../tools/factory/grow.mjs) | Current [source JSONL](../data/factory/catalog.jsonl), [serving bundle](../data/published/) and pending proposals in the work directory |
| Check the original pilot | `factory:grow --mode=replay` | Recorded responses and the archived seed, after validating the current checkout |

## Start offline

From the repository root, use Node.js 22 or later and the pnpm version in [package.json](../package.json). Once dependencies are installed, these commands need no network access, credentials or browser.

```sh
pnpm factory:initial --mode=plan
pnpm factory:grow --mode=plan --profile=refresh
pnpm factory:grow --mode=replay --fixture=initial
```

Both tools default to `plan`. The first counts eligible originals and screening pages. The second checks the [baseline](../tools/factory/growth/baseline.mjs), prints limits and saves an illustrative sample. Replay checks saved decisions, control labels and keyword results. A successful replay reports `DRAFT_ONLY` and exits with code 0. The pilot used 13 handpicked sources and 10 drafts, too few to establish a typical acceptance rate.

**All other modes can contact external services**, including `audit`, `verify` and a live run with a zero generation budget. Resuming an interrupted live run can also make requests.

## Common inputs and checks

The [source loader](../tools/factory/growth/sources.mjs) verifies the decompressed SHA-256 hashes of the December 12, 2026 snapshots of [Kaomojiya's kaomoji-collection 1.0.0](https://registry.npmjs.org/kaomoji-collection/1.0.0) and [Kaomojikan](https://github.com/kaomojikan/kaomoji-data). The [fixtures](../tools/factory/growth/fixtures/) include both archives and their MIT notices. Preserve the [attribution](../NOTICE) when carrying entries forward.

The loader normalizes to NFC, removes whitespace for duplicate checks, skips faces already in the baseline and filters invalid text. `eligibleBeforeWidth` counts remaining originals before browser measurements. Eye shapes, intensity and props can distinguish otherwise similar faces.

Live review uses [headless Google Chrome](../tools/factory/growth/render.mjs) to render a numbered sheet at 14 px and 20 px. The smaller rendering must fit 220 px and the larger 395 px. Font checks compare pixels after substituting an unassigned character, including pairs with half-width voiced marks. Results depend on installed fonts. Six control faces with known labels test whether the reviewer can distinguish usable expressions from words, clutter and filler.

## Initial expansion

The following modes use [the local Claude Code CLI](../tools/factory/growth/local.mjs) with a signed-in subscription. Check that extra usage is disabled before starting. The runner disables built-in tools and session persistence, verifies the provider, model and overage status, and stops on ambiguous receipts. It can wait for a confirmed rate limit to reset. It never switches to an API key.

| Command | Purpose |
| --- | --- |
| `pnpm factory:initial --mode=audit` | Inspect the seed in shuffled groups of 25 plus controls. Record `audit.json` and stage possible glyph repairs separately, retaining IDs, captions and tags. |
| `pnpm factory:initial --mode=run --target=600 --jobs=2` | Screen, label and check additions. The target is the total **including** the seed (501–5,000, default 600). Choose 1–4 concurrent jobs, default 2. |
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
- `--free-inputs` limits new embedding inputs to 0–256 per run, default 256. Zero disables Workers AI for the update. For both growth tools, new embedding requests require a successful daily usage check and at most 7,900 neurons already used on the UTC date. These checks cannot reserve capacity against concurrent account activity. Review [Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/) before running.

### What gets sampled

The [sampler](../tools/factory/growth/sources.mjs) picks one face from each of up to six target categories, weighted by previous outcomes. It adds up to three faces with pictographs, gestures or props, then fills the remaining slots from shuffled, unseen originals, up to 12 in all. These trial settings give no quality ranking across the full pool. The editor may suggest zero to ten picks, combinations or original faces. The early budget assumed two accepted faces per batch. The pilot could not establish that average, and the tool sets no minimum.

The runner collects up to five new titles per locale from Gogumafarm, Internet Zukan, Hello Fellow Kids, Geng8 and Google Trends Taiwan. It checks robots rules and restricts requests to known hosts. A title is a lead. Regional aliases need two [public Bluesky replies](https://docs.bsky.app/docs/api/app-bsky-feed-search-posts) within 28 days with distinct authors, threads and wording. Ambiguous Chinese locale labels do not qualify. Evidence stores dates and hashes instead of reply text and author names.

The editor reconstructs exact picks by reference. A separate image reviewer sees randomized IDs and renderings. Weak tags can receive one repair pass. The [nine held-out scenes](../tools/factory/growth/scenes.mjs) use the reviewer's Korean descriptions to group candidates. Every tested scene needs a semantic top-five hit in all five locales, and each candidate must appear at least once. A recognized opposite in first place in either search mode fails the scene. Candidates outside these rules can be held even if useful.

## Proposals and recovery

Both tools stage proposals outside the checkout. Choose a private `--work-dir` without symlinks or `..` components. A lock prevents a second process from using the same directory. The staged catalog, including pending additions, must fit the 5,000-item schema limit. Keyword and semantic rankings must each pass the [regression checks](catalog-factory.md#regression-checks), with no net loss of exact-item Hit@5 in any locale.

A `proposal-*` directory contains the three serving files, `NOTICE`, `changes.json` and a `receipt.json` with row hashes and evaluation results. A proposal is for review. It omits the curated JSONL source and its final hash. Reconcile the source, provenance and lookup terms before [rebuilding a release bundle](catalog-factory.md#rebuild-offline).

For routine updates, read `data` inside `~/.kaori/factory/<run-id>/report.json`. The last successful proposal includes previous pending additions. Use `pnpm factory:grow --resume="$RUN_ID"` with the ID from the command output or `plan.json`. Repeat a custom `--work-dir` if used. A completed run returns its saved report after integrity checks. Resuming does not extend the original budget or deadline.

| Update state | Next action |
| --- | --- |
| `PLAN`, `READY`, `NO_CHANGE` | Review the plan, staged additions or zero additions. Exit code 0. |
| `DRAFT_ONLY` | Check missing live verification. Replay exits 0, live runs exit 2. |
| `BUDGET`, `TIME_LIMIT`, `FREE_LIMIT` | Check usage before starting a new run in the same directory. A pending batch can carry over. |
| `UNKNOWN` | Reconcile the provider receipt before continuing. The tool will not automatically repeat a request with an uncertain outcome. |
| `RENDER_UNAVAILABLE`, `PARTIAL_INPUT`, `NO_INPUT` | Check Chrome, feed status and remaining unused sources. |
| `HOLD`, `CAPACITY`, `STALE` | Inspect failed checks, the item limit or a changed baseline or recipe. Revalidate pending work against the new baseline. |
| `FAILED` | Inspect the failure reason. Exit code 1. Other incomplete live states exit 2. |

Preserve `requests.json`, cached receipts and `queue.json`. They prevent duplicate requests and track unfinished batches, seen sources and leads. Keep the original seed, question vectors and top-ten ranking hashes together. A model or evaluation change requires revalidating the archived fixtures before growth can continue.
