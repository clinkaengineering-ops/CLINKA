"use client";

// "Where are we & what do I do now?" — the project's steps with the current
// one highlighted, and a clear instruction for whoever is looking (client or
// engineer). Shown on the project page and next to the chat.
import { IconAlert, IconCheck, IconClock } from "@/components/Icons";
import { useI18n } from "@/i18n";
import { cn } from "@/utils/cn";
import { getProjectStage, type StageInput, type Viewer } from "../utils/projectStage";

export function ProjectStepsTracker({
  viewer,
  compact = false,
  action,
  ...input
}: StageInput & {
  viewer: Viewer;
  /** narrow layout (chat side panel) */
  compact?: boolean;
  /** optional button for the current step (e.g. "Pay now") */
  action?: React.ReactNode;
}) {
  const { t, lang } = useI18n();
  const stage = getProjectStage(input);
  const myTurn = stage.turn === viewer;
  const mustWait = viewer === "engineer" && stage.engineerMustWait && stage.current === "payment";
  const deadline =
    stage.current === "review" && input.reviewDeadline
      ? new Date(input.reviewDeadline).toLocaleDateString(lang === "ar" ? "ar-EG" : "en-US", {
          day: "numeric",
          month: "long",
        })
      : null;

  return (
    <section
      aria-label={t("stage.title")}
      className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
    >
      <p className="text-xs font-bold uppercase tracking-wider text-slate-500">{t("stage.title")}</p>

      {/* Steps */}
      <ol className={cn("mt-3 gap-2", compact ? "flex flex-col" : "grid grid-cols-3 sm:grid-cols-6")}>
        {stage.steps.map((s, i) => (
          <li
            key={s.id}
            aria-current={s.state === "current" ? "step" : undefined}
            className={cn("flex items-center gap-2", !compact && "sm:flex-col sm:text-center")}
          >
            <span
              className={cn(
                "flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold",
                s.state === "done" && "bg-emerald-500 text-white",
                s.state === "current" && "bg-brand-copper text-white ring-4 ring-brand-copper/20",
                s.state === "upcoming" && "bg-slate-100 text-slate-400 dark:bg-slate-800",
              )}
            >
              {s.state === "done" ? <IconCheck width={14} height={14} /> : i + 1}
            </span>
            <span
              className={cn(
                "text-xs leading-tight",
                s.state === "current" ? "font-bold text-slate-900 dark:text-white" : "text-slate-500",
              )}
            >
              {t(`stage.step.${s.id}`)}
            </span>
          </li>
        ))}
      </ol>

      {/* What you need to do now */}
      <div
        className={cn(
          "mt-4 flex gap-3 rounded-xl border p-3 text-sm",
          mustWait
            ? "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200"
            : myTurn
              ? "border-brand-copper/40 bg-brand-copper/10 text-slate-900 dark:text-white"
              : "border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-800 dark:bg-slate-950/50 dark:text-slate-300",
        )}
      >
        <span className="mt-0.5 shrink-0">
          {mustWait ? <IconAlert width={18} height={18} /> : myTurn ? <IconCheck width={18} height={18} /> : <IconClock width={18} height={18} />}
        </span>
        <div className="min-w-0 space-y-2">
          <p className="font-bold">
            {mustWait ? t("stage.label.wait") : myTurn ? t("stage.label.yourTurn") : t("stage.label.waiting")}
          </p>
          <p className="leading-6">{t(stage.todoKey[viewer])}</p>
          {deadline && viewer === "client" && <p className="text-xs font-semibold">{t("stage.review.deadline", { date: deadline })}</p>}
          {myTurn && action}
        </div>
      </div>
    </section>
  );
}
