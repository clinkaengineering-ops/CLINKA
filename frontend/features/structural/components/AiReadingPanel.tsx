"use client";

import { useState } from "react";
import { Button } from "@/components/UI";
import { useI18n } from "@/i18n";
import type { AiReading } from "../aiReading.api";

export type AiState =
  | { status: "idle" }
  | { status: "busy" }
  | { status: "done"; reading: AiReading }
  | { status: "error"; reason: "signin" | "limit" | "unavailable" | "failed" };

/** the kind of failure, from the server's status code */
export function aiErrorReason(err: unknown): "signin" | "limit" | "unavailable" | "failed" {
  const status = (err as { response?: { status?: number } })?.response?.status;
  return status === 401 || status === 403 ? "signin" : status === 429 ? "limit" : status === 503 ? "unavailable" : "failed";
}

/**
 * Asks an AI model to look at the drawing — only when the engineer presses the
 * button, after reading what is sent and where. Its answers are suggestions:
 * the engineer applies them with a click and can change every one.
 */
export function AiReadingPanel({
  what,
  state,
  count,
  onAsk,
  onApply,
  applied,
  details,
  className = "",
}: {
  /** what is being asked about: the file's sheets, or the plan's layers */
  what: "sheets" | "layers";
  state: AiState;
  /** how many answers differ from the platform's own reading (0: nothing to apply) */
  count: number;
  onAsk: () => void;
  onApply: () => void;
  applied: boolean;
  /** the answers, one a line, where they are not shown elsewhere on the page */
  details?: string[];
  className?: string;
}) {
  const { t } = useI18n();
  const [agreed, setAgreed] = useState(false);
  return (
    <div className={`rounded-xl border border-violet-300 bg-violet-50 p-4 text-sm text-violet-950 dark:border-violet-500/40 dark:bg-violet-500/10 dark:text-violet-100 ${className}`}>
      <p className="font-bold">{t(`st.ai.${what}.title`)}</p>
      <p className="mt-1">{t(`st.ai.${what}.intro`)}</p>
      {state.status !== "done" && (
        <>
          <label className="mt-3 flex cursor-pointer items-start gap-2 text-xs">
            <input type="checkbox" className="mt-0.5" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
            <span>{t("st.ai.consent")}</span>
          </label>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <Button size="sm" onClick={onAsk} disabled={!agreed || state.status === "busy"}>
              {state.status === "busy" ? t("st.ai.busy") : t(`st.ai.${what}.ask`)}
            </Button>
            {state.status === "error" && <span role="alert" className="font-semibold text-red-700 dark:text-red-300">{t(`st.ai.err.${state.reason}`)}</span>}
          </div>
        </>
      )}
      {state.status === "done" && (
        <div className="mt-3 space-y-2">
          <p role="status" className="font-semibold">
            {applied && count === 0 ? `✓ ${t("st.ai.applied")}` : count > 0 ? t(`st.ai.${what}.differs`, { n: count }) : t(`st.ai.${what}.agrees`)}
          </p>
          {details && details.length > 0 && (
            <ul className="list-disc space-y-0.5 ps-5 text-xs" dir="auto">
              {details.map((d, i) => <li key={i}>{d}</li>)}
            </ul>
          )}
          {state.reading.remarks.length > 0 && (
            <div>
              <p className="font-semibold">{t("st.ai.remarks")}</p>
              <ul className="mt-1 list-disc space-y-0.5 ps-5" dir="auto">
                {state.reading.remarks.map((r, i) => <li key={i}>{r}</li>)}
              </ul>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-3">
            {count > 0 && (
              <Button size="sm" onClick={onApply} disabled={applied}>
                {applied ? `✓ ${t("st.ai.applied")}` : t("st.ai.apply", { n: count })}
              </Button>
            )}
            <span className="text-xs opacity-80">{t("st.ai.note")}</span>
          </div>
        </div>
      )}
    </div>
  );
}
