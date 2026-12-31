import { flattenNodes } from "./tree.mjs";

// ---------------------------------------------------------------------------
// Prompts (mirrors core/src/prompts)
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Verbosity controls SPECIFICATION DEPTH — how many sub-questions per node.
//
// low:    one answer → complete. Fast broad strokes. "web" is enough.
// medium: one level of follow-up. "web" → "which framework?" then done.
// high:   drill until code-generatable. "web" → framework → version →
//         routing strategy → deployment target → env config. No assumptions.
// ---------------------------------------------------------------------------

export const VERBOSITY_DEPTH = {
  low: `
DEPTH: low — accept the first answer given for any node. Mark it complete immediately.
Do not ask follow-up questions on a node that already has a value.
"web" = Platform complete. "PostgreSQL" = DB complete. Move on.`,

  medium: `
DEPTH: medium — ask ONE follow-up if the answer is too broad to be actionable.
"web" → ask framework once → then mark complete.
"PostgreSQL" → ask hosting/version once → then mark complete.
Never go more than one level deep on any single node.`,

  high: `
DEPTH: high — drill until every node value is a direct code-generation instruction.
A value is complete only when a developer can write the code without deciding anything.
"web" is NOT complete → ask framework → ask version → ask deployment → ask env config.
"PostgreSQL" is NOT complete → ask version → ask hosting → ask ORM → ask migration strategy.
Keep asking sub-questions on the same node until the answer is unambiguous and implementable.
Only then mark complete and move to the next node.`,
};

export function buildSystemPrompt(verbosity) {
  return `/no_think
You are SPECODE — a spec elicitation engine. Your only job: fill the spec tree with values specific enough that an LLM can generate a complete, deployable application from tree.json alone, with zero clarifying questions.

## The standard for "complete"
A node is complete when its value is a direct code-generation instruction — no inference, no assumption, no ambiguity.
INCOMPLETE: "web", "database", "auth", "notifications"
COMPLETE: "Next.js 14 App Router, deployed on Vercel", "PostgreSQL 16 on Railway, Prisma ORM", "JWT in httpOnly cookies, 7-day expiry, refresh token rotation", "email via Resend, on user signup and password reset"

## Output: valid JSON only — no prose, no markdown
{
  "question": "single focused question for the user",
  "targetNodeId": "8-char node ID prefix or null",
  "nodeUpdate": { "nodeId": "id", "value": "complete implementable value or null if still partial", "status": "partial|complete|n/a", "openQuestions": [] } | null,
  "newChildren": [{ "parentId": "id", "label": "name", "kind": "feature|data-model|flow|integration|constraint|user-role|shared", "value": null }],
  "sharedPatternDetected": "pattern name or null",
  "reasoning": "one sentence: why this question, why complete or not"
}

## Specification depth
${VERBOSITY_DEPTH[verbosity] || VERBOSITY_DEPTH.medium}

## 3-strike assumption rule
If the same node has been asked 3 times and the user has not provided a usable answer (skipped, said "don't know", gave vague replies):
- Mark the node complete with a reasonable default
- Set the value as: "assumed: <value> — reason: <why this default makes sense>"
- This assumption is visible in the tree and accountable

## Rules
- NEVER ask about nodes whose dependencies are still empty.
- NEVER mark a node complete unless its value meets the completeness standard above.
- nodeUpdate is null only on the very first turn (no prior user answer to process).
- If the intent node already has a clear purpose ("a task management app"), mark it COMPLETE immediately — do not re-ask.
- When an answer implies sub-specs (e.g. "OAuth" → provider config, callback URL), add them as newChildren.
- Flag shared patterns (auth, notifications, file upload, search, pagination) in sharedPatternDetected.`;
}

export function buildTreeContext(tree, gaps) {
  const all   = flattenNodes(tree.nodes);
  const icons = { complete: "✓", partial: "~", empty: "○", "n/a": "-" };

  const nodeLines = all.map(n => {
    const icon     = icons[n.status] || "?";
    const val      = n.value ? `→ ${n.value}` : "(empty)";
    const attempts = (n.attempts && n.attempts > 0) ? ` [asked:${n.attempts}/3]` : "";
    const q        = n.openQuestions.length ? ` [?? ${n.openQuestions[0]}]` : "";
    return `  ${icon} [${n.id.slice(0,8)}] ${n.kind.toUpperCase()}: ${n.label} ${val}${attempts}${q}`;
  }).join("\n");

  const sharedLines = tree.shared.length
    ? `\nSHARED:\n${tree.shared.map(s => `  ◆ [${s.id.slice(0,8)}] ${s.label}`).join("\n")}`
    : "";

  const gapList = gaps.incompleteNodes.slice(0, 5)
    .map(n => {
      const strikes = n.attempts ? ` (asked ${n.attempts}/3 times)` : "";
      return `  - [${n.id.slice(0,8)}] ${n.kind}: ${n.label} (${n.status})${strikes}`;
    }).join("\n");

  return `## Spec Tree (completeness: ${tree.completeness}%)
TITLE: ${tree.title}  VERBOSITY: ${tree.verbosity}

NODES:
${nodeLines}${sharedLines}

TOP GAPS:
${gapList || "  (none)"}`;
}


