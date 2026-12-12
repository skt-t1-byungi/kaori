# Wave 0 experiments

These experiments informed Kaori's first search release. Wave 0A and 0B ran on December 7, 2026, followed by 0B-bis on December 8. The Qwen comparison was added on December 11. The results below describe those catalogs, queries and model versions. See the [bundle manifest](../data/published/manifest.json) for the evaluation attached to the current checkout.

## 0A · Blind review of 175 cards

One reviewer rated all 175 cards in 12.8 minutes. The deck covered five everyday emotions and five meme or developer situations. Each of four methods supplied four faces per situation, for 160 unique cards. Another 15 were hidden repeats, separated from their originals by at least 28 positions. No card revealed its source.

| Method | Kept out of 40 | Everyday | Meme and developer | Time per keep | Broken | Cringe | Vague |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Combine parts (`part_combo`) | 26 (65.0%) | 70% | 60% | 9.8 s | 0 | 1 | 13 |
| Collect existing faces (`wild`) | 19 (47.5%) | 55% | 40% | 8.4 s | 0 | 0 | 21 |
| Generate freely (`zeroshot`) | 18 (45.0%) | 60% | 30% | 9.5 s | 1 | 0 | 21 |
| Vary a seed (`seed_variation`) | 6 (15.0%) | 20% | 10% | 22.6 s | 1 | 0 | 33 |

