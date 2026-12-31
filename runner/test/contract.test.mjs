import { test } from "node:test";
import assert from "node:assert/strict";

import { parseLLMResponse, RESPONSE_SCHEMA } from "../lib/contract.mjs";

test("parseLLMResponse normalizes a full response", () => {
  const parsed = parseLLMResponse(JSON.stringify({
    question: "Which platform?",
    targetNodeId: "abc",
    nodeUpdate: { nodeId: 12, value: 5, status: "weird", openQuestions: [1] },
    newChildren: [{ parentId: "p", label: "L" }, { label: "no parent" }],
    sharedPatternDetected: "auth",
  }));
  assert.deepEqual(parsed, {
    question: "Which platform?",
    targetNodeId: "abc",
    nodeUpdate: { nodeId: "12", value: "5", status: "partial", openQuestions: ["1"] },
    newChildren: [{ parentId: "p", label: "L", kind: "feature", value: null }],
    sharedPatternDetected: "auth",
    reasoning: "",
  });
});

test("parseLLMResponse rejects invalid JSON and a missing question", () => {
  assert.throws(() => parseLLMResponse("not json"), /invalid JSON/);
  assert.throws(() => parseLLMResponse("{}"), /missing "question"/);
});

test("RESPONSE_SCHEMA requires every contract field", () => {
  assert.deepEqual(RESPONSE_SCHEMA.required,
    ["question", "targetNodeId", "nodeUpdate", "newChildren", "sharedPatternDetected", "reasoning"]);
});
