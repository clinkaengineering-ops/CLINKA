// The corpus of real drawings: its register, its walks, and the comparison of a walk with the one kept.
//
// The engineer's drawings are never in this repository. They stay in a folder on his PC (--root), and everything this
// script writes about them stays in another folder there (--out): the register, the kept results, the walks, the report.
//
//   node scripts/corpus/corpus.mjs registry --root <drawings> --out <folder>     build or refresh the register
//   node scripts/corpus/corpus.mjs run      --root <drawings> --out <folder> --split val [--name after-x] [--move]
//   node scripts/corpus/corpus.mjs compare  --out <folder> --name after-x        against the kept results; exit 1 on a regression
//   node scripts/corpus/corpus.mjs accept   --out <folder> --name after-x --by "<who approved, in his words>"
//   node scripts/corpus/corpus.mjs regress  --out <folder> --id F123 --defect P-321
//   node scripts/corpus/corpus.mjs report   --out <folder> [--name after-x]
//   node scripts/corpus/corpus.mjs dashboard --out <folder>                       every walk side by side: dashboard.html
//
// The split of a drawing is told by its own bytes and never changes: half to DEVELOP on, a part to VALIDATE every
// change on, and a BLIND part never opened while repairing — walked only to judge readiness, and reported in totals.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const SPLITS = ["dev", "val", "blind"];
const CAD = new Set([".dwg", ".dxf"]);
const RANK = { PASS: 3, REVIEW: 2, UNSUPPORTED: 1, BLOCKED: 1, FAIL: 0 };
/** the figures of a row a walk is compared on: counts exactly, quantities within a tolerance */
export const EXACT = ["status", "stage", "sheets", "plans", "walls", "doors", "archCols", "columns", "beams", "slabs", "badColumns", "badBeams", "sheetsOut", "members"];
export const WITHIN = { rc: 0.02, slabArea: 0.02, biggest: 0.05, thickest: 0.05 };

// ---------------------------------------------------------------- pure parts (tested in scripts/corpusTools.test.ts)

/** a CSV as PowerShell writes it: quoted fields, doubled quotes inside */
export function parseCsv(text) {
  const rows = [], t = text.replace(/^\uFEFF/, "");
  let row = [], cell = "", q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"') { if (t[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && t[i + 1] === "\n") i++; row.push(cell); cell = ""; if (row.some((x) => x !== "")) rows.push(row); row = []; }
    else cell += c;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  const head = rows.shift() ?? [];
  return rows.map((r) => Object.fromEntries(head.map((h, k) => [h, r[k] ?? ""])));
}

/** 0–99 from a file's own hash: the same file is always in the same place */
export const bucket = (sha1) => parseInt(String(sha1).slice(0, 8), 16) % 100;

/**
 * The split of a drawing. One already seen while repairing can never be blind: it goes to develop (70 in 100) or
 * validate. One never seen is blind (73 in 100, about three in ten of the whole corpus) or validation.
 */
export function splitOf(sha1, seen) {
  const b = bucket(sha1);
  return seen ? (b < 70 ? "dev" : "val") : b < 73 ? "blind" : "val";
}

/** how much is drawn: told by the lines read where known, by the file's size where not */
export function complexityOf({ segments, sizeKB }) {
  if (typeof segments === "number") return segments < 3000 ? "simple" : segments < 20000 ? "medium" : "complex";
  return sizeKB < 300 ? "simple" : sizeKB < 1500 ? "medium" : "complex";
}

/** the project a drawing belongs to: the first two folders of its path */
export const projectOf = (p) => String(p).split(/[\\/]/).slice(0, -1).slice(0, 2).join("/") || "(root)";

