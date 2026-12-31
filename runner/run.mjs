/**
 * SPECODE — Runner
 *
 * Self-contained script. No build step. Runs directly with Node 18+.
 *
 * State model — everything lives on disk, nothing is transient:
 *
 *   specs/<session-id>/
 *     tree.json            The live spec artifact. Rewritten after every turn.
 *     tree.v<n>.json       Immutable snapshot before each turn (full history).
 *     conversation.jsonl   Append-only log: every turn + the tree mutations it caused.
 *     session.json         Session metadata: intent, model, verbosity, turn count.
 *
 * The tree is the application spec. It exists independently of the conversation.
 * The conversation's only job is to produce mutations to the tree.
 * Kill the process at any point — the tree is intact and fully resumable.
 *
 * Usage:
 *   node runner/run.mjs "a todo app in TypeScript"
 *   node runner/run.mjs --resume <session-id>
 *
 * Environment:
 *   SPECODE_MODEL     ollama model name (default: qwen3.5:0.8b)
 *   OLLAMA_BASE_URL   ollama endpoint   (default: http://localhost:11434)
 *   SPECODE_VERBOSITY low | medium | high (default: medium)
 */


import * as readline from "readline";
import * as fs       from "fs";

import { MODEL, VERBOSITY } from "./lib/config.mjs";
import { randomUUID } from "./lib/ids.mjs";
import { checkOllamaHealth, ollamaStream } from "./lib/ollama.mjs";
import { parseLLMResponse } from "./lib/contract.mjs";
import {
  initTree, flattenNodes, analyzeGaps, nodeMatches, patchNodes, applyMutations,
} from "./lib/tree.mjs";
import { buildMessages, buildTurnMode } from "./lib/prompts.mjs";
import {
  sessionDir, persistTree, snapshotTree, appendConversation, persistSession, loadExistingSession,
} from "./lib/storage.mjs";
import { C, renderTree, divider, header } from "./lib/terminal.mjs";

// ---------------------------------------------------------------------------
// CLI arguments
// ---------------------------------------------------------------------------

const isResume = process.argv[2] === "--resume";
const arg      = process.argv[isResume ? 3 : 2];

const HELP = `
SPECODE — spec elicitation engine

Usage:
  node runner/run.mjs "your intent"
  node runner/run.mjs --resume <session-id>

Options:
  SPECODE_MODEL      Ollama model name  (default: gemma2:2b)
  OLLAMA_BASE_URL    Ollama endpoint    (default: http://localhost:11434)
  SPECODE_VERBOSITY  low|medium|high    (default: medium)
  SPECODE_PROVIDER   claude|openai|ollama (default: ollama)

Examples:
  node runner/run.mjs "a todo app in TypeScript"
  node runner/run.mjs --resume 225ad55d-1a48-4578-ba63-441e588e4feb
  SPECODE_VERBOSITY=low node runner/run.mjs "a REST API in Go"
`;

