# CyberVibeCheck

**Compare cyber insurance policies on your own computer.**

Founder · DeMarco Castilo &nbsp; | &nbsp; Version · 1.0.0 &nbsp; | &nbsp; Local AI · Optional

A lower price can come with a smaller payout limit. A policy can cover a risk only if the business follows a particular rule. CyberVibeCheck helps small business owners, people reviewing insurance for the first time and anyone preparing for a broker meeting find these trade-offs in their own PDFs.

Choose one to five policies, pick what matters to you and follow any page reference back to the wording. You can use the scanner without an AI model, account or API key.

![Three fictional policies compared on premium, deductible and total limit. Birch Lane leads at 67%, followed by Larkspur at 47% and Quartz Point at 33%.](docs/screenshots/comparison.png)

## Try it locally

Use a recent Mac with Git and Python 3.15. The release was tested on Apple Silicon with Python 3.15.3. Node.js and Chrome are needed for the browser tests only. There is no frontend build step.

```sh
git clone --branch main --single-branch https://github.com/Demarco504/Icompare.git cybervibecheck
cd cybervibecheck
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

If you already have the V1 source, start in the folder containing `requirements.txt` and skip the first two commands. Open [the local scanner](http://127.0.0.1:8000/). Keep Terminal open while using the app. Press Control-C to stop the server. Use a single worker and keep the loopback address.

### A first comparison in four steps

1. Select **Choose Files** and add all three fictional PDFs in [demo/step23b](demo/step23b). Use one policy per PDF.
2. Pick **Lower premiums**, **Lower deductibles** and **Higher limits**. Leave the optional goals blank.
3. Select **Analyze Policies**. Birch Lane Mutual scores 67%, Larkspur Indemnity 47% and Quartz Point Assurance 33%. The lowest price and deductible come with the smallest total limit.
4. Open **Expand AI Report** for Larkspur. Check the premium on page 2. An endorsement changes the annual price from $3,150 to $2,950. Select **View Full Policy Analysis** for the detailed terms.

You can edit your priorities without scanning again. Skip all priorities for an unscored comparison. The [sample answer key](demo/step23b/ANSWER-KEY.md) also describes a separate test with numerical targets, which produces different scores.

## What the report shows

- Annual premiums, deductibles and their basis, total limits and individual risk limits. Monthly and quarterly equivalents are calculated amounts. The insurer may offer different payment terms.
- Ransomware, data breach, business interruption and social engineering fraud terms, with exclusions, waiting periods, conditions and claim duties.
- Benefits, open questions and source pages. **Not found** means the scanner could not establish the answer. **Needs review** flags ambiguity or conflicting terms.
- Three questions to start a conversation with a broker, with more questions and the complete analysis available on demand.

![Larkspur's executive summary with the amended price, deductible per incident, reporting deadline, coverage benefits, conditions and links to both PDF pages.](docs/screenshots/executive-summary.png)

### What a score means

Each selected priority has equal weight. With two or more policies, blank numeric goals compare verified values within this set. A personal target earns its share when the policy meets it. Selecting both types gives a combined score. The browser calculates the percentage and rounds once. The AI supplies no scores.

Red marks the lowest relative match in the current comparison. Scores can change if you add a policy. Ties remain ties. Missing or conflicting evidence can prevent a score or a winner. Even a 100% match cannot guarantee coverage. [See scoring examples and validation results](docs/VALIDATION.md).

## Optional local AI

Install [Ollama](https://ollama.com/download) separately and make sure the `ollama` command is on your PATH. Use the same operating system account as the app. Only run the pull command if the model is missing. It downloads [Qwen3 14B](https://ollama.com/library/qwen3:14b) and requires network access and sufficient disk space.

```sh
ollama list
ollama pull qwen3:14b
```

Run the setup commands with the local Ollama app running. Restart the FastAPI process after installation. Select **Use AI on this Mac** before analysis. The app starts its own local worker, checks that cloud features are disabled and requires the installed local model. It does not automatically download models. If review is unavailable, the ordinary extraction remains available. AI review can take several minutes.

## How it works

| Component | Responsibility |
| --- | --- |
| HTML, CSS and JavaScript | File selection, priorities, comparison, deterministic scoring, ranking, accessible reports and page links |
| Python, FastAPI and Uvicorn | Serve the interface and accept multipart PDFs on the local machine |
| pypdf and Pydantic | Read embedded text in physical page order and structure fields with supporting quotes |
| Extraction and evidence checks | Check amounts, dates, scope, conflicting values and supported amendments against the text |
| Optional Ollama and Qwen3 14B | Select passages and suggest field matches. The application validates the evidence and builds the report from checked data. |

The browser posts PDFs to `/api/extract`. The visible executive summary is assembled in the browser from the returned evidence. The backend also provides `/api/summary` for selecting numbered points. Opening a report in this UI does not require a second model request.

### Privacy and safe operation

- The intended deployment is a single user's computer. The application has no login or public hosting safeguards. Do not expose its port to a network or use it as a public upload service.
- File streams close after reading. Large uploads can use temporary disk storage. The app keeps no policy database or permanent upload history. The current tab holds the results. Reload to clear the application session.
- The browser loads assets from the same origin. Priorities and numerical goals remain in the tab. Local AI review sends numbered passages to a private loopback port after [cloud checks](https://docs.ollama.com/faq). No cloud AI account is required.
- Treat copied text, screenshots and the original files as sensitive. Operating system caches, browser extensions and backups are outside the app's control. Start with trusted fictional documents.

### Accessibility

Large text, keyboard controls, visible focus, status messages, text labels alongside colors and expandable sections support users with low vision or limited technical experience. Chrome tests covered small screens, 200% text enlargement, focus return and the accessibility tree. Independent screen reader testing and a full WCAG assessment remain open.

## Development and validation

Jose DeMarco used ChatGPT and OpenAI Codex during development, with Terminal, Git and GitHub on a MacBook Pro with an Apple M2 Max and 32 GB of memory. These development tools do not process customer policies at runtime. The [dependency inventory](docs/DEPENDENCIES.md) lists the Python packages and separately installed model tools.

The V1 release check passed 134 Python tests and 62 JavaScript tests. A separate live run passed 36 safeguard checks. Chrome exercised both AI settings and verified the sample scores, executive summaries and evidence links. See [test commands, measured results and limitations](docs/VALIDATION.md).

### Known limits

Scanned images need a readable text layer. Locked PDFs need an unlocked copy. Complex schedules, unusual wording, separate endorsements and conflicting terms can require manual review. There is no currency conversion. The app can miss important policy terms. Verify the source document with a qualified broker before buying insurance.

### Proposed next 12 months

| Period | Objective |
| --- | --- |
| Months 1–3 | Test new policy formats with permission and record missed or unsupported fields. |
| Months 4–6 | Conduct usability sessions with older adults and screen reader users. Prioritize observed barriers. |
| Months 7–9 | Evaluate difficult endorsements, scanned documents and claim rules against independently reviewed examples. |
| Months 10–12 | Run a limited pilot, obtain an independent security and accessibility review and publish measured findings. |

These are proposed milestones. V1 includes only the features described above.

## License

CyberVibeCheck is licensed under the [MIT License](LICENSE). Copyright © 2026 Jose DeMarco.

You may use, modify and distribute the software, including commercially. Keep the copyright and permission notices with copies or substantial portions of the software. The software is provided without warranty.

The original `v1.0.0` tag predates the license file. The application code on `main` at the time of licensing is identical to that release. Third-party software and model weights retain their [own license terms](docs/DEPENDENCIES.md).
