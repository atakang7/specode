import { test } from "node:test";
import assert from "node:assert/strict";

import {
  initTree, flattenNodes, scoreTree, analyzeGaps, nodeMatches, applyMutations,
} from "../lib/tree.mjs";

test("initTree builds the eight top-level nodes with the intent already complete", () => {
  const tree = initTree("a todo app", "medium");
  assert.deepEqual(
    tree.nodes.map(n => n.label),
    ["Intent", "Platform", "User Roles", "Tech Stack", "Features", "Data Models", "Integrations", "Constraints"],
  );
  assert.equal(tree.nodes[0].status, "complete");
  assert.equal(tree.nodes[0].value, "a todo app");
  assert.equal(tree.title, "a todo app");
  assert.equal(tree.verbosity, "medium");
  assert.equal(tree.completeness, 18);
});

test("analyzeGaps picks the highest-priority node whose dependencies are met", () => {
  const tree = initTree("x", "low");
  const gaps = analyzeGaps(tree);
  assert.equal(gaps.priorityNode.label, "Platform");
  // Features depends on Platform (still empty), so it is not eligible yet
  assert.ok(!gaps.incompleteNodes.some(n => n.label === "Features"));
  assert.equal(gaps.isComplete, false);
});

test("nodeMatches accepts the full id or a prefix", () => {
  const node = { id: "abcdef12-3456" };
  assert.ok(nodeMatches(node, "abcdef12-3456"));
  assert.ok(nodeMatches(node, "abcdef12"));
  assert.ok(!nodeMatches(node, "zzzz"));
});

test("applyMutations updates a node, adds children, hoists shared patterns and rescores", () => {
  const tree = initTree("x", "medium");
  const platform = tree.nodes[1];
  const features = tree.nodes[4];
  const { tree: next, mutations } = applyMutations(tree, {
    nodeUpdate: { nodeId: platform.id.slice(0, 8), value: "web", status: "complete", openQuestions: [] },
    newChildren: [
      { parentId: features.id.slice(0, 8), label: "Login", kind: "feature", value: null },
      { parentId: features.id.slice(0, 8), label: "login", kind: "feature", value: null }, // duplicate label
    ],
    sharedPatternDetected: "auth",
  });

  assert.deepEqual(mutations.map(m => m.type), ["node:update", "node:add", "shared:hoist"]);
  assert.equal(next.nodes[1].status, "complete");
  assert.equal(next.nodes[1].value, "web");
  assert.deepEqual(next.nodes[4].children.map(c => c.label), ["Login"]);
  assert.deepEqual(next.shared.map(s => s.label), ["auth"]);
  assert.equal(next.completeness, scoreTree(next));
  assert.equal(flattenNodes(next.nodes).length, 9);
});

test("applyMutations never adds children under a complete node", () => {
  const tree = initTree("x", "medium");
  const intent = tree.nodes[0];
  const { mutations } = applyMutations(tree, {
    nodeUpdate: null,
    newChildren: [{ parentId: intent.id, label: "More", kind: "feature", value: null }],
    sharedPatternDetected: null,
  });
  assert.deepEqual(mutations, []);
});
