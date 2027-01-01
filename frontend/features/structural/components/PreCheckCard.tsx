// The file check, shown right after the upload and before the design (engine/preCheck.ts): what was understood of the
// drawing in counts, then every doubt, then a button to go on. It decides nothing and stops nothing by itself — the
// page's own questions and confirmations stay where they are; this card says them together.
import { useState } from "react";
import { Button } from "@/components/UI";
import { useI18n } from "@/i18n";
import type { PreCheckFinding, PreCheckResult } from "../engine/preCheck";

const TONE: Record<PreCheckFinding["level"], string> = {
  stop: "border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-100",
  warn: "border-amber-300/70 bg-amber-50 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100",
  ok: "border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-300",
};
const MARK: Record<PreCheckFinding["level"], string> = { stop: "⛔", warn: "⚠️", ok: "ℹ️" };

export function PreCheckCard({ check, onContinue, onChangeSheet }: { check: PreCheckResult; /** the engineer has read it and goes on to the design's inputs */ onContinue?: () => void; /** back to the sheets, to choose another one */ onChangeSheet?: () => void }) {
  const { t, lang } = useI18n();
  const [seen, setSeen] = useState(false);
  const s = check.summary, stops = check.findings.filter((f) => f.level === "stop"), warns = check.findings.filter((f) => f.level === "warn"), notes = check.findings.filter((f) => f.level === "ok");
  const open = !seen || check.level === "stop";
  const counts: [string, string | number][] = [
    ["walls", s.walls], ["doors", s.doors], ["archColumns", s.archColumns], ["axes", s.axes], ["stairs", s.stairs],
    ...(s.windows ? ([["windows", s.windows]] as [string, number][]) : []),
    ["size", `${s.widthM} × ${s.heightM}`], ["unit", `${s.unit}${s.unitSource === "guessed" ? ` ${t("st.read.guessed")}` : ""}`],
    ...(s.sheets > 1 ? ([["sheets", `${s.plans} / ${s.sheets}`]] as [string, string][]) : []),
  ];
  const line = (f: PreCheckFinding) => (
    <li key={f.code} data-testid={`precheck-${f.code}`} data-level={f.level} className={`rounded-lg border px-3 py-2 text-sm ${TONE[f.level]}`}>
      <span aria-hidden="true">{MARK[f.level]} </span>
      {lang === "ar" ? f.message : f.messageEn}
    </li>
  );
  return (
    <section data-testid="precheck-card" data-level={check.level} aria-label={t("st.pre.title")} className="rounded-xl border border-slate-200 p-4 dark:border-slate-800">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{t("st.pre.title")}</h3>
        <span data-testid="precheck-verdict" className={`rounded-full border px-3 py-0.5 text-xs font-semibold ${TONE[check.level]}`}>
          {check.level === "stop" ? t("st.pre.verdict.stop") : check.level === "warn" ? t("st.pre.verdict.warn", { n: warns.length }) : t("st.pre.verdict.ok")}
        </span>
      </div>
      <p className="mt-1 text-xs text-slate-500" dir="auto">{t("st.pre.understood", { title: s.title })}</p>
      <dl className="mt-2 flex flex-wrap gap-2 text-xs">
        {counts.map(([k, v]) => (
          <div key={k} data-testid={`precheck-count-${k}`} className="rounded-lg bg-slate-100 px-2.5 py-1 dark:bg-slate-800">
            <dt className="inline text-slate-500">{t(`st.pre.count.${k}`)}: </dt>
            <dd className="inline font-semibold" dir="ltr">{v}</dd>
          </div>
        ))}
      </dl>
      {open ? (
        <>
          {stops.length + warns.length > 0 && <ul className="mt-3 space-y-2">{[...stops, ...warns].map(line)}</ul>}
          {notes.length > 0 && <ul className="mt-2 space-y-2">{notes.map(line)}</ul>}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {check.level === "stop" ? (
              <>
                {onChangeSheet && <Button size="sm" variant="secondary" onClick={onChangeSheet}>{t("st.auto.change")}</Button>}
                <a href="#plan-doubt" className="text-sm font-semibold text-rose-700 underline underline-offset-2 dark:text-rose-300">{t("st.pre.toConfirm")}</a>
              </>
            ) : (
              <Button size="sm" variant="secondary"onClick={() => { setSeen(true); onContinue?.(); }}>
                {t(warns.length ? "st.pre.continue.warn" : "st.pre.continue")}
              </Button>
            )}
          </div>
          <p className="mt-2 text-xs text-slate-500">{t("st.pre.note")}</p>
        </>
      ) : (
        <button type="button" className="mt-2 text-xs text-slate-500 underline underline-offset-2" onClick={() => setSeen(false)}>
          {t("st.pre.again", { n: warns.length + notes.length })}
        </button>
      )}
    </section>
  );
}
