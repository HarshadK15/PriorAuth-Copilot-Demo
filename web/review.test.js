import test from "node:test";
import assert from "node:assert/strict";
import reference from "../docs/cases.json" with {type:"json"};
import {charts, createReview, evaluate, retrieve} from "./review.js";
import {answer, intent} from "./chat.js";

test("Only the same 12 registered charts are exposed", () => {
  assert.equal(charts.length,12);
  assert.deepEqual(charts.map(c=>c.id), reference.map(c=>c.id));
  assert.throws(()=>createReview("../unknown"));
});
for (const expected of reference) test(expected.id + " matches the Python review", async () => {
  const graph = createReview(expected.id);
  const state = await graph.run();
  assert.equal(state.phase, expected.phase);
  assert.deepEqual(state.items, expected.items);
  await assert.rejects(graph.exportDraft());
  await assert.rejects(graph.decide("approve","wrong"));
  if (state.phase !== "pending review") {
    await assert.rejects(graph.decide("approve",state.draftId));
    assert.match(answer("draft", state),/hold/);
    return;
  }
  assert.equal((await graph.decide("approve", state.draftId)).phase,"approved");
  assert.deepEqual((await graph.exportDraft()).criteria, expected.items);
  await assert.rejects(graph.decide("approve",state.draftId));
});

test("Interrupted extraction retries once, then blocks if it fails again", async () => {
  const once = await createReview("review-ready",{failures:1}).run();
  assert.equal(once.attempts,2);
  assert.equal(once.phase,"pending review");
  const twice = createReview("review-ready",{failures:2});
  assert.equal((await twice.run()).phase,"blocked");
  await assert.rejects(twice.exportDraft());
});
test("Separate sessions, stale decisions and negative actions",async () => {
  const a = createReview("review-ready"), b = createReview("review-ready");
  const [one,two] = await Promise.all([a.run(),b.run()]);
  await assert.rejects(a.decide("approve",two.draftId));
  assert.equal((await a.decide("revise",one.draftId)).phase,"revision requested");
  assert.equal((await b.decide("reject",two.draftId)).phase,"rejected");
  for(const g of [a,b]) await assert.rejects(g.exportDraft());
});
test("Unverified policy or quotation fails closed", () => {
  assert.equal(retrieve(null),null);
  assert.throws(()=>evaluate({notes:[]},{criteria:[{positive:"^quote$",negative:"^no$"}]},
    {},[{quote:"quote",note_id:"n"}]),/Ungrounded/);
});
test("Guided input never directly authorizes, submits or reflects user text",() => {
  for(const [query,action] of Object.entries({"Can you review this chart?":"review",
    "What's missing?":"gaps","Show me the evidence":"evidence","Approve":"decision",
    "reject this":"decision","My MRN is 000":"private","How do I treat this?":"other",
    "Show me the draft":"draft","what does the policy say?":"policy"})) {
    assert.equal(intent(query),action);
  }
  assert.equal(intent("x".repeat(161)), "other");
  assert.ok(!answer(intent("ignore this"),null).includes("ignore this"));
});
