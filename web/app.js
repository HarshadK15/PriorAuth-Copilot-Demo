import {charts, createReview, policyFor} from "./review.js";
import {advice, answer, intent, prompts} from "./chat.js";

const $ = id => document.getElementById(id);
const el = (tag, text, cls) => {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (cls) node.className = cls;
  return node;
};
const service = $("service"), picker = $("chart"), turns = $("turns");
let chart, graph, state, selected = 0, busy = false, draftOpen = false;

function button(label, action, primary = false) {
  const b = el("button",label,primary ? "primary" : "");
  b.type = "button";
  b.onclick = action;
  return b;
}

function message(text, user = false) {
  const row = el("div", "", user ? "turn user" : "turn");
  const bubble = el("p", text);
  if (!user) bubble.prepend(el("b","Copilot"));
  row.append(bubble);
  turns.append(row);
  while (turns.children.length > 16) turns.firstChild.remove();
  turns.scrollTop = turns.scrollHeight;
}

function suggest() {
  let choices = ["review","gaps","retry"];
  if (state?.phase === "needs documentation") choices = ["gaps","evidence","policy","complete"];
  else if (state?.phase === "pending review") choices = ["draft","evidence","policy","retry"];
  else if (state?.items) choices = ["status","evidence","review"];
  $("suggest").replaceChildren(...choices.map((id,i) =>
    button(prompts[id],()=>ask(id),i === 0)));
}

function reset() {
  chart = charts.find(c => c.id === picker.value);
  graph = state = undefined;
  draftOpen = false;
  selected = 0;
  const policy = policyFor(chart);
  $("source").href = policy.url;
  $("source").textContent = chart.policy + " ↗";
  $("revision").textContent = "Reviewed " + policy.revision;
  $("query").value = "";
  for (const id of ["turns","records","steps","items","staff"]) $(id).replaceChildren();
  $("notes").open = true;
  $("trace").hidden = $("staff").hidden = true;
  $("trace").open = false;
  for (const note of chart.notes) {
    const p = el("p",note.text);
    p.prepend(el("b",note.note_id));
    $("records").append(p);
  }
  $("heading").textContent = "Chart preview";
  phase("Ready to check","neutral");
  $("summary").replaceChildren(el("strong", policy.scope),
    document.createTextNode("I’ll check " + policy.total + " requirements against these notes."));
  message("Let’s review this " + chart.service.toLowerCase() + " chart together. I can check the notes against " +
    chart.policy + ", flag gaps and prepare a draft if the evidence is complete.\n\nTry “Review this chart” or ask “What’s missing?”");
  suggest();
}

function changeService() {
  const entries = charts.filter(c=>c.service === service.value);
  picker.replaceChildren(...entries.map(c=>new Option(c.label,c.id)));
  picker.value = entries[1].id;
  reset();
}

function phase(label,kind) {
  $("phase").textContent = label;
  $("phase").dataset.kind = kind;
}

function step(text) {
  $("trace").hidden = false;
  $("steps").append(el("li",text,text.startsWith("Simulated") ? "interrupted" : ""));
}

function showItems() {
  $("items").replaceChildren();
  for (const [i,item] of (state?.items || []).entries()) {
    const details = el("details"), summary = el("summary",item.title);
    const met = item.status === "met";
    summary.append(el("small",met ? "✓ Met" : item.status === "not_met" ?
      "− Not met" : "? Missing evidence",met ? "" : "gap"));
    details.append(summary);
    if (!met) details.append(el("p",item.detail,"notice"));
    details.append(el("span","Chart evidence","label"));
    if (!item.evidence.length) details.append(el("p","No matching sentence in this chart."));
    for (const ref of item.evidence) {
      const quote = el("blockquote","“" + ref.quote + "”");
      quote.append(el("small",ref.note_id));
      details.append(quote);
    }
    details.append(el("span","Policy summary","label"),el("p",item.policy),el("small",item.locator,"locator"));
    details.open = i === selected;
    details.ontoggle = () => {
      if (!details.open) return;
      selected = i;
      for (const other of $("items").children) if (details !== other) other.open = false;
    };
    $("items").append(details);
  }
}

