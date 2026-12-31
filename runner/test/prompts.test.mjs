import { test } from "node:test";
import assert from "node:assert/strict";

import { initTree, analyzeGaps, patchNodes } from "../lib/tree.mjs";
import { buildMessages, buildTurnMode, buildSystemPrompt, VERBOSITY_DEPTH } from "../lib/prompts.mjs";

test("buildTurnMode asks about the priority node on a fresh tree", () => {
  const tree = initTree("x", "medium");
  const mode = buildTurnMode(tree, analyzeGaps(tree), []);
  assert.equal(mode.phase, "ask");
  assert.equal(mode.targetNodeId, tree.nodes[1].id.slice(0, 8));
});

test("buildTurnMode switches to followup right after the user answered that node", () => {
  const tree = initTree("x", "low");
  const id8 = tree.nodes[1].id.slice(0, 8);
  const history = [{ role: "ai", content: "q", nodeId: id8 }, { role: "user", content: "web" }];
  const mode = buildTurnMode(tree, analyzeGaps(tree), history);
  assert.equal(mode.phase, "followup");
  assert.match(mode.instruction, /LOW: accept this answer/);
});

test("buildTurnMode forces an assumption after three attempts", () => {
  let tree = initTree("x", "medium");
  tree = { ...tree, nodes: patchNodes(tree.nodes, tree.nodes[1].id, { attempts: 3 }) };
  const mode = buildTurnMode(tree, analyzeGaps(tree), []);
  assert.equal(mode.phase, "assume");
});

test("buildMessages sends system, tree context, the last 6 history turns and the instruction", () => {
  const tree = initTree("x", "medium");
  const history = Array.from({ length: 10 }, (_, i) => ({ role: i % 2 ? "user" : "ai", content: String(i) }));
  const msgs = buildMessages(tree, analyzeGaps(tree), history, { instruction: "do it" });
  assert.equal(msgs.length, 2 + 6 + 1);
  assert.equal(msgs[0].role, "system");
  assert.equal(msgs[2].role, "assistant");
  assert.equal(msgs[msgs.length - 1].content, "do it");
});

test("buildSystemPrompt falls back to medium depth for unknown verbosity", () => {
  assert.ok(buildSystemPrompt("nope").includes(VERBOSITY_DEPTH.medium));
});
