import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

// SPECS_DIR resolves against the working directory at import time.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "specode-test-"));
process.chdir(tmp);
const storage = await import("../lib/storage.mjs");
const { initTree } = await import("../lib/tree.mjs");

test("a persisted session can be loaded back, with turn count taken from the log", () => {
  const id = "s1";
  fs.mkdirSync(storage.sessionDir(id), { recursive: true });
  const tree = initTree("x", "low");
  storage.persistTree(id, tree);
  storage.persistSession(id, { sessionId: id, turns: 5 });
  storage.appendConversation(id, { role: "ai", content: "q", targetNodeId: "n1" });
  storage.appendConversation(id, { role: "user", content: "a", targetNodeId: "n1" });
  storage.snapshotTree(id, tree, 0);

  assert.equal(storage.sessionDir(id), path.join(tmp, "specs", id));
  assert.ok(fs.existsSync(path.join(tmp, "specs", id, "tree.v0.json")));

  const warn = console.warn;
  console.warn = () => {};
  const loaded = storage.loadExistingSession(id);
  console.warn = warn;

  assert.deepEqual(loaded.tree, tree);
  assert.equal(loaded.meta.turns, 1);
  assert.deepEqual(loaded.history, [
    { role: "ai", content: "q", nodeId: "n1" },
    { role: "user", content: "a", nodeId: "n1" },
  ]);
});

test("loading a session with missing files fails", () => {
  assert.throws(() => storage.loadExistingSession("missing"), /missing tree\.json/);
});
