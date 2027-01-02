"use client";

import { useState } from "react";
import { useI18n } from "@/i18n";
import { basementHeight, type BuildingQuestion, type BuildingRead } from "../engine/buildingConfirm";
import { poolOf } from "../engine/siteWorks";
import type { DesignInputs } from "../engine/types";

const BTN = "rounded-lg border px-3 py-1.5 text-xs font-semibold";
const ON = "border-teal-600 bg-teal-600 text-white", OFF = "border-slate-400";
const m = (v: number) => (v / 1000).toFixed(2), lv = (v: number) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(2)}`;

/**
 * The building as the file's plans show it, before anything is designed (engine/storeyMap.ts, buildingConfirm.ts):
 * which storey each plan is and by what that is known, a basement, a pool on the roof. What the plans do not settle is
 * asked here once, and the design does not start past an open question.
 */
export function BuildingConfirmCard({ read, open, asked, inputs, setInputs, onStartFrom, designKind, yard, onYard, scale, onScale }: {
  read: BuildingRead; open: BuildingQuestion[]; /** "design" was pressed with a question open */ asked: boolean;
  inputs: DesignInputs; setInputs: (f: (s: DesignInputs) => DesignInputs) => void;
  onStartFrom: (kind: "ground" | "basement") => void; designKind: string | null;
  /** the plot's wall and sunken yard read round the lowest plan, when the columns start from it: its thickness and depth, mm */
  yard?: { t: number; depth: number; ramp: boolean; bridges: number } | null;
  /** design the lowest storey as one open to that yard, with the works round it — or take that back */
  onYard?: (on: boolean) => void;
  /**
   * The size the drawing was read at (engine/drawingScale.ts): the building's extent, mm; a door leaf, mm; the factor
   * applied and what gave it; the doubt, when the doors are not door-sized; `can`: the file can be read again at another size.
   */
  scale?: { w: number; h: number; door?: number; applied?: number; from?: string; doubt?: { door: number; factor?: number; file?: string }; said: boolean; can: boolean } | null;
  onScale?: (f: number | "as-is") => void;
}) {
  const { t } = useI18n();
  const map = read.map, pool = poolOf(inputs);
  const [depth, setDepth] = useState("1.20"), [bad, setBad] = useState(false);
  const [factor, setFactor] = useState(""), [badFactor, setBadFactor] = useState(false), [change, setChange] = useState(false);
  if (!map && !scale) return null;
  const sayFactor = () => {
    const f = Number(factor.replace(",", "."));
    if (!(f >= 0.01 && f <= 100) || !onScale) { setBadFactor(true); return; }
    setBadFactor(false);
    onScale(f);
  };
  const has = (q: BuildingQuestion) => open.includes(q);
  const box = (q: BuildingQuestion) => `mt-3 rounded-lg border p-3 ${has(q) ? (asked ? "border-red-400 bg-red-50 dark:border-red-700 dark:bg-red-950/40" : "border-amber-400 bg-amber-50 dark:border-amber-600/60 dark:bg-amber-500/10") : "border-slate-200 dark:border-slate-700"}`;
  const basementH = map ? basementHeight(map) : null;
  const sayPool = () => {
    const d = Math.round(Number(depth.replace(",", ".")) * 1000);
    if (!(d >= 500 && d <= 3000)) { setBad(true); return; }
    setBad(false);
    setInputs((s) => ({ ...s, poolSaid: { depth: d } }));
  };
  return (
    <section id="building-confirm" data-testid="building-confirm" className="rounded-xl border border-slate-200 p-4 text-sm dark:border-slate-800">
      <h3 className="font-semibold">{t("st.bc.title")}</h3>
      <p className="mt-1 text-xs leading-relaxed text-slate-500">{t("st.bc.hint")}</p>
      {open.length > 0 && <p role={asked ? "alert" : undefined} className={`mt-2 text-xs font-semibold ${asked ? "text-red-700 dark:text-red-300" : "text-amber-700 dark:text-amber-300"}`}>{t("st.bc.stops")}</p>}

      {scale && (
        <div className={box("drawing-scale")} data-testid="bc-scale">
          <p className="font-semibold">{t("st.bc.scale.size", { w: m(scale.w), h: m(scale.h) })}{scale.door !== undefined ? ` — ${t("st.bc.scale.door", { d: m(scale.door) })}` : ""}</p>
          {scale.applied !== undefined && <p className="mt-1 text-xs text-teal-700 dark:text-teal-300" data-testid="bc-scale-applied">{t(`st.bc.scale.from.${scale.from ?? "engineer"}`, { f: scale.applied >= 1 ? `1:${+scale.applied.toFixed(2)}` : `${+(1 / scale.applied).toFixed(2)}:1` })}</p>}
          {scale.doubt && !scale.said && (
            <div className="mt-2 text-xs">
              <p className="font-semibold text-red-700 dark:text-red-300">{scale.doubt.file ? `${t("st.bc.scale.file", { f: scale.doubt.file })} ` : ""}{t("st.bc.scale.q", { d: m(scale.doubt.door) })}</p>
              <div className="mt-1.5 flex flex-wrap gap-2">
                {scale.can && scale.doubt.factor !== undefined && <button type="button" onClick={() => onScale?.(scale.doubt!.factor!)} className={`${BTN} ${ON}`}>{t("st.bc.scale.use", { d: m(scale.doubt.door * scale.doubt.factor), w: m(scale.w * scale.doubt.factor), h: m(scale.h * scale.doubt.factor) })}</button>}
                <button type="button" onClick={() => onScale?.("as-is")} className={`${BTN} ${OFF}`}>{t("st.bc.scale.asIs", { d: m(scale.doubt.door) })}</button>
              </div>
            </div>
          )}
          {scale.can && (change || (scale.doubt && !scale.said) ? (
            <div className="mt-2 flex flex-wrap items-end gap-2">
              <label className="text-xs text-slate-500">
                {t("st.bc.scale.factor")}
                <input type="number" step="0.05" min="0.01" max="100" dir="ltr" value={factor} onChange={(e) => setFactor(e.target.value)} placeholder="0.5" className="mt-1 block w-24 rounded border border-slate-300 bg-transparent px-2 py-1 text-sm dark:border-slate-600" />
              </label>
              <button type="button" onClick={sayFactor} className={`${BTN} ${OFF}`}>{t("st.bc.scale.apply")}</button>
              {badFactor && <span role="alert" className="w-full text-xs text-red-700 dark:text-red-300">{t("st.bc.scale.bad")}</span>}
              <span className="w-full text-xs text-slate-500">{t("st.bc.scale.how")}</span>
            </div>
          ) : (
            <button type="button" onClick={() => setChange(true)} className="mt-1.5 text-xs underline decoration-dotted">{t("st.bc.scale.change")}</button>
          ))}
        </div>
      )}

      {map && <>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full text-xs">
          <thead><tr className="text-start text-slate-500"><th className="py-1 text-start font-medium">{t("st.bc.col.plan")}</th><th className="py-1 text-start font-medium">{t("st.bc.col.level")}</th><th className="py-1 text-start font-medium">{t("st.bc.col.proof")}</th></tr></thead>
          <tbody>
            {[...map.plans].reverse().map((p) => {
              const of = p.repeats !== undefined ? map.plans.find((q) => q.sheet === p.repeats) : undefined;
              return (
                <tr key={p.sheet} className="border-t border-slate-100 dark:border-slate-800">
                  <td className="py-1 pe-3">{p.title.trim() || t("st.bc.untitled")}</td>
                  <td className="py-1 pe-3" dir="ltr">{p.level === null ? <span dir="auto" className="text-amber-700 dark:text-amber-300">{t("st.bc.noLevel")}</span> : lv(p.level)}</td>
                  <td className="py-1">{of ? t("st.bc.twice", { of: of.title.trim() || t("st.bc.untitled") }) : t(`st.bc.proof.${p.proof}`)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {map.roofRooms !== null && <p className="mt-2 text-xs text-slate-500">{t("st.bc.roofRooms", { v: lv(map.roofRooms) })}</p>}
      </>}

      {map?.askOrder && (
        <div className={box("storey-order")} data-testid="bc-order">
          <p className="font-semibold">{t("st.bc.order.q")}</p>
          <ul className="mt-1 list-disc space-y-0.5 ps-5 text-xs">
            {map.swapped.map((s) => <li key={s.below + s.above}>{t("st.bc.order.swapped", { below: s.below, above: s.above, a: lv(s.levels[0]), b: lv(s.levels[1]) })}</li>)}
            {map.unmarked.length > 0 && map.unplanned.length > 0 && <li>{t("st.bc.order.unmarked", { list: map.unmarked.map((x) => `«${x}»`).join("، "), levels: map.unplanned.map(lv).join("، ") })}</li>}
          </ul>
          <div className="mt-2 flex flex-wrap gap-2">
            {(["levels", "titles"] as const).map((k) => (
              <button key={k} type="button" aria-pressed={inputs.storeyOrder === k} onClick={() => setInputs((s) => ({ ...s, storeyOrder: k }))} className={`${BTN} ${inputs.storeyOrder === k ? ON : OFF}`}>{t(`st.bc.order.${k}`)}</button>
            ))}
          </div>
          <p className="mt-1.5 text-xs text-slate-500">{t("st.bc.order.why")}</p>
        </div>
      )}

      {map?.basement && !inputs.site && (
        <div className={box("basement")} data-testid="bc-basement">
          <p className="font-semibold">{t("st.bc.basement.q", { titles: map.basement.titles.join("، "), level: map.basement.level === null ? "" : t("st.bc.basement.level", { v: lv(map.basement.level) }) })}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" aria-pressed={!!inputs.basement} onClick={() => setInputs((s) => ({ ...s, basementSaid: true, basement: s.basement ?? { height: basementH ?? 3000, groundLive: 4, water: false } }))} className={`${BTN} ${inputs.basement ? ON : OFF}`}>{t("st.bc.basement.yes")}</button>
            <button type="button" aria-pressed={!inputs.basement && inputs.basementSaid === true} onClick={() => setInputs((s) => ({ ...s, basementSaid: true, basement: undefined }))} className={`${BTN} ${!inputs.basement && inputs.basementSaid ? ON : OFF}`}>{t("st.bc.basement.no")}</button>
          </div>
          {inputs.basement && basementH !== null && inputs.basement.height === basementH && <p className="mt-1.5 text-xs text-slate-500">{t("st.bc.basement.height", { h: m(basementH) })}</p>}
          {inputs.basement && read.groundApart && <p className="mt-1.5 text-xs text-slate-500" data-testid="bc-ground-own">{t("st.bc.ground.own")}</p>}
          {yard && onYard && (
            <div className="mt-2 rounded border border-sky-300 bg-sky-50 p-2 text-xs dark:border-sky-500/40 dark:bg-sky-500/10" data-testid="bc-yard">
              <p>{t("st.bc.yard.read", { t: yard.t / 10, d: m(yard.depth), more: [yard.ramp ? t("st.bc.yard.ramp") : "", yard.bridges ? t("st.bc.yard.bridges", { n: yard.bridges }) : ""].filter(Boolean).join("، ") })}</p>
              <button type="button" onClick={() => onYard(true)} className={`${BTN} mt-1.5 ${ON}`}>{t("st.bc.yard.on")}</button>
            </div>
          )}
          {designKind !== "basement" && (
            <div className="mt-2 text-xs text-slate-600 dark:text-slate-300">
              <p>{t("st.bc.basement.yard")}</p>
              <button type="button" onClick={() => onStartFrom("basement")} className={`${BTN} mt-1.5 ${OFF}`}>{t("st.bc.basement.fromLow")}</button>
            </div>
          )}
        </div>
      )}

      {map?.basement && inputs.site && (
        <div className={box("basement")} data-testid="bc-yard-on">
          <p className="text-xs text-teal-700 dark:text-teal-300">{t("st.bc.yard.isOn", { d: m(inputs.site.yard) })}</p>
          {inputs.site.was && onYard && <button type="button" onClick={() => onYard(false)} className="mt-1.5 text-xs underline decoration-dotted">{t("st.bc.change")}</button>}
        </div>
      )}

      {read.pool && (
        <div className={box("pool")} data-testid="bc-pool">
          <p className="font-semibold">{t("st.bc.pool.q", { a: m(read.pool.lx), b: m(read.pool.ly) })}</p>
          {pool || typeof inputs.poolSaid === "object" ? (
            <p className="mt-1 text-xs text-teal-700 dark:text-teal-300">{t("st.bc.pool.isIn", { d: m(pool?.depth ?? (inputs.poolSaid as { depth: number }).depth) })}</p>
          ) : inputs.poolSaid === "none" ? (
            <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">{t("st.bc.pool.isOut")}</p>
          ) : (
            <div className="mt-2 flex flex-wrap items-end gap-2">
              <label className="text-xs text-slate-500">
                {t("st.bc.pool.depth")}
                <input type="number" step="0.05" min="0.5" max="3" dir="ltr" value={depth} onChange={(e) => setDepth(e.target.value)} className="mt-1 block w-24 rounded border border-slate-300 bg-transparent px-2 py-1 text-sm dark:border-slate-600" />
              </label>
              <button type="button" onClick={sayPool} className={`${BTN} ${ON}`}>{t("st.bc.pool.in")}</button>
              <button type="button" onClick={() => setInputs((s) => ({ ...s, poolSaid: "none" }))} className={`${BTN} ${OFF}`}>{t("st.bc.pool.none")}</button>
              {bad && <span role="alert" className="w-full text-xs text-red-700 dark:text-red-300">{t("st.bc.pool.badDepth")}</span>}
            </div>
          )}
          {(inputs.poolSaid !== undefined || pool) && !inputs.site && (
            <button type="button" onClick={() => setInputs((s) => ({ ...s, poolSaid: undefined, pool: undefined }))} className="mt-1.5 text-xs underline decoration-dotted">{t("st.bc.change")}</button>
          )}
        </div>
      )}
    </section>
  );
}
