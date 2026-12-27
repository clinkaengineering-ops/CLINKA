// The quality report of one design: every check there is, put in the stage it belongs to, and the gates over them.
//
// It reads; it changes nothing. The checks the platform already had (geometryCheck.ts, validation.ts, issues.ts) are
// taken as they are, not made again.
import { barSchedule } from "../bbs";
import { buildModel } from "../buildingModel";
import { findIssues, type Issue, type IssueKind } from "../issues";
import { realFloors } from "../floorSet";
import { concreteSolids, edgePieces, floorDetail } from "../solids";
import { ruleById } from "../codes";
import type { CalcRecord } from "../codes/types";
import { overallStatus, runGates } from "./gates";
import { independentChecks, type QualityContext } from "./independent";
import { ISSUE_NAMES } from "./names";
import type { CheckVerdict, GateId, QualityCheck, QualityReport } from "./types";

const VERDICT = { critical: "fail", major: "review", minor: "warn" } as const satisfies Record<Issue["severity"], CheckVerdict>;
/** the platform's own words for "said by the model comparison": what is in one model and not in another */
const GATE_OF: Partial<Record<IssueKind, GateId>> = { noPath: "analysis", modelMissing: "analysis", modelDiffers: "drawings", slabShape: "geometry", slabOverlap: "geometry" };

/**
 * The checks of the calculation sheet (codes/trace.ts), one line for each rule not met (P-175): the sheet said "not met"
 * while this report said the design passed. One that only asks a question of the data is for the engineer to look at.
 */
function calcChecks(records: CalcRecord[] | undefined): QualityCheck[] {
  const made = (records ?? []).filter((r) => r.check), failed = new Map<string, CalcRecord[]>();
  for (const r of made) if (!r.check!.ok) failed.set(r.rule, [...(failed.get(r.rule) ?? []), r]);
  const base = { by: "calc" as const, at: [], floor: 0 };
  return [
    { ...base, id: "calc", gate: "design", elements: [], verdict: made.length ? "pass" : "not-run", title: { en: "The checks of the calculation sheet were looked through", ar: "رُوجعت فحوص المذكرة الحسابية" }, detail: made.length ? `${made.length} checks, ${made.filter((r) => !r.check!.ok).length} not met` : "the design has no calculation records" },
    ...[...failed].map(([rule, rs]): QualityCheck => {
      const title = ruleById(rule)?.title ?? { en: rule, ar: rule };
      const say = (r: CalcRecord) => { const c = r.check!; return `${r.subject.en}: ${c.demand} ${c.least ? "<" : c.demand > c.capacity ? ">" : "/"} ${c.capacity} ${c.unit}`.trim(); };
      return {
        ...base, id: `calc-${rule}`, gate: /seismic|wind|analysis|stability|drift/i.test(rule) ? "analysis" : "design", verdict: rs.every((r) => r.check!.ask) ? "review" : "fail",
        title: { en: `Not met in the calculation sheet: ${title.en}`, ar: `غير مستوفى في المذكرة الحسابية: ${title.ar}` },
        detail: `${rs.slice(0, 6).map(say).join("; ")}${rs.length > 6 ? ` +${rs.length - 6}` : ""}`, elements: rs.flatMap((r) => /\b[A-Z]{1,3}\d+\b/.exec(r.subject.en) ?? []).slice(0, 8),
      };
    }),
  ];
}

export interface QualityRun { report: QualityReport; issues: Issue[] }

export function runQuality(given: QualityContext): QualityRun {
  const t0 = Date.now(), { layout, design, inputs } = given;
  const checks: QualityCheck[] = [];

  // the building as shapes: made here once, for the issues and for the checks that measure it
  let issues: Issue[] = [], solids = given.solids ?? null, broke = "";
  try {
    const model = buildModel(layout, design, inputs);
    solids ??= concreteSolids(model, given.set?.footings ?? [], given.set?.raft ?? null, layout.openings ?? [], (f) => edgePieces(layout, design, f), floorDetail(layout, design, inputs));
    const floors = realFloors(layout, design, inputs).flatMap((f) => f.slabs.map((slab) => ({ slab, layout: f.layout, sloped: f.design.slopedBeams ?? [], flat: f.design.system === "flat" })));
    issues = findIssues(floors, { model, solids, layout, design });
  } catch (e) {
    broke = (e as Error).message;
  }
  // one line for every kind of fault (each place of it is in the registry), and one that says the search was made
  const kinds = new Map<IssueKind, Issue[]>();
  for (const i of issues) kinds.set(i.kind, [...(kinds.get(i.kind) ?? []), i]);
  checks.push({
    id: "issues", gate: "model", by: "issues", elements: [], at: [], floor: 0,
    title: { en: "The building was searched for faults of supports and places, floor by floor", ar: "بُحث في المبنى دوراً بدور عن أخطاء الارتكاز والأماكن" },
    ...(broke ? { verdict: "not-run" as const, detail: `the search stopped: ${broke}` } : { verdict: "pass" as const, detail: `${issues.length} found` }),
  });
  for (const [kind, is] of kinds) {
    const worst = is.some((i) => i.severity === "critical") ? "critical" : is.some((i) => i.severity === "major") ? "major" : "minor";
    const elements = [...new Set(is.flatMap((i) => i.elements))];
    checks.push({ id: `issue-${kind}`, gate: GATE_OF[kind] ?? "model", by: "issues", verdict: VERDICT[worst], title: ISSUE_NAMES[kind], detail: `${is.length}${elements.length ? `: ${elements.slice(0, 8).join(", ")}${elements.length > 8 ? ` +${elements.length - 8}` : ""}` : ""}`, elements, at: is.flatMap((i) => (i.at ? [i.at] : [])), floor: is[0].floor });
  }

  if (design.geometry) {
    for (const g of design.geometry.items) checks.push({ id: `geo-${g.id}`, gate: g.id === "units-scale" ? "input" : "geometry", by: "geometry", verdict: g.status, title: g.title, detail: g.detail, elements: g.elements, at: g.at, floor: 0 });
    design.geometry.notChecked.forEach((why, k) => checks.push({ id: `geo-not-${k}`, gate: "geometry", by: "geometry", verdict: "not-run", title: { en: "A geometry check that could not be made", ar: "فحص هندسي تعذّر إجراؤه" }, detail: why, elements: [], at: [], floor: 0 }));
  }
  for (const v of design.validation?.items ?? []) checks.push({ id: `val-${v.id}`, gate: "design", by: "validation", verdict: v.status, title: v.title, detail: v.detail, elements: [], at: [], floor: 0 });

  checks.push(...calcChecks(design.records));

  let bbs = given.bbs ?? null;
  if (!bbs && given.set) {
    try { const s = given.set; bbs = barSchedule(layout, design, inputs, s.levels, { footings: s.raft ? [] : s.footings, ties: s.ties, raft: s.raft }); } catch { /* the check says it was not made */ }
  }
  checks.push(...independentChecks({ ...given, solids, bbs }));

  const gates = runGates(checks);
  return { issues, report: { gates, checks, overall: overallStatus(gates), ms: Date.now() - t0 } };
}

/**
 * What must be written on every output: the failed checks the platform's own two lists (geometry and validation) do not
 * already carry. A sheet stamped "passed" while a gate is blocked would present as valid what is not.
 */
export const heldBy = (r: QualityReport): { en: string; ar: string }[] => r.checks.filter((c) => c.verdict === "fail" && (c.by === "independent" || c.by === "issues" || c.by === "calc") && c.id !== "dr-current").map((c) => c.title);
