# Roadmap

## Release channels

- **[Web and API](https://kaori.byungi.dev/)** serve the same catalog across five locales. Check the [live version and count](https://kaori.byungi.dev/v1/health) or the [offline benchmark](benchmark.md).
- **[CLI](https://www.npmjs.com/package/@byungi/kaori)** supports Node.js 22 and later. The [0.2 release](cli.md) adds localized results to both `kaori` and `kao`. Use `--lang` to choose a display language independently of the query.
- **[Raycast 2 for macOS](https://www.raycast.com/byungi/kaori)** is available in the Raycast Store. Open **Search Kaomoji** to browse recent memes or describe a reaction, then press Return to paste it. See [shortcuts and preferences](../apps/raycast/README.md).

## Catalog updates

The December 14 release added older memes such as `ㄴㅇㄱ`, `Absolute Cinema` and `宇宙猫` to search. The homepage keeps the [recent meme list](../data/factory/latest-memes.json) in release order, newest first, filtered by page language. Adding a classic to the catalog leaves that order intact.

[Biweekly updates](growth.md#hosted-biweekly-updates) scan [live sources in all five locales](growth.md#pipeline-architecture-s1s7) over a rolling 14-day window. GitHub Actions can publish qualifying entries to the web and API. The [run history](https://github.com/skt-t1-byungi/kaori/actions/workflows/biweekly.yml) shows source coverage for every run that scans. Dry runs skip generation and deployment.

The goal is five to ten distinct new names per month across all locales. Each title qualifies independently. The two initial 14-day trials covered overlapping dates, so their counts cannot establish a monthly rate.

The 7,000-face candidate adds web browsing by 24 intents, 12 topics and five styles. It keeps the regular meme collection on its existing cadence. See [the measurements](benchmark.md) and [browse API](data-contract.md#get-v1categories-and-get-v1browse).

See the [release checklist](release.md) for deployment, client distribution and rollback.

## Earlier milestones

| Stage | Outcome |
| --- | --- |
| [Wave 0](wave0-summary.md) | Compared source selection, recombination and new designs on 175 cards. Tested embedding and ranking choices on 168 searches. |
| Wave 1A | Shipped the first 500 faces, Korean and English captions, packed vectors, the Worker API and the web picker. |
| Wave 1B | Added the command-line client, Raycast 2 extension and a local keyboard-driven review workbench. |
| Wave 2 | Added Simplified and Traditional Chinese, bringing the [regression set](../data/factory/eval_golden.jsonl) to 216 questions. Enabled the custom domain, edge caching and [D1 event storage](data-contract.md#telemetry-and-privacy). |
| Wave 3 | Reviewed 5,000 candidates including the seed. Kept 4,821 faces and added 21 from the [first trend update](benchmark.md#wave-3-release). All 500 original IDs remain. |
| December 13, 2026 | Added 25 distinct meme titles and [localized results](data-contract.md#http-api) across five locales, reaching 4,867 faces. |
| December 14, 2026 | Added 71 evergreen memes and revised seven recent faces in place, reaching 4,938 faces. |

## Future backlog · unscheduled

These projects can proceed independently of the release.

- **Search improvements from usage.** Review repeated `zero_hit` and `low_score` cases in the [aggregate report](../tools/factory/telemetry-report.sql) when needed. Investigate missing labels, slang and abbreviations before considering query rewriting.
