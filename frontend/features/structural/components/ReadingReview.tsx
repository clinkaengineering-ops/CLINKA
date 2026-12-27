"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/UI";
import { useI18n } from "@/i18n";
import { cn } from "@/utils/cn";
import { addedWall, type Answers, type Ask, type Mark, type ReadingReview as Review } from "../engine/readingReview";
import type { ParsedDrawing, Pt } from "../engine/types";
import { wallAt } from "../engine/walls";
import { brought, farOffset, nearBox } from "./farOrigin";

type View = { x: number; y: number; w: number; h: number };
export interface ReviewFloor { key: string; title: string; drawing: ParsedDrawing; review: Review }

const COLOR: Record<Mark["kind"], string> = { wall: "#0d9488", partition: "#94a3b8", sloped: "#7c3aed", circle: "#7c3aed", column: "#2563eb", core: "#1e3a8a", void: "#64748b" };
const ASKED = "#d97706", OUT = "#dc2626";

/** the box round a mark, y down */
function boxOf(m: Mark): View {
  const s = m.shape;
  if (s.t === "line") return { x: Math.min(s.a.x, s.b.x), y: -Math.max(s.a.y, s.b.y), w: Math.abs(s.a.x - s.b.x), h: Math.abs(s.a.y - s.b.y) };
  if (s.t === "circle") return { x: s.c.x - s.r1, y: -s.c.y - s.r1, w: 2 * s.r1, h: 2 * s.r1 };
  return { x: s.at.x - s.w / 2, y: -s.at.y - s.h / 2, w: s.w, h: s.h };
}
/** questions of one kind (the same reason, the same layer) are one question */
export function groupAsks(asks: Ask[]): { key: string; ask: Ask; marks: Mark[] }[] {
  const out: { key: string; ask: Ask; marks: Mark[] }[] = [];
  for (const a of asks) {
    const key = `${a.reason}|${a.layer ?? ""}`, g = out.find((x) => x.key === key);
    if (g) g.marks.push(a.mark); else out.push({ key, ask: a, marks: [a.mark] });
  }
  return out;
}

/**
 * What the platform read, coloured on the plan, and beside it the few things it is not sure of — before the design.
 * Any wall, column or void can be clicked and taken out. Nothing is blocked: what is not answered is designed as read.
 */
