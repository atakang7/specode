import { MODEL, OLLAMA_URL } from "./config.mjs";
import { httpRequest, httpStreamLines } from "./http.mjs";
import { RESPONSE_SCHEMA } from "./contract.mjs";

// ---------------------------------------------------------------------------
// Ollama: health check + structured streaming
//
// Two modes depending on what the model supports:
//   - stream:true  + format:schema  → tokens stream live, JSON enforced
//   - stream:false + format:schema  → wait for full response, JSON enforced
//
// We try streaming first. If the model doesn't support it with schema, Ollama
// returns a non-streamed response anyway and we handle both.
// ---------------------------------------------------------------------------

export async function checkOllamaHealth() {
  try {
    const res = await httpRequest(`${OLLAMA_URL}/api/show`, {
      method:  "POST",
      headers: { "Content-Type": "application/json" },
    }, JSON.stringify({ name: MODEL }));
    if (res.statusCode !== 200) {
      throw new Error(`Model "${MODEL}" not found. Run: ollama pull ${MODEL}`);
    }
  } catch (err) {
    if (err.code === "ECONNREFUSED") {
      throw new Error(`Ollama is not running at ${OLLAMA_URL}. Start it with: ollama serve`);
    }
    throw err;
  }
}

export async function ollamaStream(messages, onToken) {
  let full = "";

  await httpStreamLines(
    `${OLLAMA_URL}/api/chat`,
    { method: "POST", headers: { "Content-Type": "application/json" } },
    JSON.stringify({
      model:    MODEL,
      messages,
      stream:   true,
      format:   RESPONSE_SCHEMA,
      options:  { temperature: 0.1, num_ctx: 4096 },
    }),
    (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      try {
        const event = JSON.parse(trimmed);
        const token = (event.message && event.message.content) || "";
        if (token) {
          full += token;
          onToken(token);
        }
      } catch {
        // Incomplete JSON line — ignore
      }
    }
  );

  return full;
}
