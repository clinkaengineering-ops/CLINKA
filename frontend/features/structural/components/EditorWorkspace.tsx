"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";
import type { DesignInputs, DesignResult, Layout, PanelSystem, ParsedDrawing, Pt, Wall } from "../engine/types";
import { stirrupsShown } from "../engine/stirrupZones";
import type { FootingDesign, RaftDesign } from "../engine/footings";
import type { SlopedBeamDesign } from "../engine/slopedBeams";
import { beamUid, columnUid, openingKey, slabUid, slopedKey, type FreeBeam, type FreeColumn, type FreeElements } from "../engine/freeElements";
import { resolveSelection, stampSelection } from "../engine/editIdentity";
import { dragGrip, gripsOf, removeCorner, type GripTarget } from "../engine/grips";
import type { DeleteOp } from "../engine/editOps";
import { compareFloors } from "../engine/floorCompare";
import { SAME_AXIS, TO_ROOF } from "../engine/floorEdits";
import { heldAt } from "../engine/floorDesign";
import type { Backdrop } from "../engine/scanTrace";
import { ALL_LAYERS, PlanCanvas, type CanvasLayers, type CanvasMode, type EditTool, type Picked } from "./PlanCanvas";
import { ConcreteView3D } from "./ConcreteView3D";
import { ModelViewer3D } from "./ModelViewer3D";
import { ReviewStrip, type ReviewState } from "./ReviewStrip";
import { IssuesPanel } from "./IssuesPanel";
import { ChecksList, NoticeList, placeOf, type Notice } from "./ReviewNotices";
import { LiftCoreForm, type SayLiftCore } from "./LiftCoreCard";
import { answerFor, isLift, type LiftCore } from "../engine/liftCore";
import { validationDetail } from "../engine/validationText";
import type { Issue } from "../engine/issues";

/**
 * The structural editor: the plan, the concrete building and the analysis
 * model in ONE window, with the tools down the side, the selected element's
 * properties beside the drawing and the state of the work along the bottom.
 *
 * It shows and edits the same layout and design as the result page — nothing
 * of its own: every view here is drawn from that one model.
 */

type ViewKind = "2d" | "c3d" | "a3d";

/** one slab of the building, as the editor opens it: its own plan, as laid out and designed */
export interface EditorFloor {
  /** the slab's number: "1" the ceiling of the ground floor … the roof last */
  id: string;
  title: { en: string; ar: string };
  /** m above the ground floor */
  level: number;
  layout: Layout;
  design: DesignResult;
  /** the drawing under it (a floor with a plan of its own has its own) */
  drawing: ParsedDrawing;
  walls: Wall[];
  /** it has edits of its own */
  own: boolean;
}

/** what the editor opens on: a panel, and an element of the plan of the axes */
export interface EditorStart { panel: "issues" | "notices"; id?: string }

interface Props {
  start?: EditorStart | null;
  /** what waits for the engineer's word (ReviewNotices.tsx) */
  notices: Notice[];
  drawing: ParsedDrawing;
  /** the scanned sheet the plan was drawn over */
  backdrop?: Backdrop | null;
  walls: Wall[];
  layout: Layout;
  design: DesignResult;
  inputs: DesignInputs;
  title: string;
  floorTitle: string;
  /** every slab of the building, bottom to top; the one open ("" the repeated plan, for the whole building) */
  floors: EditorFloor[];
  floor: string;
  onFloor: (id: string) => void;
  /** an edit holds on every slab, or on the open one only */
  allFloors: boolean;
  onAllFloors: (v: boolean) => void;
  /** columns that stop at a slab, by place ("x,y"): the highest slab they carry */
  columnTops?: Record<string, number>;
  onColumnTop: (at: Pt, top: number | undefined) => void;
  tool: EditTool;
  onTool: (t: EditTool) => void;
  onToggleColumn: (xi: number, yi: number) => void;
  onMoveGrid: (axis: "X" | "Y", index: number, pos: number) => void;
  onToggleBeam: (key: string, present: boolean) => void;
  onAddAxis: (axis: "X" | "Y", pos: number) => void;
  onDeleteAxis: (axis: "X" | "Y", index: number) => void;
  onCycleSystem: (key: string, current: PanelSystem | undefined) => void;
  slopedBeams: SlopedBeamDesign[];
  footings?: FootingDesign[];
  raft?: RaftDesign | null;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  /** an edit was made and the design is being done again: what is on screen is the design before it */
  redesigning: boolean;
  /** edits were made that the design has not been done for: `layout` and `design` are those before them */
  pending: boolean;
  /** the plan with those edits (its geometry only), to draw while they wait */
  preview: Layout | null;
  onApply: () => void;
  /** the design is done again after every edit (it is quick), or only when applied */
  autoOn: boolean;
  onAuto: (v: boolean) => void;
  lastDesignMs: number;
  /** where the model stands (ReviewStrip.tsx), and the engineer's word about it */
  review: ReviewState;
  onReviewed: (v: boolean) => void;
  onApproved: (v: boolean) => void;
  /** what the engineer has drawn so far */
  free: FreeElements;
  /** the columns he drew: the building's, whatever floor is open */
  columns: FreeColumn[];
  onDrawBeam: (a: Pt, b: Pt, o: Pick<FreeBeam, "width" | "depth" | "wall" | "src">) => void;
  onDrawColumn: (at: Pt, o: Pick<FreeColumn, "w" | "h" | "angle" | "round">) => void;
  onDrawOpening: (min: Pt, max: Pt, src?: { layer: string }) => void;
  onDrawCut: (poly: Pt[]) => void;
  onUpdateFreeBeam: (uid: string, patch: Partial<FreeBeam>) => void;
  onUpdateFreeColumn: (uid: string, patch: Partial<FreeColumn>) => void;
  onUpdateFreeOpening: (uid: string, patch: { at: Pt; w: number; h: number }) => void;
  onUpdateCut: (uid: string, poly: Pt[]) => void;
  onDrawSlab: (poly: Pt[]) => void;
  onUpdateSlab: (uid: string, poly: Pt[]) => void;
  /** what he said of the walls round the lifts (liftCore.ts): the building's, whatever floor is open */
  liftCores: LiftCore[] | undefined;
  onLiftCore: SayLiftCore;
  /** everything in the list is taken out in one edit */
  onDelete: (ops: DeleteOp[]) => void;
  onClose: () => void;
}

/** the tools of this stage: what each is called, its key, and its picture (a path on a 24 × 24 grid) */
const TOOLS: { k: EditTool; key: string; d: string; group: "pick" | "draw" | "cad" | "edit" | "axes" | "measure" }[] = [
  { k: "pick", key: "V", group: "pick", d: "M5 3l14 7-6 2-2 6z" },
  { k: "beam", key: "B", group: "draw", d: "M4 19L20 5M3 17l4 4M17 3l4 4" },
  { k: "column", key: "C", group: "draw", d: "M8 4h8v16H8zM8 9h8M8 15h8" },
  { k: "opening", key: "O", group: "draw", d: "M5 5h14v14H5zM5 5l14 14M19 5L5 19" },
  { k: "slab", key: "F", group: "draw", d: "M4 20L4 8L12 4L20 10L20 20Z" },
  { k: "cut", key: "U", group: "draw", d: "M4 4h16v16H4zM12 20L20 12M9 20l11-11M15 20l5-5" },
  { k: "fromLine", key: "L", group: "cad", d: "M3 20L21 4M3 20l5-1M3 20l1-5M14 4h7v7" },
  { k: "openCad", key: "P", group: "cad", d: "M4 4h16v16H4zM9 9h6v6H9z" },
  { k: "erase", key: "E", group: "edit", d: "M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13M10 11v6M14 11v6" },
  { k: "select", key: "T", group: "edit", d: "M4 12h6M7 9v6M14 6h6v6h-6zM14 15h6v3h-6z" },
  { k: "system", key: "S", group: "edit", d: "M4 4h16v16H4zM4 10h16M4 15h16M10 4v16" },
  { k: "addX", key: "X", group: "axes", d: "M12 3v18M5 8l-2 4 2 4M19 8l2 4-2 4" },
  { k: "addY", key: "Y", group: "axes", d: "M3 12h18M8 5l4-2 4 2M8 19l4 2 4-2" },
  { k: "delAxis", key: "D", group: "axes", d: "M12 3v18M6 7l12 10M18 7L6 17" },
  { k: "measure", key: "M", group: "measure", d: "M3 17L17 3l4 4L7 21zM8 12l2 2M11 9l2 2M14 6l2 2" },
];
const LAYER_KEYS: (keyof CanvasLayers)[] = ["arch", "walls", "grid", "columns", "beams", "slabs", "special"];

const m = (mm: number, digits = 2) => (mm / 1000).toFixed(digits);
/** a typed number, or nothing when the box is empty or not a number */
const num = (s: string): number | undefined => { const v = Number(s.replace(",", ".")); return s.trim() !== "" && Number.isFinite(v) ? v : undefined; };

