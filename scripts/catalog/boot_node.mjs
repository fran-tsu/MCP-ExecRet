// R007 node boot-test: launch each npx/bunx server, initialize -> tools/list,
// keep full per-tool objects {name, description, inputSchema, annotations}.
// Mirrors recapture_393.mjs but for the node runtime. npm packages are prebuilt
// JS (the "wheels-only" analog); native-addon servers that need node-gyp just
// time out and are filtered naturally. Does NOT touch any python-line output.
//
//   input  : crawl/normalized/servers_node.jsonl   (8,626 npx/bunx + key-free)
//   output : crawl/boot/tools_node.jsonl           (success, resumable by repo_url)
//            crawl/boot/tools_node.fail.jsonl       (failures, for retry)
//   log    : logs/boot_node.log
//
// Usage: node scripts/boot_node.mjs [conc] [limit] [sample]
//   sample=1 -> spread `limit` evenly across the (deduped) list instead of head.
import fs from "node:fs";
import { spawn, execSync } from "node:child_process";

const CONC = parseInt(process.argv[2] || "8", 10);
const LIMIT = parseInt(process.argv[3] || "0", 10);
const SAMPLE = process.argv[4] === "1";
const IN = "crawl/normalized/servers_node.jsonl";
const OUT = "crawl/boot/tools_node.jsonl";
const FAIL = "crawl/boot/tools_node.fail.jsonl";
const LOG = "logs/boot_node.log";
const HARD_TIMEOUT = parseInt(process.env.BOOT_TIMEOUT || "120000", 10);
const PROTO = "2024-11-05";
const COMSPEC = process.env.ComSpec || "cmd.exe";

fs.mkdirSync("crawl/boot", { recursive: true });
fs.mkdirSync("logs", { recursive: true });
const logfd = fs.openSync(LOG, "a");
const log = (m) => { const s = `[${new Date().toISOString()}] ${m}`; console.log(s); fs.writeSync(logfd, s + "\n"); };

// Never let a stray async stream error (EPIPE/ECONNRESET from a dying child)
// tear down a multi-hour batch. Log and keep going.
process.on("uncaughtException", (e) => { try { log(`UNCAUGHT ${e.code || ""} ${String(e.message).slice(0, 120)}`); } catch {} });
process.on("unhandledRejection", (e) => { try { log(`UNHANDLED ${String(e).slice(0, 120)}`); } catch {} });

function killTree(child) {
  if (!child || child.killed || child.pid == null) return;
  try {
    if (process.platform === "win32") execSync(`taskkill /pid ${child.pid} /T /F`, { stdio: "ignore" });
    else process.kill(-child.pid, "SIGKILL");
  } catch { try { child.kill("SIGKILL"); } catch {} }
}

