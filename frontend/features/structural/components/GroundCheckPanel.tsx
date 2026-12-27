"use client";

import { useMemo } from "react";
import { Button, Card } from "@/components/UI";
import { useI18n } from "@/i18n";
import type { Layout, Wall } from "../engine/types";
import type { Sheet } from "../engine/sheets";
import { checkGroundFloor, type GroundStatus } from "../engine/groundCheck";
import type { ParsedDrawing } from "../engine/types";
import { brought, farOffset, nearBox } from "./farOrigin";

const COLOR: Record<GroundStatus, string> = {
  column: "#16a34a",
  wall: "#0ea5e9",
  facade: "#64748b",
  door: "#f59e0b",
  space: "#dc2626",
  outside: "#7c3aed",
};
const ORDER: GroundStatus[] = ["space", "door", "outside", "column", "wall", "facade"];
const PROBLEM: GroundStatus[] = ["space", "door", "outside"];

/**
 * The typical floor's columns over the ground floor plan: each one green
 * (on an architect's column), blue (in a wall), grey (on the façade line),
 * or red / amber / violet when it lands in a shop, a door, or outside.
 */
export function GroundCheckPanel({
  layout,
  typicalWalls,
  ground,
  groundTitle,
  sheets,
  sheetIndex,
  onPickSheet,
  onUpload,
  busy,
}: {
  layout: Layout;
  typicalWalls: Wall[];
  ground: ParsedDrawing | null;
  groundTitle: string;
  /** sheets of the same file (when it has many) */
  sheets: Sheet[] | null;
  sheetIndex: number | null;
  onPickSheet: (i: number) => void;
  onUpload: (f: File) => void;
  busy: boolean;
}) {
  const { t } = useI18n();
  const check = useMemo(() => (ground ? checkGroundFloor(ground, layout, typicalWalls) : null), [ground, layout, typicalWalls]);
  const label = (id: string) => {
    const c = layout.columns.find((k) => k.id === id);
    return c ? `${id} (${layout.grid.x[c.xi]?.id}${layout.grid.y[c.yi]?.id})` : id;
  };

  const view = useMemo(() => {
    if (!check) return null;
    const xs = check.walls.flatMap((w) => [w.a.x, w.b.x]).concat(check.columns.map((c) => c.at.x));
    const ys = check.walls.flatMap((w) => [w.a.y, w.b.y]).concat(check.columns.map((c) => c.at.y));
    const pad = 1500;
    const minX = Math.min(...xs) - pad, maxX = Math.max(...xs) + pad, minY = Math.min(...ys) - pad, maxY = Math.max(...ys) + pad;
    const inBox = (x: number, y: number) => x > minX && x < maxX && y > minY && y < maxY;
    const segs = check.drawing.segments.filter((s) => inBox(s.a.x, s.a.y) && inBox(s.b.x, s.b.y)).slice(0, 40000);
    return { minX, maxX, minY, maxY, segs, far: farOffset({ x: minX, y: -maxY }), u: Math.max(maxX - minX, maxY - minY) / 400 };
  }, [check]);

  return (
    <Card className="p-5">
      <h3 className="font-semibold">{t("st.ground.title")}</h3>
      <p className="mt-1 text-sm text-slate-500">{t("st.ground.hint")}</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {sheets && sheets.length > 1 && (
          <select
            className="rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900"
            value={sheetIndex ?? ""}
            onChange={(e) => onPickSheet(Number(e.target.value))}
          >
            <option value="" disabled>
              {t("st.ground.pickSheet")}
            </option>
            {sheets.map((s, i) => (
              <option key={i} value={i}>
                {s.title || t("st.auto.untitled")}
              </option>
            ))}
          </select>
        )}
        <label className="inline-flex">
          <input type="file" accept=".dxf,.dwg" className="hidden" onChange={(e) => e.target.files?.[0] && onUpload(e.target.files[0])} />
          <span className="cursor-pointer rounded-md border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800">
            {busy ? t("st.ground.loading") : t("st.ground.upload")}
          </span>
        </label>
        {ground && <span className="text-sm text-slate-500">{groundTitle}</span>}
      </div>

      {ground && !check && <p className="mt-3 text-sm text-amber-700 dark:text-amber-300">{t("st.ground.noAlign")}</p>}

      {check && view && (
        <>
          <p className="mt-3 text-xs text-slate-500">{t(check.method === "columns" ? "st.ground.byColumns" : "st.ground.byOutline", { n: check.matched })}</p>
          <div className="mt-2 flex flex-wrap gap-3 text-sm">
            {ORDER.map((s) => {
              const n = check.columns.filter((c) => c.status === s).length;
              if (!n) return null;
              return (
                <span key={s} className="inline-flex items-center gap-1.5">
                  <span className="inline-block h-3 w-3 rounded-full" style={{ background: COLOR[s] }} />
                  {t(`st.ground.s.${s}`)}: <b>{n}</b>
                </span>
              );
            })}
          </div>
          <svg
            className="mt-3 h-[52vh] min-h-[360px] w-full rounded-lg border border-slate-200 bg-white dark:border-slate-800"
            viewBox={nearBox({ x: view.minX, y: -view.maxY, w: view.maxX - view.minX, h: view.maxY - view.minY }, view.far)}
            preserveAspectRatio="xMidYMid meet"
          >
            {brought(<>
            <g stroke="#94a3b8" strokeWidth={view.u * 0.25}>
              {view.segs.map((s, i) => (
                <line key={i} x1={s.a.x} y1={-s.a.y} x2={s.b.x} y2={-s.b.y} />
              ))}
            </g>
            {check.columns.map((c) => (
              <g key={c.id}>
                <circle cx={c.at.x} cy={-c.at.y} r={view.u * (PROBLEM.includes(c.status) ? 4 : 3)} fill={COLOR[c.status]} stroke="#fff" strokeWidth={view.u * 0.6} />
                {PROBLEM.includes(c.status) && (
                  <text x={c.at.x + view.u * 5} y={-c.at.y - view.u * 5} fontSize={view.u * 7} fill={COLOR[c.status]} fontWeight={700}>
                    {c.id}
                  </text>
                )}
              </g>
            ))}
            </>, view.far)}
          </svg>
          {check.columns.some((c) => PROBLEM.includes(c.status)) ? (
            <ul className="mt-3 list-disc space-y-1 ps-5 text-sm">
              {check.columns
                .filter((c) => PROBLEM.includes(c.status))
                .map((c) => (
                  <li key={c.id} style={{ color: COLOR[c.status] }}>
                    {t(`st.ground.m.${c.status}`, { id: label(c.id) })}
                  </li>
                ))}
            </ul>
          ) : (
            <p className="mt-3 text-sm text-emerald-700 dark:text-emerald-300">{t("st.ground.allGood")}</p>
          )}
        </>
      )}
      {!ground && (
        <div className="mt-3">
          <Button size="sm" variant="ghost" disabled>
            {t("st.ground.waiting")}
          </Button>
        </div>
      )}
    </Card>
  );
}
