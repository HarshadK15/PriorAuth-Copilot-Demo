"""Streamlit workspace and chat for synthetic chart reviews."""

import re
from pathlib import Path
from typing import Literal

import streamlit as st

from priorauth import privacy
from priorauth.config import Settings
from priorauth.domain import CriterionDecision, CriterionStatus
from priorauth.llm import build_gateway
from priorauth.review import CaseReview, DemoCase, ReviewAction, ReviewPathway, ReviewState

Intent = Literal["review", "gaps", "evidence", "status", "draft", "decision", "other", "private"]
_QUESTIONS: dict[Intent, str] = {
    "review": "Review this chart",
    "gaps": "What's missing?",
    "evidence": "Show the evidence",
    "status": "Where are we in the review?",
    "draft": "Show the draft",
    "decision": "Make a staff decision",
    "other": "Other request",
    "private": "Message with identifying details",
}
_ALIASES: dict[str, Intent] = {
    "review this chart": "review",
    "review the chart": "review",
    "review this case": "review",
    "check this chart": "review",
    "start review": "review",
    "start a new review": "review",
    "what's missing": "gaps",
    "what is missing": "gaps",
    "show the gaps": "gaps",
    "what documentation is missing": "gaps",
    "what is missing from this chart": "gaps",
    "show the evidence": "evidence",
    "show evidence": "evidence",
    "what did you check": "evidence",
    "what evidence did you use": "evidence",
    "where are we in the review": "status",
    "review status": "status",
    "what's the status": "status",
    "why did it stop": "status",
    "show the draft": "draft",
    "show me the draft": "draft",
    "is the draft ready": "draft",
    "approve": "decision",
    "approve the draft": "decision",
    "approve for export": "decision",
    "request changes": "decision",
    "reject": "decision",
    "reject the draft": "decision",
}
_PHASE_MESSAGES = {
    "pending review": "The chart supports these criteria. The draft is ready for staff review.",
    "needs documentation": "I found documentation gaps to review before preparing a draft.",
    "blocked": "The review stopped before a draft could be prepared.",
    "approved": "Staff approved this draft for local export.",
    "revision requested": "Staff requested changes to the draft.",
    "rejected": "Staff rejected the draft.",
}
_PHASE_BADGES = {
    "pending review": ":blue-badge[Awaiting staff review]",
    "needs documentation": ":orange-badge[Needs documentation]",
    "blocked": ":red-badge[Review stopped]",
    "approved": ":green-badge[Approved for local export]",
    "revision requested": ":orange-badge[Changes requested]",
    "rejected": ":gray-badge[Draft rejected]",
}
_FINDING_LABELS = {
    CriterionStatus.INSUFFICIENT_EVIDENCE: "Missing evidence",
    CriterionStatus.NOT_MET: "Criterion unmet",
    CriterionStatus.MET: "Documented",
}
_REVIEW_ACTIONS: tuple[tuple[str, ReviewAction], ...] = (
    ("Approve for export", "approve"),
    ("Request changes", "request changes"),
    ("Reject", "reject"),
)
_WORKSPACE_STYLE = """
<style>
main:has(.st-key-case-review-workspace) [data-testid="stMainBlockContainer"] {
    max-width: 80rem;
    padding-top: 4rem;
}
.st-key-case-review-workspace #case-review {
    font-size: 2.2rem;
    line-height: 1.2;
}
.st-key-case-review-workspace h2,
.st-key-case-review-chat h2 {
    font-size: 1.55rem;
    line-height: 1.3;
}
</style>
"""


def _intent(message: str) -> Intent:
    if privacy.scan(message):
        return "private"
    text = " ".join(message.casefold().replace("’", "'").split()).rstrip("!.?")
    text = re.sub(r"^(?:(?:can|could|would) you |please )+", "", text)
    return _ALIASES.get(text.removesuffix(" please").rstrip(","), "other")


def _reply(
    intent: Intent,
    state: ReviewState,
    decisions: list[CriterionDecision],
    *,
    stale: bool,
) -> str:
    if intent == "private":
        return (
            "Please keep identifying details out of chat. I can work with the selected demo chart."
        )
    if intent == "other":
        return "I can review a demo chart, explain gaps, show evidence, or open the draft."
    if intent == "decision":
        if state.get("phase") == "pending review" and not stale:
            return "Use the staff review buttons to record your decision."
        return "There is no draft awaiting a staff decision."
    if not state:
        return "Choose a synthetic chart in the sidebar and ask me to review it first."
    if stale:
        return "The chart or policy has changed since this review. Start a new review to continue."
    if intent == "gaps":
        if not decisions:
            return "The review did not complete the documentation checks."
        gaps = sum(decision.status != CriterionStatus.MET for decision in decisions)
        if gaps == 0:
            return "The chart supports every criterion checked for this pathway."
        return (
            "Here’s what the chart is missing or where its evidence falls short. "
            "[Open the checklist](#documentation-checklist)."
        )
    if intent == "evidence":
        if decisions:
            return (
                "Here are the chart citations and policy for the selected checklist finding. "
                "[Open the evidence](#evidence-and-policy)."
            )
        return "The review stopped before chart evidence was evaluated."
    if intent == "draft":
        if state["phase"] in {"pending review", "approved"}:
            return "The draft is open in [Staff review](#staff-review)."
        return "A draft is unavailable for this review."
    return _PHASE_MESSAGES.get(state["phase"], "Check the saved review below.")


