// R004 fetch pass: download every Glama server page (key-free) and gzip-cache it.
// Pure fetcher — no extraction/filtering here (that's build_servers.mjs, run over the
// cache). Resumable via cache existence: a page is "done" iff its .html.gz exists.
//   input : data/universe.jsonl   (78,100 slugs)
//   cache : crawl/pages_gz/<owner__repo>.html.gz
// Usage: node crawl_catalog.mjs [limit] [conc]   (limit=0 => all)
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const LIMIT = parseInt(process.argv[2] || "0", 10);
const CONC = parseInt(process.argv[3] || "6", 10);
const IN = process.argv[4] || "data/universe.jsonl";
const PAGES = "crawl/pages_gz";
const UA = "Mozilla/5.0 (mcp-utility-research; key-free crawl)";
fs.mkdirSync(PAGES, { recursive: true });

const cachePath = (slug) => path.join(PAGES, slug.replace("/mcp/servers/", "").replace(/\//g, "__") + ".html.gz");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let consecErr = 0;
const ABORT_AT = 40;

async function fetchOne(slug) {
  const cache = cachePath(slug);
  if (fs.existsSync(cache)) return "cached";
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await fetch(`https://glama.ai${slug}`, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(25000) });
      if (r.status === 429 || r.status === 503) { consecErr++; await sleep(1500 + attempt * 2000); continue; }
      if (!r.ok) { consecErr++; return "err"; }
      const html = await r.text();
      fs.writeFileSync(cache, zlib.gzipSync(Buffer.from(html)));
      consecErr = 0;
      return "ok";
    } catch { consecErr++; if (attempt === 1) return "err"; await sleep(1000); }
  }
  return "err";
}

const slugs = [];
for (const line of fs.readFileSync(IN, "utf8").split("\n")) {
  if (!line.trim()) continue;
  slugs.push("/mcp/servers/" + JSON.parse(line).owner_repo);
}
let todo = slugs.filter((s) => !fs.existsSync(cachePath(s)));
if (LIMIT > 0) todo = todo.slice(0, LIMIT);
console.log(`universe=${slugs.length} cached=${slugs.length - todo.filter(s=>!fs.existsSync(cachePath(s))).length} todo=${todo.length} conc=${CONC}`);

let i = 0, ok = 0, err = 0;
const t0 = Date.now();
while (i < todo.length) {
  const batch = todo.slice(i, i + CONC);
  const res = await Promise.all(batch.map(fetchOne));
  for (const r of res) { if (r === "err") err++; else ok++; }
  i += CONC;
  if (i % 300 === 0 || i >= todo.length) {
    const rate = (i / ((Date.now() - t0) / 1000)).toFixed(1);
    console.log(`  ${Math.min(i, todo.length)}/${todo.length}  ok=${ok} err=${err}  ${rate}/s  consecErr=${consecErr}`);
  }
  if (consecErr >= ABORT_AT) { console.log(`ABORT: ${consecErr} consecutive errors — likely rate-limited. Resume later.`); break; }
}
console.log(`FETCH DONE ok=${ok} err=${err}  cached pages now: ${fs.readdirSync(PAGES).length}`);
