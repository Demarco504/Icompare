# CyberVibeCheck V1 validation

## What was measured

The release run used a MacBook Pro with Apple M2 Max and 32 GB memory, Python 3.15.3, Node.js 24.14.1, Chrome, Ollama and the installed `qwen3:14b` model. Browser tests used a fresh profile and local server. Test fixtures are fictional. The results describe these inputs and this environment.

| Check | Result |
| --- | --- |
| Python unit and integration suite | 134 passed |
| JavaScript scoring, ranking, recommendations and safeguards | 62 passed |
| Separate live safeguard run | 36 passed, including repeated scenarios |
| Local model and evidence checks | Passed structured output, cloud-disabled status and cited text checks |
| Chrome scanner and results | Passed file selection, 1–5 files, errors, priority editing, skipped goals, ties, review states, ranks, report controls and page links |
| Chrome accessibility checks | Passed keyboard focus, accessibility tree checks, 200% text enlargement and reflow down to 320 CSS pixels. The minimum sampled executive summary contrast was 5.89 to 1. |

The tests include partial pages, missing amounts, zero limits, uncertain amendments, conflicting premiums, exclusions that cross page breaks and conditional coverage. Matching a quote to a page checks its location. A person still needs to interpret policy language.

### Relative comparison

Select **Lower premiums**, **Lower deductibles** and **Higher limits**. Leave the numeric fields blank and run each three-file set separately. The percentages below matched both the cards and the expanded reports. The first three files are included in [the fictional test set](../demo/step23b). The second set was verified locally and is excluded from distribution.

| Set | Policy | Expected | Rules only | Local AI on |
| --- | --- | ---: | ---: | ---: |
| Included | Birch Lane Mutual | 67% | 67% | 67% |
| Included | Larkspur Indemnity | 47% | 47% | 47% |
| Included | Quartz Point Assurance | 33% | 33% | 33% |
| Founder | Essential | 67% | 67% | 67% |
| Founder | Business Plus | 59% | 59% | 59% |
| Founder | Enterprise | 33% | 33% | 33% |

### Recalculate one result

Larkspur's page 2 endorsement replaces its page 1 annual premium. The three shares are computed from the final premiums, per-incident deductibles and total limits in the [answer key](../demo/step23b/ANSWER-KEY.md).

| Priority | Calculation | Approximate share |
| --- | --- | ---: |
| Lower premium | (4,120 − 2,950) ÷ (4,120 − 1,390) | 0.4286 |
| Lower deductible | (8,000 − 4,000) ÷ (8,000 − 2,000) | 0.6667 |
| Higher limit | (1,250,000 − 400,000) ÷ (3,000,000 − 400,000) | 0.3269 |

The average of the three unrounded shares is about 0.4741. Rounded once as a percentage, that is **47%**. A small range can amplify small price differences. Changing the comparison set can change the result.

- Lower costs, largest applicable deductible and longest applicable wait use the distance from the highest value divided by the range. Higher limits and longer stated claim notice periods use the distance from the lowest value. Prompt reporting duties can still apply.
- Equal values get equal credit. Zero total limits and zero time to give notice cannot earn credit for higher limits or more time. Unsupported coverage and unresolved changes require review.
- A personal target earns full or zero credit when the evidence is clear. Selected risks split one priority. Confirmed cover can earn credit and explicit exclusion earns zero. Missing details cannot establish an exclusion.
- Unsupported or conflicting evidence can withhold the total or ranking. Different currencies, incomparable bases and blank numerical goals with only one policy can also prevent comparison. A score describes fit to the chosen priorities, never extraction confidence.

### Extraction benchmark

Eight hand-labelled synthetic cases contained 62 target entries. An exact match required field, value, context, page sequence and review status. The rules-only run matched 30 of 62. The local AI run matched 62 of 62 with 64 citations checked. This small development set cannot predict performance on other policies. Results can vary with formats, model builds and system resources.

## Reproduce the checks

Run from the repository root after [installing the application](../README.md). The scripts expect a virtual environment named `.venv`. The local AI commands require the model to be installed already. Run those commands one at a time.

```sh
.venv/bin/python -m unittest discover -s tests
node --test tests/scoring.mjs tests/recommendations.mjs tests/ranking.mjs tests/safeguards.mjs tests/relative.mjs
```

With the application running on port 8000, use a second terminal. Browser scripts expect the default Mac installation of Google Chrome or a `CHROME` environment variable pointing to its executable.

```sh
node tests/browser.mjs
node tests/results.mjs
node tests/results.mjs --acceptance
```

Optional live checks use synthetic files and the local model.

```sh
.venv/bin/python -m tests.live_ollama
.venv/bin/python -m tests.policy_accuracy
ICOMPARE_LIVE=1 node --test tests/safeguards.mjs
node tests/browser.mjs --live-ai
node tests/results.mjs --live-ai
node tests/results.mjs --acceptance --live-ai --incognito
```

The two additional founder runs used `--acceptance` with `--originals` pointing to the separate local fixture folder, once with each AI setting. No external files are required for the commands above.

## Limits of validation

Chrome viewport emulation does not cover all physical devices. Screen reader use with VoiceOver, broader browser compatibility and independent WCAG conformance remain unverified. This release check did not measure how quickly a customer understands the report. Run the app locally with trusted PDFs. The five-file limit belongs to the browser interface. The extraction endpoint lacks a matching application-level limit and is unsuitable for public hosting.