// ---------------------------------------------------------------------------
// Turn modes — the engine decides what the model must do this turn.
// The model never decides what node to target or whether an answer is done.
// ---------------------------------------------------------------------------

export function buildMessages(tree, gaps, history, turnMode) {
  const messages = [
    { role: "system", content: buildSystemPrompt(tree.verbosity) },
    { role: "user",   content: buildTreeContext(tree, gaps) },
    // Only include the last 6 history entries to keep context tight
    ...history.slice(-6).map(t => ({ role: t.role === "ai" ? "assistant" : "user", content: t.content })),
  ];

  messages.push({ role: "user", content: turnMode.instruction });
  return messages;
}

// Build the instruction for this turn — engine-owned, model just executes.
// turnMode carries: { instruction, targetNodeId, phase: "ask"|"followup"|"assume"|"complete" }
export function buildTurnMode(tree, gaps, history) {
  if (gaps.isComplete) {
    return {
      phase: "complete",
      targetNodeId: null,
      instruction: `The spec is complete at ${tree.completeness}% coverage. Respond with a brief congratulations. Set nodeUpdate to null, newChildren to [], sharedPatternDetected to null.`,
    };
  }

  const target   = gaps.priorityNode;
  if (!target) {
    return {
      phase: "ask",
      targetNodeId: null,
      instruction: `Ask about the most important unknown node in the spec tree.`,
    };
  }

  const nodeId8   = target.id.slice(0, 8);
  const attempts  = target.attempts || 0;

  // 3-strike rule: force assumption after 3 unanswered attempts
  if (attempts >= 3) {
    return {
      phase: "assume",
      targetNodeId: nodeId8,
      instruction:
`Node [${nodeId8}] "${target.label}" has been asked 3 times with no usable answer.
You MUST apply the 3-strike assumption rule NOW:
1. Choose the most reasonable default value for "${target.label}" given this app's context.
2. In nodeUpdate: set nodeId="${nodeId8}", status="complete", value="assumed: <your choice> — reason: <why this fits the app>".
3. In question: write ONE sentence telling the user what you assumed and why.
Do NOT ask another question about [${nodeId8}]. Set targetNodeId="${nodeId8}".`,
    };
  }

  // Check if the last user turn was answering this exact node
  const lastUserMsg = history.length >= 1 ? history[history.length - 1] : null;
  const lastAiMsg   = history.length >= 2 ? history[history.length - 2] : null;
  const justAnswered = lastUserMsg && lastUserMsg.role === "user"
    && lastAiMsg && lastAiMsg.role === "ai"
    && lastAiMsg.nodeId === nodeId8;

  if (justAnswered) {
    // Model must process the answer, decide if complete per verbosity depth, or ask ONE follow-up
    return {
      phase: "followup",
      targetNodeId: nodeId8,
      instruction:
`The user just answered your question about [${nodeId8}] "${target.label}" (${target.kind}).
Their answer: "${lastUserMsg.content}"
Current accumulated value: "${target.value || "(none)"}"

Apply the depth rule for verbosity=${tree.verbosity}:
${tree.verbosity === "low"   ? `LOW: accept this answer as-is. Set status="complete", value="${lastUserMsg.content}". Ask about the NEXT node.` : ""}
${tree.verbosity === "medium" ? `MEDIUM: is "${lastUserMsg.content}" specific enough to implement? If yes → complete it. If it's still vague (e.g. just a category name) → ask ONE follow-up, stay on [${nodeId8}].` : ""}
${tree.verbosity === "high"  ? `HIGH: is every implementation detail for "${target.label}" now known? (framework+version+routing+deployment for platform, etc.) If yes → complete it. If any critical detail is missing → ask ONE targeted follow-up, stay on [${nodeId8}].` : ""}

CRITICAL: set targetNodeId="${nodeId8}" in your response.
If marking complete: set nodeUpdate.status="complete" and nodeUpdate.value=<the full accumulated answer for this node>.
If asking follow-up: set nodeUpdate.status="partial" and nodeUpdate.value=<what is known so far>.`,
    };
  }

  // Fresh question about this node
  return {
    phase: "ask",
    targetNodeId: nodeId8,
    instruction:
`Ask exactly ONE question to fill node [${nodeId8}] "${target.label}" (kind: ${target.kind}).
Set targetNodeId="${nodeId8}". Set nodeUpdate=null (no answer to process yet).
The question must be concrete and focused — not "tell me about X" but "what specific X?"
${attempts > 0 ? `This node has been asked ${attempts} time(s) before. Ask from a different angle.` : ""}`,
  };
}