Combining parts had the highest acceptance rate. Collecting existing faces took the least review time per accepted face. The reviewer made the same decision on 12 of 15 repeats (80.0%, Cohen's κ = 0.595). These rates describe one person's choices on this deck. They cannot predict how many faces a later collection run will yield.

The reviewer rejected all ten dog frames (`૮...ა`) and all ten bunny frames (`₍ᐢ...ᐢ₎`). More popular frames included cats (`(=...=)`, 6/7), peeking faces (`|...)`, 2/2), spaced parentheses (`( ... )`, 5/7) and full-width parentheses (`（...）`, 6/9). The resulting [text checks](../packages/contract/src/text.ts) excluded the dog and bunny frames, U+0348 and runs of at least three nonspacing marks. The experiment skipped a vision-language model judge, spending $0 on that step.

## 0B · Why repeat the search test?

The first test used 120 Korean queries. It favored `bge-m3` at 1,024 dimensions with the Korean prefix `카모지 용도:` and a `SLANG_EXPANSIONS` dictionary. Four findings prompted another comparison.

- The EmbeddingGemma runs had omitted the separate document and query instructions, `title: none | text: ` and `task: search result | query: `.
- The Korean indexing template had never been evaluated on English or Japanese queries.
- In an early draft of the seed catalog, the 69 `wave0a_keep` entries shared just ten captions. Similar faces had little descriptive text to distinguish them.
- The experiment log recorded November 20, 2026 as the deprecation date for `@cf/google/embeddinggemma-300m` on Workers AI and identified `@cf/google/embeddinggemma-2` as its successor. Model status below refers to that test period.

## 0B-bis · 160 faces and 168 queries

The repeat used 120 Korean, 24 English and 24 Japanese queries, with `int8` vectors and no tag bonus. **Hit@k** counts queries with at least one accepted answer in the first k results. **MRR@10** averages the reciprocal rank of the first accepted answer, assigning zero if none appears in the top ten. The latency column reports median REST request time.

| Model and prompt | Dimensions | Hit@1 | Hit@5 | MRR@10 | REST p50 | Status at test time |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| `bge-m3`, `v1-ko` | 1,024 | 63.7% | 81.5% | 70.6% | 526 ms | Active |
| `bge-m3`, `v2-neutral` | 1,024 | 67.9% | 82.1% | 73.4% | 526 ms | Active |
| `embeddinggemma-300m`, `no-inst` | 768 | 59.5% | 81.5% | 69.1% | 336 ms | Deprecated |
| `embeddinggemma-300m`, `prompt` | 768 | 72.6% | 87.5% | 79.3% | 336 ms | Deprecated |
| `embeddinggemma-2`, `prompt` | 768 | 66.7% | 82.1% | 73.6% | 636 ms | Active successor |

### Hit@5 by language

The four Korean groups were direct descriptions (A), slang (B), irony (C) and developer expressions (D). The Japanese slang column is a subset of the Japanese queries.

| Model and prompt | Korean | Korean A / B / C / D (%) | English | Japanese | Japanese slang |
| --- | ---: | --- | ---: | ---: | ---: |
| `bge-m3`, `v1-ko` | 84.2% | 96.7 / 56.7 / 96.7 / 86.7 | 75.0% | 75.0% | 33.3% |
| `bge-m3`, `v2-neutral` | 86.7% | 96.7 / 70.0 / 93.3 / 86.7 | 70.8% | 70.8% | 33.3% |
| `embeddinggemma-300m`, `no-inst` | 83.3% | 80.0 / 66.7 / 100.0 / 86.7 | 79.2% | 75.0% | 50.0% |
| `embeddinggemma-300m`, `prompt` | 88.3% | 93.3 / 66.7 / 100.0 / 93.3 | 79.2% | 91.7% | 83.3% |
| `embeddinggemma-2`, `prompt` | 82.5% | 100.0 / 60.0 / 86.7 / 83.3 | 75.0% | 87.5% | 66.7% |

Removing the Korean prefix increased Korean Hit@1 for `bge-m3` from 68.3% to 75.0%, a gain of 6.7 percentage points. Adding task instructions improved overall Hit@1 by 13.1 points for `embeddinggemma-300m` and 3.0 points for `embeddinggemma-2`. The earlier 0B test had found that `@cf/baai/bge-reranker-base` reduced Recall@5 for irony by 8.33 points, so the reranker stayed out.

## Seed 500 · Unique captions and the exact-tag bonus

Each face in the [500-item seed](../data/factory/seed_500.json) received a distinct bilingual caption in Korean and English (76–137 characters) and natural slang tags. The experiment reused the 168 queries and removed the code-based slang dictionary. It compared `@cf/baai/bge-m3` and `@cf/google/embeddinggemma-2`, then added `@cf/qwen/qwen3-embedding-0.6b` with `web-inst` on December 11.

**Exact-item** scores credit only IDs in the original answer set. **Category** scores also credit other faces in an accepted category. Any of the 340 additional faces could rank ahead of a labeled face without earning exact-item credit. For example, the unboosted 768-dimensional EmbeddingGemma 2 run reached 66.7% exact-item Hit@5 and 94.0% category Hit@5.

| Model and dimensions | Bonus | Vector file | Exact Hit@1 | Exact Hit@5 | Exact MRR@10 | Category Hit@1 | Category Hit@5 | Category MRR@10 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `bge-m3` 1,024 | 0 | 500 KiB | 28.6% | 67.9% | 45.2% | 72.6% | 93.5% | 81.3% |
| `embeddinggemma-2` 768 | 0 | 375 KiB | 29.8% | 66.7% | 45.3% | 74.4% | 94.0% | 83.0% |
| `embeddinggemma-2` 512 (MRL) | 0 | 250 KiB | 31.5% | 67.3% | 45.8% | 73.2% | 94.0% | 82.2% |
| `qwen3-embedding-0.6b` 1,024 | 0 | 500 KiB | 29.2% | 60.1% | 41.5% | 67.3% | 89.9% | 76.3% |
| `qwen3-embedding-0.6b` 1,024 | 0.05 | 500 KiB | 29.8% | 64.9% | 44.3% | 71.4% | 91.7% | 79.3% |
| **`embeddinggemma-2` 768** | **0.05** | **375 KiB** | **32.1%** | **72.6%** | **48.6%** | **78.0%** | **96.4%** | **85.9%** |

### Category Hit@5 by language and top-result scores

The last column gives the 10th and 50th percentiles of the top result's ranking score across queries. Different models use different score ranges.

| Model and dimensions | Bonus | Korean | Korean slang / irony (%) | English | Japanese | Top score p10 / p50 |
| --- | ---: | ---: | --- | ---: | ---: | --- |
| `bge-m3` 1,024 | 0 | 95.8% | 96.7 / 96.7 | 87.5% | 87.5% | 0.457 / 0.568 |
| `embeddinggemma-2` 768 | 0 | 95.8% | 90.0 / 96.7 | 95.8% | 83.3% | 0.716 / 0.766 |
| `embeddinggemma-2` 512 (MRL) | 0 | 95.8% | 90.0 / 96.7 | 95.8% | 83.3% | 0.719 / 0.774 |
| `qwen3-embedding-0.6b` 1,024 | 0 | 90.0% | 83.3 / 90.0 | 91.7% | 87.5% | 0.357 / 0.489 |
| `qwen3-embedding-0.6b` 1,024 | 0.05 | 92.5% | 90.0 / 90.0 | 91.7% | 87.5% | 0.367 / 0.500 |
| **`embeddinggemma-2` 768** | **0.05** | **96.7%** | **96.7 / 96.7** | **95.8%** | **95.8%** | **0.722 / 0.784** |

### What the results looked like

Without the tag bonus, `bge-m3` returned the angry face `( ｀へ´ )💢` for both `ㅈㅅ` (sorry) and `ㄱㅅ` (thanks). The following examples came from the unboosted 768-dimensional `embeddinggemma-2` run.

| Query | Result |
| --- | --- |
| `ㅈㅅ` (sorry) | `(￣▽￣*)ゞ` |
| `ㄱㅅ` (thanks) | `(づ｡•́ᴗ•̀｡)づ♡` |
| `월루` (slacking off at work) | `(┐「ε:)_ ~` |
| `갓생` (living a productive life) | `(ง •̀_•́)ง💻` |
| `tysm` | ``(づ´ᴗ`)づ♡`` |
| `smh` | `(╯_╰)` |
| `smiling politely while screaming inside` | `(◡‿◡)💢` |
| `笑顔だけど内心ブチギレ` (smiling but furious inside) | `( ◡‿◡ )#` |

## Decision

The first release used `@cf/google/embeddinggemma-2` with 768-dimensional `int8` vectors, separate task prompts and the language-neutral `buildDocText` format. Setting `embedding.exact_tag_boost` to 0.05 gave short abbreviations and slang a ranking bonus when they matched a full tag in any locale.

Against the same model with no bonus, this raised category Hit@1 from 74.4% to 78.0% (+3.6 percentage points), category Hit@5 from 94.0% to 96.4% (+2.4 points) and Japanese category Hit@5 from 83.3% to 95.8% (+12.5 points). A 2–1 design review deferred conditional query rewriting with `gemma-4-26b-a4b-it` to Wave 2.

To evaluate the effect of disabling the bonus on the **current** bundle, run `pnpm factory:eval -- --boost=0`. This uses the checkout's [evaluation set](../data/factory/eval_golden.jsonl), which has changed since the 168-query experiment.