// ---- MCP stdio client over `cmd /c npx -y <pkg> ...` ----
function bootOne(r) {
  return new Promise((resolve) => {
    const inst = r.install;
    let a = inst.args || [];
    if (!(a.includes("-y") || a.includes("--yes"))) a = ["-y", ...a];   // non-interactive install
    const runner = (inst.command || "npx").toLowerCase().replace(/\\/g, "/").replace(/[<>]/g, "").split("/").pop();
    const bin = /bunx/.test(runner) ? "bunx" : "npx";
    const args = ["/d", "/s", "/c", bin, ...a];

    const env = { ...process.env, CI: "1", npm_config_yes: "true", npm_config_audit: "false",
                  npm_config_fund: "false", ADBLOCK: "1", ...(inst.env || {}) };
    let child;
    try { child = spawn(COMSPEC, args, { env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true, shell: false }); }
    catch (e) { return resolve({ ok: false, error: "spawn:" + e.message }); }
    // stdin/stdout stream errors (EPIPE when the child dies mid-write) surface as
    // async 'error' events, NOT sync throws — must be handled or they crash the run.
    child.stdin.on("error", () => {});
    child.stdout.on("error", () => {});

    const t0 = Date.now();
    let done = false, buf = "", stderr = "", serverInfo = null, protocolVersion = null;
    const send = (o) => { try { child.stdin.write(JSON.stringify(o) + "\n"); } catch {} };
    const finish = (res) => {
      if (done) return; done = true;
      clearTimeout(timer);
      try { child.stdin.end(); } catch {}
      killTree(child);
      resolve({ ...res, boot_ms: Date.now() - t0 });
    };
    const timer = setTimeout(() => finish({ ok: false, error: "timeout", stderr_tail: stderr.slice(-400) }), HARD_TIMEOUT);

    child.stdout.on("data", (d) => {
      buf += d.toString();
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
        if (!line || line[0] !== "{") continue;
        let msg; try { msg = JSON.parse(line); } catch { continue; }
        if (msg.id === 1) {
          if (msg.error) return finish({ ok: false, error: "init:" + JSON.stringify(msg.error).slice(0, 200) });
          protocolVersion = msg.result?.protocolVersion || null;
          serverInfo = msg.result?.serverInfo || null;
          send({ jsonrpc: "2.0", method: "notifications/initialized" });
          send({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
        } else if (msg.id === 2) {
          if (msg.error) return finish({ ok: false, error: "tools:" + JSON.stringify(msg.error).slice(0, 200), protocolVersion, serverInfo });
          const tools = (msg.result?.tools || []).map((t) => ({
            name: t.name,
            description: t.description || "",
            inputSchema: t.inputSchema ?? null,
            annotations: t.annotations ?? null,
          }));
          return finish({ ok: true, tools, protocolVersion, serverInfo });
        }
      }
    });
    child.stderr.on("data", (d) => { stderr += d.toString(); if (stderr.length > 8000) stderr = stderr.slice(-8000); });
    child.on("error", (e) => finish({ ok: false, error: "proc:" + e.message }));
    child.on("exit", (code) => finish({ ok: false, error: "exit:" + code, stderr_tail: stderr.slice(-400) }));

    send({ jsonrpc: "2.0", id: 1, method: "initialize", params: {
      protocolVersion: PROTO, capabilities: {}, clientInfo: { name: "mcp-utility", version: "0.1" } } });
  });
}

function assemble(r, res) {
  const key = Object.keys(r.mcp_config?.mcpServers || {})[0] || r.name;
  return {
    repo_url: r.repo_url, glama_url: r.glama_url, name: r.name, description: r.description,
    install: r.install, mcp_config: r.mcp_config,
    tools: { [key]: {
      server_name: res.serverInfo?.name ?? null,
      version: res.serverInfo?.version ?? null,
      protocolVersion: res.protocolVersion ?? null,
      tools: res.tools,
    }},
    n_tools: res.tools.length,
  };
}

// ---- load, dedup by install identity (one rep per unique invocation) ----
const L = (f) => fs.readFileSync(f, "utf8").split("\n").filter((l) => l.trim()).map(JSON.parse);
const all = L(IN);
const instKey = (r) => (r.install.command || "") + " " + JSON.stringify(r.install.args || []);
const byInst = new Map();
for (const r of all) { const k = instKey(r); if (!byInst.has(k)) byInst.set(k, r); }   // keep first rep
let work = [...byInst.values()];

// resume: skip repo_urls already captured
const seen = new Set();
if (fs.existsSync(OUT)) for (const l of fs.readFileSync(OUT, "utf8").split("\n")) { if (l.trim()) try { seen.add(JSON.parse(l).repo_url); } catch {} }
work = work.filter((r) => !seen.has(r.repo_url));

if (LIMIT > 0) {
  if (SAMPLE && work.length > LIMIT) {
    const step = work.length / LIMIT;
    const picked = [];
    for (let k = 0; k < LIMIT; k++) picked.push(work[Math.floor(k * step)]);
    work = picked;
  } else work = work.slice(0, LIMIT);
}

log(`BOOT node: unique_install=${byInst.size} todo=${work.length} (already ok=${seen.size}) conc=${CONC} sample=${SAMPLE} timeout=${HARD_TIMEOUT}ms`);
const out = fs.createWriteStream(OUT, { flags: "a" });
const failOut = fs.createWriteStream(FAIL, { flags: "a" });

let i = 0, ok = 0, fail = 0, tools_total = 0, nonzero = 0, ms_sum = 0;
const errHist = {};
async function worker() {
  while (i < work.length) {
    const r = work[i++]; const idx = i;
    const res = await bootOne(r);
    ms_sum += res.boot_ms || 0;
    if (res.ok) {
      out.write(JSON.stringify(assemble(r, res)) + "\n");
      ok++; tools_total += res.tools.length; if (res.tools.length > 0) nonzero++;
    } else {
      failOut.write(JSON.stringify({ repo_url: r.repo_url, name: r.name, error: res.error, stderr_tail: res.stderr_tail, boot_ms: res.boot_ms }) + "\n");
      fail++;
      const cat = (res.error || "?").split(":")[0];
      errHist[cat] = (errHist[cat] || 0) + 1;
    }
    if (idx % 20 === 0 || idx === work.length)
      log(`  ${idx}/${work.length} ok=${ok} fail=${fail} tools=${tools_total} avg=${Math.round(ms_sum / idx)}ms last=${res.ok ? "OK " + res.tools.length + "t" : res.error?.slice(0, 40)} :: ${(r.name || "").slice(0, 36)}`);
  }
}
await Promise.all(Array.from({ length: Math.min(CONC, work.length) }, worker));
out.end(); failOut.end();
const passPct = work.length ? ((ok / work.length) * 100).toFixed(1) : "0";
log(`DONE ok=${ok}/${work.length} (${passPct}%) nonzero_tools=${nonzero} fail=${fail} tools_total=${tools_total} avg_ms=${Math.round(ms_sum / Math.max(1, work.length))}`);
log(`fail categories: ${JSON.stringify(errHist)}`);