def _show_case_header(
    entry: DemoCase, state: ReviewState, *, stale: bool, selection_changed: bool
) -> None:
    pathway = entry.pathway
    document = pathway.document
    with st.container(border=True):
        case, outcome = st.columns((3, 2), gap="medium")
        with case:
            st.caption("Active case · Synthetic chart" if state else "Selected synthetic chart")
            st.header(entry.label)
            st.write(f"{document.service} · {document.payer} · {document.policy_id}")
            st.caption(pathway.rules.scope)
        with outcome:
            if stale:
                st.warning("The chart or policy changed. Start a new review to continue.")
            elif state:
                phase = state["phase"]
                st.markdown(_PHASE_BADGES.get(phase, ":gray-badge[Review in progress]"))
                st.write(_PHASE_MESSAGES.get(phase, "Review loaded."))
                if state.get("failure"):
                    st.caption(f"Reason: {state['failure']}.")
                if state.get("attempts", 0) > 1:
                    if state.get("simulate_retry"):
                        retry = "stopped" if phase == "blocked" else "succeeded"
                        st.caption(f"Simulated tool interruption · Retry {retry}.")
                    else:
                        st.caption(f"Evidence tool attempts: {state['attempts']}")
            else:
                st.markdown(":gray-badge[Ready to review]")
                st.write("Select **Review selected chart** or ask in chat to begin.")
            st.markdown("[Ask in chat](#case-chat)")
    if selection_changed:
        st.info("The review below is for the active case above. Start a review to switch charts.")


def _show_checklist(
    pathway: ReviewPathway,
    decisions: list[CriterionDecision],
    run_id: str,
    *,
    show_gap: bool,
) -> None:
    rules = {rule.id: rule for rule in pathway.rules.criteria}
    ordered = sorted(decisions, key=lambda decision: decision.status == CriterionStatus.MET)
    by_id = {decision.rule_id: decision for decision in ordered}
    labels = {
        criterion_id: f"{_FINDING_LABELS[decision.status]} · {rules[criterion_id].title}"
        for criterion_id, decision in by_id.items()
    }
    selection_key = f"review-finding:{run_id}"
    if show_gap:
        st.session_state[selection_key] = ordered[0].rule_id

    checklist, evidence = st.columns((4, 5), gap="medium")
    with checklist, st.container(border=True):
        st.header("Documentation checklist")
        gaps = sum(decision.status != CriterionStatus.MET for decision in ordered)
        st.caption(f"{len(ordered)} criteria checked · {gaps} flagged")
        selected_id = st.radio(
            "Select a finding", list(by_id), format_func=labels.__getitem__, key=selection_key
        )

    if selected_id is None:
        return
    decision = by_id[selected_id]
    rule = rules[selected_id]
    section = pathway.section_for(rule)
    with evidence, st.container(border=True):
        st.header("Evidence and policy")
        st.markdown(f"**{rule.title}**")
        if decision.status != CriterionStatus.MET:
            st.write(decision.rationale)
        st.markdown("**Chart evidence**")
        if decision.evidence:
            for citation in decision.evidence:
                st.caption(citation.note_id)
                st.text(citation.quote)
        else:
            st.write("No chart quote was found for this criterion.")
        st.markdown("**Policy clause**")
        st.caption(section.locator)
        st.write(section.text)
        st.markdown(f"[Open original policy]({pathway.document.source_url})")


def _show_staff_review(
    review: CaseReview, run_id: str, state: ReviewState, *, expanded: bool
) -> None:
    if state["phase"] not in {"pending review", "approved"}:
        return
    with st.container(border=True):
        st.header("Staff review")
        if state["phase"] == "pending review":
            with st.expander("Draft for review", expanded=expanded):
                st.code(review.draft(state), language="json")
            for column, (label, action) in zip(st.columns(3), _REVIEW_ACTIONS, strict=True):
                if column.button(
                    label, key=f"review:{run_id}:{state['draft_id']}:{action}", width="stretch"
                ):
                    review.decide(run_id, action, state["draft_id"])
                    st.rerun()
        else:
            with st.expander("Approved draft", expanded=expanded):
                draft = review.export(run_id)
                st.code(draft, language="json")
            st.download_button(
                "Download approved draft",
                draft,
                file_name=f"{state['case_id']}-draft.json",
                mime="application/json",
            )