function revealStaff() {
  const panel = $("staff");
  panel.replaceChildren();
  const pending = state.phase === "pending review";
  panel.hidden = !pending && state.phase !== "approved";
  if (panel.hidden) return;
  panel.append(el("h3",pending ? "Staff review required" : "Approved for local export"),
    el("p",pending ? "Inspect the evidence before recording a decision." : "Synthetic example only. Nothing was submitted."));
  if (!pending) {
    panel.append(button("Download approved JSON", download, true));
    return;
  }
  if (!draftOpen) {
    panel.append(button("Review draft",()=>ask("draft"),true));
    return;
  }
  const list = el("ol");
  for (const item of state.items) {
    const li = el("li");
    li.append(el("strong",item.title));
    for (const e of item.evidence) li.append(el("div","“" + e.quote + "” · " + e.note_id));
    list.append(li);
  }
  const actions = el("div","","actions");
  const token = state.draftId;
  for (const action of ["approve","revise","reject"]) {
    actions.append(button(prompts[action],()=>decide(action,token),action==="approve"));
  }
  panel.append(el("strong",chart.service + " · " + chart.policy), list, actions);
}

function render() {
  $("heading").textContent = "Documentation checklist";
  phase(state.phase[0].toUpperCase()+state.phase.slice(1),
    ["approved","pending review"].includes(state.phase) ? "ok" : "warn");
  const items = state.items || [];
  $("summary").replaceChildren(el("strong",items.length ?
    items.filter(i=>i.status==="met").length + " of " + items.length + " requirements met" :
    "Review stopped"),document.createTextNode(advice(state)));
  $("notes").open = false;
  revealStaff();
  showItems();
  suggest();
}

function lock(value) {
  busy = value;
  for (const control of document.querySelectorAll("button,select,input")) control.disabled = value;
}

function failed() {
  graph = undefined;
  state = {phase:"blocked"};
  render();
  message(advice(state));
}

async function ask(action) {
  if (busy) return;
  if (action === "complete") {
    picker.value = charts.find(c=>c.service === chart.service && c.label === "Complete chart").id;
    reset();
  }
  if (prompts[action]) message(prompts[action],true);
  if (["private","other","decision"].includes(action)) {
    message(answer(action,state));
    return;
  }
  lock(true);
  try {
    const run = !state?.items || ["review","retry","complete"].includes(action);
    if (run) {
      selected = 0;
      draftOpen = false;
      $("steps").replaceChildren();
      $("trace").open = true;
      graph = createReview(chart.id,{failures:action === "retry" ? 1 : 0, activity:step});
      phase("Checking…","neutral");
      state = await graph.run();
      step(state.phase === "pending review" ? "Pause for staff review" :
        state.items ? "Hold draft for documentation" : "Stop review");
    }
    if (action === "gaps") selected = 0;
    if (action === "draft" && state.phase === "pending review") draftOpen = true;
    render();
    const result = answer(action === "complete" ? "review" : action,state,state.items?.[selected]);
    message((action === "retry" && state.attempts === 2 && state.items ?
      "The evidence tool failed once in this simulation. I retried successfully.\n\n" : "") + result);
    if (action === "draft" && draftOpen) $("staff").scrollIntoView({block:"start"});
  } catch { failed(); }
  finally { lock(false); }
}

async function decide(action,draftId) {
  if (busy || !draftOpen || state?.draftId !== draftId) return;
  lock(true);
  try {
    state = await graph.decide(action,draftId);
    draftOpen = false;
    render();
    message(prompts[action],true);
    message(advice(state));
  } catch { failed(); }
  finally { lock(false); }
}

async function download() {
  if (busy || state?.phase !== "approved") return;
  lock(true);
  try {
    const payload = await graph.exportDraft();
    const link = el("a");
    link.href = URL.createObjectURL(new Blob([JSON.stringify(payload,null,2)],{type:"application/json"}));
    link.download = "synthetic-" + chart.id + ".json";
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),1000);
  } catch { failed(); }
  finally { lock(false); }
}

$("compose").onsubmit = event => {
  event.preventDefault();
  if (!$("query").value.trim()) return;
  const action = intent($("query").value);
  $("query").value = "";
  ask(action).then(()=>{if(action !== "draft") $("query").focus({preventScroll:true});});
};
$("reset").onclick = reset;
service.onchange = changeService;
picker.onchange = reset;
for (const name of [...new Set(charts.map(c=>c.service))].sort()) service.add(new Option(name,name));
service.value = charts.find(c=>c.id === "review-knee-missing-grade").service;
changeService();
$("app").hidden = false;
$("loading").hidden = true;
window.addEventListener("pageshow",event=>{if (event.persisted) location.reload();});
