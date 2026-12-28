// The state of the automated checks, said the same way on everything that leaves the platform.
//
// A design is checked twice by the platform itself: its geometry before the
// analysis (geometryCheck.ts) and its result after it (validation.ts). The
// verdicts were shown on the result page only: a sheet, a calculation report,
// a schedule or a model file printed from a design with a failed check looked
// exactly like one from a sound design.
//
// The quality system (quality/) then looks at what is made after them: the
// foundations, the bar schedule, the sheets, the calculation sheet, the reading.
// A set once said "PASSED" on every sheet while its raft pressed the soil beyond
// what it allows, because only the first two were counted.
//
// One verdict is made of them all — the worst of them — and every output carries
// it: the sheets' title block, the calculation report, the schedules, the bar
// schedule, the model files and the package's read-me.
//
// It is never an approval. A design that passes every automated check is still
// a preliminary design for an engineer to review, and each wording says so:
// a warning or a failure must not be read as a sign-off — and neither must a pass.
import type { DesignResult } from "./types";

export type OverallStatus = "pass" | "review" | "fail" | "not-run";

export interface CheckStatus {
  status: OverallStatus;
  counts: { pass: number; review: number; fail: number };
  /** the verdict in one line, e.g. "AUTOMATED CHECKS: 2 FAILED" */
  line: { en: string; ar: string };
  /** what it means for whoever holds the output */
  note: { en: string; ar: string };
  /** said under every verdict, the pass too */
  notApproval: { en: string; ar: string };
  /** titles of the failed checks (the first few), for outputs with room to name them */
  failed: { en: string; ar: string }[];
  review: { en: string; ar: string }[];
  /** titles of the checks that could not be made: a design with one has not passed them all */
  notMade: { en: string; ar: string }[];
}

/** a check of the quality system, as the verdict needs it */
export interface NotedCheck { title: { en: string; ar: string }; status: "pass" | "review" | "fail" | "not-run" }
const noted = new WeakMap<object, NotedCheck[]>();
/** What was found about this design beyond its own two lists: from now on every output of it says so. */
export const noteChecks = (design: object, checks: NotedCheck[]) => { noted.set(design, checks); };

export const NOT_AN_APPROVAL = { en: "NOT AN ENGINEERING APPROVAL", ar: "ليس اعتماداً هندسياً" };

export function checkStatus(design: Pick<DesignResult, "geometry" | "validation">): CheckStatus {
  const more = noted.get(design) ?? [];
  const items = [...(design.geometry?.items ?? []), ...(design.validation?.items ?? []), ...more.flatMap((c) => (c.status === "not-run" ? [] : [{ title: c.title, status: c.status }]))];
  const notMade = [...(design.geometry?.notChecked ?? []).map((why) => ({ en: why, ar: "فحص هندسي تعذّر إجراؤه" })), ...more.filter((c) => c.status === "not-run").map((c) => c.title)];
  const counts = { pass: 0, review: 0, fail: 0 };
  for (const i of items) counts[i.status]++;
  const status: OverallStatus = !items.length ? "not-run" : counts.fail ? "fail" : counts.review || notMade.length ? "review" : "pass";
  const of = (s: "fail" | "review") => items.filter((i) => i.status === s).map((i) => i.title);
  const text: Record<OverallStatus, { line: CheckStatus["line"]; note: CheckStatus["note"] }> = {
    fail: {
      line: { en: `AUTOMATED CHECKS: ${counts.fail} FAILED`, ar: `الفحوص الآلية: ${counts.fail} غير سليم` },
      note: { en: "RESULTS NOT RELIABLE — CORRECT BEFORE ANY USE", ar: "النتائج غير موثوقة — تُصحَّح قبل أي استخدام" },
    },
    review: {
      line: counts.review ? { en: `AUTOMATED CHECKS: ${counts.review} FOR REVIEW`, ar: `الفحوص الآلية: ${counts.review} للمراجعة` } : { en: `AUTOMATED CHECKS: ${notMade.length} NOT MADE`, ar: `الفحوص الآلية: ${notMade.length} لم يُجرَ` },
      note: { en: "ITEMS AWAIT THE ENGINEER'S REVIEW", ar: "بنود بانتظار مراجعة المهندس" },
    },
    pass: {
      line: { en: "AUTOMATED CHECKS: PASSED", ar: "الفحوص الآلية: سليمة" },
      note: { en: "STILL TO BE REVIEWED BY THE ENGINEER", ar: "وما زال يلزم مراجعة المهندس" },
    },
    "not-run": {
      line: { en: "AUTOMATED CHECKS: NOT RUN", ar: "الفحوص الآلية: لم تُجرَ" },
      note: { en: "NOTHING HERE HAS BEEN CHECKED", ar: "لم يُفحص شيء في هذا المخرج" },
    },
  };
  return { status, counts, ...text[status], notApproval: NOT_AN_APPROVAL, failed: of("fail").slice(0, 6), review: of("review").slice(0, 6), notMade };
}

/** the verdict as plain text lines for a file's head: Arabic first, then English */
export function statusLines(s: CheckStatus): { ar: string; en: string } {
  return {
    ar: `${s.line.ar} — ${s.note.ar} — ${s.notApproval.ar}${s.failed.length ? ` — غير السليم: ${s.failed.map((f) => f.ar).join("؛ ")}` : ""}${s.notMade.length ? ` — لم يُجرَ: ${s.notMade.length}` : ""}`,
    en: `${s.line.en} — ${s.note.en} — ${s.notApproval.en}${s.failed.length ? ` — failed: ${s.failed.map((f) => f.en).join("; ")}` : ""}${s.notMade.length ? ` — not made: ${s.notMade.length}` : ""}`,
  };
}
