# Roadmap

## Current stage · Wave 3A

The [release candidate](../data/published/manifest.json) contains 4,821 faces in five locales. The initial run reached 5,000 including the seed. Review held back 183 additions and added four new expressions. The original 500 IDs are still present. The [benchmark](benchmark.md) explains what changed, where ranking improved and where it became harder to find a particular face.

The [local production workflow](growth.md) supports two jobs. Initial collection screens source pages in bulk. Routine updates build small proposals against the current catalog. Neither job publishes a release. [Source notices](../NOTICE), evaluation fixtures, a local review workbench and a reproducible bundle are included in the checkout.

## Public release · pending

Follow the [release checklist](release.md) to stage the site and Worker, publish `@byungi/kaori` and submit the [macOS extension](../apps/raycast/STORE.md) to the Raycast Store. Confirm the deployed bundle and each public destination before enabling its install button. Record the deployed version and any platform limitations with the release.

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
- **Monthly CI.** Explore [scheduled collection and regression checks](catalog-factory.md#monthly-review) in a dry run. Choose providers, spending limits and eligible sources before enabling any schedule.
