import { Annotation, END, MemorySaver, START, StateGraph } from "@langchain/langgraph/web";
import inputs from "./inputs.json" with { type: "json" };

export const charts = inputs.charts;
const State = Annotation.Root({
  phase: Annotation(), attempts: Annotation(), sections: Annotation(), refs: Annotation(),
  items: Annotation(), draftId: Annotation(), choice: Annotation(), approvedId: Annotation(),
});

// Sparse vectors are normalized by the Python gateway. Match real terms before ranking.
export function retrieve(policy) {
  if (!policy || policy.id !== policy.rules.policy_id ||
      policy.revision !== policy.rules.review_marker) return null;
  const selected = {};
  for (const query of policy.queries) {
    const hits = policy.sections.filter(s => s.terms.some(t => query.terms.includes(t)))
      .map(s => ({
        section: s,
        score: Object.entries(query.vector).reduce((n, [k, v]) => n + v * (s.vector[k] || 0), 0)
      }))
      .filter(hit => hit.score >= 0.18)
      .sort((a,b) => b.score - a.score).slice(0,3);
    const hit = hits.find(h => h.section.id === query.section);
    if (!hit) return null;
    selected[query.section] = {locator: hit.section.locator, text: hit.section.text};
  }
  return policy.rules.criteria.every(r => selected[r.source_section || policy.rules.source_section])
    ? selected : null;
}

function extractSentences(chart) {
  return chart.notes.flatMap(note => note.text.trim().split(/(?<=[.!?])\s+/)
    .filter(Boolean).map(quote => ({note_id: note.note_id, quote})));
}

// Match only built-in rules against registered notes. User text never enters the graph.
export function evaluate(chart, rules, sections, refs) {
  const pattern = source => new RegExp(source.replaceAll("(?P<", "(?<"), "i");
  const distributions = new Map();
  const items = rules.criteria.map(rule => {
    const positive = [], negative = [], roots = new Set();
    const yes = pattern(rule.positive), no = pattern(rule.negative);
    for (const ref of refs) {
      const match = yes.exec(ref.quote);
      const root = match?.groups?.distribution?.trim().toLowerCase();
      if (no.test(ref.quote) || (match && rule.minimum != null &&
          Number(match.groups.value) < rule.minimum)) negative.push(ref);
      else if (match && (!rule.match_distribution_from ||
          (root && root === distributions.get(rule.match_distribution_from)))) {
        positive.push(ref);
        if (root) roots.add(root);
      }
    }
    let status = "insufficient_evidence";
    if (positive.length && !negative.length) {
      status = "met";
      if (roots.size === 1) distributions.set(rule.id, [...roots][0]);
    } else if (negative.length && !positive.length) status = "not_met";
    const evidence = [...positive, ...negative];
    if (evidence.some(ref => !ref.quote || !chart.notes.some(n =>
        n.note_id === ref.note_id && n.text.includes(ref.quote)))) throw Error("Ungrounded quote");
    const section = sections[rule.source_section || rules.source_section];
    return {
      title: rule.title, status, detail: status === "met" ? "Documentation criterion met." : rule.gap,
      evidence, locator: section.locator, policy: section.text,
    };
  });
  return items.sort((a,b) => Number(a.status === "met") - Number(b.status === "met"));
}

const outcomes = {approve: "approved", revise: "revision requested", reject: "rejected"};

export function createReview(id, {failures = 0, activity = () => {}} = {}) {
  const chart = charts.find(c => c.id === id && c.synthetic === true);
  if (!chart) throw Error("Unknown chart");
  const policy = inputs.policies[chart.policy];
  const source = JSON.stringify([chart, policy]);
  const current = () => JSON.stringify([chart, policy]) === source;
  const config = {configurable: {thread_id: crypto.randomUUID()}};
  const graph = new StateGraph(State)
    .addNode("prepare", () => {
      activity("Look up " + chart.policy);
      const sections = retrieve(policy);
      if (!sections || policy.service !== chart.service || policy.id !== chart.policy)
        return {phase:"blocked"};
      return {phase:"extracting", sections};
    })
    .addNode("extract", state => {
      const attempts = state.attempts + 1;
      if (!current()) return {phase:"blocked"};
      if (attempts <= failures) {
        activity("Simulated evidence tool interruption");
        return {phase: attempts === 1 ? "retry" : "blocked", attempts};
      }
      activity(attempts > 1 ? "Retry evidence extraction" : "Read chart evidence");
      return {phase:"checking", refs:extractSentences(chart), attempts};
    })
    .addNode("evaluate", state => {
      activity("Check " + policy.rules.criteria.length + " requirements");
      if (!current()) return {phase:"blocked"};
      const items = evaluate(chart, policy.rules, state.sections, state.refs);
      if (!items.length) return {phase:"blocked"};
      if (items.some(i => i.status !== "met")) return {phase:"needs documentation", items};
      return {phase:"pending review", items, draftId:crypto.randomUUID()};
    })
    .addNode("review", state => {
      if (!current() || !state.choice || state.choice.id !== state.draftId ||
          !Object.hasOwn(outcomes, state.choice.action)) return {phase:"blocked"};
      activity("Record staff decision");
      return {phase:outcomes[state.choice.action],
        approvedId:state.choice.action === "approve" ? state.draftId : null};
    })
    .addEdge(START,"prepare")
    .addConditionalEdges("prepare", s => s.phase === "extracting" ? "extract" : END)
    .addConditionalEdges("extract", s => s.phase === "retry" ? "extract" :
      s.phase === "checking" ? "evaluate" : END)
    .addConditionalEdges("evaluate", s => s.phase === "pending review" ? "review" : END)
    .addEdge("review", END)
    .compile({checkpointer:new MemorySaver(), interruptBefore:["review"]});

  let started = false, deciding = false;
  return {
    async run() {
      if (started) throw Error("Review already started");
      started = true;
      await graph.invoke({attempts:0, phase:"starting"}, config);
      const checkpoint = await graph.getState(config);
      if (checkpoint.values.phase === "pending review" && !checkpoint.next.includes("review"))
        throw Error("Missing staff checkpoint");
      return structuredClone(checkpoint.values);
    },
    async decide(action, draftId) {
      if (deciding || !Object.hasOwn(outcomes, action)) throw Error("Invalid decision");
      deciding = true;
      try {
        const {values, next} = await graph.getState(config);
        if (!current() || !draftId || !next.includes("review") ||
            values.phase !== "pending review" || values.draftId !== draftId)
          throw Error("No matching draft");
        await graph.updateState(config, {choice:{id:draftId, action}}, "evaluate");
        await graph.invoke(null, config);
        return structuredClone((await graph.getState(config)).values);
      } finally { deciding = false; }
    },
    async exportDraft() {
      const {values} = await graph.getState(config);
      if (!current() || values.phase !== "approved" || !values.draftId ||
          values.approvedId !== values.draftId) throw Error("Staff approval required");
      return {synthetic:true, case_id:id, draft_id:values.draftId, policy:policy.id,
        revision:policy.revision, policy_url:policy.url, criteria:values.items};
    },
  };
}

export function policyFor(chart) {
  const {url, revision, rules} = inputs.policies[chart.policy];
  if (new URL(url).origin !== "https://www.aetna.com") throw Error("Unexpected policy host");
  return {url, revision, scope:rules.scope, total:rules.criteria.length};
}
