// Stops a change that takes away protection the platform already has: a test removed or switched off, a fixed defect
// dropped from the register, a quality check removed, a kept result (baseline.json) changed. Each is allowed only with
// an entry ADDED by the same change to regression-approvals.json: what, why, and who approved it.
//
//   node scripts/regression-guard.mjs <base ref>      (run from frontend/; compares the base with the working commit)
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const TEST_FILE = /\.(test|spec)\.(ts|tsx|mts|js|mjs)$/;
const Q = "frontend/features/structural/engine/quality/";
const PATHS = { baseline: `${Q}baseline.json`, defects: `${Q}knownDefects.ts`, checks: `${Q}independent.ts`, approvals: "regression-approvals.json" };

/** the titles of a test file; a template's title counts as it is written */
export function testTitles(text) {
  const out = [];
  for (const m of text.matchAll(/\b(?:it|test)(?:\.each\([\s\S]*?\))?\(\s*(["'`])((?:\\.|(?!\1)[\s\S])*)\1/g)) out.push(m[2]);
  return out;
}
export const switchedOff = (text) => (text.match(/\b(?:it|test|describe)\.(?:skip|only|todo|fixme)\b|\bx(?:it|describe)\(/g) ?? []).length;
const defectsOf = (text) => new Map([...text.matchAll(/^\s*(fixed|open)\("([^"]+)"/gm)].map((m) => [m[2], m[1]]));
const checksOf = (text) => new Set([...text.matchAll(/\bid: "([a-z0-9-]+)"/g)].map((m) => m[1]));
const json = (text, empty) => (text ? JSON.parse(text) : empty);
const count = (list) => list.reduce((m, t) => m.set(t, (m.get(t) ?? 0) + 1), new Map());

/** `base`, `head`: path → text, of the files that matter. What was taken away, each as { kind, what }. */
export function losses(base, head) {
  const out = [], tests = (files) => Object.entries(files).filter(([p]) => TEST_FILE.test(p));
  // a test moved to another file is not lost
  const now = count(tests(head).flatMap(([, t]) => testTitles(t)));
  for (const [title, n] of count(tests(base).flatMap(([, t]) => testTitles(t)))) if ((now.get(title) ?? 0) < n) out.push({ kind: "test-removed", what: title });
  for (const [p, t] of tests(head)) if (switchedOff(t) > switchedOff(base[p] ?? "")) out.push({ kind: "test-switched-off", what: p });
  const was = defectsOf(base[PATHS.defects] ?? ""), is = defectsOf(head[PATHS.defects] ?? "");
  for (const [id, status] of was) if (!is.has(id) || (status === "fixed" && is.get(id) !== "fixed")) out.push({ kind: "defect-dropped", what: id });
  const checks = checksOf(head[PATHS.checks] ?? "");
  for (const id of checksOf(base[PATHS.checks] ?? "")) if (!checks.has(id)) out.push({ kind: "check-removed", what: id });
  const kept = json(base[PATHS.baseline], {}), made = json(head[PATHS.baseline], {});
  for (const [name, row] of Object.entries(kept)) if (JSON.stringify(made[name]) !== JSON.stringify(row)) out.push({ kind: "baseline-changed", what: name });
  return out;
}

const complete = (a) => ["date", "kind", "what", "reason", "approvedBy"].every((k) => typeof a[k] === "string" && a[k].trim());
/** Those with no approval of this very change: an entry that was already in the base approved an earlier one. */
export function unapproved(lost, base, head) {
  const old = new Set(json(base[PATHS.approvals], []).map((a) => JSON.stringify(a)));
  const fresh = json(head[PATHS.approvals], []).filter((a) => !old.has(JSON.stringify(a)) && complete(a));
  return lost.filter((l) => !fresh.some((a) => a.kind === l.kind && a.what === l.what));
}

function filesAt(ref) {
  const git = (args, input) => execFileSync("git", args, { input, maxBuffer: 1 << 29 });
  const root = git(["rev-parse", "--show-toplevel"]).toString().trim();
  const wanted = git(["-C", root, "ls-tree", "-r", "-z", "--name-only", ref]).toString("utf8").split("\0").filter((p) => TEST_FILE.test(p) || Object.values(PATHS).includes(p));
  const raw = git(["cat-file", "--batch"], wanted.map((p) => `${ref}:${p}`).join("\n") + "\n"), out = {};
  let at = 0;
  for (const p of wanted) {
    const end = raw.indexOf(10, at), size = Number(raw.subarray(at, end).toString().split(" ")[2]);
    out[p] = raw.subarray(end + 1, end + 1 + size).toString("utf8");
    at = end + 2 + size;
  }
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const ref = process.argv[2] ?? "origin/master", base = filesAt(ref), head = filesAt("HEAD");
  const lost = losses(base, head), left = unapproved(lost, base, head);
  console.log(`Against ${ref}: ${Object.values(head).flatMap(testTitles).length} tests, ${lost.length} protections changed, ${left.length} without approval.`);
  for (const l of left) console.log(`::error title=Protection taken away (${l.kind})::${l.what.replace(/\s+/g, " ")} — bring it back, or add an entry with the reason and who approved it to ${PATHS.approvals}`);
  process.exitCode = left.length ? 1 : 0;
}
