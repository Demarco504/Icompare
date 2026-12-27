# CyberVibeCheck v1.0.0

CyberVibeCheck helps a small business owner compare cyber insurance PDFs and prepare specific questions for a broker. V1 runs on the user's computer. Start with the [installation guide](README.md) and the three [fictional test policies](demo/step23b).

## What you can do

- Review one policy or compare up to five. Choose priorities, enter optional goals or skip scoring.
- Compare premiums, deductibles, limits, waiting periods and claim rules. See when the evidence is missing or contradictory.
- Open an executive summary and follow a page link back to the source text. Inspect exclusions, conditions and broker questions in the full report.
- Use deterministic extraction alone or add an optional local review with Ollama and Qwen3 14B. Scoring always uses the same browser calculations.

## Reproduce the example

Choose the three PDFs in `demo/step23b`, select lower premiums, lower deductibles and higher limits, then leave the goals blank. Expect Birch Lane Mutual at 67%, Larkspur Indemnity at 47% and Quartz Point Assurance at 33%. See [the validation notes](docs/VALIDATION.md) for the calculation and test results.

## Boundaries

Use a trusted computer and readable PDFs. Bind the server to loopback only. There is no authentication for public hosting. Missing information can prevent a ranking. Review the complete policy with a broker before making a purchase. A match score cannot guarantee protection.
