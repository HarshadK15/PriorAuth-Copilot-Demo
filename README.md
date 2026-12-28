# PriorAuth Copilot

[Open the interactive demo](https://harshadk15.github.io/PriorAuth-Copilot-Demo/) · [Review engine](src/priorauth/review.py) · [Tests](tests/test_review.py)

PriorAuth Copilot helps a coordinator check a chart against selected payer documentation requirements. Each finding pairs a policy summary with the chart language behind it. Missing evidence stops the draft. A complete checklist pauses for staff review.

The browser demo lets you compare **12 synthetic charts across four services**. It displays saved results from the offline Python workflow. Visitors need no account, API key or patient data. The full Streamlit app runs locally.

## Try three knee charts

1. Start with **Missing radiographic grade**. The imaging check appears first. There is no matching sentence to cite.
2. Choose **Grade 2 documented**. The chart contains evidence, but the grade falls below the threshold for this example. Inspect the quote and the policy summary.
3. Choose **Complete chart**. All four selected checks pass. The workflow waits for staff review.

Also try lumbar spine MRI, a sleep study or bariatric surgery. Each service has a complete chart, a missing detail and a documented finding that falls short.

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

[Rebuild the browser snapshot](tools/build_demo.py) with `uv run python tools/build_demo.py`. The script uses the offline workflow in a temporary directory and exports the selected findings and synthetic evidence.

## Scope

This is a software demonstration with fabricated notes and curated summaries of selected policy sections. The examples omit other coverage criteria and may differ from current plans. Never enter real patient information. The app does not provide clinical recommendations, determine eligibility or submit requests.
