"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Card } from "@/components/UI";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";
import type { LayoutEdits } from "../engine/edits";
import { safeCorrections } from "../engine/quality/corrections";
import { QUALITY_VERSION, metrics, recurring, type Defect } from "../engine/quality/defects";
import type { QualityContext } from "../engine/quality/independent";
import { milestones, type MilestoneStatus } from "../engine/quality/milestones";
import { heldBy, runQuality, type QualityRun } from "../engine/quality/run";
import type { CheckVerdict, GateId, GateStatus } from "../engine/quality/types";
import { changedStages, stageHashes, type Version } from "../engine/quality/versions";
import type { DesignInputs } from "../engine/types";
import { record, type QualityHistory } from "./qualityStore";

const TONE: Record<GateStatus, string> = {
  pass: "bg-emerald-600 text-white",
  warn: "bg-sky-600 text-white",
  review: "bg-amber-500 text-slate-950",
  blocked: "bg-rose-600 text-white",
  "not-validated": "bg-slate-300 text-slate-900 dark:bg-slate-600 dark:text-slate-100",
};
const V_TONE: Record<CheckVerdict, GateStatus> = { pass: "pass", warn: "warn", review: "review", fail: "blocked", "not-run": "not-validated" };
const RANK: Record<CheckVerdict, number> = { fail: 0, review: 1, warn: 2, "not-run": 3, pass: 4 };
const SEV = { critical: 0, major: 1, minor: 2 };
const FIRST = 12;

/**
 * The quality of one design (engine/quality): its gates, its faults with their causes, its versions, and how the
 * projects of this browser do. It checks a moment after the design is made, and not while edits wait.
 */
