# PriorAuth Copilot

[Open the interactive demo](https://harshadk15.github.io/PriorAuth-Copilot-Demo/) · [Browser graph](web/review.js) · [Python graph](src/priorauth/review.py) · [Tests](tests/test_review.py)

PriorAuth Copilot helps a coordinator check a chart against selected payer documentation requirements. Each finding pairs a policy summary with the chart language behind it. Missing evidence stops the draft. A complete checklist pauses for staff review.

The browser demo lets you compare **12 synthetic charts across four services**. Type a guided question or choose a prompt. LangGraph runs in the browser with no account, server-side inference or API key. The local Streamlit app offers an optional model-assisted mode.

## Try three knee charts

1. Start with **Missing radiographic grade**. Choose **Review this chart**, then ask **What’s missing?** The imaging check appears first. There is no matching sentence to cite.
2. Choose **Grade 2 documented**. The chart contains evidence, but the grade falls below the threshold for this example. Choose **Simulate a failure** to see the evidence step retry. Inspect the quote and the policy summary.
3. Choose **Complete chart**. All four selected checks pass. Choose **Show the draft**. The workflow waits for a decision. Only the staff buttons can release the synthetic download.

Also try lumbar spine MRI, a sleep study or bariatric surgery. Each service has a complete chart, a missing detail and a documented finding that falls short.

## Public chat

The [browser implementation](web/review.js) uses LangGraph.js with a fresh in-memory checkpoint per run. It ranks the policy sections at runtime using precomputed query and section vectors, extracts sentences, checks the selected criteria and pauses before the staff decision. A failed extraction can retry once. The browser and Python workflows share policy summaries, synthetic charts and rules. [Parity tests](web/review.test.js) compare all 12 outcomes, evidence quotes and policy references.

[Guided chat](web/chat.js) recognizes specific questions. Try **Show evidence** after selecting a checklist item or **What does the policy say?** for that item. An unsupported request gets a scope reminder. The app displays only recognized question labels. It does not send chat text to a server or save conversations to storage. GitHub Pages handles ordinary page requests. Reset, switch charts or reload to clear the review. A downloaded file stays on your device.

The staff controls demonstrate workflow behavior with synthetic data. This client-side demo provides no identity verification or production authorization boundary. [Saved examples](https://harshadk15.github.io/PriorAuth-Copilot-Demo/walkthrough.html) remain available separately.

## Run locally

Use Python 3.11+ and [uv](https://docs.astral.sh/uv/). Run these commands from the repository root.

```sh
uv sync --locked
uv run streamlit run app.py
```

Open [Case Review](http://127.0.0.1:8501/?review=1), choose a chart and click **Review selected chart**. Ask **What's missing?** or **Show the evidence** in case chat. Try the simulated interruption, then approve, reject or request changes on a complete draft. Only an approved draft can be downloaded. There is no connection to a payer portal.

In **Policy Explorer**, choose a service, payer and preset question. The offline default shows retrieved passages. The examples cover four Aetna policies and one Medicare local coverage determination for lumbar spine MRI.

## How it works

```mermaid
flowchart LR
  A[Synthetic chart] --> B[Identify evidence]
  P[Scoped policy retrieval] --> C[Check criteria]
  B --> C
  C -->|Gap| D[Show missing or contrary evidence]
  C -->|Complete| E[Pause for staff review]
  E -->|Approved draft only| F[Local export]
  E -->|Reject or revise| G[Stop]
```

- **Retrieval** · [LangChain](src/priorauth/policy.py) ranks policy sections with local hashed word vectors. Each index is scoped to a payer, service, policy and revision. Compound questions can retrieve more than one section.
- **Evidence** · [Rules](src/priorauth/review_rules) describe the selected pathways. The same [LangGraph workflow](src/priorauth/review.py) runs all four. It matches controlled sentence patterns and verifies quoted text against its source note. A quote check alone cannot establish clinical relevance.
- **Review** · SQLite checkpoints let the workflow pause for a person. The draft is tied to its sources. Changes can invalidate approval. [Case chat](src/priorauth/review_ui.py) maps supported questions to the saved review.
- **Optional model** · Offline mode requires no credentials. To try OpenRouter, copy `.env.example` to `.env` locally and set `PA_LLM_PROVIDER=openrouter`, `PA_DEFAULT_MODEL` and your own `OPENROUTER_API_KEY`. This enables model-assisted policy answers. Case evidence selection has a separate opt-in. The [gateway](src/priorauth/llm.py) checks outgoing text for common identifiers. External requests can transmit synthetic text and incur charges.

## Reproduce the checks

```sh
uv run pytest
uv run ruff check .
uv run python evals/policy.py
uv run python tools/build_demo.py --check
```

The [15-question set](evals/questions.json) exercises direct, paraphrased, compound and unsupported queries. The offline retriever found every expected passage on **10/10** answerable questions. It withheld passages on **2/5** unsupported questions. The other three surfaced related text that did not answer the question. These results measure retrieval on a small authored set. They do not measure model accuracy or clinical performance.

### Build the browser demo

Use Node.js 24 and npm. The [input generator](tools/build_demo.py) checks every chart through the synthetic loader and builds the local search index. It also runs the offline Python workflow to produce an independent reference snapshot used by the tests and saved examples.

```sh
uv run python tools/build_demo.py
npm ci --ignore-scripts
npm test
npm run build
uv run python -m http.server 8000 --bind 127.0.0.1 --directory docs
```

Open [localhost](http://127.0.0.1:8000/). GitHub Pages serves the checked-in `docs` directory. Rebuild and test before publishing changes. Review [third-party notices](docs/THIRD-PARTY-NOTICES.txt) when updating dependencies.

## Scope

This is a software demonstration with fabricated notes and curated summaries of selected policy sections. The examples omit other coverage criteria and may differ from current plans. Never enter real patient information. The app does not provide clinical recommendations, determine eligibility or submit requests.
