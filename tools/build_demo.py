"""Build the browser inputs and the independent offline reference snapshot."""

import argparse
import json
import re
from pathlib import Path
from tempfile import TemporaryDirectory

from priorauth.audit import AuditLog
from priorauth.config import Settings
from priorauth.data import load_case
from priorauth.llm import FakeProvider, LLMGateway
from priorauth.privacy import scan
from priorauth.review import CaseReview

OUTPUT = Path(__file__).resolve().parents[1] / "docs" / "cases.json"


INPUTS = OUTPUT.parents[1] / "web" / "inputs.json"


def sparse(gateway: LLMGateway, text: str) -> dict[int, float]:
    return {i: v for i, v in enumerate(gateway.embed([text])[0]) if v}


def browser_inputs(review: CaseReview) -> str:
    """Package registered synthetic notes and a small local search index, with no verdicts."""
    charts = []
    policies = {}
    for case_id, entry in review.cases.items():
        case = load_case(entry.path)
        pathway = entry.pathway
        doc = pathway.document
        if case_id != case.case_id or case.service != doc.service:
            raise ValueError("Chart and service do not match")
        if any(scan(n.note_id) or scan(n.text) for n in case.notes):
            raise ValueError("Possible identifier in chart")
        charts.append(
            {
                "id": case_id,
                "label": entry.label,
                "service": case.service,
                "synthetic": True,
                "policy": doc.policy_id,
                "notes": [n.model_dump() for n in case.notes],
            }
        )
        if doc.policy_id in policies:
            continue
        questions = {q.id: q.question for q in doc.presets}
        queries = []
        for section, preset in pathway.sources.items():
            question = questions[preset]
            terms = sorted(set(re.findall(r"[a-z0-9]+", question.lower())))
            if set(terms) & doc.outside_excerpt_scope:
                raise ValueError("Preset outside policy scope")
            queries.append(
                {
                    "section": section,
                    "terms": terms,
                    "vector": sparse(review.gateway, question),
                }
            )
        policies[doc.policy_id] = {
            "id": doc.policy_id,
            "revision": str(doc.revision),
            "service": doc.service,
            "url": str(doc.source_url),
            "rules": pathway.rules.model_dump(exclude={"cases"}),
            "queries": queries,
            "sections": [
                {
                    "id": s.id,
                    "locator": s.locator,
                    "text": s.text,
                    "terms": s.search_terms.split(),
                    "vector": sparse(review.gateway, "\n".join([s.search_terms] * 3 + [s.text])),
                }
                for s in doc.sections
            ],
        }
    return json.dumps({"charts": charts, "policies": policies}, indent=2, ensure_ascii=False) + "\n"


def build(directory: Path) -> tuple[str, str]:
    gateway = LLMGateway(
        FakeProvider(),
        Settings(_env_file=None, llm_provider="fake"),
        AuditLog(directory / "audit.jsonl"),
    )
    review = CaseReview(gateway, directory / "reviews.sqlite3", use_model=False)
    cases = []
    for case_id, entry in review.cases.items():
        state = review.state(review.start(case_id))
        if state["phase"] not in {"pending review", "needs documentation"}:
            raise ValueError(f"Unexpected review state for {case_id}")
        decisions = review.decisions(state)
        path = entry.pathway
        doc = path.document
        if doc.source_url.scheme != "https" or doc.source_url.host != "www.aetna.com":
            raise ValueError("Check the policy link before publishing")
        items = []
        for rule, decision in zip(path.rules.criteria, decisions, strict=True):
            if rule.id != decision.rule_id:
                raise ValueError("Unexpected criterion order")
            clause = path.section_for(rule)
            if any(scan(item.quote) for item in decision.evidence):
                raise ValueError("Possible identifier in evidence")
            items.append(
                {
                    "title": rule.title,
                    "status": decision.status.value,
                    "detail": decision.rationale,
                    "evidence": [item.model_dump() for item in decision.evidence],
                    "locator": clause.locator,
                    "policy": clause.text,
                }
            )
        items.sort(key=lambda item: item["status"] == "met")
        if (state["phase"] == "pending review") != all(i["status"] == "met" for i in items):
            raise ValueError("Review phase and checklist do not agree")
        cases.append(
            {
                "id": case_id,
                "label": entry.label,
                "service": doc.service,
                "scope": path.rules.scope,
                "source": str(doc.source_url),
                "policy": doc.policy_id,
                "revision": f"{doc.revision_date_label} {doc.revision}",
                "phase": state["phase"],
                "items": items,
            }
        )
    return json.dumps(cases, indent=2, ensure_ascii=False) + "\n", browser_inputs(review)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Verify the published snapshot")
    args = parser.parse_args()
    with TemporaryDirectory() as directory:
        snapshot, inputs = build(Path(directory))
    if args.check:
        if OUTPUT.read_text() != snapshot or INPUTS.read_text() != inputs:
            raise SystemExit("Walkthrough is out of date")
    else:
        OUTPUT.write_text(snapshot)
        INPUTS.write_text(inputs)
    print(f"Validated {len(json.loads(snapshot))} offline reviews")


if __name__ == "__main__":
    main()
