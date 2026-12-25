"use client";

import { useEffect, useRef, useState } from "react";
import { Button, Card } from "@/components/UI";
import { cn } from "@/utils/cn";
import { useI18n } from "@/i18n";
import type { Pt } from "../engine/types";
import { catchPoint, columnUnder, planWalls, wallUnder, withScale, type ScanSource } from "../engine/scanTrace";
import { pixelsOf, quarterTurnScan } from "./scanLoad";
import type { Gray } from "../engine/scanImage";

type View = { x: number; y: number; w: number; h: number };
type Tool = "scale" | "wall" | "column" | "measure" | "erase";

/**
 * A scanned sheet the engineer draws over: a known length gives the scale, then two clicks a wall and one a column.
 * What a wall is, is the engineer's word; where its faces are is read off the picture. (scanTrace.ts)
 */
export function ScanStep({ scan, onChange, onContinue, onLeave, pages, onPage, busy }: {
  scan: ScanSource;
  onChange: (s: ScanSource) => void;
  onContinue: () => void;
  onLeave: () => void;
  /** a scanned PDF of several pages: how many, and the one open */
  pages?: { n: number; at: number } | null;
  onPage?: (p: number) => void;
  busy?: boolean;
}) {
  const { t } = useI18n();
  const svgRef = useRef<SVGSVGElement>(null);
  const [tool, setTool] = useState<Tool>(scan.mm ? "wall" : "scale");
  const [from, setFrom] = useState<Pt | null>(null);
  const [hover, setHover] = useState<{ p: Pt; on: boolean } | null>(null);
  /** two points given with the scale or the measuring tool */
  const [span, setSpan] = useState<{ a: Pt; b: Pt } | null>(null);
  const [metres, setMetres] = useState("");
  const [cm, setCm] = useState("25");
  const [col, setCol] = useState({ w: "30", h: "60" });
  const [auto, setAuto] = useState(true);
  const [back, setBack] = useState<Pick<ScanSource, "walls" | "columns">[]>([]);
  const [turning, setTurning] = useState(false);
  /** the picture's pixels: a column is read off them */
  const pixels = useRef<Gray | null>(null);
  const { href, w: sheetW, h: sheetH } = scan;
  useEffect(() => {
    let live = true;
    pixels.current = null;
    pixelsOf({ href, w: sheetW, h: sheetH }).then((g) => { if (live) pixels.current = g; }, () => undefined);
    return () => { live = false; };
  }, [href, sheetW, sheetH]);
  const pan = useRef<{ x: number; y: number; view: View; moved: boolean } | null>(null);

  const whole: View = { x: -scan.w * 0.02, y: -scan.h * 0.02, w: scan.w * 1.04, h: scan.h * 1.04 };
  const [zoomed, setZoomed] = useState<View | null>(null);
  const view = zoomed ?? whole;
  /** px of the picture in one px of the screen */
  const [unit, setUnit] = useState(1);
  useEffect(() => { const m = svgRef.current?.getScreenCTM(); if (m && m.a > 0) setUnit(1 / m.a); }, [zoomed, scan.w, scan.h]);
  const zoom = (k: number, cx: number, cy: number) => {
    const w = Math.max(whole.w / 60, view.w * k), s = w / view.w;
    if (w >= whole.w) setZoomed(null);
    else setZoomed({ x: cx - (cx - view.x) * s, y: cy - (cy - view.y) * s, w, h: view.h * s });
  };
  const at = (e: { clientX: number; clientY: number }): Pt | null => {
    const m = svgRef.current?.getScreenCTM();
    if (!m) return null;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    return { x: p.x, y: p.y };
  };
  const zoomRef = useRef(zoom);
  useEffect(() => { zoomRef.current = zoom; });
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (e: WheelEvent) => { e.preventDefault(); const p = at(e); if (p) zoomRef.current(e.deltaY < 0 ? 0.75 : 1 / 0.75, p.x, p.y); };
    svg.addEventListener("wheel", onWheel, { passive: false });
    return () => svg.removeEventListener("wheel", onWheel);
  }, []);

  const put = (next: Partial<Pick<ScanSource, "walls" | "columns">>) => { setBack((b) => [...b.slice(-99), { walls: scan.walls, columns: scan.columns }]); onChange({ ...scan, ...next }); };
  const undo = () => { const b = back[back.length - 1]; if (!b) return; setBack(back.slice(0, -1)); setFrom(null); onChange({ ...scan, ...b }); };
  const choose = (k: Tool) => { setTool(k); setFrom(null); if (k !== tool) setSpan(null); };
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => undefined);
  useEffect(() => {
    keyRef.current = (e) => {
      if (["INPUT", "TEXTAREA", "SELECT"].includes((e.target as HTMLElement)?.tagName)) return;
      if (e.key === "Escape") { setFrom(null); setSpan(null); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); undo(); }
    };
  });
  useEffect(() => { const f = (e: KeyboardEvent) => keyRef.current(e); window.addEventListener("keydown", f); return () => window.removeEventListener("keydown", f); }, []);

  const mm = scan.mm;
  /** the pointer's place: caught by a line, or held level with the first point of a wall */
  const aim = (p: Pt): { p: Pt; on: boolean } => {
    const c = catchPoint(scan.lines, tool === "wall" ? scan.walls : [], p, 9 * unit);
    if (c.on || !from || tool === "column") return c;
    const dx = Math.abs(p.x - from.x), dy = Math.abs(p.y - from.y);
    return { p: dy < 0.06 * dx ? { x: p.x, y: from.y } : dx < 0.06 * dy ? { x: from.x, y: p.y } : p, on: false };
  };
  const typed = (v: string) => { const n = Number(v.replace(",", ".")); return Number.isFinite(n) && n > 0 ? n : 0; };
  const wallOf = (a: Pt, b: Pt) => (mm ? (auto ? wallUnder(scan.lines, a, b, mm) : null) ?? { a, b, t: (Math.max(7, typed(cm) || 25) * 10) / mm, seen: false } : null);
  const columnOf = (raw: Pt) => (mm ? (auto && pixels.current ? columnUnder(pixels.current, raw, mm) : null) ?? { at: raw, w: (Math.max(20, typed(col.w) || 30) * 10) / mm, h: (Math.max(20, typed(col.h) || 60) * 10) / mm, seen: false } : null);

  const click = (raw: Pt) => {
    const { p } = aim(raw);
    if (tool === "scale" || tool === "measure") {
      if (!from) { setFrom(p); setSpan(null); } else { setSpan({ a: from, b: p }); setFrom(null); }
    } else if (tool === "wall") {
      if (!from) { setFrom(p); return; }
      if (Math.hypot(p.x - from.x, p.y - from.y) * (mm ?? 0) < 300) return;
      const w = wallOf(from, p);
      if (w) { put({ walls: [...scan.walls, w] }); setFrom(p); } // the next wall goes on from here
    } else if (tool === "column") {
      const c = columnOf(raw);
      // a second click on a column corrects it
      const over = (q: { at: Pt; w: number; h: number }, r: { at: Pt; w: number; h: number }) => Math.abs(q.at.x - r.at.x) < (q.w + r.w) / 2 && Math.abs(q.at.y - r.at.y) < (q.h + r.h) / 2;
      if (c) put({ columns: [...scan.columns.filter((q) => !over(q, c)), c] });
    } else {
      const c = scan.columns.findIndex((q) => Math.abs(q.at.x - raw.x) <= q.w / 2 + 3 * unit && Math.abs(q.at.y - raw.y) <= q.h / 2 + 3 * unit);
      if (c >= 0) { put({ columns: scan.columns.filter((_, i) => i !== c) }); return; }
      const w = scan.walls.findIndex((q) => { const dx = q.b.x - q.a.x, dy = q.b.y - q.a.y, k = Math.max(0, Math.min(1, ((raw.x - q.a.x) * dx + (raw.y - q.a.y) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(raw.x - q.a.x - k * dx, raw.y - q.a.y - k * dy) <= q.t / 2 + 4 * unit; });
      if (w >= 0) put({ walls: scan.walls.filter((_, i) => i !== w) });
    }
  };
  const len = (a: Pt, b: Pt) => Math.hypot(b.x - a.x, b.y - a.y);
  const setScale = () => { const m = typed(metres); if (!span || !m || len(span.a, span.b) < 20) return; onChange(withScale(scan, (m * 1000) / len(span.a, span.b))); setSpan(null); setMetres(""); setTool("wall"); };

  const preview = tool === "wall" && from && hover ? wallOf(from, hover.p) : null;
  const done = mm ? planWalls(scan.walls, mm) : [];
  const total = done.reduce((s, w) => s + Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y), 0) / 1000;
  const body = (w: { a: Pt; b: Pt; t: number }) => { const L = len(w.a, w.b) || 1, nx = (-(w.b.y - w.a.y) / L) * (w.t / 2), ny = ((w.b.x - w.a.x) / L) * (w.t / 2); return `${w.a.x + nx},${w.a.y + ny} ${w.b.x + nx},${w.b.y + ny} ${w.b.x - nx},${w.b.y - ny} ${w.a.x - nx},${w.a.y - ny}`; };
  const inp = "w-20 rounded-md border border-slate-300 bg-transparent px-2 py-1 dark:border-slate-700";
  const chip = (on: boolean) => cn("rounded-lg border px-3 py-1.5 text-sm font-semibold disabled:opacity-40", on ? "border-brand-teal bg-brand-teal text-white" : "border-slate-300 dark:border-slate-700");

  return (
    <Card className="p-6">
      <h2 className="text-xl font-bold">{t("st.scan.title")}</h2>
      <p className="mt-1 text-sm text-slate-500">{t("st.scan.subtitle")}</p>
      <p className="mt-3 rounded-lg border border-amber-300/70 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100">{t("st.scan.limits")}</p>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        {(["scale", "wall", "column", "erase", "measure"] as const).map((k) => (
          <button key={k} type="button" className={chip(tool === k)} aria-pressed={tool === k} disabled={k !== "scale" && !mm} onClick={() => choose(k)}>{t(`st.scan.tool.${k}`)}</button>
        ))}
        <span className="mx-1 h-6 w-px bg-slate-300 dark:bg-slate-700" />
        <button type="button" className={chip(false)} disabled={!back.length} onClick={undo}>{t("st.scan.undo")}</button>
        <button type="button" className={chip(false)} disabled={turning} onClick={() => { setTurning(true); setFrom(null); setSpan(null); setBack([]); setZoomed(null); void quarterTurnScan(scan).then(onChange).finally(() => setTurning(false)); }}>{t("st.scan.turn")}</button>
        <Button size="sm" variant="secondary" aria-label={t("st.area.zoomIn")} onClick={() => zoom(0.6, view.x + view.w / 2, view.y + view.h / 2)}>＋</Button>
        <Button size="sm" variant="secondary" aria-label={t("st.area.zoomOut")} disabled={!zoomed} onClick={() => zoom(1 / 0.6, view.x + view.w / 2, view.y + view.h / 2)}>－</Button>
        <Button size="sm" variant="ghost" disabled={!zoomed} onClick={() => setZoomed(null)}>{t("st.scan.all")}</Button>
        {pages && pages.n > 1 && (
          <label className="flex items-center gap-2 text-sm">{t("st.scan.page")}
            <select className="rounded-md border border-slate-300 bg-transparent px-2 py-1 dark:border-slate-700" value={pages.at} disabled={busy} onChange={(e) => onPage?.(Number(e.target.value))}>
              {Array.from({ length: pages.n }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
            </select>
          </label>
        )}
      </div>

      <div className="mt-3 flex min-h-[84px] flex-wrap content-center items-center gap-3 text-sm" role="status">
        <span className="text-slate-600 dark:text-slate-300">{t(`st.scan.how.${tool}`)}</span>
        {tool === "scale" && span && (
          <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); setScale(); }}>
            <label className="flex items-center gap-2 font-semibold">{t("st.scan.length")}
              <input autoFocus className={inp} inputMode="decimal" value={metres} onChange={(e) => setMetres(e.target.value)} placeholder="4.75" /> {t("st.scan.m")}
            </label>
            <Button size="sm" type="submit" disabled={!typed(metres)}>{t("st.scan.setScale")}</Button>
          </form>
        )}
        {tool === "measure" && mm && (span || (from && hover)) && <b dir="ltr">{((len(span?.a ?? from!, span?.b ?? hover!.p) * mm) / 1000).toFixed(2)} m</b>}
        {(tool === "wall" || tool === "column") && (
          <>
            <label className="flex items-center gap-2"><input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> {t("st.scan.auto")}</label>
            {tool === "wall"
              ? <label className="flex items-center gap-2">{t(auto ? "st.scan.elseThick" : "st.scan.thick")} <input className={inp} inputMode="decimal" value={cm} onChange={(e) => setCm(e.target.value)} /> {t("st.scan.cm")}</label>
              : <label className="flex items-center gap-2">{t(auto ? "st.scan.elseSize" : "st.scan.size")} <input className={inp} aria-label={t("st.scan.sizeX")} inputMode="decimal" value={col.w} onChange={(e) => setCol({ ...col, w: e.target.value })} /> × <input className={inp} aria-label={t("st.scan.sizeY")} inputMode="decimal" value={col.h} onChange={(e) => setCol({ ...col, h: e.target.value })} /> {t("st.scan.cm")}</label>}
          </>
        )}
        {preview && mm && <b>{t(preview.seen ? "st.scan.seen" : "st.scan.notSeen", { t: Math.round((preview.t * mm) / 10), l: ((len(preview.a, preview.b) * mm) / 1000).toFixed(2) })}</b>}
      </div>

      <svg
        ref={svgRef}
        data-testid="scan-sheet"
        className="mt-2 h-[66vh] min-h-[420px] w-full cursor-crosshair touch-none select-none rounded-lg border border-slate-300 bg-white dark:border-slate-700"
        viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
        preserveAspectRatio="xMidYMid meet"
        onContextMenu={(e) => { e.preventDefault(); setFrom(null); }}
        onPointerDown={(e) => {
          if (e.button === 2) return;
          svgRef.current?.setPointerCapture?.(e.pointerId);
          pan.current = { x: e.clientX, y: e.clientY, view, moved: false };
        }}
        onPointerMove={(e) => {
          const g = pan.current;
          if (g && (g.moved || Math.hypot(e.clientX - g.x, e.clientY - g.y) > 5)) {
            g.moved = true;
            setZoomed({ ...g.view, x: g.view.x - (e.clientX - g.x) * unit, y: g.view.y - (e.clientY - g.y) * unit });
            return;
          }
          const p = at(e);
          if (p) setHover(aim(p));
        }}
        onPointerUp={(e) => {
          const g = pan.current;
          pan.current = null;
          if (!g || g.moved || e.button !== 0) return;
          const p = at(e);
          if (p) click(p);
        }}
        onPointerLeave={() => setHover(null)}
      >
        <image href={scan.href} x={0} y={0} width={scan.w} height={scan.h} preserveAspectRatio="none" />
        {scan.walls.map((w, i) => (
          <g key={i}>
            <polygon points={body(w)} fill={w.seen ? "#0d9488" : "#f59e0b"} fillOpacity={0.45} stroke={w.seen ? "#0f766e" : "#b45309"} strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
          </g>
        ))}
        {scan.columns.map((c, i) => <rect key={i} x={c.at.x - c.w / 2} y={c.at.y - c.h / 2} width={c.w} height={c.h} fill={c.seen ? "#7c3aed" : "#f59e0b"} fillOpacity={0.6} stroke={c.seen ? "#5b21b6" : "#b45309"} strokeWidth={1.5} vectorEffect="non-scaling-stroke" />)}
        {preview && <polygon points={body(preview)} fill="#0ea5e9" fillOpacity={0.35} stroke="#0369a1" strokeWidth={1.5} strokeDasharray={preview.seen ? undefined : "5 4"} vectorEffect="non-scaling-stroke" />}
        {(from || span) && tool !== "wall" && (span || hover) && <line x1={(span?.a ?? from!).x} y1={(span?.a ?? from!).y} x2={(span?.b ?? hover!.p).x} y2={(span?.b ?? hover!.p).y} stroke="#dc2626" strokeWidth={2.5} vectorEffect="non-scaling-stroke" />}
        {from && <circle cx={from.x} cy={from.y} r={5 * unit} fill="#dc2626" />}
        {hover && tool !== "erase" && <circle cx={hover.p.x} cy={hover.p.y} r={(hover.on ? 7 : 4) * unit} fill="none" stroke={hover.on ? "#16a34a" : "#64748b"} strokeWidth={2} vectorEffect="non-scaling-stroke" />}
      </svg>

      <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
        <span>{t("st.scan.turned", { deg: Math.abs(scan.turned).toFixed(2) })}</span>
        <span className={mm ? "" : "font-semibold text-amber-700 dark:text-amber-300"}>{mm ? t("st.scan.scale", { mm: mm.toFixed(2), w: ((scan.w * mm) / 1000).toFixed(1), h: ((scan.h * mm) / 1000).toFixed(1) }) : t("st.scan.noScale")}</span>
        <span>{t("st.scan.count", { w: scan.walls.length, c: scan.columns.length, m: total.toFixed(1) })}</span>
        {[...scan.walls, ...scan.columns].some((w) => !w.seen) && <span className="text-amber-700 dark:text-amber-300">{t("st.scan.orange")}</span>}
      </div>
      {scan.columns.length > 0 && scan.columns.length < 4 && <p className="mt-2 text-sm font-semibold text-amber-700 dark:text-amber-300">{t("st.scan.fewColumns")}</p>}

      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        <Button variant="ghost" onClick={onLeave}>{t("st.back")}</Button>
        <Button size="lg" disabled={!mm || done.length < 3 || turning || busy} onClick={onContinue}>{t("st.scan.continue")}</Button>
      </div>
    </Card>
  );
}
