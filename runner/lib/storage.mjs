import * as fs   from "fs";
import * as path from "path";
import { SPECS_DIR } from "./config.mjs";

// ---------------------------------------------------------------------------
// Persistence — atomic writes, never corrupt state
// ---------------------------------------------------------------------------

export function sessionDir(id)  { return path.join(SPECS_DIR, id); }

export function writeAtomic(filePath, content) {
  const tmp = filePath + ".tmp";
  fs.writeFileSync(tmp, content, "utf8");
  fs.renameSync(tmp, filePath);   // atomic on POSIX
}

export function persistTree(sessionId, tree) {
  writeAtomic(path.join(sessionDir(sessionId), "tree.json"), JSON.stringify(tree, null, 2));
}

export function snapshotTree(sessionId, tree, version) {
  // Immutable — written once, never overwritten
  const p = path.join(sessionDir(sessionId), `tree.v${version}.json`);
  if (!fs.existsSync(p)) {
    fs.writeFileSync(p, JSON.stringify(tree, null, 2));
  }
}

export function appendConversation(sessionId, entry) {
  fs.appendFileSync(
    path.join(sessionDir(sessionId), "conversation.jsonl"),
    JSON.stringify(entry) + "\n"
  );
}

export function persistSession(sessionId, meta) {
  writeAtomic(path.join(sessionDir(sessionId), "session.json"), JSON.stringify(meta, null, 2));
}

export function loadExistingSession(sessionId) {
  const dir = sessionDir(sessionId);

  // Integrity check: all required files must exist
  for (const f of ["tree.json", "session.json", "conversation.jsonl"]) {
    if (!fs.existsSync(path.join(dir, f))) {
      throw new Error(`Session "${sessionId}" is missing ${f} — cannot resume`);
    }
  }

  const tree = JSON.parse(fs.readFileSync(path.join(dir, "tree.json"), "utf8"));
  const meta = JSON.parse(fs.readFileSync(path.join(dir, "session.json"), "utf8"));

  // Reconstruct full conversation history from JSONL
  // Preserve all fields — nodeId context is needed for the LLM to understand history
  const lines   = fs.readFileSync(path.join(dir, "conversation.jsonl"), "utf8")
    .split("\n").filter(Boolean);
  const history = lines.map(l => JSON.parse(l))
    .map(e => ({ role: e.role, content: e.content, nodeId: e.targetNodeId }));

  // Cross-validate turn count
  const userTurns = lines.filter(l => JSON.parse(l).role === "user").length;
  if (userTurns !== meta.turns) {
    console.warn(`Warning: session.json says ${meta.turns} turns but conversation.jsonl has ${userTurns} user turns. Using conversation.jsonl as authoritative.`);
    meta.turns = userTurns;
  }

  return { tree, meta, history };
}
