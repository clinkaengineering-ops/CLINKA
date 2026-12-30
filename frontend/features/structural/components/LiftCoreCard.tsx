"use client";

import { useState } from "react";
import { useI18n } from "@/i18n";
import { CORE_DEFAULT, CORE_THICKNESS, LIFT_SIDES, answerFor, doorSide, liftsToAsk, type LiftCore, type LiftSide } from "../engine/liftCore";
import type { Layout, Pt, Wall } from "../engine/types";

type Opening = NonNullable<Layout["openings"]>[number];
export type SayLiftCore = (at: Pt, said: Omit<LiftCore, "at"> | undefined) => void;

const BTN = "rounded-lg border px-3 py-1.5 text-xs font-semibold";
const FIELD = "ms-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-xs dark:border-slate-600 dark:bg-slate-900";

/** One lift: are the walls round it concrete, on which side is its door, how thick are they (liftCore.ts). */
export function LiftCoreForm({ opening, walls, said, onSay }: { opening: Opening; walls: Wall[]; said: LiftCore | undefined; onSay: SayLiftCore }) {
  const { t } = useI18n();
  const drawn = doorSide(opening, walls);
  const [open, setOpen] = useState<LiftSide | "">(said?.open ?? drawn ?? ""), [thick, setThick] = useState(said?.t ?? CORE_DEFAULT);
  const same = said?.concrete && said.open === open && said.t === thick;
  return (
    <div className="mt-2 space-y-2 text-xs" data-testid="lift-core">
      <div className="flex flex-wrap items-center gap-3">
        <label>
          {t("st.lift.door")}
          <select className={FIELD} value={open} onChange={(e) => setOpen(e.target.value as LiftSide | "")}>
            {!open && <option value="">{t("st.lift.pick")}</option>}
            {LIFT_SIDES.map((s) => <option key={s} value={s}>{t(`st.lift.side.${s}`)}</option>)}
          </select>
        </label>
        <label>
          {t("st.lift.t")}
          <select className={FIELD} value={thick} onChange={(e) => setThick(Number(e.target.value))}>
            {CORE_THICKNESS.map((v) => <option key={v} value={v}>{t("st.lift.cm", { n: v / 10 })}</option>)}
          </select>
        </label>
      </div>
      {!said && <p className="text-slate-500">{t(drawn ? "st.lift.door.read" : "st.lift.door.unread")}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={!open || same} onClick={() => open && onSay(opening.at, { concrete: true, open, t: thick })} className={`${BTN} border-teal-600 bg-teal-600 text-white disabled:opacity-50`}>
          {t(said?.concrete ? "st.lift.change" : "st.lift.yes")}
        </button>
        {!said && opening.lift && <button type="button" onClick={() => onSay(opening.at, { concrete: false })} className={`${BTN} border-slate-400`}>{t("st.lift.no")}</button>}
        {said && <button type="button" onClick={() => onSay(opening.at, undefined)} className={`${BTN} border-slate-400`}>{t("st.lift.undo")}</button>}
      </div>
    </div>
  );
}

/** The question itself, under the results: for a building of more than four floors with a lift and no concrete core. */
export function LiftCoreCard({ layout, walls, floors, answers, onSay }: { layout: Layout; walls: Wall[]; floors: number; answers: LiftCore[] | undefined; onSay: SayLiftCore }) {
  const { t } = useI18n();
  const lifts = liftsToAsk(layout, answers, floors);
  if (!lifts.length) return null;
  return (
    <div className="rounded-lg border border-sky-300 bg-sky-50 p-3 text-sm dark:border-sky-500/40 dark:bg-sky-500/10" data-testid="lift-core-question">
      <p className="font-semibold">{t("st.lift.ask")}</p>
      <p className="mt-0.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">{t("st.lift.why")}</p>
      {lifts.map((o) => (
        <div key={`${o.at.x},${o.at.y}`} className="mt-2">
          <p className="text-xs font-semibold">{t("st.lift.size", { w: (o.w / 1000).toFixed(2), h: (o.h / 1000).toFixed(2) })}</p>
          <LiftCoreForm opening={o} walls={walls} said={answerFor(o, answers)} onSay={onSay} />
        </div>
      ))}
    </div>
  );
}