export function buildRegistry(inventory, seenIds, regress = {}, old = new Map()) {
  const out = [];
  for (const f of inventory) {
    if (f.kind !== "cad" || f.copyOf || f.sha1 === "UNREADABLE" || !CAD.has(String(f.ext).toLowerCase())) continue;
    const before = old.get(f.id);
    // a split once given is kept: a blind drawing stays blind until it is deliberately opened
    const seen = before ? before.split !== "blind" : seenIds.has(f.id);
    out.push({
      id: f.id, sha1: f.sha1, path: f.path, format: String(f.ext).toLowerCase().slice(1), sizeKB: Number(f.sizeKB), project: projectOf(f.path),
      split: before?.split ?? splitOf(f.sha1, seen),
      complexity: before?.complexity ?? complexityOf({ sizeKB: Number(f.sizeKB) }),
      truth: before?.truth ?? null, // what an engineer confirmed about it; never assumed
      regression: regress[f.id] ?? before?.regression ?? [],
    });
  }
  return out;
}

const ids = (r) => String(r?.fail ?? "").split(",").filter(Boolean);

/** A walk against the kept one, drawing by drawing. */
export function compareRuns(kept, now) {
  const out = { same: 0, regressions: [], improvements: [], changes: [], fresh: [], missing: [] };
  for (const [id, n] of now) {
    const k = kept.get(id);
    if (!k) { out.fresh.push({ id, status: n.status }); continue; }
    const worse = [], better = [], other = [];
    const rk = RANK[k.status] ?? 0, rn = RANK[n.status] ?? 0;
    if (rn < rk) worse.push(`status ${k.status} -> ${n.status}`);
    else if (rn > rk) better.push(`status ${k.status} -> ${n.status}`);
    const was = new Set(ids(k)), is = new Set(ids(n));
    const added = [...is].filter((x) => !was.has(x)), gone = [...was].filter((x) => !is.has(x));
    if (added.length) worse.push(`checks now failing: ${added.join(",")}`);
    if (gone.length) better.push(`checks no longer failing: ${gone.join(",")}`);
    if (n.nature === "software" && k.nature !== "software") worse.push(`now a software failure (${n.category})`);
    for (const f of EXACT) if (f !== "status" && k[f] !== undefined && n[f] !== undefined && k[f] !== n[f]) other.push(`${f} ${k[f]} -> ${n[f]}`);
    for (const [f, tol] of Object.entries(WITHIN)) {
      const a = Number(k[f]), b = Number(n[f]);
      if (Number.isFinite(a) && Number.isFinite(b) && a !== b && Math.abs(b - a) > tol * Math.max(Math.abs(a), 1e-9)) other.push(`${f} ${a} -> ${b} (${((100 * (b - a)) / (a || 1)).toFixed(1)}%)`);
    }
    if (worse.length) out.regressions.push({ id, name: n.name, what: [...worse, ...other] });
    else if (better.length) out.improvements.push({ id, name: n.name, what: [...better, ...other] });
    else if (other.length) out.changes.push({ id, name: n.name, what: other });
    else out.same++;
  }
  for (const id of kept.keys()) if (!now.has(id)) out.missing.push(id);
  return out;
}

const count = (rows, f) => { const m = new Map(); for (const r of rows) { const k = f(r) ?? "-"; m.set(k, (m.get(k) ?? 0) + 1); } return [...m].sort((a, b) => b[1] - a[1]); };
const table = (head, rows) => `| ${head.join(" | ")} |\n|${head.map(() => "---").join("|")}|\n${rows.map((r) => `| ${r.join(" | ")} |`).join("\n")}\n`;

