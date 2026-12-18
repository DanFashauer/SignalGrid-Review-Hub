// posture-bridge — localhost HTTP bridge from the macOS posture connector to signalgrid-mcp (#169).
//
//   MACOS_POSTURE_ACCESS_TOKEN=<operator-supplied> node native/macos/posture-bridge/bridge.mjs
//
// The connector (lib/integrations/src/integrations/macos-posture, unchanged) calls
// `GET <MACOS_POSTURE_BASE_URL>/<deviceId>` with `Authorization: Bearer <token>` and expects one
// signalgrid-mcp posture report as a JSON object. signalgrid-mcp speaks MCP over stdio. This bridges
// the two and nothing else:
//   - binds 127.0.0.1 only;
//   - the bearer is compared in constant time against the token from this process's environment;
//     a missing or wrong token is a 401 and the token never appears in any log line;
//   - each request spawns the MCP server, calls `signalgrid_posture_report`, returns its JSON;
//   - fail closed: a child that errors, exits non-zero or exceeds the timeout is a 502, never a
//     guessed report.
// The bridge never creates a token: with none in the environment it refuses to start.
//
// Env: MACOS_POSTURE_ACCESS_TOKEN (required), POSTURE_BRIDGE_PORT (default 8787),
//      SIGNALGRID_MCP_PYTHON (default python3; run as `<python> -m signalgrid_mcp.server`),
//      SIGNALGRID_MCP_DIR (working directory for the child, optional).
import { spawn } from "node:child_process";
import { createHash, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";

export const BIND_HOST = "127.0.0.1";
// The connector reads these sections (system_extensions is optional enrichment it uses when present).
const SECTIONS = ["identity", "os", "security", "mdm", "updates", "xprotect", "system_extensions"];

// Hashing both sides first makes the compare length-independent as well as constant-time.
function tokenMatches(header, token) {
  const m = /^Bearer (.+)$/.exec(header ?? "");
  if (!m) return false;
  const a = createHash("sha256").update(m[1]).digest();
  const b = createHash("sha256").update(token).digest();
  return timingSafeEqual(a, b);
}

// One MCP round trip over newline-delimited JSON-RPC: initialize, initialized, tools/call.
// Resolves with the report object; rejects on any error, a non-zero exit, or the timeout.
export function fetchReport({ command, args, cwd, timeoutMs }) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: ["pipe", "pipe", "ignore"] });
    let buf = "", done = false;
    const finish = (err, report) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      child.kill("SIGKILL");
      err ? reject(err) : resolve(report);
    };
    const timer = setTimeout(() => finish(new Error("signalgrid-mcp timed out")), timeoutMs);
    const send = (msg) => child.stdin.write(`${JSON.stringify(msg)}\n`);
    child.on("error", (e) => finish(new Error(`signalgrid-mcp failed to start: ${e.code ?? e.message}`)));
    child.on("exit", (code) => finish(new Error(`signalgrid-mcp exited ${code} before answering`)));
    child.stdin.on("error", () => {}); // a child that died early; the exit handler reports it
    child.stdout.on("data", (chunk) => {
      buf += chunk;
      let nl;
      while ((nl = buf.indexOf("\n")) !== -1) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        let msg;
        try { msg = JSON.parse(line); } catch { return finish(new Error("signalgrid-mcp wrote a non-JSON line")); }
        if (msg.id === 1) {
          if (msg.error) return finish(new Error("signalgrid-mcp refused initialize"));
          send({ jsonrpc: "2.0", method: "notifications/initialized" });
          send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "signalgrid_posture_report", arguments: { sections: SECTIONS } } });
        } else if (msg.id === 2) {
          const r = msg.result;
          if (msg.error || !r || r.isError) return finish(new Error("signalgrid_posture_report returned an error"));
          let report = r.structuredContent;
          if (report && typeof report === "object" && "result" in report && Object.keys(report).length === 1) report = report.result;
          if (!report) {
            try { report = JSON.parse(r.content?.[0]?.text ?? ""); } catch { return finish(new Error("posture report is not JSON")); }
          }
          if (typeof report !== "object" || report === null || Array.isArray(report)) return finish(new Error("posture report is not an object"));
          finish(null, report);
        }
      }
    });
    send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "posture-bridge", version: "1" } } });
  });
}

export function createBridge({ token, child, timeoutMs = 30_000, log = (line) => console.error(line) }) {
  if (!token) throw new Error("MACOS_POSTURE_ACCESS_TOKEN is not set; the bridge never creates one");
  return createServer(async (req, res) => {
    const reply = (status, body) => {
      res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
      res.end(JSON.stringify(body));
    };
    if (req.method !== "GET") return reply(405, { error: "GET only" });
    if (!tokenMatches(req.headers.authorization, token)) {
      log(`401 ${req.method} (missing or wrong bearer)`);
      return reply(401, { error: "unauthorized" });
    }
    try {
      const report = await fetchReport({ ...child, timeoutMs });
      log("200 posture report");
      reply(200, report);
    } catch (e) {
      log(`502 ${e.message}`);
      reply(502, { error: "posture unavailable" });
    }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.POSTURE_BRIDGE_PORT ?? 8787);
  const server = createBridge({
    token: process.env.MACOS_POSTURE_ACCESS_TOKEN?.trim(),
    child: { command: process.env.SIGNALGRID_MCP_PYTHON ?? "python3", args: ["-m", "signalgrid_mcp.server"], cwd: process.env.SIGNALGRID_MCP_DIR },
  });
  server.listen(port, BIND_HOST, () => console.error(`posture-bridge listening on http://${BIND_HOST}:${port}/`));
}