export function QualityPanel({ ctx, sample, projectOf, name, edits, inputs, onHeld, onGo, onRestore, onCorrect, onExport }: {
  ctx: QualityContext;
  /** a sample: looked at and not kept */
  sample: boolean;
  /** the project it is written down under */
  projectOf: () => string;
  name: string;
  edits: LayoutEdits;
  inputs: DesignInputs;
  /** failed checks the platform's own two lists do not carry: the model is not approved with one */
  onHeld: (n: number, run: QualityRun) => void;
  onGo: (floor: number, id: string) => void;
  onRestore: (v: Version) => void;
  onCorrect: (e: LayoutEdits) => void;
  onExport: (json: string) => void;
}) {
  const { t, lang } = useI18n();
  const L = lang === "ar" ? "ar" : "en";
  const [run, setRun] = useState<{ of: QualityContext; r: QualityRun } | null>(null);
  const [past, setPast] = useState<QualityHistory | null>(null);
  const [kept, setKept] = useState(true);
  const [gate, setGate] = useState<GateId | null>(null);
  const [more, setMore] = useState(false);
  const latest = useRef({ onHeld, projectOf, name, edits, inputs });
  useEffect(() => { latest.current = { onHeld, projectOf, name, edits, inputs }; });

  useEffect(() => {
    if (ctx.stale) return;
    let on = true;
    const timer = window.setTimeout(() => {
      const r = runQuality(ctx), now = latest.current;
      setRun({ of: ctx, r });
      now.onHeld(heldBy(r.report).length, r);
      if (sample) { setPast(null); return; }
      const hashes = stageHashes({ walls: ctx.read?.walls ?? [], segments: ctx.read?.drawing.segments.length ?? 0, inputs: now.inputs, edits: now.edits, layout: ctx.layout, design: ctx.design, set: ctx.set });
      record(now.projectOf(), now.name, r, { at: Date.now(), hashes, overall: r.report.overall, edits: now.edits, inputs: now.inputs }, QUALITY_VERSION)
        .then((h) => { if (on) { setPast(h); setKept(true); } }, () => { if (on) setKept(false); });
    }, 700);
    return () => { on = false; window.clearTimeout(timer); };
  }, [ctx, sample]);

  const copies = useMemo(() => safeCorrections(edits), [edits]);
  const report = run?.r.report ?? null, old = !!run && (run.of !== ctx || !!ctx.stale);
  const defects = useMemo(() => [...(past?.defects ?? [])].filter((d) => d.status !== "resolved").sort((a, b) => SEV[a.severity] - SEV[b.severity] || a.floor - b.floor), [past]);
  const m = useMemo(() => (past ? metrics(past.everyDefect, past.runs) : null), [past]);
  const again = useMemo(() => (past ? recurring(past.everyDefect) : []), [past]);
  const shownGate = report?.gates.find((g) => g.id === gate) ?? null;
  const day = (ms: number) => new Date(ms).toLocaleString(lang === "ar" ? "ar-EG" : "en-GB", { dateStyle: "short", timeStyle: "short" });
  const pct = (v: number | null) => (v === null ? t("st.q.m.none") : `${Math.round(v * 100)}%`);

  if (!report) return <Card className="p-5 text-sm text-slate-500">{t(ctx.stale ? "st.q.waiting" : "st.q.running")}</Card>;
  return (
    <div className="space-y-5">
      <Card className="p-5">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-semibold">{t("st.q.title")}</h3>
          <span className={cn("rounded-full px-2.5 py-0.5 text-xs font-bold", TONE[old ? "not-validated" : report.overall])}>{t(`st.q.s.${old ? "not-validated" : report.overall}`)}</span>
        </div>
        <p className="mt-1 text-xs text-slate-500">{t("st.q.note")}</p>
        {old && <p className="mt-2 text-sm font-semibold text-amber-700 dark:text-amber-300">{t("st.q.waiting")}</p>}
        <ol className={cn("mt-4 grid gap-2 sm:grid-cols-3 lg:grid-cols-9", old && "opacity-50")}>
          {report.gates.map((g, k) => (
            <li key={g.id}>
              <button type="button" aria-expanded={gate === g.id} onClick={() => setGate(gate === g.id ? null : g.id)} className={cn("flex h-full w-full flex-col items-start gap-1.5 rounded-lg border p-2 text-start text-xs hover:border-brand-teal", gate === g.id ? "border-brand-teal" : "border-slate-200 dark:border-slate-700")}>
                <span className="font-semibold">{k + 1}. {t(`st.q.gate.${g.id}`)}</span>
                <span className={cn("rounded px-1.5 py-0.5 text-[11px] font-bold", TONE[g.status])}>{t(`st.q.s.${g.status}`)}</span>
              </button>
            </li>
          ))}
        </ol>
        {/* where the project stands, step by step: made is one line, verified another, and construction is never approved here */}
        <h4 className="mt-5 text-sm font-semibold">{t("st.q.ms.title")}</h4>
        <p className="text-xs text-slate-500">{t("st.q.ms.note")}</p>
        <ol data-testid="milestones" className={cn("mt-2 grid gap-1.5 text-sm sm:grid-cols-2", old && "opacity-50")}>
          {milestones(report, { sheets: ctx.set?.sheets.length ?? 0 }).map((m, k) => {
            const s: MilestoneStatus = old && m.kind !== "approval" && m.kind !== "review" ? "not-validated" : m.status;
            return (
              <li key={m.id} data-step={m.id} data-status={s} className="flex items-baseline justify-between gap-2 rounded-lg border border-slate-200 px-2.5 py-1.5 dark:border-slate-700">
                <span>{k + 1}. {t(`st.q.ms.${m.id}`)}</span>
                <span className={cn("shrink-0 rounded px-1.5 py-0.5 text-[11px] font-bold", TONE[s === "required" ? "review" : s === "not-given" ? "not-validated" : s])}>
                  {s === "required" || s === "not-given" ? t(`st.q.ms.s.${s}`) : m.kind === "made" ? t(s === "pass" ? "st.q.ms.s.done" : "st.q.ms.s.not-done") : t(`st.q.s.${s}`)}{m.kind === "review" && m.open > 0 ? ` (${m.open})` : ""}
                </span>
              </li>
            );
          })}
        </ol>
        {shownGate && (
          <div className="mt-3 rounded-lg border border-slate-200 p-3 dark:border-slate-700">
            {shownGate.heldBy && <p className="mb-2 text-xs font-semibold text-rose-700 dark:text-rose-300">{t("st.q.heldBy", { g: t(`st.q.gate.${shownGate.heldBy}`) })}</p>}
            <ul className="space-y-1.5 text-sm">
              {[...shownGate.checks].sort((a, b) => RANK[a.verdict] - RANK[b.verdict]).map((c) => (
                <li key={c.id} className="flex flex-wrap items-baseline gap-2">
                  <span className={cn("rounded px-1.5 py-0.5 text-[10px] font-bold", TONE[V_TONE[c.verdict]])}>{t(`st.q.v.${c.verdict}`)}</span>
                  <span>{c.title[L]}</span>
                  {c.detail && <span dir="ltr" className="text-xs text-slate-500">{c.detail}</span>}
                </li>
              ))}
            </ul>
          </div>
        )}
      </Card>

      {copies.log.length > 0 && (
        <Card className="flex flex-wrap items-center justify-between gap-3 border-sky-300 p-5 dark:border-sky-900">
          <div>
            <h3 className="font-semibold">{t("st.q.fix.title", { n: copies.log.length })}</h3>
            <p className="text-xs text-slate-500">{t("st.q.fix.hint")}</p>
          </div>
          <Button size="sm" onClick={() => onCorrect(copies.edits)}>{t("st.q.fix.do")}</Button>
        </Card>
      )}

      {!sample && !kept && <p className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100">{t("st.q.notKept")}</p>}
      {sample && <p className="text-xs text-slate-500">{t("st.q.sample")}</p>}

      {past && (
        <Card className="p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold">{t("st.q.reg.title", { n: defects.length })}</h3>
            <Button size="sm" variant="secondary" onClick={() => onExport(JSON.stringify({ version: QUALITY_VERSION, project: name, defects: past.defects, gates: report.gates.map((g) => ({ id: g.id, status: g.status })) }, null, 1))}>{t("st.q.reg.save")}</Button>
          </div>
          <p className="mt-1 text-xs text-slate-500">{t("st.q.reg.hint")}</p>
          <ul className="mt-3 divide-y divide-slate-100 text-sm dark:divide-slate-800">
            {(more ? defects : defects.slice(0, FIRST)).map((d) => <DefectRow key={d.id} d={d} lang={L} onGo={onGo} />)}
            {!defects.length && <li className="py-2 text-slate-500">{t("st.q.reg.none")}</li>}
          </ul>
          {defects.length > FIRST && <button type="button" className="mt-2 text-sm font-semibold text-brand-teal underline dark:text-electric-400" onClick={() => setMore(!more)}>{more ? t("st.q.less") : t("st.q.more", { n: defects.length - FIRST })}</button>}
        </Card>
      )}

      {past && past.versions.length > 0 && (
        <Card className="p-5">
          <h3 className="font-semibold">{t("st.q.ver.title")}</h3>
          <p className="mt-1 text-xs text-slate-500">{t("st.q.ver.hint")}</p>
          <ul className="mt-3 divide-y divide-slate-100 text-sm dark:divide-slate-800">
            {past.versions.map((v, i) => ({ v, before: past.versions[i - 1] })).reverse().map(({ v, before }, i) => (
              <li key={v.n} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                <b>{t("st.q.ver.n", { n: v.n })}</b>
                <span className="text-xs text-slate-500">{day(v.at)}</span>
                <span className={cn("rounded px-1.5 py-0.5 text-[10px] font-bold", TONE[v.overall])}>{t(`st.q.s.${v.overall}`)}</span>
                <span className="text-xs text-slate-500">{t("st.q.ver.open", { n: v.open })}</span>
                {before && <span className="text-xs text-slate-500">{t("st.q.ver.changed")}: {changedStages(before.hashes, v.hashes).filter((s) => s === "input" || s === "inputs" || s === "edits").map((s) => t(`st.q.st.${s}`)).join(lang === "ar" ? "، " : ", ") || t("st.q.st.engine")}</span>}
                {i === 0 ? <span className="ms-auto text-xs font-semibold">{t("st.q.ver.now")}</span> : <button type="button" className="ms-auto text-xs font-semibold text-brand-teal underline dark:text-electric-400" onClick={() => onRestore(v)}>{t("st.q.ver.back")}</button>}
              </li>
            ))}
          </ul>
        </Card>
      )}

      {m && past && (
        <Card className="p-5">
          <h3 className="font-semibold">{t("st.q.m.title", { n: m.projects })}</h3>
          <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
            {([
              ["total", m.total], ["critical", m.critical], ["open", m.open], ["resolved", m.resolved],
              ["back", m.recurrence === null ? t("st.q.m.none") : `${m.reappeared} (${pct(m.recurrence)})`], ["engineer", pct(m.engineer)],
              ["ms", m.ms === null ? t("st.q.m.none") : t("st.q.m.sec", { n: (m.ms / 1000).toFixed(2) })],
              ["drawings", `${m.gates.drawings ?? 0} / ${m.projects}`],
            ] as const).map(([k, v]) => <div key={k}><dt className="text-xs text-slate-500">{t(`st.q.m.${k}`)}</dt><dd className="font-bold tabular-nums">{v}</dd></div>)}
          </dl>
          {again.length > 0 && (
            <>
              <h4 className="mt-4 text-sm font-semibold">{t("st.q.again")}</h4>
              <ul className="mt-1 space-y-1 text-sm">{again.slice(0, 8).map((r) => <li key={r.source}>{r.title[L]} <span className="text-xs text-slate-500">— {t("st.q.again.in", { p: r.projects, n: r.count })}</span></li>)}</ul>
            </>
          )}
          <p className="mt-3 text-xs text-slate-500">{t("st.q.m.notMeasured")}</p>
        </Card>
      )}
    </div>
  );
}

function DefectRow({ d, lang, onGo }: { d: Defect; lang: "ar" | "en"; onGo: (floor: number, id: string) => void }) {
  const { t } = useI18n();
  return (
    <li className="py-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className={cn("rounded px-1.5 py-0.5 text-[10px] font-bold", TONE[d.severity === "critical" ? "blocked" : d.severity === "major" ? "review" : "not-validated"])}>{t(`st.is.${d.severity}`)}</span>
        <b>{d.title[lang]}</b>
        {d.elements.length > 0 && <span dir="ltr" className="font-mono text-xs">{d.elements.slice(0, 6).join(", ")}{d.elements.length > 6 ? ` +${d.elements.length - 6}` : ""}</span>}
        {d.floor > 0 && <span className="text-xs text-slate-500">{t("st.q.reg.floor", { n: d.floor })}</span>}
        {d.status === "reappeared" && <span className="rounded bg-rose-100 px-1.5 text-[11px] font-semibold text-rose-800 dark:bg-rose-500/20 dark:text-rose-200">{t("st.q.reg.back")}</span>}
        {d.method === "issues" && d.elements[0] && <button type="button" className="ms-auto text-xs font-semibold text-brand-teal underline dark:text-electric-400" onClick={() => onGo(d.floor, d.elements[0])}>{t("st.q.reg.show")}</button>}
      </div>
      <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">{t("st.q.reg.impact")}: {d.impact[lang]}. {t("st.is.fix")}: {d.fix[lang]}.</p>
      <p className="mt-0.5 text-[11px] text-slate-500">{t(`st.q.cls.${d.cls}`)} · <span dir="ltr">{d.id} · {d.module}{d.detail ? ` · ${d.detail}` : ""}</span></p>
    </li>
  );
}
