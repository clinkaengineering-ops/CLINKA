// The quality report as a table, for the package: every gate, every check with its numbers, every fault with its cause.
import { causeOf, findings } from "./defects";
import { milestones } from "./milestones";
import type { QualityRun } from "./run";

/** `t` gives the page's words: st.q.gate.*, st.q.s.*, st.q.v.* and st.q.csv.* */
export function qualityCsv(run: QualityRun, t: (k: string) => string, lang: "ar" | "en", sheets = 0): string {
  const rows: (string | number)[][] = [[t("st.q.csv.title")], [t("st.q.note")], [], [t("st.q.csv.gate"), t("st.q.csv.status"), t("st.q.csv.held")]];
  for (const g of run.report.gates) rows.push([t(`st.q.gate.${g.id}`), t(`st.q.s.${g.status}`), g.heldBy ? t(`st.q.gate.${g.heldBy}`) : ""]);
  // where the project stands, step by step (milestones.ts)
  rows.push([], [t("st.q.ms.title"), t("st.q.csv.status")]);
  milestones(run.report, { sheets }).forEach((m, k) => rows.push([`${k + 1}. ${t(`st.q.ms.${m.id}`)}`, m.status === "required" || m.status === "not-given" ? t(`st.q.ms.s.${m.status}`) : m.kind === "made" ? t(m.status === "pass" ? "st.q.ms.s.done" : "st.q.ms.s.not-done") : t(`st.q.s.${m.status}`)]));
  rows.push([], [t("st.q.csv.gate"), t("st.q.csv.check"), t("st.q.csv.status"), t("st.q.csv.detail")]);
  for (const c of run.report.checks) rows.push([t(`st.q.gate.${c.gate}`), c.title[lang], t(`st.q.v.${c.verdict}`), c.detail]);
  rows.push([], [t("st.q.csv.fault"), t("st.q.csv.severity"), t("st.q.csv.floor"), t("st.q.csv.elements"), t("st.q.csv.detail"), t("st.q.csv.cause"), t("st.q.csv.fix"), t("st.q.csv.class")]);
  for (const f of findings(run)) {
    const c = causeOf(f.source);
    rows.push([f.title[lang], t(`st.is.${f.severity}`), f.floor || "", f.elements.join(" "), f.detail, c.module, c.fix[lang], t(`st.q.cls.${c.cls}`)]);
  }
  // a cell that starts with = + - @ would be run as a formula by a spreadsheet
  const cell = (v: string | number) => (typeof v === "number" ? String(v) : `"${(/^[=+\-@]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`);
  return "\uFEFF" + rows.map((r) => r.map(cell).join(",")).join("\r\n");
}
