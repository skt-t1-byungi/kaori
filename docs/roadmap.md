# Roadmap

## Wave 3 complete · web and API released

The first December 13 release was **2026.12.13.4842**, with **4,842 faces** in five locales. Initial collection reached 5,000 including the seed. Review set aside 183 and added four, leaving 4,821. The first [local trend update](growth.md#produce-a-local-update) added 21 without changing any existing entry or vector. All 500 original IDs remain. The 5,000 figure is a collection goal. Additions can continue beyond it. See the [benchmark](benchmark.md) for search quality and timing.

The production run drew on ten Korean topics. Of 95 drawings, 80 were new attempts and 15 came from the trials. Two expressions qualified for the keyword `이거지`, both showing group agreement. Nineteen others qualified as everyday replies. The remaining 74 stayed out of the release candidate. The run used nine blind comparison pairs as optional tie breakers. Replaying the same checks without any votes produced the same selection. These figures describe one run.

The source and serving files include the 21 additions. A later ten-topic comparison used the older 4,821-face snapshot. Of the 18 drawings that passed, three were already in the release candidate. The comparison produced no proposal and changed no catalog entries.

[Biweekly updates](growth.md#produce-a-local-update) run on demand over a rolling 14-day window. Aim for five to ten distinct names per month across all locales. Each qualifying title can be added independently, even if all titles come from one locale. Release and scheduling are separate steps.

## Multilingual update

The web and API now support [localized search results](data-contract.md#http-api). Display captions cover [4,867 faces](../data/published/manifest.json) in Japanese and both Chinese scripts alongside Korean and English. The homepage shows one representative per newly released meme in the page language, newest additions first. CLI and Raycast distribution are separate.

The initial pass qualified 18 distinct memes from 52 topics. The two overlapping 14-day trials qualified four and seven titles after removal of language quotas. Three names appeared twice. The family version of `이거지` already appeared in Wave 3. The other seven names bring the release to 25 new memes (17 Korean, three Japanese, three English and two Simplified Chinese). The two trials cover the same period and cannot establish a monthly yield.

## Release channels

- **[Web and API](https://kaori.byungi.dev/).** Verified all five language routes, credits, static assets and semantic search against the [live bundle](https://kaori.byungi.dev/v1/health). The existing D1 schema needed no changes.
- **[CLI](https://www.npmjs.com/package/@byungi/kaori).** Published `@byungi/kaori@0.1.0` for Node.js 22 and later. Verified the downloaded archive and both commands, `kaori` and `kao`, from fresh installs.
- **Raycast 2 for macOS.** Verified local search against the public API. [Store submission](../apps/raycast/STORE.md) is pending. Keep the Store link disabled until the listing is public and verified.

Keep the npm copy button enabled with `KAORI_NPM_LIVE=1` in site builds. Follow the [release checklist](release.md) for the Store link, subsequent deployments and rollback.

## Earlier milestones

| Stage | Outcome |
| --- | --- |
| [Wave 0](wave0-summary.md) | Compared source selection, recombination and new designs on 175 cards. Tested embedding and ranking choices on 168 searches. |
| Wave 1A | Shipped the first 500 faces, Korean and English captions, packed vectors, the Worker API and the web picker. |
| Wave 1B | Added the command-line client, Raycast 2 extension and a local keyboard-driven review workbench. |
| Wave 2 | Added Simplified and Traditional Chinese, bringing the [regression set](../data/factory/eval_golden.jsonl) to 216 questions. Enabled the custom domain, edge caching and [D1 event storage](data-contract.md#telemetry). |

## Future backlog · unscheduled

These projects can proceed independently of the release.

- **Search improvements from usage.** Review repeated `zero_hit` and `low_score` cases in the [aggregate report](../tools/factory/telemetry-report.sql) when needed. Investigate missing labels, slang and abbreviations before considering query rewriting.
- **Biweekly collection in CI.** Explore [scheduled collection and regression checks](catalog-factory.md#monthly-review) in a dry run. Choose providers, spending limits and eligible sources before enabling any schedule.
