"use client";

import { useMemo, useState } from "react";
import { useI18n } from "@/i18n";
import { cn } from "@/utils/cn";
import { LAYER_ROLES, guessLayerRoles, type LayerRole } from "../engine/layerRoles";
import type { ParsedDrawing } from "../engine/types";
import { farOffset, nearBox } from "./farOrigin";

const COLOR: Record<LayerRole, string> = {
  wall: "#0f172a",
  column: "#dc2626",
  axis: "#ea580c",
  opening: "#2563eb",
  stairs: "#7c3aed",
  furniture: "#94a3b8",
  annotation: "#cbd5e1",
  hatch: "#cbd5e1",
  ignore: "#e2e8f0",
  other: "#64748b",
};
/** roles whose lines are left out of the walls */
const LEFT_OUT: LayerRole[] = ["furniture", "annotation", "hatch", "ignore"];
const MAX_LINES = 6000;

/**
 * The drawing's layers and what the platform takes each for. The reading
 * starts here: when a layer's name says nothing ("0", "2", "A"), the platform
 * guesses, and the engineer corrects it with a click — the walls are read again
 * at once.
 */
export function LayersCard({
  drawing,
  roles,
  onChange,
  onReset,
}: {
  /** the plan as the file has it, before any role is applied */
  drawing: ParsedDrawing;
  /** the engineer's choices, by layer name */
  roles: Record<string, LayerRole>;
  onChange: (next: Record<string, LayerRole>) => void;
  onReset: () => void;
}) {
  const { t } = useI18n();
  const infos = useMemo(() => guessLayerRoles(drawing), [drawing]);
  const [all, setAll] = useState(false);
  const [hover, setHover] = useState<string | null>(null);
  /** opened by itself when much of the drawing is on layers with no telling name; then as the engineer leaves it */
  const [open, setOpen] = useState<boolean | null>(null);
  const total = infos.reduce((s, l) => s + l.length, 0) || 1;
  // not known from the name, nor read by the model with confidence
  const unknown = infos.filter((l) => (l.by === "none" || l.by === "content") && !roles[l.name]).reduce((s, l) => s + l.length, 0);
  const share = Math.round((100 * unknown) / total);
  const guesses = infos.filter((l) => (l.by === "content" || l.by === "model") && !roles[l.name]);
  const roleOf = (name: string, guess: LayerRole) => roles[name] ?? guess;
  const shown = all ? infos : infos.slice(0, 10);

  // the plan drawn by role, thinned to stay light
  const preview = useMemo(() => {
    const step = Math.max(1, Math.ceil(drawing.segments.length / MAX_LINES));
    const role = new Map(infos.map((l) => [l.name, l.role]));
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const lines: { x1: number; y1: number; x2: number; y2: number; layer: string; guess: LayerRole }[] = [];
    drawing.segments.forEach((s, i) => {
      if (i % step) return;
      lines.push({ x1: s.a.x, y1: -s.a.y, x2: s.b.x, y2: -s.b.y, layer: s.layer, guess: role.get(s.layer) ?? "other" });
      minX = Math.min(minX, s.a.x, s.b.x); maxX = Math.max(maxX, s.a.x, s.b.x);
      minY = Math.min(minY, -s.a.y, -s.b.y); maxY = Math.max(maxY, -s.a.y, -s.b.y);
    });
    const far = farOffset({ x: minX, y: minY });
    if (far.x || far.y) for (const l of lines) { l.x1 -= far.x; l.x2 -= far.x; l.y1 -= far.y; l.y2 -= far.y; }
    return { lines, box: lines.length ? nearBox({ x: minX, y: minY, w: Math.max(1, maxX - minX), h: Math.max(1, maxY - minY) }, far) : "0 0 1 1", w: Math.max(1, maxX - minX) };
  }, [drawing, infos]);

  if (infos.length < 2) return null;
  const sw = preview.w / 500;
  return (
    <details className="mt-5 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900" open={open ?? share >= 40} onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary className="cursor-pointer select-none text-sm font-bold text-slate-900 dark:text-white">
        {t("st.layers.title", { n: infos.length })}
        {share >= 40 && <span className="ms-2 rounded bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900 dark:bg-amber-500/20 dark:text-amber-200">{t("st.layers.unknown", { p: share })}</span>}
      </summary>
      <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">{t("st.layers.intro")}</p>
      <div className="mt-3 grid gap-4 lg:grid-cols-2">
        <div>
          <table className="w-full text-sm">
            <tbody>
              {shown.map((l) => {
                const role = roleOf(l.name, l.role);
                return (
                  <tr
                    key={l.name}
                    className={cn("border-b border-slate-100 dark:border-slate-800", hover === l.name && "bg-fuchsia-50 dark:bg-fuchsia-500/10")}
                    onMouseEnter={() => setHover(l.name)}
                    onMouseLeave={() => setHover(null)}
                  >
                    <td className="w-4 py-1.5">
                      <span className="inline-block h-3 w-3 rounded-sm" style={{ background: COLOR[role] }} />
                    </td>
                    <td className="max-w-[9rem] truncate py-1.5 font-mono text-xs" dir="ltr" title={l.name}>{l.name}</td>
                    <td className="whitespace-nowrap px-2 py-1.5 text-xs text-slate-500">{t("st.layers.size", { m: Math.round(l.length), n: l.segments })}</td>
                    <td className="py-1.5">
                      <select
                        aria-label={t("st.layers.roleOf", { name: l.name })}
                        value={role}
                        onChange={(e) => onChange({ ...roles, [l.name]: e.target.value as LayerRole })}
                        className="w-full rounded-md border border-slate-300 bg-white px-1.5 py-1 text-xs dark:border-slate-600 dark:bg-slate-800"
                      >
                        {LAYER_ROLES.map((r) => (
                          <option key={r} value={r}>{t(`st.layers.role.${r}`)}</option>
                        ))}
                      </select>
                    </td>
                    <td className="whitespace-nowrap ps-2 text-xs">
                      {roles[l.name] ? (
                        <span className="font-semibold text-teal-700 dark:text-teal-400">{t("st.layers.by.you")}</span>
                      ) : (
                        <span className={l.by === "name" ? "text-slate-400" : l.by === "model" ? "font-semibold text-violet-700 dark:text-violet-300" : "font-semibold text-amber-700 dark:text-amber-400"}>{t(`st.layers.by.${l.by}`, { p: Math.round((l.sure ?? 0) * 100) })}</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="mt-2 flex flex-wrap items-center gap-3 text-xs">
            {infos.length > 10 && (
              <button type="button" className="font-semibold text-teal-700 underline dark:text-teal-400" onClick={() => setAll((v) => !v)}>
                {all ? t("st.layers.less") : t("st.layers.more", { n: infos.length - 10 })}
              </button>
            )}
            {guesses.length > 0 && (
              <button
                type="button"
                className="rounded-md border border-amber-400 px-2 py-1 font-semibold text-amber-800 dark:text-amber-300"
                onClick={() => onChange({ ...roles, ...Object.fromEntries(guesses.map((g) => [g.name, g.role])) })}
              >
                {t("st.layers.accept", { n: guesses.length })}
              </button>
            )}
            {Object.keys(roles).length > 0 && (
              <button type="button" className="text-slate-500 underline" onClick={onReset}>{t("st.layers.reset")}</button>
            )}
          </div>
        </div>
        <div>
          <svg viewBox={preview.box} className="h-72 w-full rounded-lg border border-slate-200 bg-white dark:border-slate-700" role="img" aria-label={t("st.layers.preview")}>
            {preview.lines.map((l, i) => {
              const role = roleOf(l.layer, l.guess);
              const hot = hover === l.layer;
              return <line key={i} x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} stroke={hot ? "#c026d3" : COLOR[role]} strokeWidth={hot ? sw * 2.2 : role === "wall" ? sw * 1.4 : sw * 0.7} opacity={hot ? 1 : LEFT_OUT.includes(role) ? 0.5 : 0.95} />;
            })}
          </svg>
          <p className="mt-1 text-xs text-slate-500">{t("st.layers.previewHint")}</p>
        </div>
      </div>
    </details>
  );
}
