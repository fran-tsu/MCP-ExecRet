// R004 build pass (NODE variant): mirror of build_servers.mjs but keep the
// node/npx/npm-launched servers instead of python. Same extractor, same
// key_free gate. Re-reads the gzip page cache — no re-crawl needed.
//   cache  : crawl/pages_gz/*.html.gz
//   meta   : data/universe.jsonl
//   output : crawl/normalized/servers_node.jsonl
// Each line = { repo_url, glama_url, name, description, install, mcp_config }.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { extract } from "./extract.mjs";

const PAGES = "crawl/pages_gz";
const OUT = "crawl/normalized/servers_node.jsonl";

const meta = new Map();
for (const line of fs.readFileSync("data/universe.jsonl", "utf8").split("\n")) {
  if (!line.trim()) continue;
  const r = JSON.parse(line);
  meta.set(r.owner_repo, { name: r.name, description: r.description });
}

// bootable via a package runner (installs+runs a published npm pkg, no clone/build):
const NPX_RE = /^(npx|bunx)(\.exe)?$/;

const files = fs.readdirSync(PAGES).filter((f) => f.endsWith(".html.gz"));
const out = fs.createWriteStream(OUT);
let scanned = 0, node = 0, kept = 0;
const cmdHist = {};   // chosen command basename -> count (kept set)
const instKeys = new Set();   // unique install identities (pre-boot dedup potential)
for (const f of files) {
  const base = f.replace(/\.html\.gz$/, "");
  const i = base.indexOf("__");
  if (i < 0) continue;
  const slug = "/mcp/servers/" + base.slice(0, i) + "/" + base.slice(i + 2);
  let html;
  try { html = zlib.gunzipSync(fs.readFileSync(path.join(PAGES, f))).toString("utf8"); } catch { continue; }
  const r = extract(html, slug);
  scanned++;
  if (r.runtime === "node") node++;
  const b = (r.install?.command || "").toLowerCase().replace(/\\/g, "/").replace(/[<>]/g, "").split("/").pop() || "?";
  if (!(NPX_RE.test(b) && r.key_free)) continue;    // FILTER: npx/bunx + key-free
  cmdHist[b] = (cmdHist[b] || 0) + 1;
  instKeys.add(r.install.command + " " + JSON.stringify(r.install.args));
  const m = meta.get(r.owner_repo) || {};
  out.write(JSON.stringify({
    repo_url: r.repo_url,
    glama_url: r.glama_url,
    name: m.name || null,
    description: m.description || "",
    install: r.install,
    mcp_config: r.mcp_config,
  }) + "\n");
  kept++;
}
out.end(() => {
  console.log(`scanned=${scanned} node=${node} kept(npx/bunx+keyfree)=${kept}`);
  console.log(`chosen command basename (kept):`, cmdHist);
  console.log(`unique install identities (pre-boot dedup would collapse to): ${instKeys.size}`);
  console.log(`-> ${OUT}`);
});
