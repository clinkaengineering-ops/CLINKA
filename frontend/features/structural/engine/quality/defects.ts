// The register of faults: one record for every fault found in a project, kept from one design to the next.
//
// A fault keeps its number as long as it is in the same place, so it can be seen to be put right, and to come back. A
// fault is only taken for resolved when the check that found it was made again and no longer finds it: a check that
// could not be made settles nothing.
import type { IssueKind, Severity } from "../issues";
import type { Pt } from "../types";
import { CHECK_CAUSES, ISSUE_CAUSES, type Cause, type CorrectionClass } from "./causes";
import { ISSUE_NAMES } from "./names";
import type { QualityRun } from "./run";
import type { GateId, GateStatus, QualityCheck } from "./types";

/** the version of the checks and of the engine they were made with; raised when either changes what it finds */
export const QUALITY_VERSION = "2026.12.26";

export type DefectStatus = "open" | "resolved" | "reappeared";
export interface Finding {
  /** the same fault in the same place, from one design to the next */
  key: string;
  /** the kind of fault: an issue's kind or a check's id. Faults of one source have one cause, whatever the project */
  source: string;
  title: { en: string; ar: string };
  severity: Severity;
  floor: number;
  elements: string[];
  at: Pt | null;
  detail: string;
  method: QualityCheck["by"];
  gate: GateId;
}
export interface Defect extends Finding {
  id: string;
  project: string;
  module: string;
  cls: CorrectionClass;
  impact: Cause["impact"];
  fix: Cause["fix"];
  status: DefectStatus;
  /** ms */
  first: number;
  last: number;
  version: string;
  history: { at: number; status: DefectStatus }[];
}

/** a text's number, eight hex digits (FNV-1a) */
export function hash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, "0");
}

export const causeOf = (source: string): Cause =>
  ISSUE_CAUSES[source as IssueKind] ?? CHECK_CAUSES[source] ?? CHECK_CAUSES[source.startsWith("calc-") ? (/stair/i.test(source) ? "calc-stair" : "calc") : source.startsWith("geo-") ? "geometry" : "validation"];

/** geometry checks that count what issues.ts names place by place: not written down twice */
const SAID_BY: Record<string, IssueKind[]> = {
  "geo-beam-supports": ["beamEnd", "beamTwice", "beamNoSlab", "noPath"],
  "geo-slab-gaps": ["slabGap"],
  "geo-slab-overlaps": ["slabOverlap"],
  "geo-slab-outlines": ["slabShape"],
  "geo-column-places": ["colTwice", "colNoBeam", "colVoid"],
};
/** what waits for the engineer is not a fault of the design */
const WAITING = new Set(["rec-asks", "rv-notices", "rv-approved", "dr-current"]);

/** The faults of one design, ready to be written down. */
export function findings(run: QualityRun): Finding[] {
  const gate = new Map(run.report.checks.map((c) => [c.id, c.gate])), kinds = new Set(run.issues.map((i) => i.kind));
  const out: Finding[] = run.issues.map((i) => ({
    key: i.key, source: i.kind, title: ISSUE_NAMES[i.kind], severity: i.severity, floor: i.floor, elements: i.elements, at: i.at,
    detail: Object.entries(i.v).map(([k, v]) => `${k} ${v}`).join(", "), method: "issues", gate: gate.get(`issue-${i.kind}`) ?? "model",
  }));
  for (const c of run.report.checks) {
    if (c.by === "issues" || WAITING.has(c.id) || (c.verdict !== "fail" && c.verdict !== "review")) continue;
    if (SAID_BY[c.id]?.some((k) => kinds.has(k))) continue;
    out.push({ key: c.id, source: c.id, title: c.title, severity: c.verdict === "fail" ? "critical" : "major", floor: c.floor, elements: c.elements, at: c.at[0] ?? null, detail: c.detail, method: c.by, gate: c.gate });
  }
  return out;
}

/** The register after another design: new faults added, those gone resolved, those back marked so. */
export function updateDefects(old: Defect[], run: QualityRun, project: string, now: number): Defect[] {
  const found = new Map(findings(run).map((f) => [f.key, f]));
  const made = new Set(run.report.checks.filter((c) => c.verdict !== "not-run").map((c) => c.id));
  // a rule of the calculation sheet is a check of its own only while it is not met: whoever read the sheet looked at it (P-249)
  const looked = (d: Defect) => (d.method === "issues" ? made.has("issues") : d.method === "calc" ? made.has("calc") : made.has(d.source));
  const out = old.map((d): Defect => {
    const f = found.get(d.key);
    found.delete(d.key);
    if (f) {
      const status: DefectStatus = d.status === "resolved" ? "reappeared" : d.status;
      return { ...d, ...f, status, last: now, version: QUALITY_VERSION, history: status === d.status ? d.history : [...d.history, { at: now, status }] };
    }
    if (d.status === "resolved" || !looked(d)) return d;
    return { ...d, status: "resolved", last: now, history: [...d.history, { at: now, status: "resolved" }] };
  });
  for (const f of found.values()) {
    const c = causeOf(f.source);
    out.push({ ...f, id: `D-${hash(`${project}|${f.key}`)}`, project, module: c.module, cls: c.cls, impact: c.impact, fix: c.fix, status: "open", first: now, last: now, version: QUALITY_VERSION, history: [{ at: now, status: "open" }] });
  }
  return out;
}

export interface Recurring { source: string; title: { en: string; ar: string }; module: string; projects: number; count: number }
/** Faults of one cause in more than one project: the platform's to put right, not each project's. */
export function recurring(all: Defect[]): Recurring[] {
  const by = new Map<string, Defect[]>();
  for (const d of all) by.set(d.source, [...(by.get(d.source) ?? []), d]);
  return [...by.values()]
    .map((ds) => ({ source: ds[0].source, title: ds[0].title, module: ds[0].module, projects: new Set(ds.map((d) => d.project)).size, count: ds.length }))
    .filter((r) => r.projects > 1)
    .sort((a, b) => b.projects - a.projects || b.count - a.count);
}

/** the last design of a project, as the metrics need it */
export interface RunRecord { project: string; name: string; at: number; ms: number; overall: GateStatus; gates: Record<GateId, GateStatus>; version: string }
export interface Metrics {
  total: number; critical: number; open: number; resolved: number;
  /** faults that came back after they were resolved, and their share of those ever resolved */
  reappeared: number; recurrence: number | null;
  /** open faults that need the engineer, ÷ all open */
  engineer: number | null;
  projects: number;
  /** projects whose last design passed each gate (pass or warn) */
  gates: Partial<Record<GateId, number>>;
  ms: number | null;
}
export function metrics(all: Defect[], runs: RunRecord[]): Metrics {
  const open = all.filter((d) => d.status !== "resolved"), ever = all.filter((d) => d.history.some((h) => h.status === "resolved")), back = all.filter((d) => d.history.some((h) => h.status === "reappeared"));
  const gates: Metrics["gates"] = {};
  for (const r of runs) for (const [g, s] of Object.entries(r.gates) as [GateId, GateStatus][]) gates[g] = (gates[g] ?? 0) + (s === "pass" || s === "warn" ? 1 : 0);
  return {
    total: all.length, critical: all.filter((d) => d.severity === "critical").length, open: open.length, resolved: all.length - open.length,
    reappeared: back.length, recurrence: ever.length ? back.length / ever.length : null,
    engineer: open.length ? open.filter((d) => d.cls !== "A").length / open.length : null,
    projects: runs.length, gates, ms: runs.length ? Math.round(runs.reduce((s, r) => s + r.ms, 0) / runs.length) : null,
  };
}
