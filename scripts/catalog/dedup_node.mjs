// R007 node post-process: the booted set was already deduped by install identity
// pre-boot, so map fork members back (repos sharing an install), drop zero-tool
// servers, and flag suspected side-effect (browser/GUI/oauth) servers for review.
//   in  : crawl/boot/tools_node.jsonl        (booted successes, unique install)
//         crawl/normalized/servers_node.jsonl (8,626 npx/bunx candidates)
//   out : crawl/boot/tools_node.dedup.jsonl
import fs from "node:fs";

const L = (f) => fs.readFileSync(f, "utf8").split("\n").filter((l) => l.trim()).map(JSON.parse);
const booted = L("crawl/boot/tools_node.jsonl");
const cand = L("crawl/normalized/servers_node.jsonl");

// fork members: all candidate repos sharing an install identity
const instKey = (r) => (r.install.command || "") + " " + JSON.stringify(r.install.args || []);
const membersByInst = new Map();
for (const r of cand) { const k = instKey(r); if (!membersByInst.has(k)) membersByInst.set(k, []); membersByInst.get(k).push(r.repo_url); }

// suspected startup side-effect (the popup class): browser automation / GUI / oauth.
// heuristic over name+description+package+tool-names — flagged for review, not hard-dropped.
const SE = /puppeteer|playwright|\belectron\b|chromium|\bchrome\b|webdriver|selenium|headed|\bgui\b|\bdesktop\b|browser-?use|browserbase|stagehand|open-?browser|oauth/i;
const NAV = /\b(navigate|screenshot|click|goto|scroll|page\.|browser_|open_url)\b/i;

const out = fs.createWriteStream("crawl/boot/tools_node.dedup.jsonl");
let kept = 0, zero = 0, se = 0, fork_collapsed = 0, cover = 0;
const seHits = [];
for (const r of booted) {
  const key = Object.keys(r.tools)[0];
  const tools = r.tools[key].tools;
  if (!tools.length) { zero++; continue; }              // drop zero-tool
  const members = membersByInst.get(instKey(r)) || [r.repo_url];
  const blob = (r.name || "") + " " + (r.description || "") + " " + JSON.stringify(r.install.args || []) + " " + tools.map((t) => t.name).join(" ");
  const side_effect = SE.test(blob) || tools.filter((t) => NAV.test(t.name)).length >= 2;
  if (side_effect) { se++; seHits.push(r.name); }
  out.write(JSON.stringify({ ...r, dup_members: members.length > 1 ? members : undefined, dup_count: members.length, side_effect }) + "\n");
  kept++; cover += members.length; if (members.length > 1) fork_collapsed += members.length - 1;
}
out.end(() => {
  console.log(`booted=${booted.length} | kept(nonzero)=${kept} dropped_zero=${zero}`);
  console.log(`fork coverage: these ${kept} unique installs cover ${cover} candidate repos (collapsed ${fork_collapsed} forks)`);
  console.log(`suspected side_effect (browser/gui/oauth): ${se} (${(100 * se / kept).toFixed(1)}%)  -> clean plug-and-play = ${kept - se}`);
  console.log(`  se examples: ${seHits.slice(0, 12).join(" | ")}`);
  console.log(`-> crawl/boot/tools_node.dedup.jsonl`);
});