def show_case_review() -> None:
    st.html(_WORKSPACE_STYLE)
    workspace = st.container(key="case-review-workspace")
    workspace.title("Case Review")
    try:
        settings = Settings()
        use_model = settings.llm_provider == "openrouter" and st.sidebar.checkbox(
            "Use OpenRouter for synthetic evidence",
            help="Send eligible sentences from the selected synthetic chart to OpenRouter.",
        )
        review = CaseReview(
            build_gateway(settings), Path("var/case-review.sqlite3"), use_model=use_model
        )
    except Exception:
        workspace.error("Case Review couldn't start. Check local configuration and policy files.")
        return

    run_id = st.query_params.get("review", "")
    state: ReviewState = {}
    if run_id:
        try:
            state = review.state(run_id)
        except Exception:
            state = {}
        if not state:
            workspace.info("This saved review is unavailable. Start a new review.")

    active_case = state.get("case_id", "")
    active_entry = review.cases.get(active_case)
    active_service = active_entry.pathway.document.service if active_entry else None
    services = sorted({entry.pathway.document.service for entry in review.cases.values()})
    service = st.sidebar.selectbox(
        "Service",
        services,
        index=services.index(active_service) if active_service in services else None,
        placeholder="Choose a service",
        key="review_service",
    )
    cases = [
        case_id
        for case_id, entry in review.cases.items()
        if entry.pathway.document.service == service
    ]
    case_id = st.sidebar.selectbox(
        "Synthetic chart",
        cases,
        index=cases.index(active_case) if active_case in cases else None,
        placeholder="Choose a demo chart",
        disabled=service is None,
        format_func=lambda selected: review.cases[selected].label,
        key=f"review_case:{service}",
    )
    simulate_retry = False
    if not review.use_model:
        st.sidebar.caption("Evidence matching runs locally.")
        with st.sidebar.expander("Demo controls"):
            simulate_retry = st.checkbox("Simulate one evidence-tool interruption")

    with st.container(key="case-review-chat"):
        st.header("Case chat")
        history = st.container()
        suggestions = st.container()
        typed = st.chat_input("Ask about this case review", max_chars=160)
    intent: Intent | None = st.session_state.pop("review_chat_intent", None)
    if typed:
        intent = _intent(typed)
    if st.sidebar.button("Review selected chart", type="primary", disabled=case_id is None):
        intent = "review"

    try:
        if intent == "review" and case_id:
            with workspace, st.spinner("Retrieving the policy and checking the chart…"):
                new_run = review.start(case_id, simulate_retry=simulate_retry)
                state = review.state(new_run)
            st.query_params["review"] = run_id = new_run
            intent = None

        if st.session_state.get("review_chat_run") != run_id:
            st.session_state.review_chat_run = run_id
            st.session_state.review_chat_turns = []

        decisions = review.decisions(state)
        stale = bool(state.get("findings") and not decisions)
        turns: list[tuple[Intent, str]] = st.session_state.review_chat_turns
        if intent:
            turns = [*turns[-9:], (intent, _reply(intent, state, decisions, stale=stale))]
            st.session_state.review_chat_turns = turns
        latest_intent = turns[-1][0] if turns else None

        with workspace:
            entry = review.cases.get(state["case_id"]) if state else review.cases.get(case_id or "")
            if entry:
                _show_case_header(
                    entry,
                    state,
                    stale=stale,
                    selection_changed=bool(state) and case_id != state["case_id"],
                )
                if decisions and not stale:
                    _show_checklist(entry.pathway, decisions, run_id, show_gap=intent == "gaps")
            else:
                st.info("Choose a service and synthetic chart to begin a review.")

            if state and not stale:
                _show_staff_review(review, run_id, state, expanded=latest_intent == "draft")

        if turns:
            with history, st.container(height=260, border=True):
                for turn, reply in turns:
                    with st.chat_message("user"):
                        st.write(_QUESTIONS[turn])
                    with st.chat_message("assistant"):
                        st.write(reply)
        if decisions and not stale:
            with suggestions:
                for column, follow_up in zip(st.columns(2), ("gaps", "evidence"), strict=True):
                    column.button(
                        _QUESTIONS[follow_up],
                        on_click=st.session_state.update,
                        kwargs={"review_chat_intent": follow_up},
                        width="stretch",
                    )
    except Exception:
        workspace.error("This review could not be loaded or continued. Start a new review.")
