# Kaori search benchmark

## December 28, 2026 · 7,000 faces

The [candidate bundle](../data/published/manifest.json) takes [4,965 faces at bf95c92](https://github.com/skt-t1-byungi/kaori/tree/bf95c92/data/published), including the five revised memes, to 7,000. The [health endpoint](https://kaori.byungi.dev/v1/health) identifies the deployed version.

### Familiar faces

All 216 queries, query vectors and accepted IDs stayed fixed. Reclassifying the original faces alone preserved the ordered top ten and their scores in both modes. For the category columns only, both catalogs use the same [24-category interpretation of the questions](../tools/factory/fixtures/category-intents-v1.json). Older category scores below use a different rubric.

| Mode | Faces | Correct first | In top five | MRR@10 | Category in top five | Category MRR@10 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Semantic | 4,965 | 167 | 202 | 0.8316 | 207 | 0.8670 |
| Semantic | 7,000 | 167 | 202 | 0.8316 | 208 | 0.8687 |
| Keyword | 4,965 | 151 | 194 | 0.7795 | 195 | 0.7773 |
| Keyword | 7,000 | 151 | 194 | 0.7794 | 197 | 0.7828 |

No previously successful query lost all accepted IDs from its top five. On keyword query `q_012` (신나), the first accepted result moved from seventh to eighth. Every face could be found in the first five keyword results using at least one of its tags in each locale (35,000 pairs). Restricting the check to the first four tags missed 86 pairs, all on older faces.

### New situations

The fixed queries and 150 development prompts informed selection. We reserved 60 other situations in five languages for a single final comparison. For each situation, an AI grader saw the pooled faces without their rank, tags or catalog version. A success required a face judged ready to paste. Short, text-only requests also had to fit in 12 display cells without emoji.

| Mode | 4,965 reclassified | 4,965 with additional aliases | 7,000 | Newly solved vs aliases | Lost vs aliases |
| --- | ---: | ---: | ---: | ---: | ---: |
| Semantic, top five | 138/300 | 138/300 | 204/300 | 74 | 8 |
| Keyword, top five | 62/300 | 61/300 | 91/300 | 32 | 2 |

First-result successes rose from 88 to 139 for semantic search and from 38 to 61 for keyword search. Grouping the five translations together, semantic top-five coverage improved for 18 situations, tied for 37 and declined for five. Animals gained the most (+18 out of 50 prompts) and mixed emotions gained the least (+2). These deliberately difficult prompts measure coverage. They do not estimate how often people will copy a result.

### Local ranking cost

On macOS arm64, Node.js 24.22.1, we alternated the two bundles on each of the 216 queries, reversing the starting order on successive passes. We warmed each mode for one pass and report the median of the next three passes' percentiles. Both use the same rankers as [the benchmark](../tools/factory/benchmark.mjs) with a ten-result limit. This includes presentation and excludes startup, inference, storage and network time.

| Faces | Semantic median | Semantic p95 | Keyword median | Keyword p95 |
| --- | ---: | ---: | ---: | ---: |
| 4,965 | 0.310 ms | 0.387 ms | 0.812 ms | 3.290 ms |
| 7,000 | 0.425 ms | 0.525 ms | 1.243 ms | 4.564 ms |

Three separate `pnpm benchmark` runs on the 7,000-face bundle also verified SIMD scores against portable scoring on every query. These single-pass runs included first-use costs and varied with machine load. Median ranking times ranged from 0.661 to 0.893 ms for semantic search and 2.320 to 7.179 ms for keyword search. Measure request CPU and latency again on the deployed Worker.

## December 14, 2026 · 4,938 faces

This run used [bundle `2026.12.14.4938`](https://github.com/skt-t1-byungi/kaori/blob/153fc00f70c7e6a24f5a12885aeaae88b36ae288/data/published/manifest.json). The release added 71 evergreen memes and revised seven recent entries. Use [the health endpoint](https://kaori.byungi.dev/v1/health) to check which version is live.

### Can you still find a familiar face?

The [216 regression queries](../data/factory/eval_golden.jsonl) list acceptable IDs from the original catalog. A useful new face receives no credit unless its ID is on the list.

| Mode | First | Top five | MRR@10 | Category in top five |
| --- | ---: | ---: | ---: | ---: |
| Semantic with tag bonus | 167/216 | 203/216 | 0.8326 | 99.07% |
| Keyword fallback | 151/216 | 195/216 | 0.7804 | 91.67% |

Compared with the 4,867-face release, both modes retained their top-five counts. Keyword search returned one fewer accepted first result. A separate check found at least one tag that retrieved each face in the first five keyword results in each locale, covering all 24,690 face–locale pairs.

### Can you find a reaction for a situation?

The [situation test](#new-situations) covers 25 everyday situations in five locales. A model graded query–face pairs without seeing the rankings. The table counts queries with a known strong match. Some new results have no grade, so these counts are lower bounds.

| Mode | Strong first result | Strong match in top five | Ungraded pairs |
| --- | ---: | ---: | ---: |
| Semantic with tag bonus | 83/125 | 114/125 | 20 of 625 |
| Keyword fallback | 77/125 | 100/125 | 5 of 526 |

These tests measure retrieval. They do not measure how many people recognize a meme or choose to copy a result.

### How long does ranking take?

A warmed run on macOS arm64 with Node.js 26.13.0 timed the same 216 regression queries. Each call returned up to ten results. The timings include ranking and presentation and exclude model inference, network time, storage and Worker startup.

| Catalog | Semantic median | Semantic p95 | Keyword median | Keyword p95 |
| --- | ---: | ---: | ---: | ---: |
| 500 | 0.046 ms | 0.060 ms | 0.104 ms | 0.381 ms |
| 4,938 | 0.291 ms | 0.316 ms | 0.733 ms | 2.552 ms |

## Reproduce the comparison

```sh
pnpm install --frozen-lockfile
pnpm benchmark
```

The [runner](../tools/factory/benchmark.mjs) works offline after installation. It loads the checked-in published bundle, verifies each SIMD-accelerated vector score against the portable implementation, and benchmarks both semantic and lexical ranking latency and quality across the 216 frozen golden queries. On another computer the timings will vary.

## December 13 multilingual release

The 4,867-face bundle added 25 named memes to Wave 3. First-place and top-five counts on the 216 frozen queries stayed the same in both modes. Semantic MRR@10 moved from 0.8327 to 0.8326 and keyword MRR@10 from 0.7829 to 0.7827. All 24,335 face and locale pairs had a tag that retrieved the face in the keyword top five.

The separate 125-query test returned a known strong match in the first five results for 114 semantic queries and 100 keyword queries. The existing judgments leave 18 semantic and four keyword results ungraded.

## Wave 3 release

The December 13 release adds 21 faces to the 4,821-face snapshot documented below. In the 216-question test, semantic search retained all 203 top-five hits. One exact answer moved from first to second for `+1 說得對` when a new three-person thumbs-up ranked first. Keyword search retained 152 first-place and 195 top-five hits. Each of the 4,842 faces has at least one tag in each locale that retrieves it among the first five keyword results.

| Search mode | First | Top five | MRR@10 | Category top five |
| --- | ---: | ---: | ---: | ---: |
| Semantic · 4,842 | 167 | 203 | 0.8327 | 99.07% |
| Keyword · 4,842 | 152 | 195 | 0.7829 | 91.67% |

The update used ten Korean topics. Both faces tagged `이거지` took the first two positions for that query in each search mode. Of the 21 additions, 18 appeared in the semantic top five for the query from a reader who saw only the face. Three qualified on a separately prepared situation query. The situation checks measure retrieval. The workflow also checks scene match and dialogue use before attaching a trend name.

The separate 125-query test still returned at least one strong match for 114 queries in semantic mode and 100 in keyword mode. We pooled and graded 13 new query–face pairs across eight queries using the same blind rubric and a control. Ten clapping results scored 2 and three sleepy reading results scored 1. All earlier grades remain frozen. In total, 369 of 625 semantic results and 338 of 523 keyword results scored 2. No results were left ungraded.

In the Wave 3 run, median and p95 ranking times were 0.300 and 0.352 ms for semantic search, and 0.767 and 2.705 ms for keyword search. These are single-run local measurements. The earlier timing table below covers the original comparison.

## Original comparison at 4,821 faces

The historical initial collection (see [pipeline architecture](growth.md)) started from two source snapshots and 33,134 eligible originals before width checks. Model selection, recombination and new designs produced a 5,000-entry trial including the seed.

- Review set aside 183 additions. These included 110 that depended on reading words, 30 width-only variants, 16 repeated props, 21 unclear expressions or props, four problematic symbols and two duplicates. The review kept differences in gaze, intensity and gesture that could change how someone uses a face.
- Four new faces covered frantic typing, posing for a photo, jolting awake and failing to suppress a laugh. The 4,321 additions include 3,057 source picks, 709 recombinations and 555 original designs. The 4,821-face candidate contained 2,095 faces with pictographic emoji. See [source credits](../NOTICE).
- All 500 seed IDs remain. Of those, 34 glyphs, 16 categories, 22 captions and 22 source tag sets changed. These groups overlap. The archived [original](../data/factory/seed_500.json) stays unchanged.

### New situations

A separate model session generated five everyday situations for each of five themes, with a localized query for each situation in every supported locale. It had no catalog, tag list or previous questions. We used the first eligible rows per theme after excluding overlaps with the two earlier question sets. The catalog was frozen before testing. The 125 queries cover 25 situations, so the five versions of a situation are related.

For each query, we pooled the unique faces returned in the first five places across both catalogs and both search modes. A model rated 1,446 query–face pairs without seeing version, rank, category or tags. Each batch included controls. A score of 2 means a user could naturally paste the face to convey the main intent. A requested prop must be recognizable. A score of 1 means a partial match and 0 means a poor match. Only 2 counts as a hit. Generation and grading used separate sessions of the same model family, which can share biases.

| Mode and catalog | Clear first result | At least one clear result in top five | Clear results / returned |
| --- | ---: | ---: | ---: |
| Semantic · 500 | 72/125 | 96/125 | 293/625 |
| Semantic · 4,821 | 85/125 | 114/125 | 363/625 |
| Keyword · 500 | 60/125 | 73/125 | 217/380 |
| Keyword · 4,821 | 77/125 | 100/125 | 330/516 |

Keyword search may return fewer than five results. Those historical 125-query judgments and vectors were archived after the initial expansion; routine regression checks now run against the frozen [216 golden queries](../data/factory/eval_golden.jsonl).

| Semantic top five | Korean | English | Japanese | Simplified Chinese | Traditional Chinese |
| --- | ---: | ---: | ---: | ---: | ---: |
| 500 | 20/25 | 18/25 | 18/25 | 20/25 | 20/25 |
| 4,821 | 23/25 | 24/25 | 22/25 | 22/25 | 23/25 |

Mixed emotions remained difficult. Examples include `시원섭섭`, `jealous but happy for you` and `五味杂陈`. The small sample per language makes one or two judgments influential.

### Original regression questions

The [216 questions](../data/factory/eval_golden.jsonl) name 467 different seed IDs as acceptable answers. A useful addition with a new ID receives no credit for this test. Hit counts measure whether a listed ID appeared in the first result or the top five. MRR@10 averages the reciprocal rank of the first accepted answer, with zero for a miss.

| Mode and catalog | First | Top five | MRR@10 | Category in top five |
| --- | ---: | ---: | ---: | ---: |
| Semantic · 500 | 169 | 201 | 0.8422 | 97.69% |
| Semantic · 4,821 | 168 | 203 | 0.8354 | 98.61% |
| Keyword · 500 | 152 | 195 | 0.7868 | 90.74% |
| Keyword · 4,821 | 152 | 195 | 0.7833 | 91.67% |

Two Japanese questions gained an accepted answer in the top five. No question lost its top-five hit in either mode. First place and MRR show some downward movement. The [regression gate](catalog-factory.md#regression-checks) allows a one-percentage-point drop per checked metric. The growth comparison also checks for a net top-five loss in each locale.

A separate reachability check found a tag that retrieved the intended face among the top five keyword results for all 24,105 face–locale pairs. The check starts from known tags. It cannot measure how people phrase a search.

### Development observations

These checks informed selection and are recorded for context. Intermediate checkpoints and model calls are outside the offline benchmark.

| Catalog | Original questions, semantic top five | Development searches, clear first | Development searches, clear top five |
| --- | ---: | ---: | ---: |
| Original 500 | 201/216 | 60/120 | 74/120 |
| Trial 3,000 | 201/216 | 92/120 | 117/120 |
| Trial 5,000 | 201/216 | 95/120 | 117/120 |
| Reviewed 4,821 | 203/216 | 101/120 | 120/120 |

The development searches cover 24 situations in five locales. The final four designs address gaps seen during development. That makes this set unsuitable as independent evidence of generalization.

**Finding a particular old face became harder.** A reader saw seed faces without labels and supplied 490 nonempty searches. The exact face appeared in the top five for 189 searches with the seed and 75 with the candidate. Many prompts described multiple plausible answers. Taking the first occurrence of each distinct query gave 380 prompts. When the judge accepted other suitable faces, the top-five counts were 359 and 372 respectively. Some generated prompts used a different language than requested. This exploratory test measures a different task from retrieving a known ID.

### Local ranking time

On macOS arm64 with Node 26.13.0, one warmed pass over the 216 original questions produced these timings for ten results. They include ranking and presentation. They exclude model time, HTTP, storage, bundle startup and input normalization.

| Catalog | Semantic median | Semantic p95 | Keyword median | Keyword p95 |
| --- | ---: | ---: | ---: | ---: |
| 500 | 0.046 ms | 0.064 ms | 0.103 ms | 0.325 ms |
| 4,821 | 0.291 ms | 0.328 ms | 0.728 ms | 2.233 ms |

A separate local Worker trial sent 216 uncached requests in each of three runs with a fixed model response. Median run-average process CPU time was 1.99 ms with the vector accelerator and 4.86 ms with portable scoring. Local process measurements include the development runtime. Cold requests and networked inference have different costs. Confirm actual account limits, CPU and error rates during [rollout](release.md).
