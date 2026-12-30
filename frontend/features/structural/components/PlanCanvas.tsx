"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DesignResult, Layout, PanelSystem, ParsedDrawing, Pt, Wall } from "../engine/types";
import { panelKey } from "../engine/systemChoice";
import { openingKey } from "../engine/freeElements";
import { buildCadIndex, cadSnap, followLine, nearestSegment, rectAround, type CadSnapKind } from "../engine/cadRef";
import { columnOrientation, columnRect } from "../engine/orientation";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";
import { brought, farOffset, nearBox } from "./farOrigin";

const TEAL = "#196481";
const COPPER = "#c97a51";
/** the concrete walls of the lifts and stairs */
const INK_CORE = "#334155";

interface View {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type CanvasMode = "layout" | "slab";
/** select: columns, beams and axis drags; addX / addY: click to place an axis; delAxis: click an axis bubble */
/** pick: click an element to select it (the editor); measure: two clicks give a distance and an angle */
/** beam: two clicks draw a beam in any direction; column: a click places one; opening: two corners cut a hole in the slab */
/** erase: a click on an element asks for its deletion */
/** fromLine: a click on a line of the original drawing makes a beam along it; openCad: a click inside a rectangle of its lines makes an opening */
/** cut: the corners of a piece to take out of a slab, clicked one after another and closed on the first */
export type EditTool = "select" | "addX" | "addY" | "delAxis" | "system" | "pick" | "measure" | "beam" | "column" | "opening" | "paste" | "erase" | "fromLine" | "openCad" | "cut" | "slab";
/** an element selected on the plan: its kind and its label (C3, B12, S4, SB2), an opening by its key */
/** `uid`: where the element is (editIdentity.ts) — its label is renumbered by every layout, its place is not */
export interface Picked { kind: "column" | "beam" | "slab" | "sloped" | "opening" | "cut" | "fslab"; id: string; uid?: string }
/** what caught the pointer */
export type SnapKind = "column" | "cross" | "end" | "mid" | "axis" | "free" | CadSnapKind;
const DRAWS: EditTool[] = ["measure", "beam", "column", "opening", "paste", "fromLine", "openCad", "cut", "slab"];
/** what the plan shows */
export interface CanvasLayers { arch: boolean; walls: boolean; grid: boolean; columns: boolean; beams: boolean; slabs: boolean; special: boolean }
export const ALL_LAYERS: CanvasLayers = { arch: true, walls: true, grid: true, columns: true, beams: true, slabs: true, special: true };
const PICK = "#f59e0b";

interface Props {
  drawing: ParsedDrawing;
  walls: Wall[];
  layout: Layout;
  design: DesignResult;
  mode: CanvasMode;
  showArch: boolean;
  onToggleColumn: (xi: number, yi: number) => void;
  onMoveGrid: (axis: "X" | "Y", index: number, pos: number) => void;
  tool?: EditTool;
  /** key "X:j,i" / "Y:i,j" of a grid edge, and whether a beam is there now */
  onToggleBeam?: (key: string, present: boolean) => void;
  onAddAxis?: (axis: "X" | "Y", pos: number) => void;
  onDeleteAxis?: (axis: "X" | "Y", index: number) => void;
  /** a slab clicked with the "system" tool: its key and its system now */
  onCycleSystem?: (key: string, current: PanelSystem | undefined) => void;
  /** beams designed under sloped walls, apart from the grid */
  slopedBeams?: import("../engine/slopedBeams").SlopedBeamDesign[];
  /** the editor: the selected element, and what a click on an element or on empty plan selects */
  picked?: Picked | null;
  /** the other elements selected with it (Shift + click) */
  also?: Picked[];
  /** a click on an element or on empty plan; `add` when Shift was held (add to / take from the selection) */
  onPick?: (p: Picked | null, add?: boolean) => void;
  /** a right-click on an element: where, for a menu of what can be done with it */
  onMenu?: (p: Picked, x: number, y: number) => void;
  layers?: Partial<CanvasLayers>;
  /** how strongly the original drawing shows under the model, 0…1 */
  archOpacity?: number;
  /** a scanned sheet under the drawing (scanTrace.ts): its picture, and its lines for the pointer to catch */
  backdrop?: import("../engine/scanTrace").Backdrop | null;
  /** the pointer's place on the plan, mm (null when it leaves) — called on every move, so it must not re-render the plan */
  onCursor?: (p: Pt | null) => void;
  /** the drawing tools: what was drawn, in plan coordinates (mm) */
  onDrawBeam?: (a: Pt, b: Pt, src?: { layer: string }) => void;
  onDrawColumn?: (at: Pt) => void;
  onDrawOpening?: (min: Pt, max: Pt, src?: { layer: string }) => void;
  /** the cut tool: the piece's corners, in plan coordinates (mm), once it is closed */
  onDrawCut?: (poly: Pt[]) => void;
  /** the slab tool: the outline of a slab drawn where there is none, once it is closed */
  onDrawSlab?: (poly: Pt[]) => void;
  /** the pointer also catches the lines of the original drawing (their ends, middles, crossings, arc centres) */
  cadSnapOn?: boolean;
  /**
   * The layout shown has edits the design has not been done for: the elements are drawn by their place and by the
   * size they were given (no designed section, no steel), and `design` is not read — it belongs to another layout.
   */
  stale?: boolean;
  /** the plan's windows, shown with the original drawing: marks to look at, nothing is designed from them */
  windows?: import("../engine/windowShapes").WindowMark[];
  /** beams drawn by the engineer that are not designed yet (shown as lines only) */
  ghostBeams?: { a: Pt; b: Pt }[];
  /** another floor over this one (floorCompare.ts): its beams and columns, and what differs */
  overlay?: import("../engine/floorCompare").FloorCompare | null;
  /** a place to look at: the view goes there when its key changes, and it is ringed */
  focus?: { at: Pt; key: string } | null;
  /** the column the column tool places: shown under the pointer */
  ghost?: { w: number; h: number; angle?: number; round?: boolean };
  /** typed values the second point of a beam must keep: its length (mm) and its angle from X (degrees) */
  exact?: { length?: number; angle?: number };
  /** the "paste" tool: a beam of this length and direction follows the pointer by its start; a click puts it down */
  pasteVec?: Pt;
  /** the grips of the selected element (grips.ts): points that can be dragged, in the select tool */
  grips?: import("../engine/grips").Grip[];
  /** the element's shape with a grip held at a point — null when that is not a valid element (the grip shows red) */
  gripShape?: (id: string, to: Pt) => { pts: Pt[]; closed: boolean } | null;
  /** a grip dropped */
  onGrip?: (id: string, to: Pt) => void;
  /** a right-click on a corner grip: take that corner out */
  onGripRemove?: (id: string) => void;
}

type Drag =
  | { kind: "pan"; cx: number; cy: number; view: View; moved: boolean }
  | { kind: "grid"; axis: "X" | "Y"; index: number; pos: number }
  | { kind: "grip"; id: string; to: Pt; caught: SnapKind; moved: boolean; cx: number; cy: number };

/** Plan view of the proposal. World y is flipped so the plan reads like CAD. */
export function PlanCanvas({ drawing, walls, layout, design, mode, showArch, onToggleColumn, onMoveGrid, tool = "select", onToggleBeam, onAddAxis, onDeleteAxis, onCycleSystem, slopedBeams = [], picked = null, also, onPick, onMenu, layers, archOpacity = 1, onCursor, onDrawBeam, onDrawColumn, onDrawOpening, ghost, exact, pasteVec, cadSnapOn = false, stale = false, ghostBeams = [], onDrawCut, grips = [], gripShape, onGrip, onGripRemove, onDrawSlab, overlay, focus = null, backdrop = null, windows = [] }: Props) {
  const { t } = useI18n();
  const L: CanvasLayers = { ...ALL_LAYERS, ...layers };
  /** the tools in which a click on an element is about that element */
  const picking = tool === "pick" || tool === "erase";
  const isSel = (kind: Picked["kind"], id: string) => (picked?.kind === kind && picked.id === id) || !!also?.some((q) => q.kind === kind && q.id === id);
  /** a right-click on an element opens its menu (and never the browser's) */
  const menu = (e: React.MouseEvent, q: Picked) => { if (!picking || !onMenu) return; e.preventDefault(); e.stopPropagation(); onMenu(q, e.clientX, e.clientY); };
  /** the measuring tool: the first point, then the second */
  const [meas, setMeas] = useState<{ a: Pt; b?: Pt } | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const xs = layout.grid.x.map((g) => g.pos);
  const ys = layout.grid.y.map((g) => g.pos);

  // the original drawing's lines, found quickly near the pointer
  const cadSegs = useMemo(() => (backdrop ? [...drawing.segments, ...backdrop.lines] : drawing.segments), [drawing, backdrop]);
  const cadIdx = useMemo(() => buildCadIndex(cadSegs), [cadSegs]);
  /** the line of the drawing under the pointer (followed through its pieces), and the rectangle of lines the pointer is in */
  const [overLine, setOverLine] = useState<{ a: Pt; b: Pt; layer: string } | null>(null);
  const [overRect, setOverRect] = useState<{ min: Pt; max: Pt } | null>(null);
  /** the corners of the cut being drawn — only while the cut tool is in hand */
  const [polyDraft, setPolyDraft] = useState<{ tool: EditTool; pts: Pt[] }>({ tool: "cut", pts: [] });
  /** the two tools that draw a closed outline corner by corner: a piece to cut out, a slab to add */
  const polyTool = tool === "cut" || tool === "slab";
  const cutPts = polyTool && polyDraft.tool === tool ? polyDraft.pts : [];
  const setCutDraft = (pts: Pt[]) => setPolyDraft({ tool, pts });
  const extent = useMemo(() => {
    const minX = Math.min(xs[0] ?? 0, drawing.bounds.min.x);
    const maxX = Math.max(xs[xs.length - 1] ?? 0, drawing.bounds.max.x);
    const minY = Math.min(ys[0] ?? 0, drawing.bounds.min.y);
    const maxY = Math.max(ys[ys.length - 1] ?? 0, drawing.bounds.max.y);
    // Use the structural grid when the sheet has far-away clutter.
    const gx0 = xs[0] ?? minX, gx1 = xs[xs.length - 1] ?? maxX;
    const gy0 = ys[0] ?? minY, gy1 = ys[ys.length - 1] ?? maxY;
    const span = Math.max(gx1 - gx0, gy1 - gy0, 1000);
    const pad = span * 0.3 + 1500;
    return { x: gx0 - pad, y: -(gy1 + pad), w: gx1 - gx0 + 2 * pad, h: gy1 - gy0 + 2 * pad, span };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drawing]);

  const [view, setView] = useState<View>(extent);
  // a drawing far from its origin is drawn near it (farOrigin.ts); the pointer's place is given back as the file has it
  const far = useMemo(() => farOffset(extent), [extent]);
  // the view starts again for another drawing — not for another floor of the same building, which keeps the place looked at
  const extentKey = [extent.x, extent.y, extent.w, extent.h].map(Math.round).join();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => setView(extent), [extentKey]);
  const focusKey = focus?.key;
  useEffect(() => {
    if (!focus) return;
    // half the plan across, with the place in the middle; the panel of faults lies over one side
    setView((v) => { const w = extent.w / 2.4, h = (v.h * w) / v.w; return { x: focus.at.x - w / 2, y: -focus.at.y - h / 2, w, h }; });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusKey]);
  const [drag, setDrag] = useState<Drag | null>(null);

