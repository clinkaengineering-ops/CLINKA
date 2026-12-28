// What the stamp on every output must know beyond the design's own two lists (geometry and validation).
//
// Some of it can be checked as soon as the sheets are made: the foundations, the bar schedule, the calculation sheet and
// the sheets themselves (designChecks). The rest needs the plan as read and the building as shapes: runQuality makes it a
// moment later, and the outputs are stamped again (stampChecks).
import { ruleById } from "../codes";
import type { CalcRecord } from "../codes/types";
import type { NotedCheck } from "../checkStatus";
import { independentChecks, type QualityContext } from "./independent";
import type { QualityCheck } from "./types";

/**
 * The checks of the calculation sheet (codes/trace.ts), one line for each rule not met (P-175): the sheet said "not met"
 * while this report said the design passed. One that only asks a question of the data is for the engineer to look at.
 */
export function calcChecks(records: CalcRecord[] | undefined): QualityCheck[] {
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


/** said elsewhere on the output, or not about the design: the approval, the notices, edits that wait (no download then) */
const NOT_STAMPED = new Set(["dr-current", "rv-approved", "rv-notices"]);
const STATUS = { pass: "pass", warn: "pass", review: "review", fail: "fail", "not-run": "not-run" } as const;

/** the checks a stamp counts: those of the design's own two lists are already in it */
export const stampChecks = (checks: QualityCheck[]): NotedCheck[] =>
  checks.filter((c) => c.by !== "geometry" && c.by !== "validation" && !NOT_STAMPED.has(c.id) && !(c.verdict === "not-run" && c.notNeeded)).map((c) => ({ title: c.title, status: STATUS[c.verdict] }));

/** with no plan at hand: the checks of the reading wait for runQuality, and a bare floor is only asked about (the engineer may have answered) */
export function designChecks(c: QualityContext): NotedCheck[] {
  const own = independentChecks(c).filter((q) => q.gate !== "input" && q.gate !== "recognition" && q.id !== "plan-fit" && q.id !== "floor-covered" && q.id !== "dr-volume");
  return stampChecks([...calcChecks(c.design.records), ...own]);
}
