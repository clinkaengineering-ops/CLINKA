"use client";

import { useMemo, useState } from "react";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";
import { buildModel } from "../engine/buildingModel";
import type { FootingDesign, RaftDesign } from "../engine/footings";
import { findIssues, type Issue, type Severity } from "../engine/issues";
import { concreteSolids, edgePieces, floorDetail } from "../engine/solids";
import type { DesignInputs, DesignResult, Layout } from "../engine/types";
import type { EditorFloor } from "./EditorWorkspace";

const TONE: Record<Severity, string> = {
  critical: "bg-rose-600 text-white",
  major: "bg-amber-500 text-slate-950",
  minor: "bg-slate-300 text-slate-900 dark:bg-slate-600 dark:text-slate-100",
};
const LEVELS: Severity[] = ["critical", "major", "minor"];

/** The faults of the whole building, one by one (issues.ts): a click opens the floor and marks the place. */
export function IssuesPanel({ floors, layout, design, inputs, footings, raft, at, onGo, onClose, waiting }: {
  floors: EditorFloor[];
  layout: Layout;
  design: DesignResult;
  inputs: DesignInputs;
  footings?: FootingDesign[];
  raft: RaftDesign | null;
  /** the fault being looked at */
  at: string | null;
  onGo: (i: Issue) => void;
  onClose: () => void;
  /** edits wait for the design: the list is of the design before them */
  waiting: boolean;
}) {
  const { t, lang } = useI18n();
  const L = lang === "ar" ? "ar" : "en";
  const [floor, setFloor] = useState("");
  const list = useMemo(() => {
    try {
      const model = buildModel(layout, design, inputs);
      const solids = concreteSolids(model, footings ?? [], raft, layout.openings ?? [], (f) => edgePieces(layout, design, f), floorDetail(layout, design, inputs));
      return findIssues(floors.map((f) => ({ slab: Number(f.id), layout: f.layout, sloped: f.design.slopedBeams ?? [], flat: f.design.system === "flat" })), { model, solids, layout, design });
    } catch {
      return null; // never an empty list that reads as "no faults"
    }
  }, [floors, layout, design, inputs, footings, raft]);
  const shown = (list ?? []).filter((i) => !floor || String(i.floor) === floor);
  const title = (k: number) => floors.find((f) => f.id === String(k))?.title[L] ?? t("st.is.building");
  return (
    <div className="flex w-[300px] shrink-0 flex-col border-s border-slate-200 bg-white text-sm xl:w-[340px] dark:border-slate-800 dark:bg-slate-900" role="region" aria-label={t("st.is.title")}>
      <div className="border-b border-slate-200 p-3 dark:border-slate-700">
        <div className="flex items-center justify-between gap-2">
          <p className="font-bold">{t("st.is.title")}</p>
          <button type="button" className="rounded px-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800" onClick={onClose} aria-label={t("st.ed.close")}>✕</button>
        </div>
        {waiting && <p className="mt-1 text-xs font-semibold text-amber-700 dark:text-amber-300">{t("st.is.waiting")}</p>}
        {list && (
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
            {LEVELS.map((s) => <span key={s} className={cn("rounded-full px-2 py-0.5 font-semibold", TONE[s])}>{t(`st.is.${s}`)}: {shown.filter((i) => i.severity === s).length}</span>)}
            <select value={floor} onChange={(e) => setFloor(e.target.value)} aria-label={t("st.ed.floor")} className="ms-auto max-w-[170px] rounded-md border border-slate-300 bg-white px-1 py-0.5 dark:border-slate-700 dark:bg-slate-900">
              <option value="">{t("st.is.allFloors")}</option>
              {[...floors].reverse().map((f) => <option key={f.id} value={f.id}>{f.title[L]}</option>)}
            </select>
          </div>
        )}
      </div>
      <ul className="min-h-0 flex-1 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
        {shown.map((i) => (
          <li key={i.key}>
            <button type="button" onClick={() => onGo(i)} aria-pressed={at === i.key} className={cn("block w-full p-3 text-start hover:bg-slate-50 dark:hover:bg-slate-800/60", at === i.key && "bg-teal-50 dark:bg-teal-500/10")}>
              <span className="flex flex-wrap items-center gap-2">
                <span className={cn("rounded px-1.5 py-0.5 text-[10px] font-bold", TONE[i.severity])}>{t(`st.is.${i.severity}`)}</span>
                <b>{t(`st.is.k.${i.kind}`)}</b>
                <span dir="ltr" className="font-mono text-xs">{i.elements.slice(0, 6).join(", ")}{i.elements.length > 6 ? ` +${i.elements.length - 6}` : ""}</span>
              </span>
              <span className="mt-0.5 block text-xs text-slate-500">
                {title(i.floor)}
                {i.at && <span dir="ltr"> · ({(i.at.x / 1000).toFixed(2)}, {(i.at.y / 1000).toFixed(2)}) m</span>}
              </span>
              <span className="mt-1 block text-xs leading-relaxed text-slate-700 dark:text-slate-200">{t(`st.is.why.${i.kind}`, i.v)}</span>
              <span className="mt-1 block text-xs leading-relaxed text-teal-800 dark:text-teal-300">{t("st.is.fix")}: {t(`st.is.fix.${i.kind}`)}</span>
              <span className="mt-1 block text-[11px] text-slate-500">{t(i.safe ? "st.is.safe" : "st.is.judge")}</span>
            </button>
          </li>
        ))}
        {!list && <li className="p-3 text-xs font-semibold text-rose-700 dark:text-rose-300">{t("st.is.failed")}</li>}
        {list && !shown.length && <li className="p-3 text-xs">{t("st.is.none")}</li>}
      </ul>
      <p className="border-t border-slate-200 p-3 text-[11px] leading-relaxed text-slate-500 dark:border-slate-700">{t("st.is.note")}</p>
    </div>
  );
}