/** The report of a walk: never one percentage — the counts it is made of, by split, kind of failure, and size of drawing. */
export function report(registry, rows, cmp, title = "") {
  const byId = new Map(registry.map((r) => [r.id, r])), walked = [...rows.values()];
  const open = walked.filter((r) => byId.get(r.id)?.split !== "blind"), blind = walked.filter((r) => byId.get(r.id)?.split === "blind");
  const status = (list) => ["PASS", "REVIEW", "FAIL", "BLOCKED", "UNSUPPORTED"].map((s) => list.filter((r) => r.status === s).length);
  let md = `# Corpus report${title ? ` — ${title}` : ""}\n\nA row says what the platform DID with a drawing. "PASS" is the workflow finished and the platform's own checks passed: it is not a proof that the design is right.\n\n`;
  md += `## The corpus\n\n${table(["split", "drawings", "walked here"], SPLITS.map((s) => [s, registry.filter((r) => r.split === s).length, walked.filter((r) => byId.get(r.id)?.split === s).length]))}\n`;
  md += `Projects: ${new Set(registry.map((r) => r.project)).size} · permanent regression cases: ${registry.filter((r) => r.regression?.length).length} · with confirmed ground truth: ${registry.filter((r) => r.truth).length}\n\n`;
  md += `## Status (develop + validate)\n\n${table(["PASS", "REVIEW", "FAIL", "BLOCKED", "UNSUPPORTED"], [status(open)])}\n`;
  if (blind.length) md += `## Blind set (totals only: its drawings are not listed, so that nothing is repaired on them)\n\n${table(["PASS", "REVIEW", "FAIL", "BLOCKED", "UNSUPPORTED"], [status(blind)])}\n`;
  md += `## Where the failures come from\n\n${table(["category", "software", "engineer asked", "not supported"], count(open.filter((r) => r.category), (r) => r.category).map(([c]) => [c, ...["software", "engineering", "not-supported"].map((n) => open.filter((r) => r.category === c && r.nature === n).length)]))}\n`;
  md += `## Failing checks (drawings each fails on)\n\n${table(["check", "drawings"], count(open.flatMap((r) => ids(r).map((id) => ({ id }))), (r) => r.id).slice(0, 25))}\n`;
  md += `## By size of drawing\n\n${table(["size", "walked", "PASS", "REVIEW", "FAIL", "BLOCKED", "UNSUPPORTED"], ["simple", "medium", "complex"].map((c) => { const l = open.filter((r) => complexityOf({ segments: r.segments, sizeKB: byId.get(r.id)?.sizeKB ?? 0 }) === c); return [c, l.length, ...status(l)]; }))}\n`;
  md += `## By format\n\n${table(["format", "walked", "PASS", "REVIEW", "FAIL", "BLOCKED", "UNSUPPORTED"], ["dwg", "dxf"].map((f) => { const l = open.filter((r) => byId.get(r.id)?.format === f); return [f, l.length, ...status(l)]; }))}\n`;
  const moved = open.filter((r) => typeof r.moved === "string");
  if (moved.length) md += `## Read the same in another place?\n\n${table(["tried", "the same", "different"], [[moved.length, moved.filter((r) => !r.moved).length, moved.filter((r) => r.moved).length]])}\n`;
  const back = open.filter((r) => byId.get(r.id)?.regression?.length);
  if (back.length) md += `## Permanent regression cases\n\n${table(["id", "defects", "status now", "stage"], back.map((r) => [r.id, byId.get(r.id).regression.join(","), r.status, r.stage]))}\n`;
  if (cmp) {
    md += `## Against the kept results\n\n${table(["the same", "regressions", "improvements", "other changes", "new", "not walked"], [[cmp.same, cmp.regressions.length, cmp.improvements.length, cmp.changes.length, cmp.fresh.length, cmp.missing.length]])}\n`;
    const open2 = (l) => l.filter((x) => byId.get(x.id)?.split !== "blind");
    for (const [name, list] of [["Regressions", open2(cmp.regressions)], ["Improvements", open2(cmp.improvements)], ["Other changes", open2(cmp.changes)]]) if (list.length) md += `### ${name}\n\n${list.slice(0, 60).map((x) => `- ${x.id}: ${x.what.join("; ")}`).join("\n")}\n${list.length > 60 ? `\n…and ${list.length - 60} more\n` : ""}\n`;
  }
  return md;
}