export function ReadingReview({ floors, active, onActive, answers, onAnswer, floorsAsk, plansAsk = 0, onPlans }: {
  floors: ReviewFloor[];
  active: string;
  onActive: (key: string) => void;
  answers: Record<string, Answers>;
  onAnswer: (key: string, next: Answers) => void;
  /** the file has more floors than the number entered: what it should be, and the button that sets it */
  floorsAsk?: { names: string; should: number; onSet: () => void } | null;
  /** parts of the drawing far enough apart to be plans of their own: is it one building, or a plan for each? */
  plansAsk?: number;
  onPlans?: (separate: boolean) => void;
}) {
  const { t } = useI18n();
  const svgRef = useRef<SVGSVGElement>(null);
  const floor = floors.find((f) => f.key === active) ?? floors[0];
  const mine = useMemo(() => (floor ? answers[floor.key] ?? {} : {}), [answers, floor]);
  const [picked, setPicked] = useState<string | null>(null);
  /** putting in a wall that was not read: waiting for a click; from: no wall is drawn there, so its other end is waited for */
  const [adding, setAdding] = useState<{ from: Pt | null } | null>(null);
  const groups = useMemo(() => (floor ? groupAsks(floor.review.asks) : []), [floor]);
  const asked = useMemo(() => new Set(floor?.review.asks.map((a) => a.mark.id) ?? []), [floor]);

  const whole = useMemo<View>(() => {
    const b = (floor?.review.marks ?? []).map(boxOf);
    if (!b.length) return { x: 0, y: 0, w: 1000, h: 1000 };
    const x0 = Math.min(...b.map((q) => q.x)), y0 = Math.min(...b.map((q) => q.y)), x1 = Math.max(...b.map((q) => q.x + q.w)), y1 = Math.max(...b.map((q) => q.y + q.h));
    const pad = 0.05 * Math.max(x1 - x0, y1 - y0, 1000);
    return { x: x0 - pad, y: y0 - pad, w: x1 - x0 + 2 * pad, h: y1 - y0 + 2 * pad };
  }, [floor]);
  const [zoomed, setZoomed] = useState<{ of: View; view: View } | null>(null);
  const view = zoomed && zoomed.of === whole ? zoomed.view : whole;
  const far = farOffset(whole);
  const show = (v: View | null) => setZoomed(v ? { of: whole, view: v } : null);
  const zoom = (k: number, cx: number, cy: number) => {
    const w = Math.max(whole.w / 60, view.w * k), s = w / view.w;
    show(w >= whole.w ? null : { x: cx - (cx - view.x) * s, y: cy - (cy - view.y) * s, w, h: view.h * s });
  };
  const goTo = (marks: Mark[]) => {
    const b = marks.map(boxOf), x0 = Math.min(...b.map((q) => q.x)), y0 = Math.min(...b.map((q) => q.y)), x1 = Math.max(...b.map((q) => q.x + q.w)), y1 = Math.max(...b.map((q) => q.y + q.h));
    const w = Math.min(whole.w, Math.max(x1 - x0, ((y1 - y0) * whole.w) / whole.h, 3000) * 1.8), h = (w * whole.h) / whole.w;
    show({ x: (x0 + x1) / 2 - w / 2, y: (y0 + y1) / 2 - h / 2, w, h });
  };

  // the original drawing under the marks, as one path
  const back = useMemo(() => {
    const segs = floor?.drawing.segments ?? [], step = Math.max(1, Math.ceil(segs.length / 40000));
    return segs.filter((_, i) => i % step === 0).map((s) => `M${s.a.x.toFixed(0)} ${(-s.a.y).toFixed(0)}L${s.b.x.toFixed(0)} ${(-s.b.y).toFixed(0)}`).join("");
  }, [floor]);

  const zoomRef = useRef(zoom);
  useEffect(() => { zoomRef.current = (k, x, y) => zoom(k, x + far.x, y + far.y); });
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (e: WheelEvent) => {
      // the page scrolls as usual; Ctrl + wheel zooms the plan
      if (!e.ctrlKey) return;
      e.preventDefault();
      const m = svg.getScreenCTM();
      if (!m) return;
      const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
      zoomRef.current(e.deltaY < 0 ? 0.75 : 1 / 0.75, p.x, p.y);
    };
    svg.addEventListener("wheel", onWheel, { passive: false });
    return () => svg.removeEventListener("wheel", onWheel);
  }, []);
  const drag = useRef<{ x: number; y: number; view: View; moved: boolean } | null>(null);

  if (!floor) return null;
  const say = (marks: Mark[], is: boolean | null) => {
    const next = { ...mine };
    for (const m of marks) { if (is === null) delete next[m.id]; else next[m.id] = { mark: m, is, ...(m.id.startsWith("add-") ? { added: true } : {}) }; }
    onAnswer(floor.key, next);
  };
  const open = groups.filter((g) => g.marks.some((m) => mine[m.id] === undefined)).length;
  const out = Object.values(mine).filter((a) => !a.is && !a.added);
  const added = Object.values(mine).filter((a) => a.added && a.is).map((a) => a.mark);
  const pick = [...floor.review.marks, ...added].find((m) => m.id === picked) ?? null;
  const putAt = (e: { clientX: number; clientY: number }) => {
    const m = svgRef.current?.getScreenCTM();
    if (!adding || !m || drag.current?.moved) return;
    const q = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse()), p = { x: q.x + far.x, y: -(q.y + far.y) };
    if (!adding.from) {
      const w = wallAt(floor.drawing, p, Math.max(150, 8 / m.a));
      if (!w) return setAdding({ from: p });
      say([addedWall(w)], true);
      return;
    }
    // no wall is drawn there: between the two clicks, straight when nearly so, as thick as most of the walls read
    const f = adding.from, dx = Math.abs(p.x - f.x), dy = Math.abs(p.y - f.y), b = dy < 0.1 * dx ? { x: p.x, y: f.y } : dx < 0.1 * dy ? { x: f.x, y: p.y } : p;
    if (Math.hypot(b.x - f.x, b.y - f.y) < 300) return;
    const ts = floor.review.marks.flatMap((k) => (k.kind === "wall" && k.shape.t === "line" ? [k.shape.w] : [])).sort((x, y) => x - y);
    say([addedWall({ a: f, b, thickness: ts[ts.length >> 1] ?? 200 })], true);
    setAdding({ from: null });
  };
  const count = (k: Mark["kind"]) => (k === "wall" ? added.length : 0) + floor.review.marks.filter((m) => m.kind === k && mine[m.id]?.is !== false).length;
  const size = (m: Mark) => (m.shape.t === "line" ? `${(Math.hypot(m.shape.b.x - m.shape.a.x, m.shape.b.y - m.shape.a.y) / 1000).toFixed(1)} m` : m.shape.t === "circle" ? `Ø ${((2 * m.shape.r1) / 1000).toFixed(1)} m` : `${(m.shape.w / 1000).toFixed(2)} × ${(m.shape.h / 1000).toFixed(2)} m`);

  const draw = (m: Mark) => {
    const s = m.shape, no = mine[m.id]?.is === false, doubt = asked.has(m.id) && mine[m.id] === undefined, on = picked === m.id;
    const color = no ? OUT : doubt ? ASKED : COLOR[m.kind];
    const common = { stroke: color, strokeWidth: on ? 6 : doubt ? 5 : m.kind === "column" ? 2 : 3.5, strokeDasharray: no ? "5 5" : undefined, opacity: no ? 0.8 : 1, vectorEffect: "non-scaling-stroke" as const };
    const shape = s.t === "line" ? <line x1={s.a.x} y1={-s.a.y} x2={s.b.x} y2={-s.b.y} {...common} />
      : s.t === "circle" ? <circle cx={s.c.x} cy={-s.c.y} r={(s.r0 + s.r1) / 2} fill="none" {...common} />
      : <g transform={s.angle ? `rotate(${-s.angle} ${s.at.x} ${-s.at.y})` : undefined}>
          <rect x={s.at.x - s.w / 2} y={-s.at.y - s.h / 2} width={s.w} height={s.h} fill={color} fillOpacity={m.kind === "void" ? 0.12 : no ? 0.1 : 0.7} {...common} />
          {m.kind === "void" && <path d={`M${s.at.x - s.w / 2} ${-s.at.y - s.h / 2}l${s.w} ${s.h}M${s.at.x + s.w / 2} ${-s.at.y - s.h / 2}l${-s.w} ${s.h}`} fill="none" {...common} strokeWidth={1.5} />}
        </g>;
    return (
      <g key={m.id} className="cursor-pointer" onClick={() => { if (!adding && !drag.current?.moved) setPicked(on ? null : m.id); }}>
        {/* a wide invisible line, easy to hit */}
        {s.t === "line" && <line x1={s.a.x} y1={-s.a.y} x2={s.b.x} y2={-s.b.y} stroke="transparent" strokeWidth={14} vectorEffect="non-scaling-stroke" />}
        {shape}
      </g>
    );
  };
  // the voids first (under everything), then walls, columns, and what is asked about on top
  const rank = (m: Mark) => (m.kind === "void" ? 0 : asked.has(m.id) ? 3 : m.kind === "column" ? 2 : 1);

  return (
    <section id="reading-review" className="mt-5 rounded-xl border border-slate-200 p-4 dark:border-slate-800">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="font-bold">{t("st.chk.title")}</h3>
          <p className="text-xs text-slate-500">{t("st.chk.hint")}</p>
        </div>
        <span role="status" className={cn("rounded-full px-3 py-1 text-xs font-semibold", open || floorsAsk || plansAsk ? "bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-100" : "bg-emerald-100 text-emerald-900 dark:bg-emerald-500/20 dark:text-emerald-100")}>
          {open || floorsAsk || plansAsk ? t("st.chk.open", { n: open + (floorsAsk ? 1 : 0) + (plansAsk ? 1 : 0) }) : t("st.chk.clear")}
        </span>
      </div>

      {floors.length > 1 && (
        <div className="mt-3 flex flex-wrap gap-2" role="tablist">
          {floors.map((f) => {
            const n = groupAsks(f.review.asks).filter((g) => g.marks.some((m) => answers[f.key]?.[m.id] === undefined)).length;
            return (
              <button key={f.key} type="button" role="tab" aria-selected={f.key === floor.key} onClick={() => { onActive(f.key); setPicked(null); }} className={cn("rounded-full border px-3 py-1 text-sm", f.key === floor.key ? "border-brand-teal bg-brand-teal/10 font-semibold" : "border-slate-300 text-slate-600 dark:border-slate-700 dark:text-slate-300")}>
                {f.title}{n > 0 && <span className="ms-1.5 rounded-full bg-amber-500 px-1.5 text-xs text-white">{n}</span>}
              </button>
            );
          })}
        </div>
      )}

      <div className="mt-3 grid gap-4 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div>
          <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <Button size="sm" variant="secondary" aria-label={t("st.area.zoomIn")} onClick={() => zoom(0.6, view.x + view.w / 2, view.y + view.h / 2)}>＋</Button>
            <Button size="sm" variant="secondary" aria-label={t("st.area.zoomOut")} disabled={view === whole} onClick={() => zoom(1 / 0.6, view.x + view.w / 2, view.y + view.h / 2)}>－</Button>
            <Button size="sm" variant="ghost" disabled={view === whole} onClick={() => show(null)}>{t("st.area.zoomAll")}</Button>
            <Button size="sm" variant={adding ? "primary" : "secondary"} aria-pressed={!!adding} onClick={() => { setAdding(adding ? null : { from: null }); setPicked(null); }}>{t(adding ? "st.chk.addEnd" : "st.chk.add")}</Button>
            <span role={adding ? "status" : undefined} className={adding ? "font-semibold text-brand-teal" : undefined}>{t(adding ? (adding.from ? "st.chk.addTo" : "st.chk.addAt") : "st.chk.click")}</span>
          </div>
          <svg
            ref={svgRef}
            role="img"
            aria-label={t("st.chk.title")}
            className="h-[52vh] min-h-[340px] w-full touch-pan-y select-none rounded-lg border border-slate-200 bg-white dark:border-slate-800"
            viewBox={nearBox(view, far)}
            preserveAspectRatio="xMidYMid meet"
            onClick={putAt}
            style={adding ? { cursor: "crosshair" } : undefined}
            onPointerDown={(e) => { drag.current = { x: e.clientX, y: e.clientY, view, moved: false }; }}
            onPointerMove={(e) => {
              const d = drag.current, m = svgRef.current?.getScreenCTM();
              if (!d || !e.buttons || !m || view === whole) return;
              const dx = e.clientX - d.x, dy = e.clientY - d.y;
              if (Math.hypot(dx, dy) < 4 && !d.moved) return;
              d.moved = true;
              show({ ...d.view, x: d.view.x - dx / m.a, y: d.view.y - dy / m.d });
            }}
          >
            {brought(<>
            <path d={back} stroke="#cbd5e1" strokeWidth={0.7} fill="none" vectorEffect="non-scaling-stroke" />
            {adding?.from && <circle cx={adding.from.x} cy={-adding.from.y} r={view.w / 120} fill={COLOR.wall} />}
            {[...floor.review.marks, ...added, ...floor.review.asks.flatMap((a) => (a.reason === "missed" && mine[a.mark.id] === undefined ? [a.mark] : []))].sort((a, b) => rank(a) - rank(b)).map(draw)}
            </>, far)}
          </svg>
          <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-300">
            {([["wall", COLOR.wall], ["partition", COLOR.partition], ["sloped", COLOR.sloped], ["column", COLOR.column], ["core", COLOR.core], ["void", COLOR.void]] as const).map(([k, c]) => (
              <span key={k} className="flex items-center gap-1.5"><i className="inline-block h-2 w-4 rounded" style={{ background: c }} />{t(`st.chk.kind.${k}`)} ({count(k)})</span>
            ))}
            <span className="flex items-center gap-1.5"><i className="inline-block h-2 w-4 rounded" style={{ background: ASKED }} />{t("st.chk.lg.asked")}</span>
            <span className="flex items-center gap-1.5"><i className="inline-block h-2 w-4 rounded" style={{ background: OUT }} />{t("st.chk.lg.out")}</span>
          </p>
        </div>

        <div className="space-y-3 text-sm">
          {pick && (
            <div className="rounded-lg border border-brand-teal/50 bg-brand-teal/5 p-3">
              <p className="font-semibold">{t(`st.chk.kind.${pick.kind}`)} — <span dir="ltr">{size(pick)}</span></p>
              <div className="mt-2 flex flex-wrap gap-2">
                {mine[pick.id]?.is === false
                  ? <Button size="sm" variant="secondary" onClick={() => say([pick], null)}>{t("st.chk.back")}</Button>
                  : <Button size="sm" variant="secondary" onClick={() => say([pick], pick.id.startsWith("add-") && !asked.has(pick.id) ? null : false)}>{t(`st.chk.not.${pick.kind}`)}</Button>}
              </div>
            </div>
          )}
          {plansAsk > 0 && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-950 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100">
              <p className="font-semibold">{t("st.chk.plans.q", { n: plansAsk })}</p>
              <p className="mt-1 text-xs opacity-80">{t("st.chk.plans.why")}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button size="sm" onClick={() => onPlans?.(true)}>{t("st.chk.plans.split")}</Button>
                <Button size="sm" variant="secondary" onClick={() => onPlans?.(false)}>{t("st.chk.plans.one")}</Button>
              </div>
            </div>
          )}
          {floorsAsk && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-950 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100">
              <p className="font-semibold">{t("st.chk.floors.q", { names: floorsAsk.names, n: floorsAsk.should })}</p>
              <Button size="sm" className="mt-2" onClick={floorsAsk.onSet}>{t("st.chk.floors.set", { n: floorsAsk.should })}</Button>
            </div>
          )}
          {groups.map((g) => {
            const state = g.marks.every((m) => mine[m.id]?.is === true) ? "yes" : g.marks.every((m) => mine[m.id]?.is === false) ? "no" : null;
            return (
              <div key={g.key} className={cn("rounded-lg border p-3", state ? "border-slate-200 dark:border-slate-800" : "border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100")}>
                <p className="font-semibold">{t(`st.chk.q.${g.ask.reason}`, { layer: g.ask.layer ?? "", size: size(g.marks[0]), n: g.marks.length })}{g.marks.length > 1 && <span className="ms-1 font-normal">{t("st.chk.many", { n: g.marks.length })}</span>}</p>
                <p className="mt-1 text-xs opacity-80">{t(`st.chk.why.${g.ask.reason}`)}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button size="sm" variant={state === "yes" ? "primary" : "secondary"} aria-pressed={state === "yes"} onClick={() => say(g.marks, true)}>{t(`st.chk.yes.${g.ask.reason}`)}</Button>
                  <Button size="sm" variant={state === "no" ? "primary" : "secondary"} aria-pressed={state === "no"} onClick={() => say(g.marks, false)}>{t(`st.chk.no.${g.ask.reason}`)}</Button>
                  <Button size="sm" variant="ghost" onClick={() => goTo(g.marks)}>{t("st.chk.show")}</Button>
                </div>
              </div>
            );
          })}
          {!groups.length && !floorsAsk && !plansAsk && <p className="rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-emerald-950 dark:border-emerald-500/40 dark:bg-emerald-500/10 dark:text-emerald-100">{t("st.chk.none")}</p>}
          {out.length > 0 && (
            <p className="text-xs text-slate-600 dark:text-slate-300">
              {t("st.chk.outN", { n: out.length })}{" "}
              <button type="button" className="underline underline-offset-2" onClick={() => say(out.map((a) => a.mark), null)}>{t("st.chk.backAll")}</button>
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