if (!arg || arg === "--help" || arg === "-h") {
  console.log(HELP);
  process.exit(arg ? 0 : 1);
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function run() {
  // Health check before doing anything else
  process.stdout.write(`${C.gray}Checking Ollama...${C.reset} `);
  try {
    await checkOllamaHealth();
    process.stdout.write(`${C.green}OK${C.reset}\n`);
  } catch (err) {
    process.stdout.write(`${C.red}FAIL${C.reset}\n${err.message}\n`);
    process.exit(1);
  }

  let tree, history, sessionId, turnIndex, meta;

  if (isResume) {
    sessionId = arg;
    try {
      ({ tree, meta, history } = loadExistingSession(sessionId));
      turnIndex = meta.turns;
    } catch (err) {
      console.error(`${C.red}Resume failed:${C.reset} ${err.message}`);
      process.exit(1);
    }
    header(tree, sessionId);
    console.log(`${C.cyan}Resuming session${C.reset} — ${turnIndex} turns completed, coverage ${tree.completeness}%`);
  } else {
    const rawIntent = arg;
    sessionId  = randomUUID();
    tree       = initTree(rawIntent, VERBOSITY);
    history    = [];
    turnIndex  = 0;

    fs.mkdirSync(sessionDir(sessionId), { recursive: true });
    meta = { sessionId, intent: rawIntent, model: MODEL, verbosity: VERBOSITY, turns: 0, completeness: 0, createdAt: new Date().toISOString() };
    persistSession(sessionId, meta);
    persistTree(sessionId, tree);

    header(tree, sessionId);
  }

  divider();
  console.log(`${C.gray}Intent:${C.reset} ${tree.title}`);
  console.log(`${C.gray}Spec dir:${C.reset} specs/${sessionId}/`);
  console.log(`${C.gray}Commands: /verbosity low|medium|high   /quit${C.reset}`);
  divider();
  console.log(renderTree(tree));
  divider();

  const rl  = readline.createInterface({ input: process.stdin, output: process.stdout });
  const ask = p => new Promise(res => rl.question(p, res));

  while (true) {
    const gaps     = analyzeGaps(tree);
    const turnMode = buildTurnMode(tree, gaps, history);

    if (turnMode.phase === "complete") {
      console.log(`\n${C.green}${C.bold}Spec complete!${C.reset} Coverage: ${tree.completeness}%`);
      console.log(`${C.gray}Full spec: specs/${sessionId}/tree.json${C.reset}`);
      break;
    }

    // Snapshot before this turn — immutable history
    snapshotTree(sessionId, tree, turnIndex);

    // Stream LLM response live to terminal
    process.stdout.write(`\n${C.cyan}${C.bold}AI${C.reset} ${C.dim}(generating...)`);
    let rawResponse = "";
    let firstToken  = true;

    try {
      rawResponse = await ollamaStream(
        buildMessages(tree, gaps, history, turnMode),
        (token) => {
          if (firstToken) {
            process.stdout.write(`\r${" ".repeat(25)}\r`);
            process.stdout.write(`${C.cyan}${C.bold}AI:${C.reset} ${C.dim}`);
            firstToken = false;
          }
          process.stdout.write(token);
        }
      );
      process.stdout.write(`${C.reset}\n`);
    } catch (err) {
      process.stdout.write(`\r${C.red}LLM error: ${err.message}${C.reset}\n`);
      break;
    }

    // Parse structured response — throws on invalid JSON (hard error)
    let parsed;
    try {
      parsed = parseLLMResponse(rawResponse);
    } catch (err) {
      console.error(`${C.red}Parse error:${C.reset} ${err.message}`);
      console.error(`${C.gray}Retrying turn...${C.reset}`);
      continue;   // retry the same turn rather than crashing the session
    }

    // Show the extracted question cleanly below the raw stream
    // If an assumption was applied (3-strike rule), surface it prominently
    const isAssumption = parsed.nodeUpdate && parsed.nodeUpdate.value &&
      String(parsed.nodeUpdate.value).startsWith("assumed:");
    if (isAssumption) {
      console.log(`\n${C.yellow}${C.bold}⚠ Assumption applied:${C.reset} ${parsed.nodeUpdate.value}`);
    }
    console.log(`\n${C.cyan}→${C.reset} ${parsed.question}`);
    if (parsed.reasoning) console.log(`  ${C.gray}${parsed.reasoning}${C.reset}`);

    // Log AI turn to conversation.jsonl
    const aiLogEntry = {
      turnIndex, role: "ai",
      content:      parsed.question,
      targetNodeId: parsed.targetNodeId,
      reasoning:    parsed.reasoning,
      mutations:    [],
      timestamp:    new Date().toISOString(),
    };

    // Show updated tree
    divider();
    console.log(renderTree(tree));
    divider();

    // Assumption phase: auto-commit — no user input needed, the node is declared complete
    if (turnMode.phase === "assume") {
      const { tree: mutated, mutations } = applyMutations(tree, parsed);
      tree = mutated;
      history.push({ role: "ai", content: parsed.question, nodeId: turnMode.targetNodeId });
      persistTree(sessionId, tree);
      aiLogEntry.mutations = mutations;
      appendConversation(sessionId, aiLogEntry);
      turnIndex++;
      persistSession(sessionId, { ...meta, turns: turnIndex, completeness: tree.completeness, verbosity: tree.verbosity, updatedAt: tree.updatedAt });
      divider();
      console.log(renderTree(tree));
      divider();
      continue; // no user input — advance to next node
    }

    // Get user input
    const userInput = await ask(`\n${C.white}You:${C.reset} `);
    const trimmed   = userInput.trim();
    if (!trimmed) continue;

    // Commands
    if (trimmed.startsWith("/")) {
      const [cmd, ...args] = trimmed.slice(1).split(" ");
      if (cmd === "quit" || cmd === "exit") break;
      if (cmd === "verbosity" && ["low","medium","high"].includes(args[0])) {
        tree.verbosity = args[0];
        persistTree(sessionId, tree);
        console.log(`${C.gray}verbosity → ${args[0]}${C.reset}`);
      } else {
        console.log(`${C.gray}unknown command: ${trimmed}${C.reset}`);
      }
      continue;
    }

    // Increment attempt counter on the engine-owned target node
    const engineTargetId = turnMode.targetNodeId;
    if (engineTargetId) {
      const all    = flattenNodes(tree.nodes);
      const target = all.find(n => nodeMatches(n, engineTargetId));
      if (target) {
        const attempts = (target.attempts || 0) + 1;
        tree = { ...tree, nodes: patchNodes(tree.nodes, target.id, { attempts }) };
      }
    }

    // Apply all LLM-proposed mutations
    const { tree: mutated, mutations } = applyMutations(tree, parsed);
    tree = mutated;

    // Update history (used as LLM context on next turn)
    history.push({ role: "ai",   content: parsed.question, nodeId: turnMode.targetNodeId });
    history.push({ role: "user", content: trimmed });

    // ── Persist everything atomically ────────────────────────────────────────
    // 1. Live tree
    persistTree(sessionId, tree);

    // 2. AI turn (with mutations) + user turn
    aiLogEntry.mutations = mutations;
    appendConversation(sessionId, aiLogEntry);
    appendConversation(sessionId, {
      turnIndex, role: "user",
      content:      trimmed,
      targetNodeId: engineTargetId,
      timestamp:    new Date().toISOString(),
    });

    // 3. Session metadata
    turnIndex++;
    persistSession(sessionId, {
      ...meta,
      turns:        turnIndex,
      completeness: tree.completeness,
      verbosity:    tree.verbosity,
      updatedAt:    tree.updatedAt,
    });

    // Show tree after mutations
    divider();
    console.log(renderTree(tree));
    divider();
  }

  rl.close();
  persistSession(sessionId, { ...meta, turns: turnIndex, completeness: tree.completeness, updatedAt: tree.updatedAt });
  console.log(`\n${C.cyan}Session saved → specs/${sessionId}/${C.reset}\n`);
}

run().catch(err => {
  if ((err.message && err.message.includes("readline was closed")) || err.code === "ERR_USE_AFTER_CLOSE") {
    // stdin closed (e.g. piped input finished) — not a crash
    process.exit(0);
  }
  console.error(`\n${C.red}Fatal:${C.reset} ${err.message}\n`);
  process.exit(1);
});
