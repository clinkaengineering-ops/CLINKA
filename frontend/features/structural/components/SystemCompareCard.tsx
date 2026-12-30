"use client";

import { useEffect, useRef, useState } from "react";
import { useI18n } from "@/i18n";
import { COMPARED, bestSystem, contenders, costOf, type Amounts, type Prices, type SystemResult } from "../engine/systemCompare";
import type { SlabSystem } from "../engine/types";

const PRICES = "clinka.st.prices";
const ITEMS = ["rc", "steel", "formwork", "blocks"] as const satisfies readonly (keyof Amounts)[];
const savedPrices = (): Prices => {
  try {
    return JSON.parse(localStorage.getItem(PRICES) ?? "{}") as Prices;
  } catch {
    return {}; // storage blocked or bad data
  }
};
const CELL = "px-2 py-1.5 text-start align-top";

interface Props {
  current: SlabSystem;
  /** the building designed with one system: seconds of work, so one at a time */
  onTry: (s: SlabSystem) => SystemResult;
  onChoose: (s: SlabSystem) => void;
  /** single slabs the engineer gave a system of their own: left out of the comparison, and said */
  ownSlabs: number;
}

/** The whole building designed with every floor system, side by side (engine/systemCompare.ts). Mount it anew when the building changes. */
export function SystemCompareCard({ current, onTry, onChoose, ownSlabs }: Props) {
  const { t, lang } = useI18n();
  const [results, setResults] = useState<SystemResult[]>([]);
  const [running, setRunning] = useState<SlabSystem | null>(null);
  const [failed, setFailed] = useState(false);
  const [prices, setPrices] = useState<Prices>({});
  const tryRef = useRef(onTry);
  useEffect(() => { tryRef.current = onTry; });
  useEffect(() => setPrices(savedPrices()), []);
  // one system, then the screen, then the next
  useEffect(() => {
    if (!running) return;
    const id = setTimeout(() => {
      try {
        const r = tryRef.current(running);
        setResults((a) => [...a, r]);
        setRunning(COMPARED[COMPARED.indexOf(running) + 1] ?? null);
      } catch {
        setFailed(true);
        setRunning(null);
      }
    }, 50);
    return () => clearTimeout(id);
  }, [running]);
  const start = () => { setResults([]); setFailed(false); setRunning(COMPARED[0]); };
  const setPrice = (k: keyof Amounts, text: string) => {
    const next = { ...prices, [k]: Number(text) > 0 ? Number(text) : undefined };
    setPrices(next);
    try { localStorage.setItem(PRICES, JSON.stringify(next)); } catch { /* storage blocked: kept for this visit */ }
  };
  const done = results.length === COMPARED.length, verdict = done ? bestSystem(results, prices) : null;
  const num = (v: number, d = 0) => v.toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: d });
  const items = ITEMS.filter((k) => k !== "blocks" || results.some((r) => r.blocks > 0));

  return (
    <div className="rounded-lg border border-slate-300 p-3 text-sm dark:border-slate-700" data-testid="system-compare">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="font-semibold">{t("st.cmp.title")}</p>
          <p className="mt-0.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">{t("st.cmp.why")}</p>
        </div>
        <button type="button" disabled={!!running} onClick={start} className="rounded-lg border border-teal-600 bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50">
          {running ? t("st.cmp.running", { n: results.length + 1, of: COMPARED.length, name: t(`st.sys.${running}`) }) : t(done ? "st.cmp.again" : "st.cmp.start")}
        </button>
      </div>
      {failed && <p className="mt-2 text-xs text-red-700 dark:text-red-300">{t("st.cmp.failed")}</p>}
      {ownSlabs > 0 && results.length > 0 && <p className="mt-2 text-xs text-amber-700 dark:text-amber-300">{t("st.cmp.own", { n: ownSlabs })}</p>}
      {results.length > 0 && (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[640px] text-xs">
            <thead className="text-slate-500">
              <tr>
                <th className={CELL}>{t("st.cmp.system")}</th>
                {items.map((k) => <th key={k} className={CELL}>{t(`st.cmp.${k}`)}</th>)}
                <th className={CELL}>{t("st.cmp.cost")}</th>
                <th className={CELL}>{t("st.cmp.checks")}</th>
                <th className={CELL} />
              </tr>
            </thead>
            <tbody>
              {results.map((r) => {
                const cost = r.made ? costOf(r, prices) : null, best = verdict?.best === r.system;
                return (
                  <tr key={r.system} data-testid={`cmp-${r.system}`} className={`border-t border-slate-200 dark:border-slate-800 ${best ? "bg-teal-50 dark:bg-teal-500/10" : ""}`}>
                    <td className={`${CELL} font-semibold`}>{t(`st.sys.${r.system}`)}</td>
                    {items.map((k) => <td key={k} className={CELL}>{r.made ? num(r[k], k === "steel" || k === "rc" ? 1 : 0) : "—"}</td>)}
                    <td className={CELL}>{cost === null ? "—" : num(cost)}</td>
                    <td className={CELL}>
                      {!r.made ? t("st.cmp.notMade") : r.fails.length === 0 ? <span className="text-teal-700 dark:text-teal-300">{t("st.cmp.ok")}</span> : (
                        <details>
                          <summary className="cursor-pointer text-red-700 dark:text-red-300">{t("st.cmp.bad", { n: r.fails.length })}</summary>
                          <ul className="mt-1 list-disc ps-4">
                            {r.fails.map((f) => <li key={f.id}>{lang === "ar" ? f.title.ar : f.title.en}{f.elements.length > 0 && ` (${f.elements.slice(0, 6).join(", ")}${f.elements.length > 6 ? "…" : ""})`}{f.detail && <span dir="ltr" className="block text-slate-500">{f.detail}</span>}</li>)}
                          </ul>
                        </details>
                      )}
                    </td>
                    <td className={CELL}>
                      {r.system === current ? <span className="text-slate-500">{t("st.cmp.current")}</span> : r.made && (
                        <button type="button" disabled={!!running} onClick={() => onChoose(r.system)} className="rounded border border-slate-400 px-2 py-0.5 font-semibold disabled:opacity-50">{t("st.cmp.use")}</button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {verdict && (
        <>
          <p className="mt-3 font-semibold" data-testid="cmp-verdict">
            {verdict.best ? t(`st.cmp.best.${verdict.by}`, { name: t(`st.sys.${verdict.best}`) }) : t(`st.cmp.noBest.${verdict.why}`)}
          </p>
          {!verdict.best && verdict.why === "prices" && (
            <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300" data-testid="cmp-between">
              {t("st.cmp.between", { names: contenders(results).map((r) => t(`st.sys.${r.system}`)).join(lang === "ar" ? "، " : ", ") })}
            </p>
          )}
          <div className="mt-2 flex flex-wrap items-end gap-3 text-xs">
            {items.map((k) => (
              <label key={k}>
                <span className="block text-slate-500">{t(`st.cmp.price.${k}`)}</span>
                <input type="number" min={0} inputMode="decimal" value={prices[k] ?? ""} onChange={(e) => setPrice(k, e.target.value)} className="mt-0.5 w-28 rounded-md border border-slate-300 bg-white px-2 py-1 dark:border-slate-600 dark:bg-slate-900" />
              </label>
            ))}
          </div>
          <p className="mt-2 text-xs leading-relaxed text-slate-500">{t("st.cmp.limits")}</p>
        </>
      )}
    </div>
  );
}