  // Sizes in drawing units (mm), scaled to the building.
  const u = Math.max(extent.span / 42, 150);
  // zoomed in, the axes' circles stay as they are on the screen and the lettering grows half as fast as the plan
  const near = Math.min(1, view.w / extent.w);
  const bubbleR = u * 1.35 * near;
  const textH = u * 1.1 * Math.sqrt(near);
  const gridExt = u * 6;
  // Axis bubbles closer than a bubble apart go to alternating rows (0, 1, 2…).
  const stagger = (pos: number[]) => {
    const rows: number[] = [];
    pos.forEach((p, k) => {
      let r = 0;
      while (pos.some((q, m) => m < k && rows[m] === r && Math.abs(q - p) < bubbleR * 2.1)) r++;
      rows.push(r);
    });
    return rows;
  };

  const toWorld = useCallback((clientX: number, clientY: number) => {
    const svg = svgRef.current;
    const ctm = svg?.getScreenCTM();
    if (!svg || !ctm) return { x: 0, y: 0 };
    const p = new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse());
    return { x: p.x + far.x, y: -(p.y + far.y) };
  }, [far]);

  // Wheel zoom around the pointer (non-passive so the page does not scroll).
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const ctm = svg.getScreenCTM();
      if (!ctm) return;
      const q = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse()), p = { x: q.x + far.x, y: q.y + far.y };
      const k = e.deltaY > 0 ? 1.15 : 1 / 1.15;
      setView((v) => {
        const w = Math.min(Math.max(v.w * k, extent.w / 20), extent.w * 4);
        const f = w / v.w;
        return { x: p.x - (p.x - v.x) * f, y: p.y - (p.y - v.y) * f, w, h: v.h * f };
      });
    };
    svg.addEventListener("wheel", onWheel, { passive: false });
    return () => svg.removeEventListener("wheel", onWheel);
  }, [extent, far]);

  const zoom = (k: number) =>
    setView((v) => {
      const cx = v.x + v.w / 2, cy = v.y + v.h / 2;
      return { x: cx - (v.w * k) / 2, y: cy - (v.h * k) / 2, w: v.w * k, h: v.h * k };
    });

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    (e.target as Element).setPointerCapture?.(e.pointerId);
    setDrag({ kind: "pan", cx: e.clientX, cy: e.clientY, view, moved: false });
  };
  const startGridDrag = (e: React.PointerEvent, axis: "X" | "Y", index: number) => {
    e.stopPropagation();
    if (tool === "delAxis") {
      onDeleteAxis?.(axis, index);
      return;
    }
    (e.target as Element).setPointerCapture?.(e.pointerId);
    setDrag({ kind: "grid", axis, index, pos: axis === "X" ? xs[index] : ys[index] });
  };
  const startGrip = (e: React.PointerEvent, g: { id: string; at: Pt }) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    (e.target as Element).setPointerCapture?.(e.pointerId);
    setDrag({ kind: "grip", id: g.id, to: g.at, caught: "free", moved: false, cx: e.clientX, cy: e.clientY });
  };
  /**
   * A point caught by what is near it, the nearest first: a column, a crossing of two axes, an end of a beam or of a
   * wall, the middle of a beam; else an axis it is close to (that coordinate only); else the point, to the centimetre.
   */
  const snapEx = (w: Pt): { p: Pt; kind: SnapKind } => {
    const reach = u * 1.2;
    let best: Pt | null = null, kind: SnapKind = "free", bd = reach;
    const tryPt = (p: Pt, k: SnapKind) => { const d = Math.hypot(p.x - w.x, p.y - w.y); if (d < bd) { bd = d; best = p; kind = k; } };
    // the original drawing, when it is shown and catching is on: its points compete with the model's by distance
    const cad = cadSnapOn && showArch && L.arch ? cadSnap(cadIdx, cadSegs, drawing.arcs, w, reach) : null;
    if (cad && cad.kind !== "cadOn") tryPt(cad.p, cad.kind);
    for (const c of layout.columns) tryPt(c.at, "column");
    for (const x of xs) for (const y of ys) tryPt({ x, y }, "cross");
    for (const b of slopedBeams) { tryPt(b.a, "end"); tryPt(b.b, "end"); tryPt({ x: (b.a.x + b.b.x) / 2, y: (b.a.y + b.b.y) / 2 }, "mid"); }
    for (const b of layout.beams) tryPt({ x: (b.a.x + b.b.x) / 2, y: (b.a.y + b.b.y) / 2 }, "mid");
    for (const wl of walls) { tryPt(wl.a, "end"); tryPt(wl.b, "end"); }
    if (best) return { p: best, kind };
    // on a line of the drawing, before an axis: the engineer is tracing that line
    if (cad) return cad;
    const near = (arr: number[], v: number) => arr.reduce<number | null>((q, a) => (Math.abs(a - v) < reach * 0.6 && (q === null || Math.abs(a - v) < Math.abs(q - v)) ? a : q), null);
    const ax = near(xs, w.x), ay = near(ys, w.y);
    if (ax !== null || ay !== null) return { p: { x: ax ?? Math.round(w.x / 10) * 10, y: ay ?? Math.round(w.y / 10) * 10 }, kind: "axis" };
    return { p: { x: Math.round(w.x / 10) * 10, y: Math.round(w.y / 10) * 10 }, kind: "free" };
  };
  const snap = (w: Pt): Pt => snapEx(w).p;
  /**
   * Where a drawing tool is aiming: the caught point — and, for the second point of a beam, the typed length and
   * angle when given, or (Shift held, nothing caught) the nearest 15° from the first point.
   */
  const aim = (e: { clientX: number; clientY: number; shiftKey: boolean }): { p: Pt; kind: SnapKind } => {
    const s = snapEx(toWorld(e.clientX, e.clientY));
    const a = tool === "beam" ? anchorNow : null;
    if (!a) return s;
    let ang = Math.atan2(s.p.y - a.y, s.p.x - a.x), len = Math.hypot(s.p.x - a.x, s.p.y - a.y);
    const typedAng = exact?.angle !== undefined && Number.isFinite(exact.angle), typedLen = exact?.length !== undefined && exact.length > 0;
    if (!typedAng && !typedLen && !(e.shiftKey && s.kind === "free")) return s;
    if (typedAng) ang = (exact!.angle! * Math.PI) / 180;
    else if (e.shiftKey && s.kind === "free") ang = Math.round(ang / (Math.PI / 12)) * (Math.PI / 12);
    if (typedLen) len = exact!.length!;
    return { p: { x: Math.round(a.x + len * Math.cos(ang)), y: Math.round(a.y + len * Math.sin(ang)) }, kind: typedAng || typedLen ? "free" : s.kind };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (onCursor || DRAWS.includes(tool)) {
      const w = toWorld(e.clientX, e.clientY);
      onCursor?.(w);
      if (tool === "measure") setHover(snap(w));
      else if (tool === "fromLine") {
        const n = nearestSegment(cadIdx, cadSegs, w, u * 1.5);
        const line = n ? followLine(cadIdx, cadSegs, n.i) : null;
        setOverLine(line && n ? { a: line.a, b: line.b, layer: cadSegs[n.i].layer } : null);
      } else if (tool === "openCad") setOverRect(rectAround(cadSegs, w));
      else if (DRAWS.includes(tool)) { const s = aim(e); setHover(s.p); setCaught(s.kind); }
    }
    if (tool === "addX" || tool === "addY") {
      const w = toWorld(e.clientX, e.clientY);
      setHover({ x: Math.round(w.x / 50) * 50, y: Math.round(w.y / 50) * 50 });
    }
    const d = drag;
    if (!d) return;
    if (d.kind === "pan") {
      const rect = svgRef.current?.getBoundingClientRect();
      if (!rect) return;
      const scale = d.view.w / rect.width;
      const dx = (e.clientX - d.cx) * scale;
      const dy = (e.clientY - d.cy) * scale;
      if (Math.abs(e.clientX - d.cx) + Math.abs(e.clientY - d.cy) > 3) {
        setView({ ...d.view, x: d.view.x - dx, y: d.view.y - dy });
        if (!d.moved) setDrag({ ...d, moved: true });
      }
    } else if (d.kind === "grip") {
      // a grip follows the pointer, caught by what is near it like a drawing tool (a few pixels of play before it starts)
      if (!d.moved && Math.abs(e.clientX - d.cx) + Math.abs(e.clientY - d.cy) <= 3) return;
      const s = snapEx(toWorld(e.clientX, e.clientY));
      setDrag({ ...d, to: s.p, caught: s.kind, moved: true });
    } else {
      const w = toWorld(e.clientX, e.clientY);
      const arr = d.axis === "X" ? xs : ys;
      const lo = (arr[d.index - 1] ?? -Infinity) + 500;
      const hi = (arr[d.index + 1] ?? Infinity) - 500;
      const raw = d.axis === "X" ? w.x : w.y;
      const pos = Math.min(hi, Math.max(lo, Math.round(raw / 50) * 50));
      setDrag({ ...d, pos });
    }
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const d = drag;
    if (d?.kind === "grid") onMoveGrid(d.axis, d.index, d.pos);
    // a grip dropped: only where the element is still a valid one
    if (d?.kind === "grip" && d.moved && (!gripShape || gripShape(d.id, d.to))) onGrip?.(d.id, d.to);
    // a click (no drag) on the plan places a new axis
    if (d?.kind === "pan" && !d.moved && (tool === "addX" || tool === "addY") && onAddAxis) {
      const w = toWorld(e.clientX, e.clientY);
      onAddAxis(tool === "addX" ? "X" : "Y", Math.round((tool === "addX" ? w.x : w.y) / 50) * 50);
    }
    if (d?.kind === "pan" && !d.moved && tool === "measure") {
      const p = snap(toWorld(e.clientX, e.clientY));
      setMeas((m) => (!m || m.b ? { a: p } : { a: m.a, b: p }));
    }
    // the drawing tools: a click is a point of what is being drawn
    // the cut tool: each click is a corner; a click on the first corner (or a double click) closes the piece
    if (d?.kind === "pan" && !d.moved && polyTool) {
      const p = aim(e).p;
      const first = cutPts[0];
      const closes = cutPts.length >= 3 && first && Math.hypot(p.x - first.x, p.y - first.y) <= u * 1.2;
      if (closes || (e.detail >= 2 && cutPts.length >= 3)) { (tool === "slab" ? onDrawSlab : onDrawCut)?.(cutPts); setCutDraft([]); }
      else if (!cutPts.length || Math.hypot(p.x - cutPts[cutPts.length - 1].x, p.y - cutPts[cutPts.length - 1].y) > 20) setCutDraft([...cutPts, p]);
    }
    // a line of the original drawing becomes a beam along it; a rectangle of its lines becomes an opening
    if (d?.kind === "pan" && !d.moved && tool === "fromLine" && overLine && Math.hypot(overLine.b.x - overLine.a.x, overLine.b.y - overLine.a.y) >= 300) onDrawBeam?.(overLine.a, overLine.b, { layer: overLine.layer });
    if (d?.kind === "pan" && !d.moved && tool === "openCad" && overRect) onDrawOpening?.(overRect.min, overRect.max, { layer: "CAD" });
    if (d?.kind === "pan" && !d.moved && tool === "paste" && pasteVec) {
      const p = aim(e).p;
      onDrawBeam?.(p, { x: p.x + pasteVec.x, y: p.y + pasteVec.y });
    }
    if (d?.kind === "pan" && !d.moved && (tool === "beam" || tool === "opening" || tool === "column")) {
      const p = aim(e).p;
      if (tool === "column") onDrawColumn?.(p);
      else if (!anchorNow) setAnchor({ tool, p });
      else {
        const a = anchorNow;
        setAnchor(null);
        if (tool === "beam") { if (Math.hypot(p.x - a.x, p.y - a.y) >= 300) onDrawBeam?.(a, p); }
        else if (Math.abs(p.x - a.x) >= 200 && Math.abs(p.y - a.y) >= 200) onDrawOpening?.({ x: Math.min(a.x, p.x), y: Math.min(a.y, p.y) }, { x: Math.max(a.x, p.x), y: Math.max(a.y, p.y) });
      }
    }
    // a click on the plan itself (columns and beams take their own clicks): the slab there, or nothing
    if (d?.kind === "pan" && !d.moved && picking && onPick) {
      const w = toWorld(e.clientX, e.clientY);
      const s = L.slabs ? layout.slabs.find((p) => w.x >= xs[p.xi] && w.x <= xs[p.xi2] && w.y >= ys[p.yi] && w.y <= ys[p.yi2]) : undefined;
      // the erase tool is about what can be deleted: a slab is not, so a click on one is a click on nothing
      onPick(s && tool === "pick" ? { kind: "slab", id: s.id } : null, e.shiftKey);
    }
    setDrag(null);
  };
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null);
  /** the first point of a beam or of an opening being drawn — only while that tool is the one in hand */
  const [anchor, setAnchor] = useState<{ tool: EditTool; p: Pt } | null>(null);
  const anchorNow = anchor && anchor.tool === tool ? anchor.p : null;
  const [caught, setCaught] = useState<SnapKind>("free");
  // leaving the measuring tool clears what was measured
  const measuring = tool === "measure";
  const shownMeas = measuring ? meas : null;

  // Grid positions including a line being dragged.
  const gx = xs.map((p, i) => (drag?.kind === "grid" && drag.axis === "X" && drag.index === i ? drag.pos : p));
  const gy = ys.map((p, i) => (drag?.kind === "grid" && drag.axis === "Y" && drag.index === i ? drag.pos : p));
  const X0 = gx[0], X1 = gx[gx.length - 1], Y0 = gy[0], Y1 = gy[gy.length - 1];

  const colDesign = new Map(design.columns.map((c) => [c.id, c]));
  const beamDesign = new Map(design.beams.map((b) => [b.id, b]));
  const slabDesign = new Map(design.slabs.map((s) => [s.id, s]));
  const hasCol = new Set(layout.columns.map((c) => `${c.xi},${c.yi}`));
  const cellIn = (i: number, j: number) => !!layout.inside[i]?.[j];

  return (
    <div className="relative h-full w-full">
      <svg
        ref={svgRef}
        viewBox={nearBox(view, far)}
        className="h-full w-full touch-none select-none bg-[#f7fafb] dark:bg-slate-950"
        style={{ cursor: tool === "addX" ? "col-resize" : tool === "addY" ? "row-resize" : drag?.kind === "pan" && drag.moved ? "grabbing" : DRAWS.includes(tool) ? "crosshair" : tool === "erase" ? "not-allowed" : picking ? "default" : "grab" }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onPointerLeave={() => { setHover(null); onCursor?.(null); }}
        onContextMenu={(e) => {
          if (picking) e.preventDefault();
          // in the cut tool the right button takes the last corner back
          if (polyTool) { e.preventDefault(); setCutDraft(cutPts.slice(0, -1)); }
        }}
        role="img"
        aria-label={t("st.step.result")}
      >
        {brought(<>
        {/* architectural reference */}
        {showArch && L.arch && (
          <g className="stroke-slate-300 dark:stroke-slate-700" strokeWidth={u * 0.12} fill="none" opacity={archOpacity}>
            {backdrop && <image href={backdrop.href} x={backdrop.x} y={backdrop.y} width={backdrop.w} height={backdrop.h} preserveAspectRatio="none" className="dark:invert" />}
            {drawing.segments.map((s, i) => (
              <line key={i} x1={s.a.x} y1={-s.a.y} x2={s.b.x} y2={-s.b.y} />
            ))}
          </g>
        )}

        {/* walls (detected) */}
        <g className="fill-slate-300/70 dark:fill-slate-700/70" display={L.walls ? undefined : "none"}>
          {walls.map((w, i) =>
            w.orientation === "H" ? (
              <rect key={i} x={Math.min(w.a.x, w.b.x)} y={-w.a.y - w.thickness / 2} width={Math.abs(w.b.x - w.a.x)} height={w.thickness} />
            ) : (
              <rect key={i} x={w.a.x - w.thickness / 2} y={-Math.max(w.a.y, w.b.y)} width={w.thickness} height={Math.abs(w.b.y - w.a.y)} />
            ),
          )}
        </g>

        {/* slab panels */}
        {L.slabs && layout.slabs.map((p) => {
          const x0 = gx[p.xi], x1 = gx[p.xi2], y0 = gy[p.yi], y1 = gy[p.yi2];
          // the "system" tool: each slab coloured by its system, clicked to change it
          if (tool === "system" && mode === "layout") {
            const sys = p.system ?? "solid";
            const fill = sys === "hourdi" ? "rgba(201,122,81,0.28)" : sys === "hidden" ? "rgba(124,58,237,0.22)" : "rgba(25,100,129,0.16)";
            return (
              <g key={p.id} className="cursor-pointer" onPointerDown={(e) => e.stopPropagation()} onClick={() => onCycleSystem?.(panelKey(p), p.system)}>
                <rect x={x0} y={-y1} width={x1 - x0} height={y1 - y0} fill={fill} stroke={TEAL} strokeWidth={u * 0.1} className="hover:opacity-80" />
                <text x={(x0 + x1) / 2} y={-(y0 + y1) / 2} fontSize={textH * 0.9} textAnchor="middle" dominantBaseline="middle" className="fill-slate-900 dark:fill-slate-100" fontWeight={700}>
                  {t(`st.psys.${sys}`)}
                </text>
              </g>
            );
          }
          // a slab with an outline of its own (cut by a sloped wall or by the engineer, L-shaped) is drawn by it, as in
          // the 3-D views; its free edges are marked
          if (p.poly && p.poly.length >= 3) {
            const poly = p.poly!;
            return (
              <g key={p.id}>
                <polygon
                  points={poly.map((q) => `${q.x},${-q.y}`).join(" ")}
                  fill={isSel("slab", p.id) ? "rgba(245,158,11,0.22)" : mode === "slab" ? "rgba(25,100,129,0.07)" : "rgba(25,100,129,0.035)"}
                  stroke={isSel("slab", p.id) ? PICK : "rgba(25,100,129,0.5)"}
                  strokeWidth={isSel("slab", p.id) ? u * 0.25 : u * 0.06}
                />
                {poly.map((a, k) => {
                  if (!p.edgeFree?.[k]) return null;
                  const b = poly[(k + 1) % poly.length];
                  return (
                    <line key={k} x1={a.x} y1={-a.y} x2={b.x} y2={-b.y} stroke="#dc2626" strokeWidth={u * 0.22} strokeDasharray={`${u * 0.7} ${u * 0.3} ${u * 0.15} ${u * 0.3}`}>
                      <title>{t("st.lg.freeEdge")}</title>
                    </line>
                  );
                })}
              </g>
            );
          }
          return (
            <rect
              key={p.id}
              x={x0}
              y={-y1}
              width={x1 - x0}
              height={y1 - y0}
              fill={isSel("slab", p.id) ? "rgba(245,158,11,0.22)" : mode === "slab" ? "rgba(25,100,129,0.07)" : "rgba(25,100,129,0.035)"}
              stroke={isSel("slab", p.id) ? PICK : undefined}
              strokeWidth={isSel("slab", p.id) ? u * 0.25 : undefined}
            />
          );
        })}

        {/* where a sloped wall is the slab's edge: the piece of slab outside the grid, and the part of a panel beyond the wall */}
        {L.slabs && (layout.edgeCells ?? []).map((c) => {
          const pts = (c.inside ? c.cutPoly : c.poly).map((p) => `${p.x},${-p.y}`).join(" ");
          return (
            <polygon
              key={`${c.xi},${c.yi}`}
              points={pts}
              pointerEvents="none"
              fill={c.inside ? "rgba(148,163,184,0.45)" : "rgba(13,148,136,0.22)"}
              stroke={c.inside ? "#64748b" : "#0f766e"}
              strokeWidth={u * 0.14}
              strokeDasharray={`${u * 0.5} ${u * 0.3}`}
            />
          );
        })}

        {/* beams under sloped walls: the beam, its name, and what each end rests on */}
        {mode === "layout" && L.beams && slopedBeams.map((b) => (
          <g
            key={b.id}
            pointerEvents={picking ? undefined : "none"}
            className={picking ? "cursor-pointer" : undefined}
            onPointerDown={(e) => picking && e.stopPropagation()}
            onClick={(e) => picking && onPick?.({ kind: "sloped", id: b.id }, e.shiftKey)}
            onContextMenu={(e) => menu(e, { kind: "sloped", id: b.id })}
          >
            <title>{`${b.id} — ${t(b.freeUid ? "st.lg.beamDrawn" : "st.lg.beamSloped")} — ${b.b0}×${b.h} — ${(b.length / 1000).toFixed(2)} m${b.ok ? "" : ` — ${t("st.lg.failed")}`}`}</title>
            {isSel("sloped", b.id) && <line x1={b.a.x} y1={-b.a.y} x2={b.b.x} y2={-b.b.y} stroke={PICK} strokeWidth={u * 1.3} strokeLinecap="round" opacity={0.75} />}
            {/* the beam is a thin line: a wide unseen one under the pointer makes it easy to click */}
            <line x1={b.a.x} y1={-b.a.y} x2={b.b.x} y2={-b.b.y} stroke="transparent" strokeWidth={u * 1.8} strokeLinecap="round" />
            {/* a beam the engineer drew is a long-dashed line; one under a sloped wall is solid; one that fails is red */}
            <line x1={b.a.x} y1={-b.a.y} x2={b.b.x} y2={-b.b.y} stroke={b.ok ? "#7c3aed" : "#dc2626"} strokeWidth={u * 0.45} strokeLinecap={b.freeUid ? "butt" : "round"} strokeDasharray={b.freeUid ? `${u * 1.6} ${u * 0.35}` : undefined} opacity={0.9} />
            {b.supports.map((s, i) =>
              s.kind === "new" ? (
                // an end that rests on nothing: a warning sign, named
                <g key={i}>
                  <title>{t("st.lg.noSupport")}</title>
                  <path d={`M${s.at.x} ${-s.at.y - u * 0.75} l${u * 0.7} ${u * 1.25} h${-u * 1.4} z`} fill="#fef2f2" stroke="#dc2626" strokeWidth={u * 0.16} strokeLinejoin="round" />
                  <text x={s.at.x} y={-s.at.y + u * 0.36} fontSize={textH * 0.75} textAnchor="middle" fill="#b91c1c" fontWeight={800}>!</text>
                </g>
              ) : (
                <circle key={i} cx={s.at.x} cy={-s.at.y} r={u * 0.3} fill={s.kind === "column" ? "#7c3aed" : "#fff"} stroke="#7c3aed" strokeWidth={u * 0.15}>
                  <title>{t(s.kind === "column" ? "st.lg.onColumn" : "st.lg.onBeam")}</title>
                </circle>
              ),
            )}
            <text x={(b.a.x + b.b.x) / 2} y={-(b.a.y + b.b.y) / 2 - u * 0.5} fontSize={textH * 0.85} textAnchor="middle" fill={b.ok ? "#6d28d9" : "#b91c1c"} fontWeight={700}>
              {b.id}{b.freeUid ? " ✎" : ""}{b.ok ? "" : " ✕"}
            </text>
          </g>
        ))}

        {/* beams the engineer drew that the design has not been done for yet */}
        {mode === "layout" && L.beams && ghostBeams.map((b, k) => (
          <line key={`gb${k}`} x1={b.a.x} y1={-b.a.y} x2={b.b.x} y2={-b.b.y} stroke="#7c3aed" strokeWidth={u * 0.4} strokeDasharray={`${u * 0.8} ${u * 0.5}`} opacity={0.7} pointerEvents="none" />
        ))}

        {/* balconies (cantilever slabs) */}
        {L.special && (layout.cantilevers ?? []).map((c) => (
          <g key={c.id}>
            <polygon points={(c.poly ?? [c.min, { x: c.max.x, y: c.min.y }, c.max, { x: c.min.x, y: c.max.y }]).map((p) => `${p.x},${-p.y}`).join(" ")} fill="rgba(5,150,105,0.14)" stroke="#047857" strokeWidth={u * 0.15} strokeDasharray={`${u * 0.6} ${u * 0.3}`} />
            <text x={c.poly ? c.poly.reduce((s, p) => s + p.x, 0) / c.poly.length : (c.min.x + c.max.x) / 2} y={-(c.poly ? c.poly.reduce((s, p) => s + p.y, 0) / c.poly.length : (c.min.y + c.max.y) / 2)} fontSize={textH * 0.9} textAnchor="middle" dominantBaseline="middle" fill="#065f46" fontWeight={700}>
              {c.id}
            </text>
          </g>
        ))}

        {/* round stairs (a hole in the floor) and minarets (a tower of their own) */}
        {L.special && (layout.roundStairs ?? []).map((s, k) => (
          <g key={`rs${k}`}>
            <circle cx={s.c.x} cy={-s.c.y} r={s.outer} fill="rgba(217,119,6,0.12)" stroke="#b45309" strokeWidth={u * 0.15} strokeDasharray={`${u * 0.6} ${u * 0.3}`} />
            <circle cx={s.c.x} cy={-s.c.y} r={s.inner} fill="none" stroke="#b45309" strokeWidth={u * 0.1} />
          </g>
        ))}
        {L.special && (layout.minarets ?? []).map((m, k) => (
          <circle key={`mn${k}`} cx={m.c.x} cy={-m.c.y} r={m.r} fill="none" stroke="#7c3aed" strokeWidth={u * 0.25} strokeDasharray={`${u * 0.8} ${u * 0.4}`} />
        ))}

        {/* stairs found on the plan: box, flights, name */}
        {L.special && (layout.stairs ?? []).map((s) => (
          <g key={s.id}>
            <rect x={s.min.x} y={-s.max.y} width={s.max.x - s.min.x} height={s.max.y - s.min.y} fill="rgba(217,119,6,0.10)" stroke="#b45309" strokeWidth={u * 0.15} strokeDasharray={`${u * 0.6} ${u * 0.3}`} />
            {s.flights.map((f, k) => (
              <rect key={k} x={f.min.x} y={-f.max.y} width={f.max.x - f.min.x} height={f.max.y - f.min.y} fill="rgba(217,119,6,0.18)" />
            ))}
            <text x={(s.min.x + s.max.x) / 2} y={-(s.min.y + s.max.y) / 2} fontSize={textH} textAnchor="middle" fill="#92400e" fontWeight={700}>
              {s.id}
            </text>
          </g>
        ))}

        {/* the slabs the engineer drew: their outlines as drawn (the slab itself is the panels above) */}
        {L.slabs && (layout.freeSlabs ?? []).map((s) => {
          const sel = isSel("fslab", s.uid);
          return (
            <polygon
              key={s.uid}
              points={s.poly.map((q) => `${q.x},${-q.y}`).join(" ")}
              fill={sel ? "rgba(245,158,11,0.2)" : "rgba(13,148,136,0.06)"}
              stroke={sel ? PICK : "#0d9488"}
              strokeWidth={u * (sel ? 0.25 : 0.12)}
              strokeDasharray={`${u * 0.6} ${u * 0.25}`}
              pointerEvents={picking ? "stroke" : "none"}
              className={picking ? "cursor-pointer" : undefined}
              onPointerDown={(e) => picking && e.stopPropagation()}
              onClick={(e) => picking && onPick?.({ kind: "fslab", id: s.uid }, e.shiftKey)}
              onContextMenu={(e) => menu(e, { kind: "fslab", id: s.uid })}
            >
              <title>{t("st.lg.fslab")}</title>
            </polygon>
          );
        })}
        {/* the pieces the engineer cut out of the slabs: no slab there */}
        {L.slabs && (layout.slabCuts ?? []).map((c) => {
          const sel = isSel("cut", c.uid);
          const off = !!layout.slabCutsOff?.includes(c.uid);
          return (
            <polygon
              key={c.uid}
              points={c.poly.map((q) => `${q.x},${-q.y}`).join(" ")}
              fill={sel ? "rgba(245,158,11,0.3)" : off ? "rgba(100,116,139,0.12)" : "rgba(220,38,38,0.10)"}
              stroke={sel ? PICK : off ? "#64748b" : "#dc2626"}
              strokeWidth={u * (sel ? 0.25 : 0.1)}
              strokeDasharray={`${u * 0.35} ${u * 0.25}`}
              pointerEvents={picking ? undefined : "none"}
              className={picking ? "cursor-pointer" : undefined}
              onPointerDown={(e) => picking && e.stopPropagation()}
              onClick={(e) => picking && onPick?.({ kind: "cut", id: c.uid }, e.shiftKey)}
              onContextMenu={(e) => menu(e, { kind: "cut", id: c.uid })}
            >
              <title>{t(off ? "st.lg.cutOff" : "st.lg.cut")}</title>
            </polygon>
          );
        })}
        {polyTool && (cutPts.length > 0 || hover) && (() => {
          const ink = tool === "slab" ? "#0d9488" : "#dc2626", wash = tool === "slab" ? "rgba(13,148,136,0.18)" : "rgba(220,38,38,0.15)";
          const pts = hover ? [...cutPts, hover] : cutPts;
          const area = pts.length >= 3 ? Math.abs(pts.reduce((s, q, i) => { const n = pts[(i + 1) % pts.length]; return s + q.x * n.y - n.x * q.y; }, 0)) / 2e6 : 0;
          return (
            <g pointerEvents="none">
              {pts.length >= 3 && <polygon points={pts.map((q) => `${q.x},${-q.y}`).join(" ")} fill={wash} stroke="none" />}
              <polyline points={pts.map((q) => `${q.x},${-q.y}`).join(" ")} fill="none" stroke={ink} strokeWidth={u * 0.16} />
              {cutPts.map((q, k) => <circle key={k} cx={q.x} cy={-q.y} r={u * (k === 0 ? 0.45 : 0.28)} fill={k === 0 ? "#fff" : ink} stroke={ink} strokeWidth={u * 0.14} />)}
              {hover && caught !== "free" && <text x={hover.x + u * 0.8} y={-hover.y - u * 0.7} fontSize={textH * 0.7} fill="#15803d" fontWeight={700}>{t(`st.snap.${caught}`)}</text>}
              {hover && area > 0 && <text x={hover.x + u * 0.8} y={-hover.y + u * 1.1} fontSize={textH * 0.8} fill={ink} fontWeight={700} direction="ltr">{`${area.toFixed(2)} m²`}</text>}
            </g>
          );
        })()}

        {/* openings through the slab: read from the drawing, or drawn by the engineer */}
        {L.special && (layout.openings ?? []).map((o) => {
          const key = openingKey(o), sel = isSel("opening", key);
          const x0 = o.at.x - o.w / 2, y0 = -(o.at.y + o.h / 2);
          return (
            <g
              key={key}
              pointerEvents={picking ? undefined : "none"}
              className={picking ? "cursor-pointer" : undefined}
              onPointerDown={(e) => picking && e.stopPropagation()}
              onClick={(e) => picking && onPick?.({ kind: "opening", id: key }, e.shiftKey)}
              onContextMenu={(e) => menu(e, { kind: "opening", id: key })}
            >
              <title>{`${t(o.uid ? "st.lg.openDrawn" : o.kind === "shaft" ? "st.lg.shaft" : o.lift ? "st.lg.liftRead" : "st.lg.openRead")} — ${(o.w / 1000).toFixed(2)} × ${(o.h / 1000).toFixed(2)} m`}</title>
              <rect x={x0} y={y0} width={o.w} height={o.h} fill={sel ? "rgba(245,158,11,0.3)" : "rgba(255,255,255,0.75)"} stroke={sel ? PICK : o.uid ? "#be123c" : "#475569"} strokeWidth={u * (sel ? 0.25 : 0.12)} strokeDasharray={o.uid ? undefined : `${u * 0.5} ${u * 0.3}`} />
              <path d={`M${x0} ${y0} l${o.w} ${o.h} M${x0 + o.w} ${y0} l${-o.w} ${o.h}`} stroke={o.uid ? "#be123c" : "#475569"} strokeWidth={u * 0.08} fill="none" />
            </g>
          );
        })}

        {/* grid */}
        {/* (a click goes through them: an axis lies exactly on the beam or the column it is under, and took its clicks) */}
        <g pointerEvents="none" stroke={COPPER} strokeWidth={u * 0.1} strokeDasharray={`${u * 1.5} ${u * 0.6} ${u * 0.3} ${u * 0.6}`} display={L.grid ? undefined : "none"}>
          {gx.map((x, i) => (
            <line key={`gx${i}`} x1={x} y1={-(Y1 + gridExt)} x2={x} y2={-(Y0 - gridExt)} />
          ))}
          {gy.map((y, j) => (
            <line key={`gy${j}`} x1={X0 - gridExt} y1={-y} x2={X1 + gridExt} y2={-y} />
          ))}
        </g>
        {/* grid spacing */}
        <g className="fill-slate-500 dark:fill-slate-400" fontSize={textH * 0.75} textAnchor="middle" display={L.grid ? undefined : "none"}>
          {gx.slice(1).map((x, i) => (
            <text key={`dx${i}`} x={(gx[i] + x) / 2} y={-(Y1 + gridExt * 0.55)}>
              {((x - gx[i]) / 1000).toFixed(2)}
            </text>
          ))}
          {gy.slice(1).map((y, j) => (
            <text
              key={`dy${j}`}
              x={X0 - gridExt * 0.55}
              y={-(gy[j] + y) / 2}
              transform={`rotate(-90 ${X0 - gridExt * 0.55} ${-(gy[j] + y) / 2})`}
            >
              {((y - gy[j]) / 1000).toFixed(2)}
            </text>
          ))}
        </g>

        {/* beams */}
        {mode === "layout" &&
          L.beams &&
          layout.beams.map((bm) => {
            const d = stale ? undefined : beamDesign.get(bm.id);
            const hw = (d?.b ?? 250) / 2;
            const ax = bm.axis === "X" ? gx[bm.from] : gx[bm.line];
            const bx = bm.axis === "X" ? gx[bm.to] : gx[bm.line];
            const ay = bm.axis === "X" ? gy[bm.line] : gy[bm.from];
            const by = bm.axis === "X" ? gy[bm.line] : gy[bm.to];
            const label = d ? `${d.type} ${d.b}×${d.h}` : bm.id;
            const failed = d && !d.ok;
            return (
              <g
                key={bm.id}
                className={picking ? "cursor-pointer" : undefined}
                onPointerDown={(e) => picking && e.stopPropagation()}
                onClick={(e) => picking && onPick?.({ kind: "beam", id: bm.id }, e.shiftKey)}
                onContextMenu={(e) => menu(e, { kind: "beam", id: bm.id })}
              >
                {isSel("beam", bm.id) && (
                  <line x1={bm.skew ? bm.a.x : ax} y1={-(bm.skew ? bm.a.y : ay)} x2={bm.skew ? bm.b.x : bx} y2={-(bm.skew ? bm.b.y : by)} stroke={PICK} strokeWidth={2 * hw + u * 0.7} strokeLinecap="round" opacity={0.75} />
                )}
                <title>{d ? `${d.type}: ${d.b}×${d.h} — ${t("st.col.bottom")} ${d.bottom.label} / ${t("st.col.top")} ${d.top.label} / ${d.stirrups}` : bm.id}</title>
                {bm.skew && !drag ? (
                  <line x1={bm.a.x} y1={-bm.a.y} x2={bm.b.x} y2={-bm.b.y} stroke={failed ? "rgba(225,29,72,.35)" : "rgba(25,100,129,.28)"} strokeWidth={2 * hw} />
                ) : bm.axis === "X" ? (
                  <rect x={ax} y={-ay - hw} width={bx - ax} height={2 * hw} fill={failed ? "rgba(225,29,72,.35)" : "rgba(25,100,129,.28)"} stroke={TEAL} strokeWidth={u * 0.08} />
                ) : (
                  <rect x={ax - hw} y={-by} width={2 * hw} height={by - ay} fill={failed ? "rgba(225,29,72,.35)" : "rgba(25,100,129,.28)"} stroke={TEAL} strokeWidth={u * 0.08} />
                )}
                {/* a wide unseen target along the beam, for the pointer */}
                {picking && <line x1={bm.skew ? bm.a.x : ax} y1={-(bm.skew ? bm.a.y : ay)} x2={bm.skew ? bm.b.x : bx} y2={-(bm.skew ? bm.b.y : by)} stroke="transparent" strokeWidth={Math.max(2 * hw, u * 1.3)} />}
                {failed && <line x1={ax} y1={-ay} x2={bx} y2={-by} stroke="#dc2626" strokeWidth={u * 0.12} strokeDasharray={`${u * 0.4} ${u * 0.25}`} pointerEvents="none" />}
                {bm.axis === "X" ? (
                  <text x={(ax + bx) / 2} y={-ay - hw - u * 0.5} fontSize={textH * 0.7} textAnchor="middle" className={failed ? "fill-red-700 dark:fill-red-300" : "fill-slate-700 dark:fill-slate-300"} fontWeight={failed ? 700 : undefined}>
                    {label}{failed ? " ✕" : ""}
                  </text>
                ) : (
                  <text
                    x={ax - hw - u * 0.5}
                    y={-(ay + by) / 2}
                    fontSize={textH * 0.7}
                    textAnchor="middle"
                    transform={`rotate(-90 ${ax - hw - u * 0.5} ${-(ay + by) / 2})`}
                    className="fill-slate-700 dark:fill-slate-300"
                  >
                    {label}
                  </text>
                )}
              </g>
            );
          })}

        {/* slab reinforcement */}
        {mode === "slab" &&
          layout.slabs.map((p) => {
            const s = stale ? undefined : slabDesign.get(p.id);
            if (!s) return null;
            const x0 = gx[p.xi], x1 = gx[p.xi2], y0 = gy[p.yi], y1 = gy[p.yi2];
            const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
            const shortIsX = x1 - x0 <= y1 - y0;
            const labX = shortIsX ? s.bottomShort.label : s.bottomLong.label;
            const labY = shortIsX ? s.bottomLong.label : s.bottomShort.label;
            const m = u * 1.2;
            const fs = Math.min(textH * 0.8, (Math.min(x1 - x0, y1 - y0) / 9));
            return (
              <g key={p.id}>
                {/* bottom bars along X and Y with hooks */}
                <path d={`M${x0 + m} ${-cy + u * 0.6} v${-u * 0.6} H${x1 - m} v${u * 0.6}`} fill="none" stroke={TEAL} strokeWidth={u * 0.14} className="dark:stroke-[#7cc4de]" />
                <text x={cx} y={-cy - u * 0.5} fontSize={fs} textAnchor="middle" fill={TEAL} fontWeight={600} className="dark:fill-[#7cc4de]">
                  {labX}
                </text>
                <path d={`M${cx + u * 0.6} ${-(y0 + m)} h${-u * 0.6} V${-(y1 - m)} h${u * 0.6}`} fill="none" stroke={TEAL} strokeWidth={u * 0.14} className="dark:stroke-[#7cc4de]" />
                <text
                  x={cx - u * 0.8}
                  y={-(cy + (y1 - y0) * 0.22)}
                  fontSize={fs}
                  textAnchor="middle"
                  fill={TEAL}
                  fontWeight={600}
                  className="dark:fill-[#7cc4de]"
                  transform={`rotate(-90 ${cx - u * 0.8} ${-(cy + (y1 - y0) * 0.22)})`}
                >
                  {labY}
                </text>
                {/* panel tag */}
                <text x={x0 + (x1 - x0) * 0.25} y={-(cy - (y1 - y0) * 0.25)} fontSize={fs * 0.9} textAnchor="middle" className="fill-slate-500 dark:fill-slate-400">
                  {p.id} · {s.thickness} {t("st.unit.mm")}
                </text>
                {/* top bars across continuous edges */}
                {p.cont.right && (
                  <g>
                    <line x1={x1 - (x1 - x0) * 0.25} y1={-(cy + (y1 - y0) * 0.3)} x2={x1} y2={-(cy + (y1 - y0) * 0.3)} stroke={COPPER} strokeWidth={u * 0.14} strokeDasharray={`${u} ${u * 0.4}`} />
                    <text x={x1 - (x1 - x0) * 0.13} y={-(cy + (y1 - y0) * 0.3) - u * 0.4} fontSize={fs * 0.8} textAnchor="middle" fill={COPPER}>
                      {s.top.label}
                    </text>
                  </g>
                )}
                {p.cont.top && (
                  <g>
                    <line x1={cx + (x1 - x0) * 0.3} y1={-(y1 - (y1 - y0) * 0.25)} x2={cx + (x1 - x0) * 0.3} y2={-y1} stroke={COPPER} strokeWidth={u * 0.14} strokeDasharray={`${u} ${u * 0.4}`} />
                    <text
                      x={cx + (x1 - x0) * 0.3 - u * 0.5}
                      y={-(y1 - (y1 - y0) * 0.13)}
                      fontSize={fs * 0.8}
                      textAnchor="middle"
                      fill={COPPER}
                      transform={`rotate(-90 ${cx + (x1 - x0) * 0.3 - u * 0.5} ${-(y1 - (y1 - y0) * 0.13)})`}
                    >
                      {s.top.label}
                    </text>
                  </g>
                )}
              </g>
            );
          })}

        {/* grid edges: click to add a beam where there is none, or take one away */}
        {mode === "layout" &&
          tool === "select" &&
          onToggleBeam &&
          (["X", "Y"] as const).flatMap((axis) => {
            const lines = axis === "X" ? gy : gx; // the lines the edges lie on
            const along = axis === "X" ? gx : gy; // positions along the edge
            return lines.flatMap((_, line) =>
              along.slice(0, -1).map((__, k) => {
                const inside = axis === "X" ? cellIn(k, line - 1) || cellIn(k, line) : cellIn(line - 1, k) || cellIn(line, k);
                if (!inside) return null;
                const present = layout.beams.some((b) => b.axis === axis && b.line === line && b.from <= k && b.to > k);
                const pad = Math.min(u * 1.4, (along[k + 1] - along[k]) * 0.3);
                const a = along[k] + pad, b = along[k + 1] - pad;
                if (b <= a) return null;
                const key = `${axis}:${line},${k}`;
                const [x1, y1, x2, y2] = axis === "X" ? [a, -gy[line], b, -gy[line]] : [gx[line], -a, gx[line], -b];
                return (
                  <line
                    key={key}
                    x1={x1}
                    y1={y1}
                    x2={x2}
                    y2={y2}
                    strokeWidth={u * 0.9}
                    strokeLinecap="round"
                    className={cn(
                      "cursor-pointer stroke-transparent",
                      present ? "hover:stroke-[rgba(225,29,72,0.45)]" : "hover:stroke-[rgba(25,100,129,0.45)]",
                    )}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={() => onToggleBeam(key, present)}
                  >
                    <title>{t(present ? "st.tool.beamOff" : "st.tool.beamOn")}</title>
                  </line>
                );
              }),
            );
          })}

        {/* a new axis following the pointer */}
        {mode === "layout" && hover && (tool === "addX" || tool === "addY") && (
          <line
            x1={tool === "addX" ? hover.x : X0 - gridExt}
            y1={tool === "addX" ? -(Y1 + gridExt) : -hover.y}
            x2={tool === "addX" ? hover.x : X1 + gridExt}
            y2={tool === "addX" ? -(Y0 - gridExt) : -hover.y}
            stroke={COPPER}
            strokeWidth={u * 0.2}
            strokeDasharray={`${u} ${u * 0.5}`}
            pointerEvents="none"
          />
        )}

        {/* intersections: click to add/remove a column */}
        {mode === "layout" &&
          tool === "select" &&
          gx.map((x, i) =>
            gy.map((y, j) => {
              const touches = cellIn(i - 1, j - 1) || cellIn(i, j - 1) || cellIn(i - 1, j) || cellIn(i, j);
              if (!touches || hasCol.has(`${i},${j}`)) return null;
              return (
                <circle
                  key={`ix${i},${j}`}
                  cx={x}
                  cy={-y}
                  r={u * 1.1}
                  className="fill-transparent stroke-slate-400/60 hover:fill-[rgba(201,122,81,0.25)] cursor-pointer"
                  strokeWidth={u * 0.08}
                  strokeDasharray={`${u * 0.3} ${u * 0.3}`}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => onToggleColumn(i, j)}
                />
              );
            }),
          )}

        {/* windows: a full outline where the architect named them, a dashed one where only the shape says so (over the beams, which run along the same walls) */}
        {showArch && L.arch && !!windows.length && (
          <g pointerEvents="none" fill="rgba(14,165,233,0.18)" stroke="#0284c7" strokeWidth={u * 0.12} data-windows={windows.length}>
            {windows.map((m, i) => (
              <rect key={i} x={m.min.x} y={-m.max.y} width={m.max.x - m.min.x} height={m.max.y - m.min.y} strokeDasharray={m.named ? undefined : `${u * 0.4} ${u * 0.25}`} />
            ))}
          </g>
        )}

        {/* the bent concrete walls round the lifts and stairs */}
        {L.columns && layout.cores?.length ? (
          <g fill={INK_CORE} pointerEvents="none" data-testid="core-walls">
            {layout.cores.flatMap((c, i) => c.legs.map((l, k) => {
              const X = Math.abs(l.b.x - l.a.x) >= Math.abs(l.b.y - l.a.y), len = Math.hypot(l.b.x - l.a.x, l.b.y - l.a.y), w = X ? len : l.t, h = X ? l.t : len;
              return <rect key={`core${i}-${k}`} x={(l.a.x + l.b.x) / 2 - w / 2} y={-(l.a.y + l.b.y) / 2 - h / 2} width={w} height={h} />;
            }))}
          </g>
        ) : null}

        {/* columns */}
        {L.columns && layout.columns.map((c) => {
          const real = stale ? undefined : colDesign.get(c.id);
          if (!real && !stale) return null;
          // not designed yet: the size it was drawn with, else a nominal 30 × 30, and its own number
          const d = real ?? ({ type: c.id, b: Math.min(c.arch?.w ?? 300, c.arch?.h ?? 300), t: Math.max(c.arch?.w ?? 300, c.arch?.h ?? 300), bars: { label: "—" }, ties: "—", pu: 0, ok: true } as unknown as NonNullable<typeof real>);
          const at = { ...c, at: c.onSloped && !drag ? c.at : { x: gx[c.xi], y: gy[c.yi] } };
          const r = columnRect(at, d.b, d.t, columnOrientation(c, walls));
          return (
            <g
              key={c.id}
              className={mode === "layout" ? "cursor-pointer" : undefined}
              onPointerDown={(e) => mode === "layout" && !DRAWS.includes(tool) && e.stopPropagation()}
              onClick={(e) => mode === "layout" && (picking ? onPick?.({ kind: "column", id: c.id }, e.shiftKey) : tool === "select" && onToggleColumn(c.xi, c.yi))}
              onContextMenu={(e) => menu(e, { kind: "column", id: c.id })}
            >
              {isSel("column", c.id) && (
                <circle cx={(r.minX + r.maxX) / 2} cy={-(r.minY + r.maxY) / 2} r={Math.max(r.maxX - r.minX, r.maxY - r.minY) / 2 + u * 0.7} fill="rgba(245,158,11,0.25)" stroke={PICK} strokeWidth={u * 0.2} />
              )}
              <title>{`${d.type} (${c.id}) — ${t(c.freeUid ? "st.lg.colDrawn" : c.added ? "st.lg.colAdded" : c.inRoom ? "st.lg.colInRoom" : c.arch ? "st.lg.colArch" : "st.lg.col")} — ${d.b}×${d.t} — ${d.bars.label}, ${d.ties} — Pu ${Math.round(d.pu)} kN${d.ok ? "" : ` — ${t("st.lg.failed")}`}`}</title>
              <rect
                x={r.minX}
                y={-r.maxY}
                width={r.maxX - r.minX}
                height={r.maxY - r.minY}
                fill={c.inRoom || c.added ? COPPER : "#0f3d50"}
                className={c.inRoom || c.added ? undefined : "dark:fill-[#5fb3d1]"}
                strokeDasharray={c.added ? `${u * 0.25} ${u * 0.15}` : undefined}
                stroke={c.added ? "#7a3d12" : undefined}
                strokeWidth={c.added ? u * 0.06 : undefined}
                // a column the architect drew turned is shown turned (the plan's y runs downwards on screen)
                transform={c.arch?.angle ? `rotate(${-c.arch.angle} ${(r.minX + r.maxX) / 2} ${-(r.minY + r.maxY) / 2})` : undefined}
              />
              <text x={r.maxX + u * 0.4} y={-r.maxY - u * 0.3} fontSize={textH * 0.75} className="fill-slate-800 dark:fill-slate-200" fontWeight={700}>
                {d.type}{c.freeUid ? " ✎" : c.added ? " ?" : ""}{d.ok ? "" : " ✕"}
              </text>
            </g>
          );
        })}

        {/* another floor over this one: its beams and columns, by whether this floor has them */}
        {focus && (
          <g pointerEvents="none">
            <circle cx={focus.at.x} cy={-focus.at.y} r={u * 2} fill="rgba(225,29,72,0.10)" stroke="#e11d48" strokeWidth={u * 0.22} />
            <circle cx={focus.at.x} cy={-focus.at.y} r={u * 0.18} fill="#e11d48" />
          </g>
        )}
        {overlay && (
          <g pointerEvents="none">
            {overlay.beams.map((b, k) => <line key={`ob${k}`} x1={b.a.x} y1={-b.a.y} x2={b.b.x} y2={-b.b.y} stroke="#db2777" strokeWidth={u * 0.12} strokeDasharray={`${u * 0.5} ${u * 0.35}`} opacity={0.55} />)}
            {overlay.beamsThere.map((b, k) => <line key={`ot${k}`} x1={b.a.x} y1={-b.a.y} x2={b.b.x} y2={-b.b.y} stroke="#db2777" strokeWidth={u * 0.35} strokeDasharray={`${u * 0.7} ${u * 0.4}`} opacity={0.85} />)}
            {overlay.through.map((c, k) => <circle key={`oc${k}`} cx={c.at.x} cy={-c.at.y} r={u * 0.9} fill="none" stroke="#059669" strokeWidth={u * 0.16} />)}
            {overlay.here.map((c, k) => <circle key={`oh${k}`} cx={c.at.x} cy={-c.at.y} r={u * 1.1} fill="rgba(2,132,199,0.18)" stroke="#0284c7" strokeWidth={u * 0.2} />)}
            {overlay.there.map((c, k) => <rect key={`oq${k}`} x={c.at.x - u * 0.7} y={-c.at.y - u * 0.7} width={u * 1.4} height={u * 1.4} fill="rgba(219,39,119,0.12)" stroke="#db2777" strokeWidth={u * 0.2} />)}
            {overlay.offset.map((c, k) => (
              <g key={`oo${k}`} stroke="#d97706" strokeWidth={u * 0.2} fill="none">
                <rect x={c.from.x - u * 0.6} y={-c.from.y - u * 0.6} width={u * 1.2} height={u * 1.2} />
                <line x1={c.from.x} y1={-c.from.y} x2={c.at.x} y2={-c.at.y} />
              </g>
            ))}
          </g>
        )}

        {/* grid bubbles (draggable) */}
        {L.grid && gx.map((x, i) => {
          const off = stagger(gx)[i] * bubbleR * 2.3;
          const cy = -(Y1 + gridExt + bubbleR + off);
          return (
            <g key={`bx${i}`} className={tool === "delAxis" ? "cursor-pointer [&>circle]:hover:fill-red-100" : "cursor-ew-resize"} onPointerDown={(e) => startGridDrag(e, "X", i)}>
              {off > 0 && <line x1={x} y1={cy + bubbleR} x2={x} y2={cy + bubbleR + off} stroke={COPPER} strokeWidth={u * 0.1} />}
              <circle cx={x} cy={cy} r={bubbleR} fill="white" stroke={COPPER} strokeWidth={u * 0.15} className="dark:fill-slate-900" />
              <text x={x} y={cy} fontSize={bubbleR * 0.8} textAnchor="middle" dominantBaseline="central" fill={COPPER} fontWeight={700}>
                {layout.grid.x[i]?.id}
              </text>
            </g>
          );
        })}
        {L.grid && gy.map((y, j) => {
          const off = stagger(gy)[j] * bubbleR * 2.3;
          const cx = X0 - gridExt - bubbleR - off;
          return (
            <g key={`by${j}`} className={tool === "delAxis" ? "cursor-pointer [&>circle]:hover:fill-red-100" : "cursor-ns-resize"} onPointerDown={(e) => startGridDrag(e, "Y", j)}>
              {off > 0 && <line x1={cx + bubbleR} y1={-y} x2={cx + bubbleR + off} y2={-y} stroke={COPPER} strokeWidth={u * 0.1} />}
              <circle cx={cx} cy={-y} r={bubbleR} fill="white" stroke={COPPER} strokeWidth={u * 0.15} className="dark:fill-slate-900" />
              <text x={cx} y={-y} fontSize={bubbleR * 0.8} textAnchor="middle" dominantBaseline="central" fill={COPPER} fontWeight={700}>
                {layout.grid.y[j]?.id}
              </text>
            </g>
          );
        })}
        {/* the drawing tools: what would be drawn if the engineer clicked now, and what caught the pointer */}
        {tool === "fromLine" && overLine && (
          <g pointerEvents="none">
            <line x1={overLine.a.x} y1={-overLine.a.y} x2={overLine.b.x} y2={-overLine.b.y} stroke="#be123c" strokeWidth={u * 0.5} strokeLinecap="round" opacity={0.65} />
            <circle cx={overLine.a.x} cy={-overLine.a.y} r={u * 0.3} fill="#be123c" />
            <circle cx={overLine.b.x} cy={-overLine.b.y} r={u * 0.3} fill="#be123c" />
            <text x={(overLine.a.x + overLine.b.x) / 2} y={-(overLine.a.y + overLine.b.y) / 2 - u * 0.7} fontSize={textH * 0.8} textAnchor="middle" fill="#9f1239" fontWeight={700} direction="ltr">
              {`${(Math.hypot(overLine.b.x - overLine.a.x, overLine.b.y - overLine.a.y) / 1000).toFixed(2)} m · ${overLine.layer}`}
            </text>
          </g>
        )}
        {tool === "openCad" && overRect && (
          <g pointerEvents="none">
            <rect x={overRect.min.x} y={-overRect.max.y} width={overRect.max.x - overRect.min.x} height={overRect.max.y - overRect.min.y} fill="rgba(190,18,60,0.18)" stroke="#be123c" strokeWidth={u * 0.16} />
            <text x={(overRect.min.x + overRect.max.x) / 2} y={-(overRect.min.y + overRect.max.y) / 2} fontSize={textH * 0.85} textAnchor="middle" fill="#9f1239" fontWeight={700} direction="ltr">
              {`${((overRect.max.x - overRect.min.x) / 1000).toFixed(2)} × ${((overRect.max.y - overRect.min.y) / 1000).toFixed(2)} m`}
            </text>
          </g>
        )}
        {tool === "paste" && pasteVec && hover && (
          <g pointerEvents="none">
            <line x1={hover.x} y1={-hover.y} x2={hover.x + pasteVec.x} y2={-(hover.y + pasteVec.y)} stroke="#be123c" strokeWidth={u * 0.45} strokeLinecap="round" opacity={0.6} />
            <circle cx={hover.x} cy={-hover.y} r={u * 0.3} fill="#be123c" />
            {caught !== "free" && <text x={hover.x + u * 0.8} y={-hover.y - u * 0.7} fontSize={textH * 0.7} fill="#15803d" fontWeight={700}>{t(`st.snap.${caught}`)}</text>}
          </g>
        )}
        {/* the grips of the selected element, and the element as it would be while one is dragged */}
        {tool === "pick" && grips.length > 0 && (() => {
          const d = drag?.kind === "grip" && drag.moved ? drag : null;
          const shape = d && gripShape ? gripShape(d.id, d.to) : null;
          const bad = !!d && !!gripShape && !shape;
          const size = u * 0.42;
          return (
            <g>
              {shape && (shape.closed
                ? <polygon points={shape.pts.map((q) => `${q.x},${-q.y}`).join(" ")} fill="rgba(245,158,11,0.18)" stroke={PICK} strokeWidth={u * 0.16} strokeDasharray={`${u * 0.5} ${u * 0.3}`} pointerEvents="none" />
                : <polyline points={shape.pts.map((q) => `${q.x},${-q.y}`).join(" ")} fill="none" stroke={PICK} strokeWidth={u * 0.4} strokeLinecap="round" opacity={0.7} pointerEvents="none" />)}
              {shape && !shape.closed && shape.pts.length === 2 && (() => {
                const [a, b] = shape.pts, len = Math.hypot(b.x - a.x, b.y - a.y);
                return <text x={(a.x + b.x) / 2} y={-(a.y + b.y) / 2 - textH * 0.9} fontSize={textH * 0.85} textAnchor="middle" fill="#b45309" fontWeight={700} direction="ltr" pointerEvents="none">{`${(len / 1000).toFixed(3)} m`}</text>;
              })()}
              {grips.map((g) => {
                if (d && d.id !== g.id) return null;
                const at = d ? d.to : g.at;
                const common = {
                  fill: d ? (bad ? "#dc2626" : PICK) : g.kind === "mid" ? "#fff" : g.kind === "move" ? PICK : "#fff",
                  stroke: bad ? "#dc2626" : PICK,
                  strokeWidth: u * 0.14,
                  className: g.kind === "move" ? "cursor-move" : "cursor-crosshair",
                  onPointerDown: (e: React.PointerEvent) => startGrip(e, g),
                  onClick: (e: React.MouseEvent) => e.stopPropagation(),
                  onContextMenu: (e: React.MouseEvent) => { e.preventDefault(); e.stopPropagation(); if (g.kind === "corner") onGripRemove?.(g.id); },
                };
                return g.kind === "mid"
                  ? <circle key={g.id} cx={at.x} cy={-at.y} r={size * 0.7} opacity={d ? 1 : 0.75} {...common}><title>{t("st.grip.mid")}</title></circle>
                  : g.kind === "move"
                    ? <circle key={g.id} cx={at.x} cy={-at.y} r={size} {...common}><title>{t("st.grip.move")}</title></circle>
                    : <rect key={g.id} x={at.x - size} y={-at.y - size} width={size * 2} height={size * 2} {...common}><title>{t(g.kind === "end" ? "st.grip.end" : "st.grip.corner")}</title></rect>;
              })}
              {d && d.caught !== "free" && <text x={d.to.x + u * 0.9} y={-d.to.y - u * 0.8} fontSize={textH * 0.7} fill="#15803d" fontWeight={700} pointerEvents="none">{t(`st.snap.${d.caught}`)}</text>}
              {bad && <text x={d!.to.x + u * 0.9} y={-d!.to.y + u * 1.2} fontSize={textH * 0.75} fill="#dc2626" fontWeight={700} pointerEvents="none">{t("st.grip.bad")}</text>}
            </g>
          );
        })()}
        {(tool === "beam" || tool === "column" || tool === "opening") && hover && (() => {
          const a = anchorNow, b = hover;
          const mark = caught === "free" ? null : (
            <g pointerEvents="none">
              <rect x={b.x - u * 0.45} y={-b.y - u * 0.45} width={u * 0.9} height={u * 0.9} fill="none" stroke="#16a34a" strokeWidth={u * 0.14} transform={caught === "mid" ? `rotate(45 ${b.x} ${-b.y})` : undefined} />
              <text x={b.x + u * 0.8} y={-b.y - u * 0.7} fontSize={textH * 0.7} fill="#15803d" fontWeight={700}>{t(`st.snap.${caught}`)}</text>
            </g>
          );
          if (tool === "column") {
            const g = ghost ?? { w: 300, h: 300 };
            return (
              <g pointerEvents="none">
                {g.round ? (
                  <circle cx={b.x} cy={-b.y} r={g.w / 2} fill="rgba(190,18,60,0.35)" stroke="#be123c" strokeWidth={u * 0.1} />
                ) : (
                  <rect x={b.x - g.w / 2} y={-b.y - g.h / 2} width={g.w} height={g.h} fill="rgba(190,18,60,0.35)" stroke="#be123c" strokeWidth={u * 0.1} transform={g.angle ? `rotate(${-g.angle} ${b.x} ${-b.y})` : undefined} />
                )}
                {mark}
              </g>
            );
          }
          if (!a) return <g pointerEvents="none"><circle cx={b.x} cy={-b.y} r={u * 0.3} fill="#be123c" />{mark}</g>;
          if (tool === "opening") {
            const w = Math.abs(b.x - a.x), h = Math.abs(b.y - a.y);
            return (
              <g pointerEvents="none">
                <rect x={Math.min(a.x, b.x)} y={-Math.max(a.y, b.y)} width={w} height={h} fill="rgba(190,18,60,0.15)" stroke="#be123c" strokeWidth={u * 0.14} strokeDasharray={`${u * 0.5} ${u * 0.3}`} />
                <text x={(a.x + b.x) / 2} y={-(a.y + b.y) / 2} fontSize={textH * 0.85} textAnchor="middle" fill="#9f1239" fontWeight={700} direction="ltr">{`${(w / 1000).toFixed(2)} × ${(h / 1000).toFixed(2)} m`}</text>
                {mark}
              </g>
            );
          }
          const len = Math.hypot(b.x - a.x, b.y - a.y);
          let ang = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
          if (ang < 0) ang += 360;
          const label = `${(len / 1000).toFixed(3)} m · ${ang.toFixed(1)}°`;
          const mx = (a.x + b.x) / 2, my = -(a.y + b.y) / 2;
          return (
            <g pointerEvents="none">
              <line x1={a.x} y1={-a.y} x2={b.x} y2={-b.y} stroke="#be123c" strokeWidth={u * 0.45} strokeLinecap="round" opacity={0.6} />
              <circle cx={a.x} cy={-a.y} r={u * 0.3} fill="#be123c" />
              <rect x={mx - label.length * textH * 0.28} y={my - textH * 1.9} width={label.length * textH * 0.56} height={textH * 1.3} rx={textH * 0.25} fill="#fff" stroke="#be123c" strokeWidth={u * 0.06} />
              <text x={mx} y={my - textH * 0.95} fontSize={textH * 0.85} textAnchor="middle" fill="#9f1239" fontWeight={700} direction="ltr">{label}</text>
              {mark}
            </g>
          );
        })()}

        {/* measuring: the first point, the line to the pointer or to the second point, its length and angle */}
        {measuring && (() => {
          const a = shownMeas?.a, b = shownMeas?.b ?? (shownMeas && hover ? hover : undefined);
          const dot = (p: Pt, k: string) => <circle key={k} cx={p.x} cy={-p.y} r={u * 0.35} fill="#fff" stroke="#dc2626" strokeWidth={u * 0.15} pointerEvents="none" />;
          if (!a) return hover ? dot(hover, "h") : null;
          if (!b) return dot(a, "a");
          const len = Math.hypot(b.x - a.x, b.y - a.y);
          let ang = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
          if (ang < 0) ang += 360;
          const label = `${(len / 1000).toFixed(3)} m · ${ang.toFixed(1)}°`;
          const mx = (a.x + b.x) / 2, my = -(a.y + b.y) / 2;
          return (
            <g pointerEvents="none">
              <line x1={a.x} y1={-a.y} x2={b.x} y2={-b.y} stroke="#dc2626" strokeWidth={u * 0.14} strokeDasharray={shownMeas?.b ? undefined : `${u * 0.5} ${u * 0.3}`} />
              {dot(a, "a")}
              {dot(b, "b")}
              <rect x={mx - label.length * textH * 0.28} y={my - textH * 1.6} width={label.length * textH * 0.56} height={textH * 1.3} rx={textH * 0.25} fill="#fff" stroke="#dc2626" strokeWidth={u * 0.06} />
              <text x={mx} y={my - textH * 0.65} fontSize={textH * 0.85} textAnchor="middle" fill="#b91c1c" fontWeight={700} direction="ltr">{label}</text>
            </g>
          );
        })()}
        </>, far)}
      </svg>

      <div className="absolute bottom-3 end-3 flex flex-col gap-1">
        {[
          { k: "+", label: t("st.edit.zoomIn"), f: () => zoom(1 / 1.3) },
          { k: "−", label: t("st.edit.zoomOut"), f: () => zoom(1.3) },
          { k: "⤢", label: t("st.edit.fit"), f: () => setView(extent) },
        ].map((b) => (
          <button
            key={b.k}
            type="button"
            title={b.label}
            aria-label={b.label}
            onClick={b.f}
            className="h-9 w-9 rounded-lg border border-slate-200 bg-white/90 text-lg font-semibold text-slate-700 shadow-sm hover:bg-white dark:border-slate-700 dark:bg-slate-800/90 dark:text-slate-200"
          >
            {b.k}
          </button>
        ))}
      </div>
    </div>
  );
}
