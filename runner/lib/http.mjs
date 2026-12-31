import * as http  from "http";
import * as https from "https";

// ---------------------------------------------------------------------------
// HTTP helper — replaces native fetch (not available in Node < 18)
// Returns a Promise<{ statusCode, body: string }> for non-streaming requests,
// or calls onData(chunk) incrementally for streaming requests.
// ---------------------------------------------------------------------------

// Shared request setup: picks http/https from the URL and maps options to
// Node's request() arguments.
function openRequest(url, options, onResponse) {
  const parsed = new URL(url);
  const mod    = parsed.protocol === "https:" ? https : http;
  return mod.request({
    hostname: parsed.hostname,
    port:     parsed.port || (parsed.protocol === "https:" ? 443 : 80),
    path:     parsed.pathname + parsed.search,
    method:   options.method || "GET",
    headers:  options.headers || {},
  }, onResponse);
}

export function httpRequest(url, options, body) {
  return new Promise((resolve, reject) => {
    const req = openRequest(url, options, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end",  () => resolve({ statusCode: res.statusCode, body: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

// Streaming variant — calls onLine(line) for each newline-terminated chunk.
// Returns a Promise<void> that resolves when the stream ends.
export function httpStreamLines(url, options, body, onLine) {
  return new Promise((resolve, reject) => {
    const req = openRequest(url, options, (res) => {
      if (res.statusCode !== 200) {
        const chunks = [];
        res.on("data", c => chunks.push(c));
        res.on("end",  () => reject(new Error(`HTTP ${res.statusCode}: ${Buffer.concat(chunks).toString("utf8")}`)));
        return;
      }
      let buf = "";
      res.on("data", (chunk) => {
        buf += chunk.toString("utf8");
        const lines = buf.split("\n");
        buf = lines.pop() || "";
        for (const line of lines) onLine(line);
      });
      res.on("end", () => {
        if (buf.trim()) onLine(buf);
        resolve();
      });
    });
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}
