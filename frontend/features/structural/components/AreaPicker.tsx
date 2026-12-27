"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/UI";
import { useI18n } from "@/i18n";
import type { ParsedDrawing, Pt } from "../engine/types";
import { brought, farOffset, nearBox } from "./farOrigin";

type View = { x: number; y: number; w: number; h: number };

/**
 * The whole file, and a rectangle the engineer drags around one sheet (or one
 * building) — for files the platform split wrongly. A file's drawings are often
 * scattered far apart, each a speck on the whole: the wheel (or the buttons)
 * zooms in on the pointer.
 */
export function AreaPicker({
  drawing,
  onPick,
  onCancel,
  how,
  useLabel,
  boxes = [],
}: {
  drawing: ParsedDrawing;
  onPick: (area: { min: Pt; max: Pt }) => void;
  onCancel: () => void;
  /** what to draw round, when it is not "the building" (the sheets step: one sheet) */
  how?: string;
  useLabel?: string;
  /** rectangles already there, shown faintly (the sheets the platform found) */
  boxes?: { min: Pt; max: Pt }[];
}) {
  const { t } = useI18n();
  const svgRef = useRef<SVGSVGElement>(null);
  const [start, setStart] = useState<Pt | null>(null);
  const [end, setEnd] = useState<Pt | null>(null);
  const [dragging, setDragging] = useState(false);

  const whole = useMemo(() => {
    const b = drawing.bounds;
    const w = b.max.x - b.min.x, h = b.max.y - b.min.y;
    const pad = 0.03 * Math.max(w, h);
    // a light copy: enough lines to see the plans
    const step = Math.max(1, Math.ceil(drawing.segments.length / 40000));
    return {
      view: { x: b.min.x - pad, y: -(b.max.y + pad), w: w + 2 * pad, h: h + 2 * pad } as View,
      segs: drawing.segments.filter((_, i) => i % step === 0),
    };
  }, [drawing]);
  // the part of the file on screen: the whole of it until the engineer zooms in
  const [zoomView, setZoomView] = useState<{ of: View; view: View } | null>(null);
  const view = zoomView && zoomView.of === whole.view ? zoomView.view : whole.view;
  const far = farOffset(whole.view);

  /** zoom by `k` (<1 in, >1 out) keeping the point (cx, cy) of the picture where it is; never beyond the whole file */
  const zoom = (k: number, cx: number, cy: number) => {
    const w = Math.max(whole.view.w / 400, view.w * k), s = w / view.w;
    if (w >= whole.view.w) setZoomView(null);
    else setZoomView({ of: whole.view, view: { x: cx - (cx - view.x) * s, y: cy - (cy - view.y) * s, w, h: view.h * s } });
  };
  const zoomCentre = (k: number) => zoom(k, view.x + view.w / 2, view.y + view.h / 2);

  // screen point → picture coordinates (y down)
  const toPicture = (clientX: number, clientY: number): Pt | null => {
    const svg = svgRef.current;
    const m = svg?.getScreenCTM();
    if (!svg || !m) return null;
    const p = new DOMPoint(clientX, clientY).matrixTransform(m.inverse());
    return { x: p.x + far.x, y: p.y + far.y };
  };
  // … and drawing coordinates (y up)
  const toDrawing = (e: React.PointerEvent): Pt | null => {
    const p = toPicture(e.clientX, e.clientY);
    return p ? { x: p.x, y: -p.y } : null;
  };

  // the wheel zooms on the pointer (a native listener: React's wheel handler cannot stop the page from scrolling)
  const zoomRef = useRef(zoom);
  useEffect(() => { zoomRef.current = (k, x, y) => zoom(k, x + far.x, y + far.y); });
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const m = svg.getScreenCTM();
      if (!m) return;
      const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
      zoomRef.current(e.deltaY < 0 ? 0.7 : 1 / 0.7, p.x, p.y);
    };
    svg.addEventListener("wheel", onWheel, { passive: false });
    return () => svg.removeEventListener("wheel", onWheel);
  }, []);

  const rect = start && end ? { min: { x: Math.min(start.x, end.x), y: Math.min(start.y, end.y) }, max: { x: Math.max(start.x, end.x), y: Math.max(start.y, end.y) } } : null;
  const big = rect && rect.max.x - rect.min.x > 2000 && rect.max.y - rect.min.y > 2000;
  const zoomed = view.w < whole.view.w;

  return (
    <div className="space-y-3">
      <p className="text-sm text-slate-600 dark:text-slate-300">{how ?? t("st.area.how")}</p>
      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
        <Button size="sm" variant="secondary" aria-label={t("st.area.zoomIn")} onClick={() => zoomCentre(0.6)}>＋</Button>
        <Button size="sm" variant="secondary" aria-label={t("st.area.zoomOut")} onClick={() => zoomCentre(1 / 0.6)} disabled={!zoomed}>－</Button>
        <Button size="sm" variant="ghost" onClick={() => setZoomView(null)} disabled={!zoomed}>{t("st.area.zoomAll")}</Button>
        <span>{t("st.area.zoomHint")}</span>
      </div>
      <svg
        ref={svgRef}
        className="h-[58vh] min-h-[380px] w-full cursor-crosshair touch-none select-none rounded-lg border border-slate-200 bg-white dark:border-slate-800"
        viewBox={nearBox(view, far)}
        preserveAspectRatio="xMidYMid meet"
        onPointerDown={(e) => {
          const p = toDrawing(e);
          if (!p) return;
          (e.target as Element).setPointerCapture?.(e.pointerId);
          setStart(p);
          setEnd(p);
          setDragging(true);
        }}
        onPointerMove={(e) => {
          if (!dragging) return;
          const p = toDrawing(e);
          if (p) setEnd(p);
        }}
        onPointerUp={() => setDragging(false)}
      >
        {brought(<>
        <g stroke="#64748b" strokeWidth={0.6}>
          {whole.segs.map((s, i) => (
            <line key={i} x1={s.a.x} y1={-s.a.y} x2={s.b.x} y2={-s.b.y} vectorEffect="non-scaling-stroke" />
          ))}
        </g>
        {boxes.map((b, i) => (
          <rect key={i} x={b.min.x} y={-b.max.y} width={b.max.x - b.min.x} height={b.max.y - b.min.y} fill="none" stroke="#f59e0b" strokeWidth={1.2} strokeDasharray="4 4" opacity={0.8} vectorEffect="non-scaling-stroke" />
        ))}
        {rect && (
          <rect
            x={rect.min.x}
            y={-rect.max.y}
            width={rect.max.x - rect.min.x}
            height={rect.max.y - rect.min.y}
            fill="rgba(13,148,136,0.12)"
            stroke="#0d9488"
            strokeWidth={2}
            strokeDasharray="6 3"
            vectorEffect="non-scaling-stroke"
          />
        )}
        </>, far)}
      </svg>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={!big} onClick={() => rect && onPick(rect)}>
          {useLabel ?? t("st.area.use")}
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>
          {t("st.area.cancel")}
        </Button>
        {rect && !big && <span className="self-center text-xs text-amber-700 dark:text-amber-300">{t("st.area.tooSmall")}</span>}
      </div>
    </div>
  );
}
