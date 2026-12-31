import * as path from "path";

// ---------------------------------------------------------------------------
// Config — environment-driven settings shared by every runner module
// ---------------------------------------------------------------------------

export const MODEL      = process.env.SPECODE_MODEL     || "gemma2:2b";
export const OLLAMA_URL = process.env.OLLAMA_BASE_URL   || "http://localhost:11434";
export const VERBOSITY  = process.env.SPECODE_VERBOSITY || "medium";
export const SPECS_DIR  = path.resolve("specs");
