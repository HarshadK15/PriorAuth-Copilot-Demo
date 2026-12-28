"""Build the read-only walkthrough from offline, synthetic case reviews."""

import argparse
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from priorauth.audit import AuditLog
from priorauth.config import Settings
from priorauth.llm import FakeProvider, LLMGateway
from priorauth.privacy import scan
from priorauth.review import CaseReview

OUTPUT = Path(__file__).resolve().parents[1] / "docs" / "cases.json"


def build(directory: Path) -> str:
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
    return json.dumps(cases, indent=2, ensure_ascii=False) + "\n"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Verify the published snapshot")
    args = parser.parse_args()
    with TemporaryDirectory() as directory:
        snapshot = build(Path(directory))
    if args.check:
        if OUTPUT.read_text() != snapshot:
            raise SystemExit("Walkthrough is out of date")
    else:
        OUTPUT.write_text(snapshot)
    print(f"Validated {len(json.loads(snapshot))} offline reviews")


if __name__ == "__main__":
    main()
