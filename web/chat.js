// Return only known actions. Never echo, log or store arbitrary input.
export function intent(raw) {
  if (typeof raw !== "string" || raw.length > 160) return "other";
  const s = raw.toLowerCase().trim().replace(/[’']/g, "").replace(/[.!?]+$/, "")
    .replace(/\s+/g, " ").replace(/^(?:please |can you |could you )/, "")
    .replace(/,? please$/, "");
  if (/@|\d{3}|(?:\b(?:mrn|dob|ssn|patient name)\b)/.test(s)) return "private";
  if (/\b(approve|reject|submit|send|authorize|export|request changes)\b/.test(s)) return "decision";
  if (/^(?:review|check|run|start|analyze)(?: (?:this|the|a|my|selected|new))*\s*(?:chart|case|review)?(?: and prepare (?:a |the )?draft)?$/.test(s)) return "review";
  if (/^(?:whats missing|what is missing|what is missing here|what documentation is missing|what documentation do (?:i|we) need|why did it fail|why was it flagged|what is the gap|what are the gaps|gaps|show (?:me )?(?:the )?gaps|what else do (?:i|we) need|why did (?:it|you) stop|what do i need|whats left)(?: (?:from|in) (?:this|the) chart)?$/.test(s)) return "gaps";
  if (/^(?:what did you check|what evidence did you use|where is the evidence|what did you find|show me why|why|(?:show |show me |open )?(?:the )?(?:evidence|chart evidence|source|citations?|proof))$/.test(s)) return "evidence";
  if (/^(?:what (?:does the policy (?:say|require)|are the policy requirements|is the policy)|(?:show |show me |open )?(?:the )?(?:policy|policy requirements|requirements))$/.test(s)) return "policy";
  if (/^(?:is the draft ready|can i see the draft|(?:show |show me |open |prepare |create |review |generate )?(?:a |the )?(?:draft|packet|authorization packet))$/.test(s)) return "draft";
  if (/^(?:status|review status|whats the status|where are we(?: in the review)?|what happens next|whats next|what should i do next)$/.test(s)) return "status";
  if (/^(?:try|switch to|review|open|show)(?: the| a)? complete (?:chart|case)$/.test(s)) return "complete";
  if (/^(?:simulate (?:a )?(?:failure|interruption)|test retry|try a retry)$/.test(s)) return "retry";
  return "other";
}

export const prompts = {
  review:"Review this chart", gaps:"What’s missing?", evidence:"Show evidence",
  policy:"What does the policy say?", draft:"Show the draft", status:"What’s next?",
  complete:"Try a complete chart", retry:"Simulate a failure",
  decision:"Staff decision", approve:"Approve for export", reject:"Reject draft",
  revise:"Request changes"
};

export function advice(state) {
  switch (state?.phase) {
    case "needs documentation": return "The draft is on hold. Check the flagged items or try the complete chart.";
    case "pending review": return "I’ve paused for staff review. Inspect the draft and use the decision buttons.";
    case "approved": return "You approved this draft for local download. Nothing was submitted.";
    case "rejected": return "You rejected the draft. Export is locked.";
    case "revision requested": return "You requested changes. Export is locked until a new review is approved.";
    case "blocked": return "I couldn’t verify the sources. Start a new review to try again.";
    default: return "Select a synthetic chart and ask me to review it.";
  }
}

export function answer(action, state, selected) {
  if (action === "private") return "Use only the built-in examples. Please leave identifying details out of chat.";
  if (action === "other") return "I can check this chart, explain documentation gaps and show evidence. Try a suggested question. I can’t give medical advice or determine coverage.";
  if (action === "decision") return "Chat cannot approve or send a draft. " + advice(state);
  if (!state?.items || action === "status") return advice(state);
  const gaps = state.items.filter(i => i.status !== "met");
  const score = (state.items.length - gaps.length) + " of " + state.items.length + " checks met. ";
  if (action === "gaps") {
    if (!gaps.length) return "Every selected criterion has supporting evidence. " + advice(state);
    return gaps.map(i => {
      const evidence = i.evidence.map(e => "“" + e.quote + "” · " + e.note_id).join("\n");
      return i.title + "\n" + (evidence || "No matching sentence was found.") + "\n" + i.detail;
    }).join("\n\n");
  }
  if (action === "review" || action === "retry") {
    if (!gaps.length) return score + advice(state);
    return score + "I’ve held the draft.\n\n" + gaps.map(i =>
      (i.status === "not_met" ? "Not met · " : "Missing evidence · ") + i.title
    ).join("\n");
  }
  if (action === "draft") return state.phase === "pending review" ? "The draft is open for your review. Nothing has been sent." : advice(state);
  if (action === "policy") return selected.policy + "\n\n" + selected.locator;
  if (action === "evidence") return selected.title + "\n\n" + (selected.evidence.length ?
    selected.evidence.map(e => "“" + e.quote + "” · " + e.note_id).join("\n") :
    "No matching sentence was found in this chart. " + selected.detail);
  return advice(state);
}