// ---------------------------------------------------------------- the command line

const arg = (name, def) => { const i = process.argv.indexOf("--" + name); return i < 0 ? def : process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : true; };
const readRows = (file) => new Map(!existsSync(file) ? [] : readFileSync(file, "utf8").replace(/^\uFEFF/, "").split(/\r?\n/).filter(Boolean).flatMap((l) => { try { const r = JSON.parse(l.replace(/^\uFEFF/, "")); return [[r.id, r]]; } catch { return []; } }));
const readJson = (file, empty) => (existsSync(file) ? JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, "")) : empty);

function inventoryOf(root, out) {
  const kept = path.join(out, "inventory.csv");
  if (existsSync(kept)) return parseCsv(readFileSync(kept, "utf8"));
  // no inventory yet: every drawing of the folder, with its hash; a copy is the same bytes under another name
  const rows = [], first = new Map();
  const walk = (dir) => { for (const e of readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) walk(p); else if (CAD.has(path.extname(e.name).toLowerCase())) rows.push(p); } };
  walk(root);
  return rows.map((p, k) => {
    let sha1 = "UNREADABLE";
    try { sha1 = createHash("sha1").update(readFileSync(p)).digest("hex").toUpperCase(); } catch { /* left as unreadable, and listed */ }
    const id = "F" + (k + 1), copyOf = first.get(sha1) ?? "";
    if (!copyOf && sha1 !== "UNREADABLE") first.set(sha1, id);
    return { id, kind: "cad", ext: path.extname(p).toLowerCase(), sizeKB: String(Math.round(statSync(p).size / 1024)), sha1, copyOf, path: path.relative(root, p) };
  });
}

