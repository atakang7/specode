// ---------------------------------------------------------------------------
// LLM output contract — the JSON schema the model must follow, and the
// parser that turns a raw model response into a normalized object.
// ---------------------------------------------------------------------------

export const RESPONSE_SCHEMA = {
  type: "object",
  required: ["question", "targetNodeId", "nodeUpdate", "newChildren", "sharedPatternDetected", "reasoning"],
  properties: {
    question:              { type: "string" },
    targetNodeId:          { type: ["string", "null"] },
    nodeUpdate: {
      oneOf: [
        { type: "null" },
        {
          type: "object",
          required: ["nodeId", "value", "status", "openQuestions"],
          properties: {
            nodeId:        { type: "string" },
            value:         { type: ["string", "null"] },
            status:        { type: "string", enum: ["empty", "partial", "complete", "n/a"] },
            openQuestions: { type: "array", items: { type: "string" } },
          },
        },
      ],
    },
    newChildren: {
      type: "array",
      items: {
        type: "object",
        required: ["parentId", "label", "kind"],
        properties: {
          parentId: { type: "string" },
          label:    { type: "string" },
          kind:     { type: "string", enum: ["feature","data-model","flow","integration","constraint","user-role","shared"] },
          value:    { type: ["string", "null"] },
        },
      },
    },
    sharedPatternDetected: { type: ["string", "null"] },
    reasoning:             { type: "string" },
  },
};

export function parseLLMResponse(raw) {
  let p;
  try {
    p = JSON.parse(raw);
  } catch (err) {
    throw new Error(`LLM returned invalid JSON (structured output failed).\nRaw: ${raw.slice(0,300)}\n${err}`);
  }
  if (typeof p.question !== "string" || !p.question) {
    throw new Error(`LLM response missing "question" field. Got: ${JSON.stringify(p).slice(0,200)}`);
  }
  const nu = p.nodeUpdate;
  return {
    question:              p.question,
    targetNodeId:          p.targetNodeId != null ? p.targetNodeId : null,
    nodeUpdate:            nu ? {
      nodeId:        String(nu.nodeId != null ? nu.nodeId : ""),
      value:         nu.value != null ? String(nu.value) : null,
      status:        ["empty","partial","complete","n/a"].includes(nu.status) ? nu.status : "partial",
      openQuestions: Array.isArray(nu.openQuestions) ? nu.openQuestions.map(String) : [],
    } : null,
    newChildren:           Array.isArray(p.newChildren)
      ? p.newChildren.filter(c => c.parentId && c.label).map(c => ({
          parentId: String(c.parentId), label: String(c.label),
          kind: c.kind || "feature", value: c.value != null ? c.value : null,
        }))
      : [],
    sharedPatternDetected: p.sharedPatternDetected != null ? p.sharedPatternDetected : null,
    reasoning:             p.reasoning || "",
  };
}
