"use client";

import { Button, Card } from "@/components/UI";
import { useI18n } from "@/i18n";
import { cn } from "@/utils/cn";
import { checkedFloorsOf } from "../engine/wholeBuilding";
import { storeysShown, type ColumnsThroughFloors, type FloorPlan, type StoreyDoubt } from "../engine/buildingFloors";
import type { OtherFloorDesign } from "../engine/types";

/**
 * Every floor of the building, bottom to top: which floors are the same, and —
 * once columns are placed — what happens to each column on each floor
 * (stands in a room or a door, ends at a set-back, or starts in mid-air).
 */
export function BuildingFloorsCard({
  floors,
  designIndex,
  through,
  plantedAck,
  onPlantedAck,
  onView,
  designed = [],
  designCount,
  onCount,
  results = [],
  storeys,
  doubt,
  titles = [],
}: {
  floors: FloorPlan[];
  /** the floor being designed (index in `floors`), -1 when it is not one of them */
  designIndex: number;
  /** the columns checked on every floor (null before the columns are placed) */
  through: ColumnsThroughFloors | null;
  plantedAck: boolean;
  onPlantedAck: (v: boolean) => void;
  /** show that floor with the columns over it */
  onView?: (sheet: number) => void;
  /** the floors designed from their own plan: how many floor slabs have each */
  designed?: { sheet: number; count: number }[];
  /** floor slabs left for the design floor */
  designCount?: number;
  onCount?: (sheet: number, count: number) => void;
  /** what the designer found for each of those floors */
  results?: OtherFloorDesign[];
  /** the number of storeys the engineer entered */
  storeys?: number;
  /** the file's sheets say another number of storeys, or another height */
  doubt?: StoreyDoubt | null;
  /** plans whose titles and written levels go against each other */
  titles?: { below: string; above: string; levels: [number, number] }[];
}) {
  const { t } = useI18n();
  if (floors.length < 2) return null;
  const designKind = designIndex >= 0 ? floors[designIndex].sameAs : -1;
  // (by its place among the floors checked: two sheets may have one title, or none)
  const checked = checkedFloorsOf(floors), checkOf = (f: FloorPlan) => { const i = checked.indexOf(f); return i >= 0 ? through?.floors[i] : undefined; };
  const distinct = new Set(floors.map((f) => f.sameAs)).size;
  // the storeys the file itself shows above the ground (an upper annex is a slab the columns carry too)
  const shown = storeysShown(floors);

  return (
    <Card className="p-5">
      <h3 className="font-semibold">{t("st.floors.title")}</h3>
      <p className="mt-1 text-sm text-slate-500">{t("st.floors.hint", { n: floors.length, d: distinct })}</p>

      {storeys !== undefined && shown > storeys && (
        <p role="alert" className="mt-3 rounded-xl border border-amber-300/70 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100">
          ⚠️ {t("st.floors.moreStoreys", { n: shown, m: storeys })}
        </p>
      )}
      {storeys !== undefined && doubt && !(shown > storeys) && (
        <p role="alert" className="mt-3 rounded-xl border border-amber-300/70 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100">
          ⚠️ {doubt.from === "levels" ? t("st.floors.doubt.levels", { n: doubt.storeys, h: (doubt.height ?? 0).toFixed(2), m: storeys }) : t("st.floors.doubt.plans", { n: doubt.storeys, m: storeys })}
        </p>
      )}
      {titles.length > 0 && (
        <p role="alert" className="mt-3 rounded-xl border border-amber-300/70 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100">
          ⚠️ {t("st.floors.doubt.titles", { a: titles[0].below, la: titles[0].levels[0].toFixed(2), b: titles[0].above, lb: titles[0].levels[1].toFixed(2) })}
        </p>
      )}
      {through && through.planted.length > 0 && (
        <div role="alert" className="mt-3 rounded-xl border border-rose-300 bg-rose-50 p-4 text-sm text-rose-900 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-100">
          <p className="font-bold">⛔ {t("st.floors.planted.title", { n: through.planted.length })}</p>
          <p className="mt-1">{t("st.floors.planted.body", { ids: through.planted.join("، ") })}</p>
          <label className="mt-3 flex cursor-pointer items-start gap-2 font-semibold">
            <input type="checkbox" className="mt-1" checked={plantedAck} onChange={(e) => onPlantedAck(e.target.checked)} />
            <span>{t("st.floors.planted.ack")}</span>
          </label>
        </div>
      )}
      {through && through.conflicts.length > 0 && (
        <p className="mt-3 rounded-xl border border-amber-300/70 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100">
          ⚠️ {t("st.floors.conflicts", { n: through.conflicts.length, ids: through.conflicts.join("، ") })}
        </p>
      )}

      <div className="mt-3 overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-xs text-slate-500">
            <tr>
              {["floor", "kind", "same", ...(through ? ["slabs", "columns"] : []), ""].map((h) => (
                <th key={h} className="px-2 py-2 text-start font-semibold">{h ? t(`st.floors.col.${h}`) : ""}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {[...floors].reverse().map((f) => {
              const k = floors.indexOf(f);
              const isDesign = k === designIndex;
              const sameAsDesign = designKind >= 0 && f.sameAs === designKind;
              const c = checkOf(f);
              const count = (issue: string) => c?.problems.filter((p) => p.issue === issue).length ?? 0;
              const bad = count("space") + count("door");
              return (
                <tr key={k} className={cn(isDesign && "bg-brand-teal/5")}>
                  <td className="px-2 py-2 font-semibold">
                    {f.title || t("st.auto.untitled")}
                    {isDesign && <span className="ms-2 rounded-full bg-brand-teal px-2 py-0.5 text-[10px] font-bold text-white">{t("st.floors.design")}</span>}
                  </td>
                  <td className="px-2 py-2 text-slate-600 dark:text-slate-300">{t(`st.floors.kind.${f.kind}`)}</td>
                  <td className="px-2 py-2">
                    {f.sameAs === k ? (
                      <span className="text-slate-500">{k === 0 ? "—" : t("st.floors.different")}</span>
                    ) : (
                      <span className="text-emerald-700 dark:text-emerald-300">
                        {t("st.floors.sameAs", { title: floors[f.sameAs].title || t("st.auto.untitled"), p: Math.round(f.likeness * 100) })}
                      </span>
                    )}
                  </td>
                  {through && (
                    <td className="px-2 py-2">
                      {(() => {
                        const own = designed.find((o) => o.sheet === f.sheet);
                        if (own && onCount)
                          return (
                            <input
                              type="number"
                              min={0}
                              max={99}
                              value={own.count}
                              onChange={(e) => onCount(f.sheet, Math.max(0, Math.min(99, Number(e.target.value) || 0)))}
                              aria-label={t("st.floors.col.slabs")}
                              className="w-16 rounded-md border border-slate-300 bg-transparent px-2 py-1 text-center dark:border-slate-700"
                            />
                          );
                        if (isDesign && designCount !== undefined) return <b>{designCount}</b>;
                        return <span className="text-slate-400">—</span>;
                      })()}
                    </td>
                  )}
                  {through && (
                    <td className="px-2 py-2">
                      {f.kind === "roof" ? (
                        <span className="text-slate-400">—</span>
                      ) : sameAsDesign ? (
                        <span className="text-emerald-700 dark:text-emerald-300">✓ {t("st.floors.ok")}</span>
                      ) : !c?.check ? (
                        <span className="text-amber-700 dark:text-amber-300">{t("st.floors.unchecked")}</span>
                      ) : (
                        <span className="flex flex-wrap gap-x-3 gap-y-1">
                          {count("planted") > 0 && <b className="text-rose-600">{t("st.floors.n.planted", { n: count("planted") })}</b>}
                          {bad > 0 && <b className="text-amber-700 dark:text-amber-300">{t("st.floors.n.conflict", { n: bad })}</b>}
                          {count("ends") > 0 && <span className="text-slate-500">{t("st.floors.n.ends", { n: count("ends") })}</span>}
                          {count("planted") + bad + count("ends") === 0 && <span className="text-emerald-700 dark:text-emerald-300">✓ {t("st.floors.ok")}</span>}
                        </span>
                      )}
                    </td>
                  )}
                  <td className="px-2 py-2 text-end">
                    {onView && through && !sameAsDesign && f.kind !== "roof" && (
                      <Button size="sm" variant="ghost" onClick={() => onView(f.sheet)}>
                        {t("st.floors.view")}
                      </Button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {results.length > 0 && (
        <div className="mt-4 space-y-2">
          <h4 className="text-sm font-semibold">{t("st.floors.res.title")}</h4>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-xs text-slate-500">
                <tr>
                  {["floor", "slabs", "t", "beams", "load", "concrete", "steel"].map((h) => (
                    <th key={h} className="px-2 py-2 text-start font-semibold">{t(`st.floors.res.${h}`)}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {results.map((r, k) => (
                  <tr key={k}>
                    <td className="px-2 py-2 font-semibold">
                      {r.title || t("st.auto.untitled")}
                      {r.ended.length > 0 && <span className="ms-2 text-xs font-normal text-slate-500">{t("st.floors.res.ended", { n: r.ended.length })}</span>}
                    </td>
                    <td className="px-2 py-2">{r.count}</td>
                    <td className="px-2 py-2" dir="ltr">{r.slabThickness} mm</td>
                    <td className="px-2 py-2">
                      {r.beams.length}
                      {r.beams.some((b) => !b.ok) && <b className="ms-2 text-rose-600">{t("st.floors.res.beamFail", { n: r.beams.filter((b) => !b.ok).length })}</b>}
                    </td>
                    <td className="px-2 py-2" dir="ltr">{r.floorLoad} kN</td>
                    <td className="px-2 py-2" dir="ltr">{r.quantities.concrete.toFixed(1)} m³</td>
                    <td className="px-2 py-2" dir="ltr">{r.quantities.steel.toFixed(2)} t</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      <p className="mt-3 text-xs text-slate-500">{t(results.length ? "st.floors.note3" : "st.floors.note")}</p>
    </Card>
  );
}