export function EditorWorkspace(input: Props) {
  // While edits wait, the plan is the one WITH them (so that what was just drawn or deleted shows, and the next edit
  // is made on it); nothing designed is read from it: the sections, the steel and the beams off the grid belong to the
  // design before the edits, and are not shown as this plan's.
  const waiting = input.pending && !!input.preview;
  /** the slab open in the editor, as designed (undefined: the repeated plan) */
  const cur = input.floors.find((f) => f.id === input.floor);
  const designed = { layout: cur?.layout ?? input.layout, sloped: cur ? cur.design.slopedBeams ?? [] : input.slopedBeams };
  const p: Props = {
    ...input,
    free: { ...input.free, columns: input.columns },
    ...(cur ? { layout: cur.layout, design: cur.design, slopedBeams: designed.sloped, drawing: cur.drawing, walls: cur.walls } : {}),
    ...(waiting ? { layout: input.preview!, slopedBeams: [] } : {}),
  };
  const { t, lang } = useI18n();
  const L = lang === "ar" ? "ar" : "en";
  /** another floor laid over the open one */
  const [compareId, setCompareId] = useState("");
  const [view, setView] = useState<ViewKind>("2d");
  const [mode, setMode] = useState<CanvasMode>("layout");
  /** where the element spoken of in a notice is: marked on the plan */
  const [spot, setSpot] = useState(() => { const f = input.start?.id ? placeOf(input.start.id, input.layout) : null; return f ? { ...f, key: `${f.q.id}#0` } : null; });
  const [picked, setPicked] = useState<Picked | null>(() => (spot ? stampSelection(spot.q, input.layout, input.slopedBeams) : null));
  const [layers, setLayers] = useState<CanvasLayers>(ALL_LAYERS);
  const [archOpacity, setArchOpacity] = useState(0.6);
  /** the pointer catches the original drawing's lines while drawing */
  const [cadSnapOn, setCadSnapOn] = useState(true);
  const [panel, setPanel] = useState<"layers" | "help" | "legend" | "issues" | "notices" | null>(input.start?.panel ?? null);
  /** the open tool's steps, under its one line */
  const [howOpen, setHowOpen] = useState(false);
  /** the fault being looked at: its place is marked on the plan */
  const [issue, setIssue] = useState<Issue | null>(null);
  /** what is typed in the tool guide's search */
  const [helpQ, setHelpQ] = useState("");
  // what the drawing tools draw with: typed in the bar under the top bar
  const [beamOpt, setBeamOpt] = useState({ width: "", depth: "", wall: "", length: "", angle: "" });
  const [colOpt, setColOpt] = useState({ w: "300", h: "600", angle: "0", round: false });
  /** the other elements selected with the first (Shift + click) */
  const [multi, setMulti] = useState<Picked[]>([]);
  /** a delete waiting for a yes: only asked when something rests on what is deleted, or when several go at once */
  const [confirm, setConfirm] = useState<{ list: Picked[]; lines: string[] } | null>(null);
  /** what was just deleted, shown for a few seconds with an undo beside it */
  const [toast, setToast] = useState<string | null>(null);
  /** the right-click menu of an element */
  const [menu, setMenu] = useState<{ q: Picked; x: number; y: number } | null>(null);
  /**
   * A copy or a move in hand: the next click on the plan puts it down. A column is put down with the column tool (it
   * carries its size), a beam with the paste tool (it carries its length and direction). A move changes the drawn
   * element's place; a copy draws a new one.
   */
  const [carry, setCarry] = useState<{ mode: "copy" | "move"; kind: "column" | "beam"; uid?: string; vec?: Pt; beam?: Pick<FreeBeam, "width" | "depth" | "wall"> } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  /** the delete of the moment, for the key handler (set after every render) */
  const askRef = useRef<() => void>(() => undefined);
  const yesRef = useRef<() => void>(() => undefined);
  const confirmRef = useRef(false), menuRef = useRef(false);
  const stepRef = useRef<(d: 1 | -1) => void>(() => undefined);
  const carryRef = useRef<(mode: "copy" | "move") => void>(() => undefined);
  const cursorRef = useRef<HTMLSpanElement>(null);
  const flat = p.inputs.system === "flat";
  const tools = TOOLS.filter((x) => !(flat && x.k === "system"));

  // the page behind must not scroll under the editor
  useEffect(() => {
    const before = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = before; };
  }, []);

  // A 3-D view shows the DESIGNED building. Opened with edits waiting it showed the building before them, and changing
  // the plan seemed to change nothing: looking at the 3-D now applies what is waiting (the design is done again).
  const { pending: editsWait, onApply: applyNow } = input;
  useEffect(() => { if (view !== "2d" && editsWait) applyNow(); }, [view, editsWait, applyNow]);

  // one key per tool; Esc: back to selecting (and out of a panel). Undo and redo are the page's own keys.
  const { onTool, onClose } = p;
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      const tag = (ev.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || ev.altKey) return;
      // Ctrl+C: the selected element is in hand, and the next click puts a copy down
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "c") { ev.preventDefault(); carryRef.current("copy"); return; }
      if (ev.ctrlKey || ev.metaKey) return;
      if (ev.key === "Escape") {
        ev.stopImmediatePropagation();
        if (menuRef.current) { setMenu(null); return; }
        if (confirmRef.current) { setConfirm(null); return; }
        if (panel) setPanel(null);
        else onTool("pick");
        setCarry(null);
        return;
      }
      if (ev.key === "PageUp" || ev.key === "PageDown") { ev.preventDefault(); stepRef.current(ev.key === "PageUp" ? 1 : -1); return; }
      if (ev.key === "Delete" || ev.key === "Backspace") { ev.preventDefault(); askRef.current(); return; }
      if (ev.key === "Enter" && confirmRef.current) { ev.preventDefault(); yesRef.current(); return; }
      const hit = TOOLS.find((x) => x.key.toLowerCase() === ev.key.toLowerCase());
      if (hit && !(flat && hit.k === "system")) { setView("2d"); onTool(hit.k); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onTool, onClose, panel, flat]);

  // the pointer's place is written straight into the status bar: a re-render of the plan on every move would be slow
  const onCursor = (w: Pt | null) => {
    if (cursorRef.current) cursorRef.current.textContent = w ? `X ${m(w.x, 3)}   Y ${m(w.y, 3)}` : "X —   Y —";
  };

  // The selection is the ELEMENT, found again on the plan shown by where it is: a layout numbers its elements afresh,
  // so the label picked (C7) can be another column's after an edit. An element that is no longer there is no longer selected.
  const live = useMemo(() => (picked ? resolveSelection(picked, p.layout, p.slopedBeams) : null), [picked, p.layout, p.slopedBeams]);
  /** a pick, with where its element is: on the plan shown (2-D), or on the designed model the 3-D views draw */
  const stamp = (q: Picked): Picked => stampSelection(q, p.layout, p.slopedBeams);

  /**
   * The selection on the building the 3-D views draw: for each slab, the label its element has THERE. The floors number
   * their elements apart (B12 of the mezzanine is not B12 of the floor above), so by label alone another beam lit up.
   * A column is one element from the foundation up, and is named by the building's own numbering in every storey.
   */
  const hot3d = useMemo(() => {
    const on = new Map<number, string>();
    if (!picked) return on;
    const col = picked.kind === "column" ? resolveSelection(picked, input.layout, input.slopedBeams) : null;
    for (const f of input.floors) {
      if (col) { on.set(Number(f.id), col.id); continue; }
      if (input.floor && f.id !== input.floor) continue;
      const q = resolveSelection(picked, f.layout, f.design.slopedBeams ?? []);
      if (q) on.set(Number(f.id), q.id);
    }
    return on;
  }, [picked, input.layout, input.slopedBeams, input.floors, input.floor]);
  /** a click in a 3-D view: the element, on the floor it was clicked on — that floor is opened with it */
  const pick3d = (q: Picked | null, slab: number) => {
    setMulti([]);
    setConfirm(null);
    if (!q) { setPicked(null); return; }
    const f = input.floors.find((x) => x.id === String(slab));
    const from = q.kind === "column" || !f ? { layout: input.layout, sloped: input.slopedBeams } : { layout: f.layout, sloped: f.design.slopedBeams ?? [] };
    setPicked(stampSelection(q, from.layout, from.sloped));
    if (f && f.id !== input.floor) input.onFloor(f.id);
  };
  const compared = compareId !== "" && compareId !== input.floor ? input.floors.find((f) => f.id === compareId) : undefined;
  const compare = useMemo(
    () => (compared ? compareFloors(p.layout, compared.layout, p.slopedBeams, compared.design.slopedBeams ?? []) : null),
    [compared, p.layout, p.slopedBeams],
  );
  const openFloor = (id: string) => { if (id === input.floor) return; setConfirm(null); setMenu(null); setMulti([]); input.onFloor(id); };
  /** a fault of the list: its floor is opened, its place marked, its element selected */
  const goTo = (i: Issue) => {
    setIssue(i);
    setView("2d");
    setMulti([]);
    setConfirm(null);
    const f = input.floors.find((x) => x.id === String(i.floor));
    if (!f) return;
    if (f.id !== input.floor) input.onFloor(f.id);
    const id = i.elements[0], sl = f.design.slopedBeams ?? [];
    const q: Picked | null = i.kind.startsWith("col") && i.at
      ? (() => { const c = f.layout.columns.find((x) => Math.hypot(x.at.x - i.at!.x, x.at.y - i.at!.y) < SAME_AXIS); return c ? { kind: "column" as const, id: c.id } : null; })()
      : sl.some((x) => x.id === id) ? { kind: "sloped", id } : f.layout.beams.some((x) => x.id === id) ? { kind: "beam", id } : f.layout.slabs.some((x) => x.id === id) ? { kind: "slab", id } : null;
    setPicked(q ? stampSelection(q, f.layout, sl) : null);
  };
  /** an element named in a notice or a check: they speak of the plan of the axes */
  const goToElement = (id: string) => {
    const f = placeOf(id, input.layout);
    if (!f) return;
    setView("2d");
    setMulti([]);
    setConfirm(null);
    if (input.floor) input.onFloor("");
    setSpot((s) => ({ ...f, key: `${id}#${Number(s?.key.split("#")[1] ?? 0) + 1}` }));
    setPicked(stampSelection(f.q, input.layout, input.slopedBeams));
  };
  useEffect(() => {
    // PageUp / PageDown: the slab above or below
    stepRef.current = (d) => {
      const k = input.floors.findIndex((f) => f.id === input.floor);
      const next = input.floors[k < 0 ? (d > 0 ? 0 : input.floors.length - 1) : k + d];
      if (next) openFloor(next.id);
    };
  });

  const checks = useMemo(() => {
    const sum = { pass: 0, review: 0, fail: 0 };
    for (const c of [input.design.validation?.counts, input.design.geometry?.counts]) if (c) { sum.pass += c.pass; sum.review += c.review; sum.fail += c.fail; }
    return sum;
  }, [input.design]);

  const chip = "rounded-md border px-2.5 py-1 text-sm transition";
  const on = "border-brand-teal bg-brand-teal text-white dark:border-electric-400 dark:bg-electric-400 dark:text-slate-950";
  const off = "border-slate-300 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800";
  const groups = ["pick", "draw", "cad", "edit", "axes", "measure"] as const;

  // ── selection: one element, or several with Shift ──
  /** the element on the plan shown, under its label there (null: gone) */
  const here = (q: Picked): Picked | null => resolveSelection(q, p.layout, p.slopedBeams);
  const same = (a: Picked, b: Picked) => a.kind === b.kind && a.id === b.id;
  const others = live ? multi.map(here).filter((q): q is Picked => !!q && !same(q, live)) : [];
  const selection: Picked[] = live ? [live, ...others] : [];
  /** the one selected element, when the engineer drew it: what its grips change (grips.ts) */
  const gripTarget = useMemo((): GripTarget | null => {
    if (!live || others.length || waiting) return null;
    if (live.kind === "sloped") { const uid = p.slopedBeams.find((x) => x.id === live.id)?.freeUid; const f = uid ? p.free.beams?.find((x) => x.uid === uid) : undefined; return f ? { t: "beam", f } : null; }
    if (live.kind === "column") { const uid = p.layout.columns.find((x) => x.id === live.id)?.freeUid; const f = uid ? p.free.columns?.find((x) => x.uid === uid) : undefined; return f ? { t: "column", f } : null; }
    if (live.kind === "cut") { const f = p.free.cuts?.find((x) => x.uid === live.id); return f ? { t: "cut", f } : null; }
    if (live.kind === "fslab") { const f = p.free.slabs?.find((x) => x.uid === live.id); return f ? { t: "slab", f } : null; }
    if (live.kind === "opening") {
      const uid = (p.layout.openings ?? []).find((o) => openingKey(o) === live.id)?.uid;
      const f = uid ? p.free.openings?.find((x) => x.uid === uid) : undefined;
      if (f) return { t: "opening", f };
      // a rectangle cut out of the middle of a slab is kept as a cut, and shown as an opening
      const c = uid ? p.free.cuts?.find((x) => x.uid === uid) : undefined;
      return c ? { t: "cut", f: c } : null;
    }
    return null;
  }, [live, others.length, waiting, p.free, p.slopedBeams, p.layout]);
  const grips = useMemo(() => (gripTarget ? gripsOf(gripTarget) : []), [gripTarget]);
  const commitGrip = (next: GripTarget) => {
    if (next.t === "beam") p.onUpdateFreeBeam(next.f.uid, { a: next.f.a, b: next.f.b });
    else if (next.t === "column") { p.onUpdateFreeColumn(next.f.uid, { at: next.f.at }); setPicked(null); setMulti([]); } // its name can change with its place
    else if (next.t === "opening") { p.onUpdateFreeOpening(next.f.uid, { at: next.f.at, w: next.f.w, h: next.f.h }); setPicked({ kind: "opening", id: openingKey(next.f) }); }
    else if (next.t === "slab") p.onUpdateSlab(next.f.uid, next.f.poly);
    else { p.onUpdateCut(next.f.uid, next.f.poly); if (live?.kind === "opening") setPicked(null); }
  };
  const nameOf = (q: Picked) => (q.kind === "opening" ? t("st.ed.kind.opening") : q.kind === "cut" ? t("st.ed.kind.cut") : q.kind === "fslab" ? t("st.ed.kind.fslab") : q.id);
  const pick = (q0: Picked | null, add = false) => {
    const q = q0 && stamp(q0);
    setMenu(null);
    setConfirm(null);
    if (p.tool === "erase") { if (q) requestDelete([q]); return; }
    if (!add || !q || !live) { setPicked(q); setMulti([]); return; }
    // Shift + click: in if it was out, out if it was in
    if (same(q, live)) { setPicked(others[0] ?? null); setMulti(others.slice(1)); return; }
    setMulti(others.some((o) => same(o, q)) ? others.filter((o) => !same(o, q)) : [...others, q]);
  };

  // ── delete: at once when nothing rests on the element; asked, with what rests on it by name, when something does ──
  /** a slab is not deleted: it is what its beams enclose (an opening over it takes it out) */
  const deletable = (q: Picked) => q.kind !== "slab";
  const opOf = (q: Picked): DeleteOp | null => {
    if (q.kind === "column") { const c = p.layout.columns.find((x) => x.id === q.id); return c ? (c.freeUid ? { t: "free", uid: c.freeUid } : { t: "col", xi: c.xi, yi: c.yi }) : null; }
    if (q.kind === "beam") { const b = p.layout.beams.find((x) => x.id === q.id); return b ? { t: "beam", axis: b.axis, line: b.line, from: b.from, to: b.to } : null; }
    if (q.kind === "sloped") { const b = p.slopedBeams.find((x) => x.id === q.id); return b ? (b.freeUid ? { t: "free", uid: b.freeUid } : { t: "sloped", key: slopedKey(b) }) : null; }
    if (q.kind === "opening") {
      // a rectangle cut out of the middle of a slab is kept as a CUT and shown as an opening: it is the cut that is deleted
      // (listed as a "removed opening" it came back with the next layout, while the editor said it was deleted)
      const uid = (p.layout.openings ?? []).find((o) => openingKey(o) === q.id)?.uid;
      return uid && p.free.cuts?.some((c) => c.uid === uid) ? { t: "free", uid } : { t: "opening", key: q.id };
    }
    if (q.kind === "cut" || q.kind === "fslab") return { t: "free", uid: q.id };
    return null;
  };
  /** what deleting it changes for the rest of the structure — nothing for an element nothing rests on */
  const consequences = (q: Picked): string[] => {
    const out: string[] = [];
    const near = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y) < 5;
    if (q.kind === "column") {
      const c = p.layout.columns.find((x) => x.id === q.id);
      if (!c) return out;
      const level = input.allFloors ? 0 : Number(input.floor) || 0;
      out.push(level > 1 ? t("st.fl.del.colStops", { id: c.id, floor: input.floors.find((f) => f.id === String(level - 1))?.title[L] ?? String(level - 1) }) : t("st.fl.del.colAll", { id: c.id }));
      const beams = p.layout.beams.filter((b) => near(b.a, c.at) || near(b.b, c.at)).map((b) => b.id);
      const sloped = p.slopedBeams.filter((b) => b.supports.some((s) => s.kind === "column" && s.ref === c.id)).map((b) => b.id);
      if (beams.length || sloped.length) out.push(t("st.ed.dep.column", { id: c.id, list: [...beams, ...sloped].join("، ") }));
    } else if (q.kind === "beam") {
      const b = p.layout.beams.find((x) => x.id === q.id);
      if (!b) return out;
      const slabs = p.layout.slabs.filter((s) => (b.axis === "X" ? (s.yi === b.line || s.yi2 === b.line) && s.xi < b.to && s.xi2 > b.from : (s.xi === b.line || s.xi2 === b.line) && s.yi < b.to && s.yi2 > b.from)).map((s) => s.id);
      const sloped = p.slopedBeams.filter((x) => x.supports.some((s) => s.kind === "beam" && s.ref === b.id)).map((x) => x.id);
      if (slabs.length) out.push(t("st.ed.dep.beamSlabs", { id: b.id, list: slabs.join("، ") }));
      if (b.carriesWall) out.push(t("st.ed.dep.beamWall", { id: b.id }));
      if (sloped.length) out.push(t("st.ed.dep.beamSloped", { id: b.id, list: sloped.join("، ") }));
    } else if (q.kind === "sloped") {
      const b = p.slopedBeams.find((x) => x.id === q.id);
      if (!b) return out;
      const on = p.slopedBeams.filter((x) => x.id !== b.id && x.supports.some((s) => (s.kind === "sloped" || s.kind === "shared") && s.ref === b.id)).map((x) => x.id);
      if (on.length) out.push(t("st.ed.dep.beamSloped", { id: b.id, list: on.join("، ") }));
      if (!b.freeUid) out.push(t("st.ed.dep.wallStays", { id: b.id }));
    }
    return out;
  };
  const doDelete = (asked: Picked[]) => {
    // found again on the plan as it is now: the layout may have been done again since the question was put
    const list = asked.map(here).filter((q): q is Picked => !!q);
    const ops = list.map(opOf).filter((o): o is DeleteOp => !!o);
    if (!ops.length) return;
    p.onDelete(ops);
    setToast(`${t("st.ed.deleted", { list: list.map(nameOf).join("، ") })} — ${input.allFloors ? t("st.fl.scope.all") : cur?.title[L] ?? t("st.fl.base")}`);
    setPicked(null);
    setMulti([]);
    setConfirm(null);
    setMenu(null);
  };
  function requestDelete(asked: Picked[]) {
    const list = asked.map((q) => here(q.uid ? q : stamp(q))).filter((q): q is Picked => !!q && deletable(q));
    if (!list.length) return;
    const lines = list.flatMap(consequences);
    // several at once are always asked about, with what they are
    if (list.length > 1) lines.unshift(t("st.ed.dep.many", { n: list.length, list: list.map(nameOf).join("، ") }));
    if (lines.length) setConfirm({ list, lines });
    else doDelete(list);
  }
  const canDelete = selection.some(deletable);
  useEffect(() => {
    // in a 3-D view too: a member clicked there opens its own floor, so what is deleted is that floor's element
    askRef.current = () => requestDelete(selection);
    yesRef.current = () => { if (confirm) doDelete(confirm.list); };
    confirmRef.current = !!confirm;
    menuRef.current = !!menu;
  });
  // what was deleted is said for a few seconds, with an undo beside it
  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 6000);
    return () => window.clearTimeout(id);
  }, [toast]);
  /** what is carried is only carried while its tool is in hand */
  const carried = carry && ((carry.kind === "column" && p.tool === "column") || (carry.kind === "beam" && p.tool === "paste")) ? carry : null;

  /** copy or move the selected element: a column of any source is copied as a drawn column of the same size */
  const startCarry = (mode: "copy" | "move") => {
    if (!live) return;
    if (live.kind === "column") {
      const c = p.layout.columns.find((x) => x.id === live.id), d = p.design.columns.find((x) => x.id === live.id);
      if (!c || !d) return;
      const f = c.freeUid ? p.free.columns?.find((x) => x.uid === c.freeUid) : undefined;
      if (mode === "move" && !f) return;
      setColOpt({ w: String(f?.w ?? c.arch?.w ?? d.b), h: String(f?.h ?? c.arch?.h ?? d.t), angle: String(f?.angle ?? c.arch?.angle ?? 0), round: !!(f?.round ?? c.arch?.round) });
      setCarry({ mode, kind: "column", uid: f?.uid });
      p.onTool("column");
    } else if (live.kind === "sloped") {
      const b = p.slopedBeams.find((x) => x.id === live.id);
      const f = b?.freeUid ? p.free.beams?.find((x) => x.uid === b.freeUid) : undefined;
      if (!b || (mode === "move" && !f)) return;
      setCarry({ mode, kind: "beam", uid: f?.uid, vec: { x: b.b.x - b.a.x, y: b.b.y - b.a.y }, beam: { width: f?.width, depth: f?.depth, wall: f?.wall } });
      p.onTool("paste");
    }
    setNote(null);
  };
  useEffect(() => { carryRef.current = startCarry; });
  const canCopy = !!live && (live.kind === "column" || live.kind === "sloped");
  const canMove = !!live && ((live.kind === "column" && !!p.layout.columns.find((x) => x.id === live.id)?.freeUid) || (live.kind === "sloped" && !!p.slopedBeams.find((x) => x.id === live.id)?.freeUid));

  /**
   * Runs an end of a drawn beam that rests on nothing along the beam's own line, to the first beam it meets or the
   * first column beside that line, within 5 m. The direction is the engineer's; only the length changes — and only
   * when he asks.
   */
  const extendLive = () => {
    const b = live?.kind === "sloped" ? p.slopedBeams.find((x) => x.id === live.id) : undefined;
    const f = b?.freeUid ? p.free.beams?.find((x) => x.uid === b.freeUid) : undefined;
    if (!b || !f) return;
    const L = Math.hypot(f.b.x - f.a.x, f.b.y - f.a.y) || 1, ux = (f.b.x - f.a.x) / L, uy = (f.b.y - f.a.y) / L;
    const reach = (from: Pt, dx: number, dy: number): Pt | null => {
      let best = 5000, hit: Pt | null = null;
      const cross = (c: Pt, d: Pt) => {
        const sx = d.x - c.x, sy = d.y - c.y, den = dx * sy - dy * sx;
        if (Math.abs(den) < 1e-9) return;
        const s = ((c.x - from.x) * sy - (c.y - from.y) * sx) / den, v = ((c.x - from.x) * dy - (c.y - from.y) * dx) / den;
        if (s > 50 && s < best && v >= -0.001 && v <= 1.001) { best = s; hit = { x: Math.round(from.x + dx * s), y: Math.round(from.y + dy * s) }; }
      };
      for (const g of p.layout.beams) cross(g.a, g.b);
      for (const g of p.slopedBeams) if (g.id !== b.id) cross(g.a, g.b);
      for (const c of p.layout.columns) {
        const s = (c.at.x - from.x) * dx + (c.at.y - from.y) * dy, off = Math.abs((c.at.x - from.x) * -dy + (c.at.y - from.y) * dx);
        if (off <= 400 && s > 50 && s < best + 400) { best = Math.min(best, s); hit = c.at; }
      }
      return hit;
    };
    const first = b.supports[0], last = b.supports[b.supports.length - 1];
    const a2 = first?.kind === "new" ? reach(f.a, -ux, -uy) : null, b2 = last?.kind === "new" ? reach(f.b, ux, uy) : null;
    if (!a2 && !b2) { setNote(t("st.ed.extend.none")); return; }
    setNote(null);
    p.onUpdateFreeBeam(f.uid, { ...(a2 ? { a: a2 } : {}), ...(b2 ? { b: b2 } : {}) });
  };
  const liveSloped = live?.kind === "sloped" ? p.slopedBeams.find((x) => x.id === live.id) : undefined;
  const canExtend = !!liveSloped?.freeUid && (liveSloped.supports[0]?.kind === "new" || liveSloped.supports[liveSloped.supports.length - 1]?.kind === "new");

  const beamDraw = { width: num(beamOpt.width), depth: num(beamOpt.depth), wall: num(beamOpt.wall) };
  const exact = { length: num(beamOpt.length) !== undefined ? num(beamOpt.length)! * 1000 : undefined, angle: num(beamOpt.angle) };
  const ghost = { w: Math.max(150, num(colOpt.w) ?? 300), h: colOpt.round ? Math.max(150, num(colOpt.w) ?? 300) : Math.max(150, num(colOpt.h) ?? 300), angle: num(colOpt.angle) || 0, round: colOpt.round };
  const field = "w-20 rounded-md border border-slate-300 bg-transparent px-2 py-1 text-sm dark:border-slate-700";

  // on the page's own body: an ancestor that is transformed would hold a "fixed" window inside itself
  if (typeof document === "undefined") return null;
  return createPortal(
    <div className="fixed inset-0 z-[60] flex flex-col bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100" role="dialog" aria-modal="true" aria-label={t("st.ed.title")}>
      {/* ───── top bar ───── */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-white px-3 py-2 dark:border-slate-800 dark:bg-slate-900">
        <div className="me-2 min-w-0">
          <p className="truncate text-sm font-bold" dir="auto">{p.title}</p>
          <p className="truncate text-[11px] text-slate-500" dir="auto">{p.floorTitle}</p>
        </div>
        <span className="mx-1 h-6 w-px bg-slate-200 dark:bg-slate-700" />
        <button type="button" className={cn(chip, off, "disabled:opacity-40")} onClick={p.onUndo} disabled={!p.canUndo} title="Ctrl+Z">↶ {t("st.tool.undo")}</button>
        <button type="button" className={cn(chip, off, "disabled:opacity-40")} onClick={p.onRedo} disabled={!p.canRedo} title="Ctrl+Y">↷ {t("st.tool.redo")}</button>
        <span className="mx-1 h-6 w-px bg-slate-200 dark:bg-slate-700" />
        <div className="inline-flex rounded-lg border border-slate-300 p-0.5 dark:border-slate-700" role="group" aria-label={t("st.ed.view")}>
          {(["2d", "c3d", "a3d"] as const).map((v) => (
            <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)} className={cn("rounded-md px-3 py-1 text-sm font-semibold", view === v ? on : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800")}>
              {t(`st.ed.view.${v}`)}
            </button>
          ))}
        </div>
        {view === "2d" && (
          <div className="inline-flex rounded-lg border border-slate-300 p-0.5 dark:border-slate-700" role="group">
            {(["layout", "slab"] as const).map((k) => (
              <button key={k} type="button" aria-pressed={mode === k} onClick={() => setMode(k)} className={cn("rounded-md px-3 py-1 text-sm", mode === k ? "bg-slate-200 font-semibold dark:bg-slate-700" : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800")}>
                {t(`st.ed.mode.${k}`)}
              </button>
            ))}
          </div>
        )}
        <div className="ms-auto flex items-center gap-2">
          {view === "2d" && (
            <button type="button" className={cn(chip, panel === "layers" ? on : off)} onClick={() => setPanel(panel === "layers" ? null : "layers")}>{t("st.ed.layers")}</button>
          )}
          <button type="button" className={cn(chip, "border-rose-300 text-rose-700 hover:bg-rose-50 disabled:opacity-35 dark:border-rose-500/40 dark:text-rose-300 dark:hover:bg-rose-500/10")} disabled={!canDelete} title="Delete" onClick={() => requestDelete(selection)}>
            🗑 {t("st.ed.delBtn")}{selection.length > 1 ? ` (${selection.filter(deletable).length})` : ""}
          </button>
          <label className="flex cursor-pointer items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300" title={t("st.pending.auto.tip", { s: (input.lastDesignMs / 1000).toFixed(1) })}>
            <input type="checkbox" checked={input.autoOn} onChange={(e) => input.onAuto(e.target.checked)} />
            {t("st.pending.auto")}
          </label>
          <button type="button" className={cn(chip, "font-semibold", panel === "issues" ? on : off)} onClick={() => setPanel(panel === "issues" ? null : "issues")}>⚑ {t("st.is.title")}</button>
          <button type="button" className={cn(chip, panel === "legend" ? on : off)} onClick={() => setPanel(panel === "legend" ? null : "legend")}>{t("st.lg.title")}</button>
          <button type="button" className={cn(chip, panel === "help" ? on : off)} onClick={() => setPanel(panel === "help" ? null : "help")}>? {t("st.ed.help")}</button>
          <button type="button" className={cn(chip, "border-slate-900 bg-slate-900 text-white dark:border-slate-100 dark:bg-slate-100 dark:text-slate-900")} onClick={p.onClose}>✕ {t("st.ed.close")}</button>
        </div>
      </div>

      {/* ───── the floors: which one is open, where an edit holds, and another floor over it ───── */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-b border-slate-200 bg-teal-50/70 px-3 py-1.5 text-sm dark:border-slate-800 dark:bg-teal-500/5">
        <label className="flex items-center gap-2">
          <b>{t("st.ed.floor")}</b>
          <select value={input.floor} onChange={(e) => openFloor(e.target.value)} title="PageUp / PageDown" className="max-w-[320px] rounded-md border border-slate-300 bg-white px-2 py-1 font-semibold dark:border-slate-700 dark:bg-slate-900">
            <option value="">{t("st.fl.base")}</option>
            {[...input.floors].reverse().map((f) => <option key={f.id} value={f.id}>{f.title[L]} ({f.level >= 0 ? "+" : ""}{f.level.toFixed(2)}){f.own ? " ✎" : ""}</option>)}
          </select>
        </label>
        <div className="inline-flex rounded-lg border border-slate-300 p-0.5 dark:border-slate-700" role="group" aria-label={t("st.fl.scope")}>
          {([false, true] as const).map((v) => (
            <button key={String(v)} type="button" aria-pressed={input.allFloors === v} onClick={() => input.onAllFloors(v)} className={cn("rounded-md px-2.5 py-0.5 text-xs font-semibold", input.allFloors === v ? on : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800")}>
              {t(v ? "st.fl.scope.all" : input.floor ? "st.fl.scope.one" : "st.fl.scope.base")}
            </button>
          ))}
        </div>
        {view === "2d" && input.floors.length > 1 && (
          <label className="flex items-center gap-2 text-xs">
            {t("st.fl.compare")}
            <select value={compared ? compareId : ""} onChange={(e) => setCompareId(e.target.value)} className="max-w-[240px] rounded-md border border-slate-300 bg-white px-2 py-1 dark:border-slate-700 dark:bg-slate-900">
              <option value="">{t("st.fl.compare.none")}</option>
              {[...input.floors].reverse().filter((f) => f.id !== input.floor).map((f) => <option key={f.id} value={f.id}>{f.title[L]}</option>)}
            </select>
          </label>
        )}
        <span className="text-xs text-slate-500">{t(input.allFloors ? "st.fl.hint.all" : input.floor ? "st.fl.hint.one" : "st.fl.hint.base")}</span>
      </div>

      {input.pending && (
        <div role="status" className="flex flex-wrap items-center gap-3 border-b border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:border-amber-500/40 dark:bg-amber-950 dark:text-amber-100">
          <b>{t("st.pending.title")}</b>
          <span>{t("st.pending.body")}</span>
          <button type="button" className="rounded-md bg-amber-600 px-3 py-1 font-semibold text-white hover:bg-amber-700" onClick={input.onApply}>{t("st.pending.apply")}</button>
        </div>
      )}
      <div className="border-b border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <ReviewStrip compact state={p.review} onDone={p.onReviewed} onApprove={p.onApproved} onGo={(why) => setPanel(why === "ends" ? "issues" : "notices")} />
      </div>
      {view === "2d" && (p.tool === "beam" || p.tool === "column" || p.tool === "opening" || p.tool === "fromLine" || p.tool === "openCad" || p.tool === "cut" || p.tool === "slab") && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-b border-slate-200 bg-rose-50/60 px-3 py-1.5 text-xs dark:border-slate-800 dark:bg-rose-500/5">
          <b className="text-rose-800 dark:text-rose-200">{t(`st.ed.tool.${p.tool}.name`)}</b>
          {(p.tool === "beam" || p.tool === "fromLine") && (
            <>
              <label className="flex items-center gap-1">{t("st.ed.opt.width")}<input className={field} inputMode="numeric" placeholder={t("st.ed.opt.auto")} value={beamOpt.width} onChange={(e) => setBeamOpt((o) => ({ ...o, width: e.target.value }))} /></label>
              <label className="flex items-center gap-1">{t("st.ed.opt.depth")}<input className={field} inputMode="numeric" placeholder={t("st.ed.opt.auto")} value={beamOpt.depth} onChange={(e) => setBeamOpt((o) => ({ ...o, depth: e.target.value }))} /></label>
              <label className="flex items-center gap-1">{t("st.ed.opt.wall")}<input className={field} inputMode="numeric" placeholder="0" value={beamOpt.wall} onChange={(e) => setBeamOpt((o) => ({ ...o, wall: e.target.value }))} /></label>
              {p.tool === "beam" && (
                <>
                  <span className="h-4 w-px bg-slate-300 dark:bg-slate-700" />
                  <label className="flex items-center gap-1">{t("st.ed.opt.length")}<input className={field} inputMode="decimal" placeholder="—" value={beamOpt.length} onChange={(e) => setBeamOpt((o) => ({ ...o, length: e.target.value }))} /></label>
                  <label className="flex items-center gap-1">{t("st.ed.opt.angle")}<input className={field} inputMode="decimal" placeholder="—" value={beamOpt.angle} onChange={(e) => setBeamOpt((o) => ({ ...o, angle: e.target.value }))} /></label>
                </>
              )}
              <span className="text-slate-500">{t(p.tool === "beam" ? "st.ed.opt.beamHint" : "st.ed.opt.lineHint")}</span>
            </>
          )}
          {p.tool === "column" && (
            <>
              <label className="flex items-center gap-1"><input type="checkbox" checked={colOpt.round} onChange={(e) => setColOpt((o) => ({ ...o, round: e.target.checked }))} />{t("st.ed.opt.round")}</label>
              <label className="flex items-center gap-1">{t(colOpt.round ? "st.ed.opt.dia" : "st.ed.opt.colW")}<input className={field} inputMode="numeric" value={colOpt.w} onChange={(e) => setColOpt((o) => ({ ...o, w: e.target.value }))} /></label>
              {!colOpt.round && <label className="flex items-center gap-1">{t("st.ed.opt.colH")}<input className={field} inputMode="numeric" value={colOpt.h} onChange={(e) => setColOpt((o) => ({ ...o, h: e.target.value }))} /></label>}
              {!colOpt.round && <label className="flex items-center gap-1">{t("st.ed.opt.angle")}<input className={field} inputMode="decimal" value={colOpt.angle} onChange={(e) => setColOpt((o) => ({ ...o, angle: e.target.value }))} /></label>}
              <span className="text-slate-500">{t("st.ed.opt.colHint")}</span>
            </>
          )}
          {p.tool === "opening" && <span className="text-slate-500">{t("st.ed.opt.openHint")}</span>}
          {p.tool === "openCad" && <span className="text-slate-500">{t("st.ed.opt.openCadHint")}</span>}
          {p.tool === "cut" && <span className="text-slate-500">{t("st.ed.opt.cutHint")}</span>}
          {p.tool === "slab" && <span className="text-slate-500">{t("st.ed.opt.slabHint")}</span>}
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        {/* ───── tools ───── */}
        <div className="flex w-[84px] shrink-0 flex-col gap-1 overflow-y-auto border-e border-slate-200 bg-white p-1.5 dark:border-slate-800 dark:bg-slate-900" role="toolbar" aria-label={t("st.ed.tools")} aria-orientation="vertical">
          {groups.map((g) => (
            <div key={g} className="flex flex-col gap-1 border-b border-slate-100 pb-1.5 last:border-0 dark:border-slate-800">
              <span className="px-1 text-[10px] font-semibold text-slate-400">{t(`st.ed.group.${g}`)}</span>
              {tools.filter((x) => x.group === g).map((x) => (
                <button
                  key={x.k}
                  type="button"
                  aria-pressed={p.tool === x.k && view === "2d"}
                  disabled={view !== "2d"}
                  title={`${t(`st.ed.tool.${x.k}.name`)} (${x.key}) — ${t(`st.ed.tool.${x.k}.tip`)}`}
                  onClick={() => p.onTool(x.k)}
                  className={cn(
                    "flex flex-col items-center gap-0.5 rounded-lg border px-1 py-1.5 text-[11px] leading-tight transition disabled:opacity-35",
                    p.tool === x.k && view === "2d" ? on : "border-transparent text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800",
                  )}
                >
                  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={x.d} /></svg>
                  <span className="text-center">{t(`st.ed.tool.${x.k}.name`)}</span>
                  <kbd className="rounded bg-black/10 px-1 text-[9px] dark:bg-white/15">{x.key}</kbd>
                </button>
              ))}
            </div>
          ))}
        </div>

        {/* ───── the drawing ───── */}
        <div className="relative min-w-0 flex-1">
          {view === "2d" ? (
            <PlanCanvas
              drawing={p.drawing}
              backdrop={p.backdrop}
              walls={p.walls}
              layout={p.layout}
              design={p.design}
              mode={mode}
              showArch
              tool={p.tool}
              onToggleColumn={p.onToggleColumn}
              onMoveGrid={p.onMoveGrid}
              onToggleBeam={p.onToggleBeam}
              onAddAxis={p.onAddAxis}
              onDeleteAxis={p.onDeleteAxis}
              onCycleSystem={p.onCycleSystem}
              slopedBeams={p.slopedBeams}
              stale={waiting}
              ghostBeams={waiting ? p.free.beams ?? [] : []}
              picked={live}
              also={others}
              onPick={pick}
              onMenu={(q0, x, y) => { const q = stamp(q0); if (!selection.some((s) => same(s, q))) { setPicked(q); setMulti([]); } setConfirm(null); setMenu({ q, x, y }); }}
              cadSnapOn={cadSnapOn}
              onDrawBeam={(a, b, src) => {
                if (p.tool === "paste") {
                  // what is carried is put down: a move changes the drawn beam's place, a copy draws another like it
                  if (carried?.mode === "move" && carried.uid) p.onUpdateFreeBeam(carried.uid, { a, b });
                  else p.onDrawBeam(a, b, { ...(carried?.beam?.width ? { width: carried.beam.width } : {}), ...(carried?.beam?.depth ? { depth: carried.beam.depth } : {}), ...(carried?.beam?.wall ? { wall: carried.beam.wall } : {}) });
                  if (carried?.mode === "move") { setCarry(null); p.onTool("pick"); }
                  return;
                }
                p.onDrawBeam(a, b, { ...(beamDraw.width ? { width: beamDraw.width } : {}), ...(beamDraw.depth ? { depth: beamDraw.depth } : {}), ...(beamDraw.wall ? { wall: beamDraw.wall } : {}), ...(src ? { src } : {}) });
              }}
              onDrawColumn={(at) => {
                if (carried?.mode === "move" && carried.uid) { p.onUpdateFreeColumn(carried.uid, { at }); setCarry(null); p.onTool("pick"); return; }
                p.onDrawColumn(at, { w: ghost.w, h: ghost.h, ...(ghost.angle ? { angle: ghost.angle } : {}), ...(ghost.round ? { round: true } : {}) });
              }}
              pasteVec={carried?.kind === "beam" ? carried.vec : undefined}
              onDrawOpening={(min, max, src) => {
                // the same opening twice (one read from the drawing, one made from its boundary) would be two holes in one place
                const c = { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2 };
                if ((p.layout.openings ?? []).some((o) => Math.abs(o.at.x - c.x) < 150 && Math.abs(o.at.y - c.y) < 150)) { setToast(t("st.ed.open.exists")); return; }
                p.onDrawOpening(min, max, src);
              }}
              onDrawCut={p.onDrawCut}
              onDrawSlab={p.onDrawSlab}
              grips={grips}
              gripShape={(id, to) => { const m = gripTarget ? dragGrip(gripTarget, id, to) : null; return m ? { pts: m.outline, closed: m.closed } : null; }}
              onGrip={(id, to) => { const m = gripTarget ? dragGrip(gripTarget, id, to) : null; if (m) commitGrip(m.next); }}
              onGripRemove={(id) => {
                if (gripTarget?.t !== "cut" && gripTarget?.t !== "slab") return;
                const c = removeCorner(gripTarget.f, id);
                if (!c) setToast(t("st.grip.cannotRemove"));
                else if (gripTarget.t === "slab") p.onUpdateSlab(c.uid, c.poly);
                else p.onUpdateCut(c.uid, c.poly);
              }}
              ghost={ghost}
              exact={exact}
              layers={layers}
              archOpacity={archOpacity}
              overlay={compare}
              focus={panel === "issues" && issue?.at && (!input.floor || String(issue.floor) === input.floor) ? { at: issue.at, key: issue.key } : panel === "notices" && spot && !input.floor ? { at: spot.at, key: spot.key } : null}
              onCursor={onCursor}
            />
          ) : (
            <div className="h-full overflow-auto p-3">
              {input.pending && <p className="mb-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100">{t("st.pending.view3d")}</p>}
              <p className="mb-2 rounded-md bg-slate-100 px-3 py-1.5 text-xs text-slate-600 dark:bg-slate-800 dark:text-slate-300">{t(`st.ed.note.${view}`)}</p>
              {view === "c3d" ? (
                <ConcreteView3D embedded layout={input.layout} design={input.design} inputs={p.inputs} footings={p.footings} raft={p.raft ?? null} hot={hot3d} onPick={pick3d} />
              ) : (
                <ModelViewer3D embedded layout={input.layout} design={input.design} inputs={p.inputs} raft={p.raft ?? null} hot={hot3d} onPick={pick3d} />
              )}
            </div>
          )}
          {view === "2d" && (
            <div className="pointer-events-none absolute start-3 top-3 max-w-[60%] rounded-md bg-white/90 px-3 py-1.5 text-xs text-slate-700 shadow-sm dark:bg-slate-900/90 dark:text-slate-200">
              {carried ? t(`st.ed.carry.${carried.mode}.${carried.kind}`) : (
                <>
                  {t(`st.ed.tool.${p.tool}.tip`)}{" "}
                  <button type="button" aria-expanded={howOpen} onClick={() => setHowOpen(!howOpen)} className="pointer-events-auto font-semibold text-teal-700 underline dark:text-teal-300">{t(howOpen ? "st.ed.how.hide" : "st.ed.how")}</button>
                  {howOpen && <span className="mt-1 block leading-relaxed">{t(`st.ed.tool.${p.tool}.how`)}</span>}
                </>
              )}
            </div>
          )}
          {p.redesigning && <p className="absolute end-3 top-3 rounded-md bg-amber-100 px-3 py-1.5 text-xs font-semibold text-amber-900 shadow-sm dark:bg-amber-500/20 dark:text-amber-100" role="status">{t("st.ed.redesigning")}</p>}

          {/* what the other floor has and this one has not, by name */}
          {view === "2d" && compare && compared && (
            <div className="absolute bottom-3 start-3 z-10 w-[min(330px,90%)] rounded-xl border border-pink-300 bg-white/95 p-3 text-xs shadow-xl dark:border-pink-500/40 dark:bg-slate-900/95">
              <p className="font-bold" dir="auto">{t("st.fl.cmp.title", { floor: compared.title[L] })}</p>
              <ul className="mt-1 space-y-0.5">
                <li className="text-emerald-700 dark:text-emerald-300">● {t("st.fl.cmp.through", { n: compare.through.length })}</li>
                <li className="text-sky-700 dark:text-sky-300">● {t("st.fl.cmp.here", { n: compare.here.length })}{compare.here.length > 0 && <span dir="ltr"> ({compare.here.slice(0, 12).map((c) => c.id).join(", ")}{compare.here.length > 12 ? "…" : ""})</span>}</li>
                <li className="text-pink-700 dark:text-pink-300">□ {t("st.fl.cmp.there", { n: compare.there.length })}</li>
                <li className="text-amber-700 dark:text-amber-300">↔ {t("st.fl.cmp.offset", { n: compare.offset.length })}{compare.offset.length > 0 && <span dir="ltr"> ({compare.offset.slice(0, 8).map((c) => `${c.id}: ${c.d} mm`).join(", ")})</span>}</li>
                <li>━ {t("st.fl.cmp.beams", { a: compare.beamsHere.length, b: compare.beamsThere.length })}</li>
              </ul>
              <p className="mt-1 text-[11px] text-slate-500">{t("st.fl.cmp.note")}</p>
            </div>
          )}

          {/* a delete that changes the rest of the structure: asked once, with what it changes */}
          {confirm && (
            <div role="alertdialog" aria-label={t("st.ed.dep.title")} className="absolute start-1/2 top-14 z-20 w-[min(440px,92%)] -translate-x-1/2 rounded-xl border border-rose-300 bg-white p-4 text-sm shadow-2xl rtl:translate-x-1/2 dark:border-rose-500/40 dark:bg-slate-900">
              <p className="font-bold text-rose-800 dark:text-rose-200">{t("st.ed.dep.title")}</p>
              <ul className="mt-2 list-disc space-y-1 ps-5 text-slate-700 dark:text-slate-200">
                {confirm.lines.map((l, k) => <li key={k}>{l}</li>)}
              </ul>
              <p className="mt-2 text-xs text-slate-500">{t("st.ed.dep.note")}</p>
              <div className="mt-3 flex gap-2">
                <button type="button" autoFocus className="rounded-md bg-rose-600 px-3 py-1.5 font-semibold text-white hover:bg-rose-700" onClick={() => doDelete(confirm.list)}>{t("st.ed.dep.yes")}</button>
                <button type="button" className={cn(chip, off)} onClick={() => setConfirm(null)}>{t("st.ed.dep.no")}</button>
              </div>
            </div>
          )}
          {toast && (
            <div role="status" className="absolute bottom-4 start-1/2 z-20 flex -translate-x-1/2 items-center gap-3 rounded-lg bg-slate-900 px-4 py-2 text-sm text-white shadow-xl rtl:translate-x-1/2 dark:bg-slate-100 dark:text-slate-900">
              <span>{toast}</span>
              <button type="button" className="font-bold underline" onClick={() => { p.onUndo(); setToast(null); }}>{t("st.tool.undo")}</button>
            </div>
          )}
          {menu && (
            <>
              <div className="fixed inset-0 z-30" onClick={() => setMenu(null)} onContextMenu={(e) => { e.preventDefault(); setMenu(null); }} />
              <div role="menu" className="fixed z-40 min-w-[170px] overflow-hidden rounded-lg border border-slate-200 bg-white py-1 text-sm shadow-2xl dark:border-slate-700 dark:bg-slate-900" style={{ left: Math.min(menu.x, window.innerWidth - 190), top: Math.min(menu.y, window.innerHeight - 220) }}>
                <p className="border-b border-slate-100 px-3 py-1 text-xs font-semibold text-slate-500 dark:border-slate-800" dir="ltr">{selection.length > 1 ? t("st.ed.menu.many", { n: selection.length }) : nameOf(menu.q)}</p>
                {selection.length <= 1 && canCopy && <button type="button" role="menuitem" className="block w-full px-3 py-1.5 text-start hover:bg-slate-100 dark:hover:bg-slate-800" onClick={() => { setMenu(null); startCarry("copy"); }}>{t("st.ed.copy")}</button>}
                {selection.length <= 1 && canMove && <button type="button" role="menuitem" className="block w-full px-3 py-1.5 text-start hover:bg-slate-100 dark:hover:bg-slate-800" onClick={() => { setMenu(null); startCarry("move"); }}>{t("st.ed.move")}</button>}
                {selection.length <= 1 && canExtend && <button type="button" role="menuitem" className="block w-full px-3 py-1.5 text-start hover:bg-slate-100 dark:hover:bg-slate-800" onClick={() => { setMenu(null); extendLive(); }}>{t("st.ed.extend")}</button>}
                {canDelete ? (
                  <button type="button" role="menuitem" className="block w-full px-3 py-1.5 text-start font-semibold text-rose-700 hover:bg-rose-50 dark:text-rose-300 dark:hover:bg-rose-500/10" onClick={() => { setMenu(null); requestDelete(selection); }}>{t("st.ed.del")}</button>
                ) : (
                  <p className="px-3 py-1.5 text-xs text-slate-500">{t("st.ed.menu.slab")}</p>
                )}
              </div>
            </>
          )}
          {panel === "legend" && <Legend onClose={() => setPanel(null)} />}

          {/* layers */}
          {panel === "layers" && view === "2d" && (
            <div className="absolute end-3 top-12 w-64 rounded-xl border border-slate-200 bg-white p-3 text-sm shadow-xl dark:border-slate-700 dark:bg-slate-900">
              <p className="mb-2 font-semibold">{t("st.ed.layers")}</p>
              {LAYER_KEYS.map((k) => (
                <label key={k} className="flex cursor-pointer items-center gap-2 py-0.5">
                  <input type="checkbox" checked={layers[k]} onChange={(e) => setLayers((l) => ({ ...l, [k]: e.target.checked }))} />
                  <span>{t(`st.ed.layer.${k}`)}</span>
                </label>
              ))}
              <label className="mt-2 block text-xs text-slate-500">
                {t("st.ed.archOpacity")} — {Math.round(archOpacity * 100)}%
                <input type="range" min={10} max={100} step={5} value={Math.round(archOpacity * 100)} onChange={(e) => setArchOpacity(Number(e.target.value) / 100)} className="mt-1 w-full" disabled={!layers.arch} />
              </label>
              <label className="mt-2 flex cursor-pointer items-center gap-2">
                <input type="checkbox" checked={cadSnapOn} onChange={(e) => setCadSnapOn(e.target.checked)} disabled={!layers.arch} />
                <span>{t("st.ed.cadSnap")}</span>
              </label>
              <p className="mt-2 text-[11px] text-slate-500">{t("st.ed.archLocked")}</p>
            </div>
          )}

          {/* the tools' guide */}
          {panel === "help" && (
            <div className="absolute inset-y-3 end-3 w-[min(420px,90%)] overflow-y-auto rounded-xl border border-slate-200 bg-white p-4 text-sm shadow-xl dark:border-slate-700 dark:bg-slate-900">
              <p className="mb-1 text-base font-bold">{t("st.ed.help.title")}</p>
              <p className="mb-3 text-xs text-slate-500">{t("st.ed.help.intro")}</p>
              <input
                type="search"
                value={helpQ}
                onChange={(e) => setHelpQ(e.target.value)}
                placeholder={t("st.ed.help.search")}
                aria-label={t("st.ed.help.search")}
                className="mb-3 w-full rounded-md border border-slate-300 bg-transparent px-3 py-1.5 text-sm dark:border-slate-700"
              />
              {tools.filter((x) => {
                const q = helpQ.trim().toLowerCase();
                return !q || [t(`st.ed.tool.${x.k}.name`), t(`st.ed.tool.${x.k}.tip`), t(`st.ed.tool.${x.k}.how`), x.key].some((s) => s.toLowerCase().includes(q));
              }).map((x) => (
                <div key={x.k} className="mb-3 border-b border-slate-100 pb-3 last:border-0 dark:border-slate-800">
                  <p className="flex items-center gap-2 font-semibold">
                    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={x.d} /></svg>
                    {t(`st.ed.tool.${x.k}.name`)}
                    <kbd className="rounded bg-slate-200 px-1.5 text-[11px] dark:bg-slate-700">{x.key}</kbd>
                  </p>
                  <p className="mt-1 text-slate-600 dark:text-slate-300">{t(`st.ed.tool.${x.k}.tip`)}</p>
                  <p className="mt-1 text-xs text-slate-500">{t(`st.ed.tool.${x.k}.how`)}</p>
                </div>
              ))}
              <p className="text-xs text-slate-500">{t("st.ed.help.keys")}</p>
            </div>
          )}
        </div>

        {/* ───── the faults: beside the plan, so the place marked on it is seen ───── */}
        {panel === "issues" && <IssuesPanel floors={input.floors} layout={input.layout} design={input.design} inputs={input.inputs} footings={input.footings} raft={input.raft ?? null} at={issue?.key ?? null} onGo={goTo} onClose={() => setPanel(null)} waiting={input.pending} />}

        {/* ───── what waits for the engineer's word, and the checks ───── */}
        {panel === "notices" && (
          <div className="w-[300px] shrink-0 overflow-y-auto border-s border-slate-200 bg-white p-3 text-sm xl:w-[340px] dark:border-slate-800 dark:bg-slate-900" role="region" aria-label={t("st.nt.title")}>
            <div className="mb-2 flex items-center justify-between gap-2">
              <p className="font-bold">{t("st.nt.title")}</p>
              <button type="button" className="rounded px-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800" onClick={() => setPanel(null)} aria-label={t("st.nt.close")}>✕</button>
            </div>
            {input.pending && <p className="mb-2 text-xs font-semibold text-amber-700 dark:text-amber-300">{t("st.is.waiting")}</p>}
            {input.notices.length > 0 ? <NoticeList notices={input.notices} onGo={goToElement} /> : <p className="text-xs text-slate-500">{t("st.nt.none")}</p>}
            <p className="mb-2 mt-4 font-bold">{t("st.ed.checks")}</p>
            <ChecksList design={input.design} layout={input.layout} onGo={goToElement} />
          </div>
        )}

        {/* ───── properties ───── */}
        <aside className={cn("hidden w-[230px] shrink-0 overflow-y-auto border-s border-slate-200 bg-white p-3 text-sm xl:w-[290px] dark:border-slate-800 dark:bg-slate-900", panel === "issues" || panel === "notices" ? "xl:block" : "md:block")} aria-label={t("st.ed.props")}>
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">{t("st.ed.props")}</p>
          {waiting && <p className="mb-3 rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100">{t("st.pending.props")}</p>}
          {!waiting && <Properties picked={live} layout={p.layout} design={p.design} slopedBeams={p.slopedBeams} free={p.free} onUpdateFreeBeam={p.onUpdateFreeBeam} onUpdateFreeColumn={p.onUpdateFreeColumn} lift={input.floor ? undefined : { walls: p.walls, said: p.liftCores, onSay: p.onLiftCore }} onColumnAt={view === "2d" ? (at) => p.onDrawColumn(at, { w: 300, h: 300 }) : undefined} />}
          {!waiting && live?.kind === "column" && input.floors.length > 1 && (() => {
            const c = p.layout.columns.find((x) => x.id === live.id);
            if (!c) return null;
            const key = Object.keys(input.columnTops ?? {}).find((k) => { const [x, y] = k.split(",").map(Number); return Math.hypot(x - c.at.x, y - c.at.y) < SAME_AXIS; });
            // what the engineer chose; else the last slab the column is really on (a floor above can have a plan that does not reach it)
            const on = input.floors.filter((f) => f.layout.columns.some((q) => Math.hypot(q.at.x - c.at.x, q.at.y - c.at.y) < SAME_AXIS));
            const last = input.floors[input.floors.length - 1];
            const chosen = key ? Math.min(input.columnTops![key], Number(last.id)) : undefined;
            const top = chosen !== undefined ? String(chosen) : (on[on.length - 1] ?? last).id;
            // it goes up to a slab with nothing there for it to carry
            const bare = input.floors.find((f) => f.id === top && !heldAt(f.layout, c.at));
            return (
              <label className="mt-3 block rounded-lg border border-slate-200 p-2 text-xs dark:border-slate-700">
                <b>{t("st.fl.top")}</b>
                <select value={top} onChange={(e) => input.onColumnTop(c.at, e.target.value === last.id ? TO_ROOF : Number(e.target.value))} className="mt-1 w-full rounded-md border border-slate-300 bg-transparent px-2 py-1 dark:border-slate-700">
                  {input.floors.map((f) => <option key={f.id} value={f.id}>{f.title[L]}</option>)}
                </select>
                <span className="mt-1 block text-[11px] text-slate-500">{t("st.fl.top.note")}</span>
                {bare && <span className="mt-1 block text-[11px] font-semibold text-amber-700 dark:text-amber-300">{t("st.fl.top.bare", { floor: bare.title[L] })}</span>}
              </label>
            );
          })()}
          {view === "2d" && live && (canCopy || canExtend) && (
            <div className="mt-3 flex flex-wrap gap-2">
              {canCopy && <button type="button" className={cn(chip, off, "flex-1")} title="Ctrl+C" onClick={() => startCarry("copy")}>{t("st.ed.copy")}</button>}
              {canMove && <button type="button" className={cn(chip, off, "flex-1")} onClick={() => startCarry("move")}>{t("st.ed.move")}</button>}
              {canExtend && <button type="button" className={cn(chip, off, "w-full")} onClick={extendLive}>{t("st.ed.extend")}</button>}
            </div>
          )}
          {note && <p className="mt-2 rounded-md bg-amber-50 px-2 py-1 text-xs text-amber-900 dark:bg-amber-500/10 dark:text-amber-100">{note}</p>}
          {others.length > 0 && <p className="mt-3 rounded-md bg-amber-50 px-2 py-1 text-xs text-amber-900 dark:bg-amber-500/10 dark:text-amber-100">{t("st.ed.multi", { n: selection.length, list: selection.map(nameOf).join("، ") })}</p>}
          {live && canDelete && (
            <div className="mt-3">
              <button type="button" onClick={() => requestDelete(selection)} className="w-full rounded-md border border-rose-300 px-3 py-1.5 text-sm font-semibold text-rose-700 hover:bg-rose-50 dark:border-rose-500/40 dark:text-rose-300 dark:hover:bg-rose-500/10">
                🗑 {t("st.ed.del")}{selection.filter(deletable).length > 1 ? ` (${selection.filter(deletable).length})` : ""}
              </button>
            </div>
          )}
          <p className="mb-2 mt-5 text-xs font-semibold uppercase tracking-wide text-slate-400">{t("st.ed.checks")}</p>
          <button type="button" title={t("st.nt.checks.tip")} onClick={() => setPanel("notices")} className="flex gap-2 text-xs">
            <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-200">✓ {checks.pass}</span>
            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-amber-800 dark:bg-amber-500/15 dark:text-amber-200">⚠ {checks.review}</span>
            <span className="rounded-full bg-rose-100 px-2 py-0.5 text-rose-800 dark:bg-rose-500/15 dark:text-rose-200">✕ {checks.fail}</span>
            <span className="underline">{t("st.nt.details")}</span>
          </button>
          {(input.design.geometry?.notChecked.length ?? 0) > 0 && (
            <div className="mt-2 rounded-md bg-slate-100 p-2 text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
              <p className="font-semibold">{t("st.ed.notTested", { n: input.design.geometry!.notChecked.length })}</p>
              <ul className="mt-1 list-disc ps-4" dir="auto">{input.design.geometry!.notChecked.map((x, k) => <li key={k}>{validationDetail(x, lang)}</li>)}</ul>
            </div>
          )}
          <p className="mt-2 text-[11px] leading-relaxed text-slate-500">{t("st.ed.notTested.always")}</p>
          <p className="mt-2 text-[11px] leading-relaxed text-slate-500">{t("st.ed.checks.note")}</p>
        </aside>
      </div>

      {/* ───── status bar ───── */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 border-t border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
        <span ref={cursorRef} dir="ltr" className="w-[190px] font-mono tabular-nums">X —   Y —</span>
        <span>{t("st.ed.status.units")}</span>
        <span>{t("st.ed.status.tool")}: <b>{view === "2d" ? (carried ? t(`st.ed.${carried.mode}`) : t(`st.ed.tool.${p.tool}.name`)) : t(`st.ed.view.${view}`)}</b></span>
        <span>{t("st.ed.status.selected")}: <b dir="ltr">{selection.length > 1 ? `${selection.length}` : live ? nameOf(live) : "—"}</b></span>
        <span>{t("st.ed.floor")}: <b dir="auto">{cur?.title[L] ?? t("st.fl.base")}</b></span>
        <span>{t("st.ed.status.snap")}: <b>{["measure", "beam", "column", "opening", "paste", "cut", "slab"].includes(p.tool) && view === "2d" ? (cadSnapOn && layers.arch ? t("st.ed.onCad") : t("st.ed.on")) : t("st.ed.off")}</b></span>
        <span>{t("st.rv.title")}: <b>{t(p.review.approved ? "st.rv.now.approved" : p.review.done ? "st.rv.now.done" : "st.rv.now.open")}</b></span>
        <span className={cn("ms-auto font-semibold", p.redesigning || input.pending ? "text-amber-700 dark:text-amber-300" : checks.fail ? "text-rose-700 dark:text-rose-300" : "text-emerald-700 dark:text-emerald-300")}>
          {input.pending ? t("st.pending.state") : p.redesigning ? t("st.ed.state.redesigning") : checks.fail ? t("st.ed.state.fail", { n: checks.fail }) : t("st.ed.state.ok")}
        </span>
      </div>
    </div>,
    document.body,
  );
}

/**
 * The editable values of an element the engineer drew: typed, then applied in one edit (one step of undo). A value
 * that makes no element (an empty place, a section too small to be one) is refused and said, not corrected.
 */
function FreeForm({ fields, onApply }: { fields: [string, string, string][]; onApply: (v: Record<string, string>) => boolean }) {
  const { t } = useI18n();
  const [v, setV] = useState<Record<string, string>>(() => Object.fromEntries(fields.map(([k, , val]) => [k, val])));
  const [bad, setBad] = useState(false);
  const changed = fields.some(([k, , val]) => v[k] !== val);
  return (
    <form className="mt-3 space-y-1.5 rounded-lg border border-slate-200 p-2 dark:border-slate-700" onSubmit={(e) => { e.preventDefault(); setBad(!onApply(v)); }}>
      <p className="text-xs font-semibold text-slate-500">{t("st.ed.f.title")}</p>
      {fields.map(([k, label]) => (
        <label key={k} className="flex items-center justify-between gap-2 text-xs">
          <span className="text-slate-500">{label}</span>
          <input dir="ltr" className="w-24 rounded-md border border-slate-300 bg-transparent px-2 py-1 text-sm dark:border-slate-700" inputMode="decimal" value={v[k] ?? ""} placeholder={t("st.ed.opt.auto")} onChange={(e) => { setV((o) => ({ ...o, [k]: e.target.value })); setBad(false); }} />
        </label>
      ))}
      <button type="submit" disabled={!changed} className="w-full rounded-md bg-brand-teal px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-40 dark:bg-electric-400 dark:text-slate-950">{t("st.ed.f.apply")}</button>
      {bad && <p className="text-[11px] text-rose-700 dark:text-rose-300">{t("st.ed.f.bad")}</p>}
      <p className="text-[11px] leading-relaxed text-slate-500">{t("st.ed.f.note")}</p>
    </form>
  );
}

/** one symbol of the legend, on a 48 × 24 field */
const S = ({ children }: { children: React.ReactNode }) => <svg viewBox="0 0 48 24" width="48" height="24" className="shrink-0" aria-hidden="true">{children}</svg>;

/** every symbol the plan draws, with what it means: drawn here as it is drawn there */
function Legend({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const rows: [string, React.ReactNode][] = [
    ["col", <S key="a"><rect x="18" y="6" width="12" height="12" fill="#0f3d50" className="dark:fill-[#5fb3d1]" /></S>],
    ["colArch", <S key="b"><rect x="17" y="4" width="14" height="16" fill="#0f3d50" className="dark:fill-[#5fb3d1]" transform="rotate(-18 24 12)" /></S>],
    ["colInRoom", <S key="c"><rect x="18" y="6" width="12" height="12" fill="#c97a51" /></S>],
    ["colAdded", <S key="d"><rect x="18" y="6" width="12" height="12" fill="#c97a51" stroke="#7a3d12" strokeDasharray="2 1.5" /><text x="34" y="11" fontSize="9" fill="currentColor">?</text></S>],
    ["colDrawn", <S key="e"><rect x="18" y="6" width="12" height="12" fill="#0f3d50" className="dark:fill-[#5fb3d1]" /><text x="33" y="11" fontSize="9" fill="currentColor">✎</text></S>],
    ["beam", <S key="f"><rect x="4" y="9" width="40" height="6" fill="rgba(25,100,129,.28)" stroke="#196481" strokeWidth="0.8" /></S>],
    ["beamSloped", <S key="g"><line x1="5" y1="19" x2="43" y2="5" stroke="#7c3aed" strokeWidth="3" strokeLinecap="round" /></S>],
    ["beamDrawn", <S key="h"><line x1="5" y1="19" x2="43" y2="5" stroke="#7c3aed" strokeWidth="3" strokeDasharray="9 2.5" /><text x="34" y="20" fontSize="9" fill="currentColor">✎</text></S>],
    ["onColumn", <S key="i"><circle cx="24" cy="12" r="4" fill="#7c3aed" stroke="#7c3aed" /></S>],
    ["onBeam", <S key="j"><circle cx="24" cy="12" r="4" fill="#fff" stroke="#7c3aed" strokeWidth="1.5" /></S>],
    ["noSupport", <S key="k"><path d="M24 3 l8 15 h-16 z" fill="#fef2f2" stroke="#dc2626" strokeWidth="1.5" strokeLinejoin="round" /><text x="24" y="16" fontSize="9" textAnchor="middle" fill="#b91c1c" fontWeight="800">!</text></S>],
    ["slab", <S key="l"><rect x="6" y="4" width="36" height="16" fill="rgba(25,100,129,0.12)" /></S>],
    ["slabCut", <S key="m"><path d="M6 20 V4 H42 L30 20 Z" fill="rgba(13,148,136,0.22)" stroke="#0f766e" strokeDasharray="3 2" /></S>],
    ["fslab", <S key="m1"><path d="M8 20 V8 L24 4 L40 10 V20 Z" fill="rgba(13,148,136,0.10)" stroke="#0d9488" strokeDasharray="5 2" /></S>],
    ["cut", <S key="m2"><path d="M14 4 H34 V20 Z" fill="rgba(220,38,38,0.12)" stroke="#dc2626" strokeDasharray="3 2" /></S>],
    ["freeEdge", <S key="m3"><line x1="5" y1="12" x2="43" y2="12" stroke="#dc2626" strokeWidth="2.5" strokeDasharray="8 3 2 3" /></S>],
    ["openRead", <S key="n"><rect x="14" y="4" width="20" height="16" fill="#fff" stroke="#475569" strokeDasharray="3 2" /><path d="M14 4 L34 20 M34 4 L14 20" stroke="#475569" strokeWidth="0.7" /></S>],
    ["openDrawn", <S key="o"><rect x="14" y="4" width="20" height="16" fill="#fff" stroke="#be123c" /><path d="M14 4 L34 20 M34 4 L14 20" stroke="#be123c" strokeWidth="0.7" /></S>],
    ["stair", <S key="p"><rect x="8" y="4" width="32" height="16" fill="rgba(217,119,6,0.14)" stroke="#b45309" strokeDasharray="3 2" /></S>],
    ["balcony", <S key="q"><rect x="8" y="4" width="32" height="16" fill="rgba(5,150,105,0.14)" stroke="#047857" strokeDasharray="3 2" /></S>],
    ["minaret", <S key="r"><circle cx="24" cy="12" r="8" fill="none" stroke="#7c3aed" strokeWidth="1.5" strokeDasharray="4 2" /></S>],
    ["wall", <S key="s"><rect x="4" y="9" width="40" height="6" fill="#cbd5e1" /></S>],
    ["cad", <S key="t"><line x1="4" y1="8" x2="44" y2="8" stroke="#94a3b8" strokeWidth="0.8" /><line x1="4" y1="16" x2="44" y2="16" stroke="#94a3b8" strokeWidth="0.8" /></S>],
    ["grid", <S key="u"><line x1="2" y1="12" x2="34" y2="12" stroke="#c97a51" strokeDasharray="7 3 2 3" /><circle cx="40" cy="12" r="6" fill="#fff" stroke="#c97a51" /><text x="40" y="15" fontSize="7" textAnchor="middle" fill="#c97a51" fontWeight="700">A</text></S>],
    ["cross", <S key="v"><circle cx="24" cy="12" r="6" fill="none" stroke="#94a3b8" strokeDasharray="2 2" /></S>],
    ["selected", <S key="w"><line x1="5" y1="12" x2="43" y2="12" stroke="#f59e0b" strokeWidth="8" strokeLinecap="round" opacity="0.75" /><line x1="5" y1="12" x2="43" y2="12" stroke="#196481" strokeWidth="2" /></S>],
    ["failed", <S key="x"><rect x="4" y="9" width="40" height="6" fill="rgba(225,29,72,.35)" stroke="#dc2626" strokeDasharray="3 2" /><text x="40" y="8" fontSize="8" fill="#dc2626" fontWeight="700">✕</text></S>],
  ];
  return (
    <div className="absolute inset-y-3 end-3 z-10 w-[min(400px,90%)] overflow-y-auto rounded-xl border border-slate-200 bg-white p-4 text-sm shadow-xl dark:border-slate-700 dark:bg-slate-900">
      <div className="mb-2 flex items-center justify-between">
        <p className="text-base font-bold">{t("st.lg.title")}</p>
        <button type="button" className="text-slate-500 hover:text-slate-900 dark:hover:text-white" onClick={onClose} aria-label={t("st.ed.close")}>✕</button>
      </div>
      <p className="mb-3 text-xs text-slate-500">{t("st.lg.intro")}</p>
      <ul className="space-y-1.5">
        {rows.map(([k, icon]) => (
          <li key={k} className="flex items-center gap-3">
            {icon}
            <span><b className="font-semibold">{t(`st.lg.${k}`)}</b><span className="block text-xs text-slate-500">{t(`st.lg.${k}.d`)}</span></span>
          </li>
        ))}
      </ul>
      <p className="mt-3 border-t border-slate-100 pt-2 text-xs text-slate-500 dark:border-slate-800">{t("st.lg.notDrawn")}</p>
    </div>
  );
}

function Row({ k, v, ltr }: { k: string; v: React.ReactNode; ltr?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-slate-100 py-1 dark:border-slate-800">
      <span className="shrink-0 text-slate-500">{k}</span>
      <span className="text-end font-medium" dir={ltr ? "ltr" : undefined}>{v}</span>
    </div>
  );
}

/** What the selected element is, read from the one model: nothing here is typed in or kept apart from it. */
function Properties({ picked, layout, design, slopedBeams, free, onUpdateFreeBeam, onUpdateFreeColumn, onColumnAt, lift }: {
  picked: Picked | null; layout: Layout; design: DesignResult; slopedBeams: SlopedBeamDesign[]; free: FreeElements;
  onUpdateFreeBeam: (uid: string, patch: Partial<FreeBeam>) => void; onUpdateFreeColumn: (uid: string, patch: Partial<FreeColumn>) => void;
  /** puts a column at a point (a beam's free end) */
  onColumnAt?: (at: Pt) => void;
  /** on the building's own plan: the word on the walls round a lift */
  lift?: { walls: Wall[]; said: LiftCore[] | undefined; onSay: SayLiftCore };
}) {
  const { t } = useI18n();
  if (picked?.kind === "fslab") {
    const c = (layout.freeSlabs ?? []).find((x) => x.uid === picked.id);
    if (!c) return null;
    const area = Math.abs(c.poly.reduce((s, q, i) => { const n = c.poly[(i + 1) % c.poly.length]; return s + q.x * n.y - n.x * q.y; }, 0)) / 2e6;
    // the panels it became: the slabs lying in it
    const made = layout.slabs.filter((s) => s.poly ? s.poly.some((q) => c.poly.some((v) => Math.hypot(v.x - q.x, v.y - q.y) < 5)) : false);
    return (
      <div>
        <p className="mb-1 font-bold">{t("st.ed.kind.fslab")}</p>
        <Row k={t("st.ed.p.shape")} v={t("st.ed.shape.poly", { n: c.poly.length })} />
        <Row k={t("st.ed.p.area")} v={`${area.toFixed(2)} m²`} ltr />
        <Row k={t("st.ed.p.source")} v={t("st.ed.src.free")} />
        {made.length > 0 && <Row k={t("st.ed.fslab.panels")} v={made.map((s) => s.id).join("، ")} />}
        <p className="mt-2 text-[11px] leading-relaxed text-slate-500">{t("st.ed.fslab.note")}</p>
      </div>
    );
  }
  if (picked?.kind === "cut") {
    const c = (layout.slabCuts ?? []).find((x) => x.uid === picked.id);
    if (!c) return null;
    const area = Math.abs(c.poly.reduce((s, q, i) => { const n = c.poly[(i + 1) % c.poly.length]; return s + q.x * n.y - n.x * q.y; }, 0)) / 2e6;
    return (
      <div>
        <p className="mb-1 font-bold">{t("st.ed.kind.cut")}</p>
        <Row k={t("st.ed.p.shape")} v={t("st.ed.shape.poly", { n: c.poly.length })} />
        <Row k={t("st.ed.p.area")} v={`${area.toFixed(2)} m²`} ltr />
        <Row k={t("st.ed.p.source")} v={t("st.ed.src.free")} />
        {layout.slabCutsOff?.includes(c.uid)
          ? <p className="mt-2 rounded-md border border-rose-300 bg-rose-50 p-2 text-xs text-rose-900 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-100">{t("st.ed.cut.off")}</p>
          : <p className="mt-2 text-[11px] leading-relaxed text-slate-500">{t("st.ed.cut.note")}</p>}
      </div>
    );
  }
  if (picked?.kind === "opening") {
    const o = (layout.openings ?? []).find((x) => openingKey(x) === picked.id);
    if (!o) return null;
    return (
      <div>
        <p className="mb-1 font-bold">{t("st.ed.kind.opening")}</p>
        <Row k={t("st.ed.p.pos")} v={`${m(o.at.x, 3)} , ${m(o.at.y, 3)}`} ltr />
        <Row k={t("st.ed.p.box")} v={`${m(o.w)} × ${m(o.h)} m`} ltr />
        <Row k={t("st.ed.p.area")} v={`${((o.w * o.h) / 1e6).toFixed(2)} m²`} ltr />
        <Row k={t("st.ed.p.source")} v={t(o.uid ? (free.openings?.find((x) => x.uid === o.uid)?.src ? "st.ed.src.boundary" : "st.ed.src.free") : o.kind === "shaft" ? "st.ed.src.shaft" : "st.ed.src.read")} />
        {lift && isLift(o, layout) && (
          <div className="mt-2 border-t border-slate-200 pt-2 dark:border-slate-700">
            <p className="text-xs font-semibold">{t(answerFor(o, lift.said)?.concrete ? "st.lift.is" : "st.lift.ask")}</p>
            <LiftCoreForm key={openingKey(o) + JSON.stringify(answerFor(o, lift.said) ?? null)} opening={o} walls={lift.walls} said={answerFor(o, lift.said)} onSay={lift.onSay} />
          </div>
        )}
        <p className="mt-2 text-[11px] leading-relaxed text-slate-500">{t("st.ed.open.note")}</p>
      </div>
    );
  }
  if (!picked) return <p className="text-slate-500">{t("st.ed.props.none")}</p>;
  const state = (ok: boolean) => <span className={ok ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300"}>{ok ? t("st.ed.ok") : t("st.ed.fail")}</span>;
  const pt = (q: Pt) => `${m(q.x, 3)} , ${m(q.y, 3)}`;

  if (picked.kind === "column") {
    const c = layout.columns.find((x) => x.id === picked.id), d = design.columns.find((x) => x.id === picked.id);
    if (!c || !d) return null;
    const src = c.freeUid ? "free" : c.arch ? "arch" : c.added ? "added" : c.manual ? "manual" : "auto";
    return (
      <div>
        <p className="mb-1 font-bold">{t("st.ed.kind.column")} <span dir="ltr">{d.type}</span></p>
        <Row k={t("st.ed.p.axes")} v={`${layout.grid.x[c.xi]?.id ?? "?"} / ${layout.grid.y[c.yi]?.id ?? "?"}`} ltr />
        <Row k={t("st.ed.p.pos")} v={pt(c.at)} ltr />
        <Row k={t("st.ed.p.size")} v={`${d.b} × ${d.t} mm${c.arch?.round ? " ⌀" : ""}`} ltr />
        <Row k={t("st.ed.p.angle")} v={`${c.arch?.angle ?? 0}°`} ltr />
        <Row k={t("st.ed.p.bars")} v={d.bars.label} ltr />
        <Row k={t("st.ed.p.ties")} v={d.ties} ltr />
        <Row k={t("st.ed.p.load")} v={`${Math.round(d.pu)} kN`} ltr />
        <Row k={t("st.ed.p.trib")} v={`${d.tribArea.toFixed(1)} m²`} ltr />
        <Row k={t("st.ed.p.source")} v={t(`st.ed.src.${src}`)} />
        <Row k={t("st.ed.p.status")} v={state(d.ok)} />
        <Row k={t("st.ed.p.key")} v={columnUid(c)} ltr />
        {c.freeUid && (() => {
          const f = free.columns?.find((x) => x.uid === c.freeUid);
          if (!f) return null;
          const moved = Math.round(Math.hypot(f.at.x - c.at.x, f.at.y - c.at.y));
          return (
            <>
              {moved > 0 && <p className="mt-2 rounded-md bg-amber-50 px-2 py-1 text-xs text-amber-900 dark:bg-amber-500/10 dark:text-amber-100">{t("st.ed.moved", { n: moved })}</p>}
              {d.b * d.t !== f.w * f.h && !f.round && <p className="mt-2 rounded-md bg-amber-50 px-2 py-1 text-xs text-amber-900 dark:bg-amber-500/10 dark:text-amber-100">{t("st.ed.resized", { a: f.w, b: f.h, c: d.b, d: d.t })}</p>}
              <FreeForm
                key={f.uid + JSON.stringify([f.at, f.w, f.h, f.angle])}
                fields={[["x", t("st.ed.f.x"), m(f.at.x, 3)], ["y", t("st.ed.f.y"), m(f.at.y, 3)], ["w", t(f.round ? "st.ed.opt.dia" : "st.ed.opt.colW"), String(f.w)], ...(f.round ? [] : [["h", t("st.ed.opt.colH"), String(f.h)], ["angle", t("st.ed.opt.angle"), String(f.angle ?? 0)]] as [string, string, string][])]}
                onApply={(v) => {
                  const x = num(v.x), y = num(v.y), w = num(v.w), h = num(v.h), a = num(v.angle);
                  if (x === undefined || y === undefined || !w || w < 150 || (!f.round && (!h || h < 150))) return false;
                  onUpdateFreeColumn(f.uid, { at: { x: Math.round(x * 1000), y: Math.round(y * 1000) }, w, h: f.round ? w : h!, ...(f.round ? {} : { angle: a || undefined }) });
                  return true;
                }}
              />
            </>
          );
        })()}
        {d.notes.length > 0 && <p className="mt-2 text-xs text-amber-700 dark:text-amber-300">{t("st.ed.p.notes", { n: d.notes.length })}</p>}
      </div>
    );
  }
  if (picked.kind === "beam") {
    const b = layout.beams.find((x) => x.id === picked.id), d = design.beams.find((x) => x.id === picked.id);
    if (!b) return null;
    const line = b.axis === "X" ? layout.grid.y[b.line]?.id : layout.grid.x[b.line]?.id;
    return (
      <div>
        <p className="mb-1 font-bold">{t("st.ed.kind.beam")} <span dir="ltr">{d?.type ?? b.id}</span></p>
        <Row k={t("st.ed.p.onAxis")} v={line ?? "?"} ltr />
        <Row k={t("st.ed.p.from")} v={pt(b.a)} ltr />
        <Row k={t("st.ed.p.to")} v={pt(b.b)} ltr />
        <Row k={t("st.ed.p.length")} v={`${m(b.length)} m`} ltr />
        <Row k={t("st.ed.p.dir")} v={b.skew ? t("st.ed.dir.skew") : b.axis === "X" ? t("st.ed.dir.x") : t("st.ed.dir.y")} />
        {d && (
          <>
            <Row k={t("st.ed.p.size")} v={`${d.b} × ${d.h} mm`} ltr />
            <Row k={t("st.ed.p.bottom")} v={d.bottom.label} ltr />
            <Row k={t("st.ed.p.top")} v={d.top.label} ltr />
            <Row k={t("st.ed.p.stirrups")} v={stirrupsShown(d)} ltr />
            <Row k={t("st.ed.p.wu")} v={`${d.wu.toFixed(1)} kN/m`} ltr />
            <Row k={t("st.ed.p.status")} v={state(d.ok)} />
          </>
        )}
        <Row k={t("st.ed.p.wall")} v={b.carriesWall ? `${b.wallThickness} mm` : t("st.ed.no")} ltr={b.carriesWall} />
        <Row k={t("st.ed.p.source")} v={t("st.ed.src.auto")} />
        <Row k={t("st.ed.p.key")} v={beamUid(b)} ltr />
      </div>
    );
  }
  if (picked.kind === "sloped") {
    const b = slopedBeams.find((x) => x.id === picked.id);
    if (!b) return null;
    return (
      <div>
        <p className="mb-1 font-bold">{t(b.freeUid ? "st.ed.kind.drawnBeam" : "st.ed.kind.sloped")} <span dir="ltr">{b.id}</span></p>
        <Row k={t("st.ed.p.from")} v={pt(b.a)} ltr />
        <Row k={t("st.ed.p.to")} v={pt(b.b)} ltr />
        <Row k={t("st.ed.p.length")} v={`${m(b.length)} m`} ltr />
        <Row k={t("st.ed.p.angle")} v={`${b.angle}°`} ltr />
        <Row k={t("st.ed.p.spans")} v={`${b.spans} × ${m(b.span)} m`} ltr />
        <Row k={t("st.ed.p.size")} v={`${b.b0} × ${b.h} mm`} ltr />
        <Row k={t("st.ed.p.bottom")} v={b.bottom.label} ltr />
        <Row k={t("st.ed.p.top")} v={b.top.label} ltr />
        <Row k={t("st.ed.p.stirrups")} v={b.stirrups} ltr />
        <Row k={t("st.ed.p.wu")} v={`${b.wu.toFixed(1)} kN/m`} ltr />
        <Row k={t("st.ed.p.supports")} v={b.supports.map((s) => t(`st.ed.sup.${s.kind}`)).join(" · ")} />
        <Row k={t("st.ed.p.source")} v={t(b.freeUid ? (free.beams?.find((x) => x.uid === b.freeUid)?.src ? "st.ed.src.line" : "st.ed.src.free") : "st.ed.src.wall", { layer: free.beams?.find((x) => x.uid === b.freeUid)?.src?.layer ?? "" })} />
        <Row k={t("st.ed.p.status")} v={state(b.ok)} />
        {/* every end that rests on nothing: where it is, what stands near it, and what can be done — nothing is joined for the engineer */}
        {b.supports.filter((s) => s.kind === "new").map((s, k) => {
          const dSeg = (q: Pt, a: Pt, e: Pt) => { const dx = e.x - a.x, dy = e.y - a.y, l2 = dx * dx + dy * dy; const u = l2 ? Math.max(0, Math.min(1, ((q.x - a.x) * dx + (q.y - a.y) * dy) / l2)) : 0; return Math.hypot(q.x - a.x - u * dx, q.y - a.y - u * dy); };
          const col = layout.columns.map((c) => ({ id: c.id, d: Math.hypot(c.at.x - s.at.x, c.at.y - s.at.y) })).sort((x, y) => x.d - y.d)[0];
          const beam = layout.beams.map((g) => ({ id: g.id, d: dSeg(s.at, g.a, g.b) })).sort((x, y) => x.d - y.d)[0];
          return (
            <div key={k} className="mt-2 rounded-md border border-rose-300 bg-rose-50 p-2 text-xs text-rose-900 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-100">
              <p className="font-semibold">⚠ {t("st.ed.end.title")} <span dir="ltr">({pt(s.at)})</span></p>
              <p className="mt-1">{t("st.ed.end.why")}</p>
              <p className="mt-1" dir="auto">
                {col ? t("st.ed.end.col", { id: col.id, d: m(col.d) }) : ""}{col && beam ? " · " : ""}{beam ? t("st.ed.end.beam", { id: beam.id, d: m(beam.d) }) : ""}
              </p>
              {onColumnAt && (
                <button type="button" className="mt-2 w-full rounded-md border border-rose-400 bg-white px-2 py-1 font-semibold text-rose-800 hover:bg-rose-100 dark:bg-slate-900 dark:text-rose-200" onClick={() => onColumnAt(s.at)}>
                  {t("st.ed.end.addColumn")}
                </button>
              )}
              <p className="mt-1 text-[11px] opacity-80">{t(b.freeUid ? "st.ed.end.hintDrawn" : "st.ed.end.hintWall")}</p>
            </div>
          );
        })}
        {b.freeUid && (() => {
          const f = free.beams?.find((x) => x.uid === b.freeUid);
          if (!f) return null;
          return (
            <>
              <p className="mt-2 rounded-md bg-amber-50 px-2 py-1 text-xs text-amber-900 dark:bg-amber-500/10 dark:text-amber-100">{t("st.ed.freeBeamNote")}</p>
              <FreeForm
                key={f.uid + JSON.stringify([f.a, f.b, f.width, f.depth, f.wall])}
                fields={[["ax", t("st.ed.f.ax"), m(f.a.x, 3)], ["ay", t("st.ed.f.ay"), m(f.a.y, 3)], ["bx", t("st.ed.f.bx"), m(f.b.x, 3)], ["by", t("st.ed.f.by"), m(f.b.y, 3)], ["width", t("st.ed.opt.width"), f.width ? String(f.width) : ""], ["depth", t("st.ed.opt.depth"), f.depth ? String(f.depth) : ""], ["wall", t("st.ed.opt.wall"), f.wall ? String(f.wall) : ""]]}
                onApply={(v) => {
                  const ax = num(v.ax), ay = num(v.ay), bx = num(v.bx), by = num(v.by);
                  if (ax === undefined || ay === undefined || bx === undefined || by === undefined) return false;
                  const a = { x: Math.round(ax * 1000), y: Math.round(ay * 1000) }, e = { x: Math.round(bx * 1000), y: Math.round(by * 1000) };
                  if (Math.hypot(e.x - a.x, e.y - a.y) < 300) return false;
                  const width = num(v.width), depth = num(v.depth), wall = num(v.wall);
                  if ((width !== undefined && width < 100) || (depth !== undefined && depth < 200)) return false;
                  onUpdateFreeBeam(f.uid, { a, b: e, width: width || undefined, depth: depth || undefined, wall: wall || undefined });
                  return true;
                }}
              />
            </>
          );
        })()}
      </div>
    );
  }
  const s = layout.slabs.find((x) => x.id === picked.id), d = design.slabs.find((x) => x.id === picked.id);
  if (!s) return null;
  const w = s.max.x - s.min.x, h = s.max.y - s.min.y;
  return (
    <div>
      <p className="mb-1 font-bold">{t("st.ed.kind.slab")} <span dir="ltr">{s.id}</span></p>
      <Row k={t("st.ed.p.box")} v={`${m(w)} × ${m(h)} m`} ltr />
      <Row k={t("st.ed.p.area")} v={`${(s.area ?? (w * h) / 1e6).toFixed(2)} m²`} ltr />
      <Row k={t("st.ed.p.shape")} v={s.poly ? t("st.ed.shape.poly", { n: s.poly.length }) : t("st.ed.shape.rect")} />
      <Row k={t("st.ed.p.system")} v={t(`st.psys.${s.system ?? "solid"}`)} />
      {d && (
        <>
          <Row k={t("st.ed.p.thickness")} v={`${d.thickness} mm`} ltr />
          <Row k={t("st.ed.p.span")} v={t(d.type === "two-way" ? "st.ed.span.two" : "st.ed.span.one")} />
          <Row k={t("st.ed.p.wu")} v={`${d.wu.toFixed(1)} kN/m²`} ltr />
          <Row k={t("st.ed.p.bottomShort")} v={d.bottomShort.label} ltr />
          <Row k={t("st.ed.p.bottomLong")} v={d.bottomLong.label} ltr />
          <Row k={t("st.ed.p.top")} v={d.top.label} ltr />
          <Row k={t("st.ed.p.status")} v={state(d.ok)} />
        </>
      )}
      <Row k={t("st.ed.p.openings")} v={String(s.wells?.length ?? 0)} ltr />
      {s.edgeFree?.some(Boolean) && (
        <p className="mt-2 rounded-md border border-rose-300 bg-rose-50 p-2 text-xs text-rose-900 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-100">{t("st.ed.freeEdge", { n: s.edgeFree.filter(Boolean).length })}</p>
      )}
      <Row k={t("st.ed.p.key")} v={slabUid(s)} ltr />
    </div>
  );
}