async function convert(file, url) {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: readFileSync(file), signal: AbortSignal.timeout(180_000) });
  if (!res.ok) throw new Error(`the converter refused it: ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

/** one group of drawings through the walk, with a time limit: a drawing that never ends is written down, the rest go on */
function walkGroup(work, names, limitMs) {
  return new Promise((resolve) => {
    const p = spawn("cmd", ["/c", "npx", "vitest", "run", "features/structural/engine/corpus/corpusWalk.test.ts"], { env: { ...process.env, CORPUS_WORK: work }, stdio: "ignore", windowsHide: true });
    const timer = setTimeout(() => { spawnSync("taskkill", ["/T", "/F", "/PID", String(p.pid)], { stdio: "ignore" }); resolve(false); }, limitMs);
    p.on("exit", () => { clearTimeout(timer); resolve(true); });
    p.on("error", () => { clearTimeout(timer); resolve(true); });
    void names;
  });
}

async function run() {
  const root = arg("root"), out = arg("out"), split = String(arg("split", "val")), name = String(arg("name", `${split}-${new Date().toISOString().slice(0, 10)}`));
  const registry = readJson(path.join(out, "registry.json"), null);
  if (!registry) throw new Error("no register yet: run `registry` first");
  const wanted = split.split(",");
  if (wanted.includes("blind") && arg("blind") !== true) throw new Error("the blind set is walked only on purpose: add --blind, and do not repair on what it shows");
  const only = arg("ids") ? new Set(String(arg("ids")).split(",")) : null;
  const pick = registry.filter((r) => (only ? only.has(r.id) : wanted.includes(r.split) || (wanted.includes("regression") && r.regression?.length)));
  const dir = path.join(out, "runs"), log = path.join(dir, name + ".jsonl");
  mkdirSync(dir, { recursive: true });
  const done = readRows(log), todo = pick.filter((r) => !done.has(r.id));
  const work = path.join(process.env.TEMP ?? ".", "clinka-corpus-work"), group = Number(arg("group", 12)), limit = Number(arg("limit", 600)) * 1000;
  const url = String(arg("converter", "http://localhost:5055/cad/dwg-to-dxf")), maxMB = Number(arg("maxMB", 20));
  console.log(`${name}: ${pick.length} drawings (${wanted.join("+")}); already walked ${pick.length - todo.length}; to walk ${todo.length}`);
  for (let at = 0; at < todo.length; at += group) {
    rmSync(work, { recursive: true, force: true }); mkdirSync(work, { recursive: true });
    let pending = [];
    for (const r of todo.slice(at, at + group)) {
      const full = path.join(root, r.path); let state = "OK";
      try {
        if (r.format === "dxf") writeFileSync(path.join(work, r.id + ".dxf"), readFileSync(full));
        else if (r.sizeKB > maxMB * 1000) state = `DWG over ${maxMB} MB: not sent to the converter`;
        else writeFileSync(path.join(work, r.id + ".dxf"), await convert(full, url));
      } catch (e) {
        state = String(e?.message ?? e).replace(/[\t\r\n]+/g, " ").slice(0, 160);
        // the converter not answering is the measurement failing, not the drawing: stop, and write no row for it
        if (/fetch failed|ECONNREFUSED/i.test(state + String(e?.cause?.code ?? ""))) throw new Error(`the DWG converter does not answer at ${url}: start it and run again (the run goes on from where it stopped)`);
      }
      pending.push([r.id, state, r.path]);
    }
    const seen = () => readRows(path.join(work, "walk.jsonl"));
    while (pending.length) {
      writeFileSync(path.join(work, "names.txt"), pending.map((p) => p.join("\t")).join("\n"));
      const ended = await walkGroup(work, pending, limit), got = seen(), left = pending.filter((p) => !got.has(p[0]));
      if (!left.length) break;
      const [id, , p] = left[0];
      appendFileSync(path.join(work, "walk.jsonl"), JSON.stringify({ id, name: p, status: "FAIL", stage: ended ? "crash" : "hang", why: ended ? "the walk stopped on this drawing before it was finished" : `not finished within ${limit / 1000} s: stopped`, category: "model-generation", nature: "software" }) + "\n");
      pending = left.slice(1);
    }
    if (process.argv.includes("--move")) process.env.CORPUS_MOVE = "1";
    for (const r of seen().values()) appendFileSync(log, JSON.stringify(r) + "\n");
    console.log(`walked ${Math.min(at + group, todo.length)} of ${todo.length}`);
  }
  rmSync(work, { recursive: true, force: true });
  console.log("finished: " + log);
}

async function main() {
  const cmd = process.argv[2], out = arg("out");
  if (!cmd || !out) { console.log("usage: node scripts/corpus/corpus.mjs <registry|run|compare|accept|regress|report|dashboard> --out <folder> …  (see the head of this file)"); process.exit(2); }
  mkdirSync(out, { recursive: true });
  const regFile = path.join(out, "registry.json"), keptFile = path.join(out, "kept.jsonl"), runFile = (n) => path.join(out, "runs", n + ".jsonl");
  if (process.argv.includes("--move")) process.env.CORPUS_MOVE = "1";
  if (cmd === "registry") {
    const root = arg("root");
    const seen = new Set([...readRows(path.join(out, "walk.jsonl")).keys(), ...readRows(keptFile).keys()]);
    const old = new Map(readJson(regFile, []).map((r) => [r.id, r]));
    const registry = buildRegistry(inventoryOf(root, out), seen, readJson(path.join(out, "regression-cases.json"), {}), old);
    // what the first walk read of each drawing tells its size better than the file's weight
    const first = readRows(path.join(out, "walk.jsonl"));
    for (const r of registry) if (!old.has(r.id) && typeof first.get(r.id)?.segments === "number") r.complexity = complexityOf({ segments: first.get(r.id).segments });
    writeFileSync(regFile, JSON.stringify(registry, null, 1));
    console.log(`register: ${registry.length} drawings in ${new Set(registry.map((r) => r.project)).size} projects — ` + SPLITS.map((s) => `${s} ${registry.filter((r) => r.split === s).length}`).join(", ") + `; regression cases ${registry.filter((r) => r.regression.length).length}`);
  } else if (cmd === "run") await run();
  else if (cmd === "regress") {
    const f = path.join(out, "regression-cases.json"), all = readJson(f, {}), id = String(arg("id")), defect = String(arg("defect"));
    all[id] = [...new Set([...(all[id] ?? []), defect])];
    writeFileSync(f, JSON.stringify(all, null, 1));
    const registry = readJson(regFile, []); for (const r of registry) if (r.id === id) r.regression = all[id];
    writeFileSync(regFile, JSON.stringify(registry, null, 1));
    console.log(`${id} is a permanent regression case of ${all[id].join(", ")}`);
  } else if (cmd === "dashboard") {
    // every walk kept in runs/, side by side: read only, nothing is walked
    const { dashboardData, dashboardHtml, parseAccepted } = await import("./dashboard.mjs");
    const dir = path.join(out, "runs"), logFile = path.join(out, "accepted.log");
    const runs = !existsSync(dir) ? [] : readdirSync(dir).filter((n) => n.endsWith(".jsonl")).map((n) => ({ name: n.slice(0, -6), at: statSync(path.join(dir, n)).mtime.toISOString(), rows: readRows(path.join(dir, n)) })).filter((r) => r.rows.size);
    const data = dashboardData({ registry: readJson(regFile, []), kept: readRows(keptFile), runs, cases: readJson(path.join(out, "regression-cases.json"), {}), accepted: existsSync(logFile) ? parseAccepted(readFileSync(logFile, "utf8")) : [] });
    writeFileSync(path.join(out, "dashboard.html"), dashboardHtml(data, new Date().toISOString()));
    console.log(`dashboard: ${runs.length} walks in ${data.groups.length} sets of drawings; ${data.registry.truth} drawings with confirmed ground truth`);
    console.log("dashboard: " + path.join(out, "dashboard.html"));
  } else if (cmd === "compare" || cmd === "report" || cmd === "accept") {
    const registry = readJson(regFile, []), name = arg("name"), kept = readRows(keptFile), now = name && name !== true ? readRows(runFile(String(name))) : kept;
    const cmp = name && name !== true && kept.size ? compareRuns(new Map([...kept].filter(([id]) => now.has(id))), now) : null;
    if (cmd === "accept") {
      const by = arg("by");
      if (!by || by === true) throw new Error("the kept results change only with the owner's approval: --by \"<his words>\"");
      for (const [id, r] of now) kept.set(id, r);
      writeFileSync(keptFile, [...kept.values()].map((r) => JSON.stringify(r)).join("\n") + "\n");
      appendFileSync(path.join(out, "accepted.log"), `${new Date().toISOString()}\t${name}\t${now.size} drawings\t${cmp ? `${cmp.regressions.length} regressions, ${cmp.improvements.length} improvements, ${cmp.changes.length} changes` : "first kept results"}\t${by}\n`);
      console.log(`kept results: ${kept.size} drawings (${now.size} from ${name})`);
      return;
    }
    const md = report(registry, now, cmp, name && name !== true ? String(name) : "kept results");
    writeFileSync(path.join(out, "report.md"), md);
    if (cmp) console.log(`against the kept results: ${cmp.same} the same, ${cmp.regressions.length} regressions, ${cmp.improvements.length} improvements, ${cmp.changes.length} other changes, ${cmp.fresh.length} new`);
    else console.log(`${now.size} drawings reported; no kept results to compare with`);
    console.log("report: " + path.join(out, "report.md"));
    if (cmd === "compare" && cmp?.regressions.length) process.exit(1);
  } else { console.log("unknown command: " + cmd); process.exit(2); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch((e) => { console.error(String(e?.message ?? e)); process.exit(2); });
