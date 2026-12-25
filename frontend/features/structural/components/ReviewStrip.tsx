"use client";

import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";

/**
 * Where the model stands, in four steps:
 *
 *   1 the model is ready (the file read, the geometry taken from it, the model made and designed) — the platform's
 *   2 the engineer's review and corrections — the engineer's word
 *   3 the platform's checks on the model AS IT IS NOW — never the engineer's to tick
 *   4 the engineer's approval, only when 2 and 3 hold and no notice is left unanswered
 *
 * Any edit takes the model back to 2. What stands in the way is said by name, with a button that goes to it.
 * The approval says the model is what the engineer meant. It does not say the structure is safe.
 */
export interface ReviewState {
  /** the engineer said the review and the corrections are finished — for the model as it is now */
  done: boolean;
  /** the engineer approved the model as it is now */
  approved: boolean;
  /** the platform's checks pass on the model as it is now (no failed geometry or validation check) */
  validated: boolean;
  /** failed checks, when not validated */
  fails: number;
  /** an edit was made and the design is being done again */
  redesigning: boolean;
  /** notices the engineer has not answered yet (unusual results, columns that do not run through) */
  unanswered: number;
  /** ends of beams off the grid that rest on nothing: the model is not approved with one */
  openEnds: number;
}

interface Props {
  state: ReviewState;
  onDone: (v: boolean) => void;
  onApprove: (v: boolean) => void;
  /** go to what stands in the way */
  onGo: (why: "notices" | "checks" | "ends") => void;
  compact?: boolean;
}

export function ReviewStrip({ state, onDone, onApprove, onGo, compact }: Props) {
  const { t } = useI18n();
  const canApprove = state.done && state.validated && state.unanswered === 0 && !state.redesigning && state.openEnds === 0;
  // each state: done, the one in hand, failed, or still to come
  const st: ("ok" | "now" | "bad" | "wait")[] = [
    "ok",
    state.done ? "ok" : "now",
    state.redesigning ? "wait" : state.validated ? "ok" : "bad",
    state.approved ? "ok" : canApprove ? "now" : "wait",
  ];
  const why = state.redesigning ? "redesigning" : !state.done ? "review" : !state.validated ? "checks" : state.openEnds > 0 ? "ends" : state.unanswered > 0 ? "notices" : null;
  /** what can be gone to and settled now, whether the review is finished or not */
  const todo = ([["checks", state.redesigning ? 0 : state.fails], ["ends", state.openEnds], ["notices", state.unanswered]] as const).filter(([, n]) => n > 0);
  return (
    <div className={cn("flex flex-wrap items-center gap-x-3 gap-y-2 text-xs", compact ? "px-3 py-1.5" : "p-3")} role="group" aria-label={t("st.rv.title")}>
      <ol className="flex flex-wrap items-center gap-1">
        {st.map((s, k) => (
          <li
            key={k}
            title={t(`st.rv.s${k + 1}.tip`)}
            className={cn(
              "flex items-center gap-1 rounded-full border px-2 py-0.5",
              s === "ok" && "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-500/10 dark:text-emerald-200",
              s === "now" && "border-amber-400 bg-amber-50 font-semibold text-amber-900 dark:border-amber-500/50 dark:bg-amber-500/10 dark:text-amber-100",
              s === "bad" && "border-rose-400 bg-rose-50 font-semibold text-rose-800 dark:border-rose-500/50 dark:bg-rose-500/10 dark:text-rose-200",
              s === "wait" && "border-slate-200 text-slate-400 dark:border-slate-700 dark:text-slate-500",
            )}
          >
            <span aria-hidden="true">{s === "ok" ? "✓" : s === "bad" ? "✕" : k + 1}</span>
            <span>{t(`st.rv.s${k + 1}`)}{k === 2 && s === "bad" ? ` (${state.fails})` : ""}</span>
          </li>
        ))}
      </ol>
      <span className="flex flex-wrap items-center gap-2">
        {!state.done ? (
          <button type="button" onClick={() => onDone(true)} className="rounded-md border border-amber-500 bg-amber-500 px-2.5 py-1 font-semibold text-white hover:bg-amber-600">
            {t("st.rv.done")}
          </button>
        ) : !state.approved ? (
          <>
            <button
              type="button"
              disabled={!canApprove}
              onClick={() => onApprove(true)}
              title={why ? t(`st.rv.why.${why}`, { n: why === "ends" ? state.openEnds : state.unanswered }) : undefined}
              className="rounded-md border border-emerald-600 bg-emerald-600 px-2.5 py-1 font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:border-slate-300 disabled:bg-slate-200 disabled:text-slate-500 dark:disabled:border-slate-700 dark:disabled:bg-slate-800"
            >
              {t("st.rv.approve")}
            </button>
            <button type="button" onClick={() => onDone(false)} className="text-slate-500 underline">{t("st.rv.undone")}</button>
          </>
        ) : (
          <button type="button" onClick={() => onApprove(false)} className="text-slate-500 underline">{t("st.rv.unapprove")}</button>
        )}
        {todo.map(([k, n]) => (
          <button key={k} type="button" onClick={() => onGo(k)} className={cn("rounded-md border px-2.5 py-1 font-semibold", k === "checks" ? "border-rose-500 text-rose-700 hover:bg-rose-50 dark:text-rose-300 dark:hover:bg-rose-500/10" : "border-amber-500 text-amber-800 hover:bg-amber-50 dark:text-amber-200 dark:hover:bg-amber-500/10")}>
            ⚠ {t(`st.rv.go.${k}`, { n })}
          </button>
        ))}
      </span>
      {!compact && <p className="w-full text-[11px] leading-relaxed text-slate-500">{t(state.approved ? "st.rv.approved.note" : "st.rv.note")}</p>}
    </div>
  );
}
