"use strict";

const byId = (id) => document.getElementById(id);
const text = (id, value) => { byId(id).textContent = value; };
const statuses = {
  met: ["Met", "✓"],
  insufficient_evidence: ["Missing evidence", "?"],
  not_met: ["Not met", "−"]
};

function node(tag, content, className = "") {
  const el = document.createElement(tag);
  el.className = className;
  el.textContent = content;
  return el;
}

function inspect(item, selected) {
  for (const button of byId("items").children) {
    button.setAttribute("aria-pressed", String(button === selected));
  }
  text("criterion", item.title);
  text("status", statuses[item.status][0]);
  byId("status").className = item.status;
  byId("quotes").replaceChildren();
  for (const ref of item.evidence) {
    const quote = node("blockquote", "“" + ref.quote + "”");
    quote.append(node("small", "Source · " + ref.note_id));
    byId("quotes").append(quote);
  }
  if (!item.evidence.length) {
    text("quotes", "No matching sentence was found in this chart.");
  }
  byId("gap").hidden = item.status === "met";
  text("gap", item.detail);
  text("policy", item.policy);
  text("locator", item.locator);
}

function render(chart) {
  const total = chart.items.length;
  const met = chart.items.filter((i) => i.status === "met").length;
  const ready = chart.phase === "pending review";
  text("count", met + " of " + total + " met");
  text("marker", ready ? "✓" : "!");
  byId("marker").parentElement.classList.toggle("ready", ready);
  text("result", ready ? "Pending staff review" : "Needs documentation");
  text("next", ready
    ? "The draft is paused. A staff member must approve it before export in the local app."
    : "Check the flagged requirements before preparing a draft.");
  const url = new URL(chart.source);
  if (url.origin !== "https://www.aetna.com") throw new Error("Invalid source");
  byId("source").href = url.href;
  text("source", chart.policy + " ↗");
  text("revision", chart.revision);
  text("scope", "Review scope · " + chart.scope);
  const list = byId("items");
  list.replaceChildren();
  for (const item of chart.items) {
    const [label, icon] = statuses[item.status];
    const button = node("button", "", item.status);
    button.setAttribute("aria-controls", "panel");
    const indicator = node("span", icon, "marker");
    indicator.setAttribute("aria-hidden", "true");
    const title = node("span", item.title);
    title.append(node("small", label));
    const arrow = node("span", "›", "arrow");
    arrow.setAttribute("aria-hidden", "true");
    button.append(indicator, title, arrow);
    button.addEventListener("click", () => {
      inspect(item, button);
      if (matchMedia("(max-width: 760px)").matches) {
        byId("panel").scrollIntoView({block: "nearest"});
      }
    });
    list.append(button);
  }
  inspect(chart.items[0], list.firstElementChild);
}

async function start() {
  const response = await fetch("cases.json", {credentials: "omit"});
  if (!response.ok) throw new Error("Missing snapshot");
  const cases = await response.json();
  const service = byId("service");
  const chart = byId("chart");
  const initial = cases.find((c) => c.id === "review-knee-missing-grade");
  for (const name of [...new Set(cases.map((c) => c.service))].sort()) {
    service.add(new Option(name, name));
  }
  function updateChart() {
    render(cases.find((c) => c.id === chart.value));
  }
  function updateService() {
    const options = cases.filter((c) => c.service === service.value);
    chart.replaceChildren(...options.map((c) => new Option(c.label, c.id)));
    chart.value = options.find((c) => c.items[0].status === "insufficient_evidence").id;
    updateChart();
  }
  service.value = initial.service;
  service.addEventListener("change", updateService);
  chart.addEventListener("change", updateChart);
  updateService();
  byId("app").hidden = false;
  byId("loading").hidden = true;
}

start().catch(() => text("loading", "The saved reviews could not load. Refresh the page or use the local app."));
