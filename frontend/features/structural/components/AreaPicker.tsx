"use client";

import { useMemo, useRef, useState } from "react";
import { Button } from "@/components/UI";
import { useI18n } from "@/i18n";
import type { ParsedDrawing, Pt } from "../engine/types";

/**
 * The whole sheet, and a rectangle the engineer drags around the one building
 * to design — for sheets that hold more than one plan side by side.
 */
export function AreaPicker({
  drawing,
  onPick,
  onCancel,
}: {
  drawing: ParsedDrawing;
  onPick: (area: { min: Pt; max: Pt }) => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const svgRef = useRef<SVGSVGElement>(null);
  const [start, setStart] = useState<Pt | null>(null);
  const [end, setEnd] = useState<Pt | null>(null);
  const [dragging, setDragging] = useState(false);

  const view = useMemo(() => {
    const b = drawing.bounds;
    const w = b.max.x - b.min.x, h = b.max.y - b.min.y;
    const pad = 0.03 * Math.max(w, h);
    // a light copy: enough lines to see the plans
    const step = Math.max(1, Math.ceil(drawing.segments.length / 40000));
    return {
      x: b.min.x - pad, y: -(b.max.y + pad), w: w + 2 * pad, h: h + 2 * pad,
      segs: drawing.segments.filter((_, i) => i % step === 0),
      u: Math.max(w, h) / 600,
    };
  }, [drawing]);

  // screen point → drawing coordinates (y up)
  const toDrawing = (e: React.PointerEvent): Pt | null => {
    const svg = svgRef.current;
    const m = svg?.getScreenCTM();
    if (!svg || !m) return null;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    return { x: p.x, y: -p.y };
  };

  const rect = start && end ? { min: { x: Math.min(start.x, end.x), y: Math.min(start.y, end.y) }, max: { x: Math.max(start.x, end.x), y: Math.max(start.y, end.y) } } : null;
  const big = rect && rect.max.x - rect.min.x > 2000 && rect.max.y - rect.min.y > 2000;

  return (
    <div className="space-y-3">
      <p className="text-sm text-slate-600 dark:text-slate-300">{t("st.area.how")}</p>
      <svg
        ref={svgRef}
        className="h-[58vh] min-h-[380px] w-full cursor-crosshair touch-none select-none rounded-lg border border-slate-200 bg-white dark:border-slate-800"
        viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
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
        <g stroke="#64748b" strokeWidth={view.u * 0.6}>
          {view.segs.map((s, i) => (
            <line key={i} x1={s.a.x} y1={-s.a.y} x2={s.b.x} y2={-s.b.y} />
          ))}
        </g>
        {rect && (
          <rect
            x={rect.min.x}
            y={-rect.max.y}
            width={rect.max.x - rect.min.x}
            height={rect.max.y - rect.min.y}
            fill="rgba(13,148,136,0.12)"
            stroke="#0d9488"
            strokeWidth={view.u * 2}
            strokeDasharray={`${view.u * 6} ${view.u * 3}`}
          />
        )}
      </svg>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={!big} onClick={() => rect && onPick(rect)}>
          {t("st.area.use")}
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>
          {t("st.area.cancel")}
        </Button>
        {rect && !big && <span className="self-center text-xs text-amber-700 dark:text-amber-300">{t("st.area.tooSmall")}</span>}
      </div>
    </div>
  );
}
