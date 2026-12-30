"use client";

import { edgePieces } from "../engine/solids";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Card } from "@/components/UI";
import { useI18n } from "@/i18n";
import { cn } from "@/utils/cn";
import { analyzeModel, buildModel, type BuildingModel, type Pattern } from "../engine/buildingModel";
import { localAxes } from "../engine/frame3d";
import { memberDiagram, peak, type ForceKind } from "../engine/memberDiagrams";
import type { DesignInputs, DesignResult, Layout, Pt } from "../engine/types";
import type { RaftDesign } from "../engine/footings";
import { ribChecks, ribFloor } from "../engine/grillage";
import { RibResults } from "./RibResults";
import { flatChecks, flatDeflection, flatGridOf, punchingOf, solveFlat } from "../engine/flatPlate";
import { FlatResults } from "./FlatResults";
import { mapBands, mapLevels, raftMap, sampleAt, slabMap, SOILS, type MapKind } from "../engine/resultMaps";
import { bandColors, MapLegend, MapPanels, MapPoint, MAP_UNIT } from "./ResultMapPanel";
import { ModelExplorer } from "./ModelExplorer";

interface Props {
  layout: Layout;
  design: DesignResult;
  inputs: DesignInputs;
  raft?: RaftDesign | null;
}

type Show = "structure" | "deformed" | "loads" | "slabMap" | "ribs" | "raftMap" | ForceKind;
const SHOWS: Show[] = ["structure", "loads", "deformed", "M", "V", "N", "T", "slabMap", "ribs", "raftMap"];
type LoadKey = "ULS" | "GRAV" | "DEAD" | "LIVE" | "EQX" | "EQY" | "WX" | "WY";
const LOADS: LoadKey[] = ["ULS", "GRAV", "DEAD", "LIVE", "EQX", "EQY", "WX", "WY"];
const LATERAL = new Set<LoadKey>(["EQX", "EQY", "WX", "WY"]);
const isForce = (s: Show): s is ForceKind => s === "M" || s === "V" || s === "N" || s === "T";
const UNIT: Record<ForceKind, string> = { M: "kN·m", V: "kN", N: "kN", T: "kN·m" };
/** the load patterns, with their factors, a choice of the list stands for */
const factorsOf = (l: LoadKey, model: BuildingModel): Partial<Record<Pattern, number>> =>
  l === "ULS" ? model.combos[0].factors : l === "GRAV" ? { DEAD: 1, SDL: 1, LIVE: 1 } : l === "DEAD" ? { DEAD: 1, SDL: 1 } : { [l]: 1 };
const VIEWS = { iso: [-0.75, 0.55], top: [0, Math.PI / 2], front: [0, 0], side: [-Math.PI / 2, 0] } as const;

const PALETTE = {
  light: { column: "#0f3d50", beam: "#196481", strip: "#c97a51", slab: "rgba(25,100,129,0.09)", slabKey: "rgba(25,100,129,.35)", ghost: "rgba(148,163,184,0.45)", support: "#334155", moved: "#dc2626", plus: "#2563eb", minus: "#dc2626" },
  dark: { column: "#7dd3fc", beam: "#38bdf8", strip: "#fdba74", slab: "rgba(125,211,252,0.10)", slabKey: "rgba(125,211,252,.4)", ghost: "rgba(148,163,184,0.35)", support: "#cbd5e1", moved: "#f87171", plus: "#60a5fa", minus: "#f87171" },
};

/** a member drawn wider than this is a flat-slab strip of the equivalent frame */
const STRIP_WIDTH = 1000;

/**
 * The building's analysis model in 3-D, as ETABS shows it: columns, beams,
 * slabs, supports, and the deformed shape under each lateral load. Drag to
 * rotate, wheel to zoom, Shift + drag to pan.
 */
type Pick3 = { kind: "column" | "beam" | "sloped" | "slab" | "opening" | "cut" | "fslab"; id: string };
interface EditorLink {
  /** inside the editor: the view itself, already open, without its card */
  embedded?: boolean;
  /** the element selected in the editor, on each slab it is on (slab number → its label there), and a click on a member selecting its element with its slab */
  hot?: Map<number, string>;
  onPick?: (p: Pick3 | null, slab: number) => void;
}

export function ModelViewer3D({ layout, design, inputs, raft, embedded, hot, onPick }: Props & EditorLink) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  if (embedded) return <Viewer layout={layout} design={design} inputs={inputs} raft={raft} hot={hot} onPick={onPick} />;
  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-semibold">{t("st.m3d.title")}</h3>
          <p className="text-sm text-slate-500">{t("st.m3d.hint")}</p>
        </div>
        <Button size="sm" variant="secondary" onClick={() => setOpen((o) => !o)}>
          {open ? t("st.m3d.close") : t("st.m3d.open")}
        </Button>
      </div>
      {open && <Viewer layout={layout} design={design} inputs={inputs} raft={raft} />}
    </Card>
  );
}

function Viewer({ layout, design, inputs, raft, hot, onPick }: Props & EditorLink) {
  const { t } = useI18n();
  /** the analysis nodes as dots, and every member's name beside it */
  const [nodesOn, setNodesOn] = useState(false);
  const [namesOn, setNamesOn] = useState(false);
  const model = useMemo<BuildingModel | null>(() => {
    try {
      return buildModel(layout, design, inputs);
    } catch {
      return null;
    }
  }, [layout, design, inputs]);
  const results = useMemo(() => {
    if (!model) return null;
    try {
      return analyzeModel(model);
    } catch {
      return null;
    }
  }, [model]);

  const [shown, setShow] = useState<Show>("structure");
  // a raft edited away takes its map with it
  // (and a floor with no ribs has none to show)
  const ribbed = useMemo(() => !!model?.panels.some((p) => p.slab?.kind === "ribbed"), [model]);
  const show: Show = (shown === "raftMap" && !raft?.springs) || (shown === "ribs" && !ribbed) ? "structure" : shown;
  const onRibs = show === "ribs";
  const [ribKind, setRibKind] = useState<"M" | "V">("M");
  const onMap = show === "slabMap" || show === "raftMap";
  /** the result the map shows, the soil the raft is on, the point read (mm on the plan) and the panel chosen */
  const [mapKind, setMapKind] = useState<MapKind>("mx");
  const [soil, setSoil] = useState<number>(1);
  const [spot, setSpot] = useState<Pt | null>(null);
  const [panelOn, setPanelOn] = useState<string | null>(null);
  const [load, setLoad] = useState<LoadKey>("ULS");
  /** one floor alone, the forces' values beside the members, each member's own axes */
  const [alone, setSingle] = useState(false);
  const single = alone || show === "slabMap" || onRibs; // a map is of one floor, and so are the ribs
  const [valuesOn, setValuesOn] = useState(true);
  const [axesOn, setAxesOn] = useState(false);
  /** how large the diagrams are drawn */
  const [grow, setGrow] = useState(1);
  /** the member whose data are shown */
  const [picked, setPicked] = useState<string | null>(null);
  const [upTo, setUpTo] = useState(Infinity);
  const [cam, setCam] = useState<{ yaw: number; pitch: number; zoom: number; px: number; py: number }>({ yaw: VIEWS.iso[0], pitch: VIEWS.iso[1], zoom: 1, px: 0, py: 0 });
  const [hover, setHover] = useState<{ k: number; x: number; y: number } | null>(null);
  /** over a map: the value under the pointer */
  const [under, setUnder] = useState<{ v: number; x: number; y: number } | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 800, h: 520 });
  const projected = useRef<{ a: [number, number]; b: [number, number] }[]>([]);
  // follow the site's light / dark theme
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const el = document.documentElement;
    const read = () => setDark(el.classList.contains("dark"));
    read();
    const mo = new MutationObserver(read);
    mo.observe(el, { attributes: true, attributeFilter: ["class"] });
    return () => mo.disconnect();
  }, []);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: Math.max(380, Math.min(640, el.clientWidth * 0.62)) }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // displacements of the chosen load, scaled so the largest is 6 % of the building
  const deformed = useMemo(() => {
    if (!model || !results || show !== "deformed") return null;
    const disp = results.combine(factorsOf(load, model)).disp;
    let max = 0, maxLat = 0;
    model.nodes.forEach((nd, i) => {
      if (nd.master) return;
      max = Math.max(max, Math.hypot(disp[i][0], disp[i][1], disp[i][2]));
      maxLat = Math.max(maxLat, Math.hypot(disp[i][0], disp[i][1]));
    });
    const xs = model.nodes.map((n) => n.x), ys = model.nodes.map((n) => n.y), zs = model.nodes.map((n) => n.z);
    const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), Math.max(...zs));
    return { disp, scale: max > 0 ? (0.06 * span) / max : 0, max, maxLat };
  }, [model, results, show, load]);

  const forces = useMemo(() => (model && results ? results.combine(factorsOf(load, model)).ends : null), [model, results, load]);

  const storeys = model?.storeys.length ?? 0;
  /** the number of the slab over storey 0 of the model: the ground slab over a basement is slab 0 */
  const slab0 = model?.storeys[0]?.kind === "ground" ? 0 : 1;
  const top = Math.min(upTo, storeys - 1);
  // the slabs carry no earthquake and no wind of their own
  const mapLoad: LoadKey = LATERAL.has(load) ? "ULS" : load;
  const map = useMemo(() => {
    if (!model || !onMap) return null;
    try {
      if (show === "raftMap") return raft ? raftMap(raft, soil) : null;
      const f = model.storeys[top].floor, lay = f === undefined ? layout : design.otherFloors?.[f]?.layout ?? layout;
      return slabMap(model, inputs, top, factorsOf(mapLoad, model), lay.openings ?? [], punchingOf(design, model.storeys[top].kind, f));
    } catch {
      return null;
    }
  }, [model, onMap, show, raft, soil, top, layout, design, inputs, mapLoad]);
  /** a flat floor's strips, deflection and punching, beside its map */
  const flat = useMemo(() => {
    if (!model || show !== "slabMap" || !map?.flat || !map.tris.length) return null;
    try {
      const f = model.storeys[top].floor, lay = f === undefined ? layout : design.otherFloors?.[f]?.layout ?? layout, punching = punchingOf(design, model.storeys[top].kind, f);
      const grid = (by: Parameters<typeof flatGridOf>[3]) => flatGridOf(model, inputs, top, by, punching, lay.openings ?? []);
      const g = grid(factorsOf(mapLoad, model)), floor = solveFlat(g, undefined, 1, true), sag = flatDeflection(grid, inputs, lay.beams.some((b) => b.carriesWall));
      if ("why" in floor) return null;
      return { checks: flatChecks(g, floor, inputs), slabs: map.panels.flatMap((p) => (p.design ? [p.design] : [])), sag: "why" in sag ? null : sag, punching, reactions: floor.reactions };
    } catch {
      return null;
    }
  }, [model, show, map, top, layout, design, inputs, mapLoad]);
  const ribs = useMemo(() => {
    if (!model || !onRibs) return null;
    try {
      const f = model.storeys[top].floor, lay = f === undefined ? layout : design.otherFloors?.[f]?.layout ?? layout;
      const floor = ribFloor(model, inputs, top, factorsOf(mapLoad, model), lay.openings ?? []), slabs = model.panels.flatMap((p) => (p.storey === top && p.slab ? [p.slab] : []));
      return { floor, slabs, checks: "why" in floor ? [] : ribChecks(floor, slabs, inputs) };
    } catch {
      return { floor: { why: "failed" as const }, slabs: [], checks: [] };
    }
  }, [model, onRibs, top, layout, design, inputs, mapLoad]);
  const kind: MapKind = mapKind === "q" && show !== "raftMap" ? "mx" : mapKind;
  const levels = useMemo(() => (map?.tris.length ? mapLevels(map, kind) : []), [map, kind]);
  const bands = useMemo(() => (map && levels.length ? mapBands(map, kind, levels) : []), [map, kind, levels]);
  const mapZ = !model ? 0 : show === "raftMap" ? Math.min(...model.nodes.map((n) => n.z)) : model.storeys[top]?.z ?? 0;
  const reading = useMemo(() => (map && spot ? sampleAt(map, spot) : null), [map, spot]);
  /** the point of the map's plane under the pointer: set when the model is drawn */
  const unproject = useRef<((x: number, y: number) => Pt | null) | null>(null);

  useEffect(() => {
    const c = canvas.current;
    if (!c || !model) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = size.w * dpr;
    c.height = size.h * dpr;
    const g = c.getContext("2d")!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    // numbers and members' names, on an Arabic page too: -95, not 95-
    g.direction = "ltr";
    g.textAlign = "left";
    g.clearRect(0, 0, size.w, size.h);
    const C = PALETTE[dark ? "dark" : "light"];

    const xs = model.nodes.map((n) => n.x), ys = model.nodes.map((n) => n.y), zs = model.nodes.map((n) => n.z);
    const cx = (Math.max(...xs) + Math.min(...xs)) / 2, cy = (Math.max(...ys) + Math.min(...ys)) / 2, cz = Math.max(...zs) / 2;
    const cs = Math.cos(cam.yaw), sn = Math.sin(cam.yaw), cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
    const view = (x: number, y: number, z: number) => {
      const X = x - cx, Y = y - cy, Z = z - cz;
      const x1 = X * cs - Y * sn, y1 = X * sn + Y * cs;
      return { x1, up: Z * cp + y1 * sp, depth: y1 * cp - Z * sp };
    };
    // fit the whole building in the frame for this view (8 % margin), then zoom / pan
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    model.nodes.forEach((n) => {
      if (show === "raftMap" && n.storey !== -1) return;
      if (single && n.storey !== top && n.storey !== top - 1) return; // one floor alone fills the frame
      const q = view(n.x, n.y, n.z);
      u0 = Math.min(u0, q.x1); u1 = Math.max(u1, q.x1); v0 = Math.min(v0, q.up); v1 = Math.max(v1, q.up);
    });
    if (show === "raftMap" && map) for (const n of map.nodes) { const q = view(n.x / 1000, n.y / 1000, mapZ); u0 = Math.min(u0, q.x1); u1 = Math.max(u1, q.x1); v0 = Math.min(v0, q.up); v1 = Math.max(v1, q.up); }
    const s = Math.min((size.w * 0.84) / Math.max(u1 - u0, 1e-3), (size.h * 0.84) / Math.max(v1 - v0, 1e-3)) * cam.zoom;
    const um = (u0 + u1) / 2, vm = (v0 + v1) / 2;
    const proj = (x: number, y: number, z: number): [number, number, number] => {
      const q = view(x, y, z);
      return [size.w / 2 + cam.px + s * (q.x1 - um), size.h / 2 + cam.py - s * (q.up - vm), q.depth];
    };
    unproject.current = (px, py) => {
      if (Math.abs(sp) < 0.05) return null; // the floor seen from its side
      const x1 = (px - size.w / 2 - cam.px) / s + um, y1 = (vm - (py - size.h / 2 - cam.py) / s - (mapZ - cz) * cp) / sp;
      return { x: (x1 * cs + y1 * sn + cx) * 1000, y: (y1 * cs - x1 * sn + cy) * 1000 };
    };
    const at = (i: number): [number, number, number] => {
      const n = model.nodes[i];
      if (!deformed) return proj(n.x, n.y, n.z);
      const d = deformed.disp[i];
      return proj(n.x + d[0] * deformed.scale, n.y + d[1] * deformed.scale, n.z + d[2] * deformed.scale);
    };
    // over a raft's map only the lowest storey stands, over a slab's its beams alone
    const visible = (storey: number) => (show === "raftMap" ? storey === 0 : single ? storey === top : storey <= top);

    if (onMap && bands.length) {
      const colors = bandColors(levels, dark);
      for (const b of bands) {
        g.beginPath();
        b.pts.forEach((p, k) => { const [x, y] = proj(p.x / 1000, p.y / 1000, mapZ); if (k) g.lineTo(x, y); else g.moveTo(x, y); });
        g.closePath();
        g.fillStyle = g.strokeStyle = colors[b.band];
        g.lineWidth = 0.7; // closes the hair between neighbours
        g.fill();
        g.stroke();
      }
    }

    // slabs (structure view): translucent panels, far ones first
    if (!deformed && !onMap) {
      const quads = [
        // each slab by its own outline (a slab a sloped wall cuts, an L-shaped one), else its box
        ...model.panels.map((p) => ({ storey: p.storey, poly: p.panel.poly && p.panel.poly.length >= 3 ? p.panel.poly : [{ x: p.panel.min.x, y: p.panel.min.y }, { x: p.panel.max.x, y: p.panel.min.y }, { x: p.panel.max.x, y: p.panel.max.y }, { x: p.panel.min.x, y: p.panel.max.y }] })),
        // …and the pieces of slab outside the grid, up to a sloped wall
        ...model.storeys.flatMap((st, storey) => edgePieces(layout, design, st.floor).map((q) => ({ storey, poly: q.poly }))),
      ]
        .filter((p) => visible(p.storey))
        .map((p) => {
          const z = model.storeys[p.storey].z;
          const pts = p.poly.map((q) => proj(q.x / 1000, q.y / 1000, z));
          return { pts, depth: pts.reduce((a, q) => a + q[2], 0) / pts.length };
        })
        .sort((a, b) => b.depth - a.depth);
      for (const q of quads) {
        g.beginPath();
        q.pts.forEach(([x, y], k) => (k ? g.lineTo(x, y) : g.moveTo(x, y)));
        g.closePath();
        g.fillStyle = C.slab;
        g.fill();
      }
    }

    // undeformed ghost under the deformed shape
    if (deformed) {
      g.strokeStyle = C.ghost;
      g.lineWidth = 1;
      for (const m of model.members) {
        if (!visible(m.storey)) continue;
        const a = proj(model.nodes[m.i].x, model.nodes[m.i].y, model.nodes[m.i].z), b = proj(model.nodes[m.j].x, model.nodes[m.j].y, model.nodes[m.j].z);
        g.beginPath();
        g.moveTo(a[0], a[1]);
        g.lineTo(b[0], b[1]);
        g.stroke();
      }
    }

    // members, far ones first
    const order = model.members.map((m, k) => ({ k, m, a: at(m.i), b: at(m.j) })).filter((e) => visible(e.m.storey) && !(onMap && e.m.kind === (show === "raftMap" ? "beam" : "column")));
    order.sort((p, q) => q.a[2] + q.b[2] - (p.a[2] + p.b[2]));
    projected.current = model.members.map(() => ({ a: [NaN, NaN], b: [NaN, NaN] }));
    for (const { k, m, a, b } of order) {
      projected.current[k] = { a: [a[0], a[1]], b: [b[0], b[1]] };
      const strip = m.kind === "beam" && m.b >= STRIP_WIDTH;
      // the element selected in the editor, on the floors it is selected on
      const chosen = hot?.get(m.storey + slab0) === m.ref;
      g.strokeStyle = hover?.k === k || chosen || m.id === picked ? "#f59e0b" : deformed ? C.moved : onMap ? C.support : m.kind === "column" ? C.column : strip ? C.strip : C.beam;
      g.lineWidth = hover?.k === k ? 4 : chosen ? 5 : onMap ? 1.5 : m.kind === "column" ? 3 : strip ? 3.5 : 2;
      g.setLineDash(strip && !deformed ? [6, 4] : []);
      g.beginPath();
      g.moveTo(a[0], a[1]);
      g.lineTo(b[0], b[1]);
      g.stroke();
    }
    g.setLineDash([]);

    const label = (text: string, x: number, y: number, color: string) => {
      g.font = "10px sans-serif";
      g.fillStyle = color;
      g.fillText(text, x + 3, y - 3);
    };
    const spanAll = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), Math.max(...zs));

    if (onMap && map) {
      // the panel chosen, the panels' names, and the point read
      const quad = (p: { min: Pt; max: Pt; poly?: Pt[] }) => (p.poly?.length ? p.poly : [p.min, { x: p.max.x, y: p.min.y }, p.max, { x: p.min.x, y: p.max.y }]).map((q) => proj(q.x / 1000, q.y / 1000, mapZ));
      for (const { panel } of show === "slabMap" ? model.panels.filter((p) => p.storey === top) : []) {
        if (panel.id === panelOn) {
          g.beginPath();
          quad(panel).forEach(([x, y], k) => (k ? g.lineTo(x, y) : g.moveTo(x, y)));
          g.closePath();
          g.strokeStyle = "#f59e0b";
          g.lineWidth = 3;
          g.stroke();
        }
      }
      if (spot && reading) {
        const [x, y] = proj(spot.x / 1000, spot.y / 1000, mapZ);
        g.beginPath();
        g.arc(x, y, 5, 0, Math.PI * 2);
        g.fillStyle = "#f59e0b";
        g.fill();
        g.strokeStyle = dark ? "#0f172a" : "#ffffff";
        g.lineWidth = 2;
        g.stroke();
      }
    }

    // the ribs' forces, standing on each rib: the moments on the tension side, as the beams' are
    if (ribs && "lines" in ribs.floor) {
      const lines = ribs.floor.lines.filter((l) => !l.solid), z0 = model.storeys[top].z;
      const of = (l: (typeof lines)[number]) => (ribKind === "M" ? l.m : l.v.flatMap((v, k) => [{ x: l.m[k].x, v }, { x: l.m[k + 1].x, v }]));
      const big = Math.max(1e-6, ...lines.filter((l) => !l.point).flatMap((l) => of(l).map((p) => Math.abs(p.v)))), sc = (0.05 * spanAll * grow) / big;
      const p3 = (l: (typeof lines)[number], x: number, v: number) => { const h = z0 + Math.max(-big, Math.min(big, v)) * sc * (ribKind === "M" ? -1 : 1); return l.dir === "X" ? proj(x / 1000, l.at / 1000, h) : proj(l.at / 1000, x / 1000, h); };
      const worst = new Map<string, { v: number; x: number; y: number }>();
      for (const l of lines) {
        const pts = of(l);
        for (let k = 0; k + 1 < pts.length; k++) {
          const a = pts[k], b = pts[k + 1];
          if (a.x === b.x) continue;
          const quad = [p3(l, a.x, 0), p3(l, a.x, a.v), p3(l, b.x, b.v), p3(l, b.x, 0)], color = a.v + b.v >= 0 ? C.plus : C.minus;
          g.beginPath();
          quad.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
          g.closePath();
          g.globalAlpha = 0.18; g.fillStyle = color; g.fill();
          g.globalAlpha = 1; g.strokeStyle = color; g.lineWidth = 1;
          g.beginPath(); g.moveTo(quad[1][0], quad[1][1]); g.lineTo(quad[2][0], quad[2][1]); g.stroke();
        }
        if (l.point) continue;
        for (const p of pts) { const key = l.panel + l.dir + (p.v >= 0), was = worst.get(key); if (Math.abs(p.v) > Math.abs(was?.v ?? 0)) { const [x, y] = p3(l, p.x, p.v); worst.set(key, { v: p.v, x, y }); } }
      }
      // one number for each panel, way and sign
      if (valuesOn) for (const w of worst.values()) if (Math.abs(w.v) > 0.35 * big) label(w.v.toFixed(1), w.x, w.y, w.v >= 0 ? C.plus : C.minus);
    }

    // the forces along the members, drawn on the tension side for the moments
    if (forces && isForce(show)) {
      const all = order.map(({ k, m }) => {
        const { R } = localAxes(model.nodes[m.i], model.nodes[m.j], m.roll);
        const lines = memberDiagram(forces[k], show, m.kind === "column");
        return { m, R, lines, max: peak(lines) };
      });
      const big = Math.max(1e-6, ...all.map((q) => Math.abs(q.max)));
      const sc = (0.07 * spanAll * grow) / big, sign = show === "M" ? -1 : 1;
      for (const q of all) {
        if (Math.abs(q.max) < 0.01 * big) continue;
        const n = model.nodes[q.m.i];
        for (const l of q.lines) {
          const ax = q.R[l.axis];
          const p3 = (x: number, v: number) => proj(n.x + q.R[0][0] * x + ax[0] * v * sc * sign, n.y + q.R[0][1] * x + ax[1] * v * sc * sign, n.z + q.R[0][2] * x + ax[2] * v * sc * sign);
          for (let k = 0; k + 1 < l.pts.length; k++) {
            const a = l.pts[k], b = l.pts[k + 1];
            const quad = [p3(a.x, 0), p3(a.x, a.v), p3(b.x, b.v), p3(b.x, 0)];
            const color = a.v + b.v >= 0 ? C.plus : C.minus;
            g.beginPath();
            quad.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
            g.closePath();
            g.globalAlpha = 0.25;
            g.fillStyle = color;
            g.fill();
            g.globalAlpha = 1;
            g.strokeStyle = color;
            g.lineWidth = 1;
            g.beginPath();
            g.moveTo(quad[1][0], quad[1][1]);
            g.lineTo(quad[2][0], quad[2][1]);
            g.stroke();
          }
          if (!valuesOn) continue;
          const most = l.pts.reduce((a, p) => (Math.abs(p.v) > Math.abs(a.v) ? p : a));
          if (Math.abs(most.v) < 0.05 * big) continue;
          const [x, y] = p3(most.x, most.v);
          label(most.v.toFixed(Math.abs(most.v) < 10 ? 1 : 0), x, y, most.v >= 0 ? C.plus : C.minus);
        }
      }
    }

    // the loads as the analysis has them: on the members, and the earthquake's and the wind's on the floors
    if (show === "loads") {
      const f = Object.entries(factorsOf(load, model)) as [Pattern, number][];
      const list = f.flatMap(([p, k]) => [...model.loads[p].strips].flatMap(([m, st]) => st.map((q) => ({ m, ...q, wa: q.wa * k, wb: q.wb * k })))).filter((q) => visible(model.members[q.m].storey) && model.members[q.m].kind === "beam");
      // the patterns one on the other: the load at a point of a member is their sum
      const by = new Map<number, typeof list>();
      for (const q of list) by.set(q.m, [...(by.get(q.m) ?? []), q]);
      const sumAt = (ss: typeof list, x: number) => ss.reduce((t, q) => (x >= q.a - 1e-9 && x <= q.b + 1e-9 && q.b > q.a ? t + q.wa + ((q.wb - q.wa) * (x - q.a)) / (q.b - q.a) : t), 0);
      const lines = [...by].map(([m, ss]) => {
        const at1 = [...new Set(ss.flatMap((q) => [q.a + 1e-6, q.b - 1e-6]))].sort((a, b) => a - b);
        return { m, pts: at1.map((x) => ({ x, w: sumAt(ss, x) })) };
      });
      const big = Math.max(1e-6, ...lines.flatMap((l) => l.pts.map((p) => p.w)));
      for (const l of lines) {
        const m = model.members[l.m], n = model.nodes[m.i], { R } = localAxes(n, model.nodes[m.j], m.roll);
        const q = (x: number, w: number) => proj(n.x + R[0][0] * x, n.y + R[0][1] * x, n.z + R[0][2] * x + (0.05 * spanAll * grow * w) / big);
        const up = l.pts.map((p) => q(p.x, p.w)), a = q(l.pts[0].x, 0), b = q(l.pts[l.pts.length - 1].x, 0);
        g.beginPath();
        g.moveTo(a[0], a[1]);
        for (const [x, y] of up) g.lineTo(x, y);
        g.lineTo(b[0], b[1]);
        g.closePath();
        g.globalAlpha = 0.25;
        g.fillStyle = C.plus;
        g.fill();
        g.globalAlpha = 1;
        g.strokeStyle = C.plus;
        g.lineWidth = 1;
        g.stroke();
        if (valuesOn) {
          const i = l.pts.reduce((a1, p, k) => (p.w > l.pts[a1].w ? k : a1), 0);
          label(l.pts[i].w.toFixed(1), up[i][0], up[i][1], C.plus);
        }
      }
      const push = f.flatMap(([p, k]) => [...model.loads[p].nodal].map(([n, v]) => ({ n, v: v.map((q) => q * k) }))).filter((q) => Math.hypot(q.v[0], q.v[1]) > 0.05 && visible(model.nodes[q.n].storey));
      const most = Math.max(1e-6, ...push.map((q) => Math.hypot(q.v[0], q.v[1])));
      for (const { n, v } of push) {
        const nd = model.nodes[n], F = Math.hypot(v[0], v[1]), len = 0.16 * spanAll * (0.35 + (0.65 * F) / most), ux = v[0] / F, uy = v[1] / F;
        const a = proj(nd.x - ux * len, nd.y - uy * len, nd.z), b = proj(nd.x, nd.y, nd.z), w = Math.atan2(b[1] - a[1], b[0] - a[0]);
        g.strokeStyle = C.minus;
        g.fillStyle = C.minus;
        g.lineWidth = 2;
        g.beginPath();
        g.moveTo(a[0], a[1]);
        g.lineTo(b[0], b[1]);
        g.stroke();
        g.beginPath();
        g.moveTo(b[0], b[1]);
        g.lineTo(b[0] - 9 * Math.cos(w - 0.4), b[1] - 9 * Math.sin(w - 0.4));
        g.lineTo(b[0] - 9 * Math.cos(w + 0.4), b[1] - 9 * Math.sin(w + 0.4));
        g.closePath();
        g.fill();
        if (valuesOn) label(F.toFixed(0) + " kN", a[0], a[1], C.minus);
      }
    }

    // each member's own axes at its middle: red along it, green its local y (a beam's: upwards), blue its local z
    if (axesOn && !deformed)
      for (const { m } of order) {
        const a = model.nodes[m.i], b = model.nodes[m.j], { R } = localAxes(a, b, m.roll), d = 0.02 * spanAll;
        const mid = [(a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2], from = proj(mid[0], mid[1], mid[2]);
        R.forEach((r, k) => {
          const to = proj(mid[0] + r[0] * d, mid[1] + r[1] * d, mid[2] + r[2] * d);
          g.strokeStyle = ["#dc2626", "#16a34a", "#2563eb"][k];
          g.lineWidth = 1.5;
          g.beginPath();
          g.moveTo(from[0], from[1]);
          g.lineTo(to[0], to[1]);
          g.stroke();
        });
      }

    // a point of the plan where no member stands (under a column on a transfer beam) has no node to show, and no support
    const inUse = new Set(model.members.flatMap((m) => [m.i, m.j]));
    // the nodes of the analysis, and the members' names
    if (nodesOn) {
      g.fillStyle = C.support;
      model.nodes.forEach((n, i) => {
        if (!inUse.has(i) || (single ? n.storey !== top && n.storey !== top - 1 : n.storey > top)) return;
        const [x, y] = at(i);
        g.beginPath();
        g.arc(x, y, 2.4, 0, Math.PI * 2);
        g.fill();
      });
    }
    if (namesOn) {
      g.font = "10px sans-serif";
      g.fillStyle = dark ? "#e2e8f0" : "#0f172a";
      for (const { m, a, b } of order) g.fillText(m.ref, (a[0] + b[0]) / 2 + 3, (a[1] + b[1]) / 2 - 3);
    }

    // fixed supports
    g.fillStyle = C.support;
    model.nodes.forEach((n, i) => {
      if (n.storey !== -1 || !inUse.has(i) || (single && top > 0)) return;
      const [x, y] = proj(n.x, n.y, n.z);
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x - 5, y + 8);
      g.lineTo(x + 5, y + 8);
      g.closePath();
      g.fill();
    });

    // axes triad
    const o = [36, size.h - 30];
    const ax = (dx: number, dy: number, dz: number, label: string, color: string) => {
      const x1 = dx * cs - dy * sn, y1 = dx * sn + dy * cs;
      const up = dz * cp + y1 * sp;
      const ex = o[0] + 22 * x1, ey = o[1] - 22 * up;
      g.strokeStyle = color;
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(o[0], o[1]);
      g.lineTo(ex, ey);
      g.stroke();
      g.fillStyle = color;
      g.font = "11px sans-serif";
      g.fillText(label, ex + 2, ey - 2);
    };
    ax(1, 0, 0, "X", "#dc2626");
    ax(0, 1, 0, "Y", "#16a34a");
    ax(0, 0, 1, "Z", "#2563eb");
  }, [model, layout, design, size, cam, deformed, top, hover, dark, hot, slab0, nodesOn, namesOn, show, load, forces, single, valuesOn, axesOn, picked, grow, onMap, map, bands, levels, mapZ, spot, reading, panelOn, ribs, ribKind]);

  // mouse: drag rotates, Shift + drag pans, wheel zooms; hover finds the nearest member
  const drag = useRef<{ x: number; y: number; pan: boolean } | null>(null);
  /** where the button went down: a release in the same place is a click, not a turn of the model */
  const pressed = useRef<{ x: number; y: number } | null>(null);
  const onDown = (e: React.PointerEvent) => {
    pressed.current = { x: e.clientX, y: e.clientY };
    drag.current = { x: e.clientX, y: e.clientY, pan: e.shiftKey || e.button === 1 };
    (e.target as Element).setPointerCapture(e.pointerId);
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (d) {
      const dx = e.clientX - d.x, dy = e.clientY - d.y;
      d.x = e.clientX;
      d.y = e.clientY;
      setCam((c) =>
        d.pan
          ? { ...c, px: c.px + dx, py: c.py + dy }
          : { ...c, yaw: c.yaw + dx * 0.01, pitch: Math.max(-Math.PI / 2, Math.min(Math.PI / 2, c.pitch + dy * 0.01)) },
      );
      return;
    }
    const r = canvas.current!.getBoundingClientRect();
    const px = e.clientX - r.left, py = e.clientY - r.top;
    if (onMap) {
      const p = unproject.current?.(px, py), v = map && p ? sampleAt(map, p)?.values[kind] : undefined;
      setUnder(v === undefined ? null : { v, x: px, y: py });
      setHover(null);
      return;
    }
    let best = -1, bd = 7;
    projected.current.forEach(({ a, b }, k) => {
      if (Number.isNaN(a[0])) return;
      const vx = b[0] - a[0], vy = b[1] - a[1];
      const L2 = vx * vx + vy * vy || 1;
      const u = Math.max(0, Math.min(1, ((px - a[0]) * vx + (py - a[1]) * vy) / L2));
      const dd = Math.hypot(a[0] + u * vx - px, a[1] + u * vy - py);
      if (dd < bd) {
        bd = dd;
        best = k;
      }
    });
    setHover(best >= 0 ? { k: best, x: px, y: py } : null);
  };
  const onUp = (e: React.PointerEvent) => {
    drag.current = null;
    const p0 = pressed.current;
    pressed.current = null;
    if (!model || !p0 || Math.hypot(e.clientX - p0.x, e.clientY - p0.y) > 4) return;
    if (onMap) {
      const r = canvas.current!.getBoundingClientRect(), p = unproject.current?.(e.clientX - r.left, e.clientY - r.top) ?? null;
      const got = map && p ? sampleAt(map, p) : null;
      setSpot(got ? p : null);
      setPanelOn(got ? map!.panels[got.panel]?.id ?? null : null);
      return;
    }
    setPicked(hover ? model.members[hover.k].id : null);
    if (!onPick) return;
    // a click: the member under the pointer, as the element of the plan it is a piece of
    const m = hover ? model.members[hover.k] : null;
    onPick(m ? { kind: m.kind === "column" ? "column" : m.sloped ? "sloped" : "beam", id: m.ref } : null, (m?.storey ?? 0) + slab0);
  };
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      setCam((cm) => ({ ...cm, zoom: Math.max(0.3, Math.min(8, cm.zoom * (e.deltaY < 0 ? 1.12 : 1 / 1.12))) }));
    };
    c.addEventListener("wheel", wheel, { passive: false });
    return () => c.removeEventListener("wheel", wheel);
  }, [model]);

  if (!model) return <p className="mt-3 text-sm text-amber-600">{t("st.m3d.none")}</p>;
  const hm = hover ? model.members[hover.k] : null;
  const P = PALETTE[dark ? "dark" : "light"];
  const cols = new Set(model.members.filter((m) => m.kind === "column").map((m) => m.ref)).size;
  const setView = (v: keyof typeof VIEWS) => setCam({ yaw: VIEWS[v][0], pitch: VIEWS[v][1], zoom: 1, px: 0, py: 0 });
  const btn = (on: boolean) => cn("rounded-md border px-2.5 py-1", on ? "border-brand-teal bg-brand-teal text-white dark:border-electric-400 dark:bg-electric-400 dark:text-slate-950" : "border-slate-300 hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800");
  const pk = picked === null ? -1 : model.members.findIndex((m) => m.id === picked);
  // a model without the core walls gives the frames all of the earthquake and the wind: said
  const wallsOut = show !== "structure" && !onMap && LATERAL.has(load) && !!design.lateral?.walls.length && !model.walled;
  const H = model.storeys[model.storeys.length - 1]?.z ?? 0;

  return (
    <div className="mt-4 space-y-3 select-none">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {(Object.keys(VIEWS) as (keyof typeof VIEWS)[]).map((v) => (
          <button key={v} onClick={() => setView(v)} className="rounded-md border border-slate-300 px-2.5 py-1 hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800">
            {t(`st.m3d.view.${v}`)}
          </button>
        ))}
        {([["+", 1.25], ["−", 0.8]] as const).map(([label, f]) => (
          <button
            key={label}
            aria-label={t(f > 1 ? "st.m3d.zoomIn" : "st.m3d.zoomOut")}
            onClick={() => setCam((c) => ({ ...c, zoom: Math.max(0.3, Math.min(8, c.zoom * f)) }))}
            className="w-8 rounded-md border border-slate-300 py-1 hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
          >
            {label}
          </button>
        ))}
        <span className="mx-1 h-5 w-px bg-slate-300 dark:bg-slate-700" />
        {SHOWS.filter((v) => (v !== "raftMap" || !!raft?.springs) && (v !== "ribs" || ribbed)).map((v) => (
          <button
            key={v}
            onClick={() => {
              setShow(v);
              // a map is read from above
              if ((v === "slabMap" || v === "raftMap") && !onMap) setView("top");
              if (onMap && v !== "slabMap" && v !== "raftMap") setView("iso");
              setSpot(null);
              setPanelOn(null);
            }}
            disabled={v !== "structure" && v !== "slabMap" && v !== "ribs" && v !== "raftMap" && !results}
            aria-pressed={show === v}
            className={btn(show === v)}
          >
            {t(`st.m3d.show.${v}`)}
          </button>
        ))}
        {onMap && (
          <select aria-label={t("st.map.kind")} value={kind} onChange={(e) => setMapKind(e.target.value as MapKind)} className="rounded-md border border-slate-300 bg-transparent px-2 py-1 dark:border-slate-700">
            {(["mx", "my", "mxy", "w", ...(show === "raftMap" ? ["q"] : [])] as MapKind[]).map((k) => (
              <option key={k} value={k}>{t(`st.map.${k}`)}</option>
            ))}
          </select>
        )}
        {onRibs && (
          <select aria-label={t("st.map.kind")} value={ribKind} onChange={(e) => setRibKind(e.target.value as "M" | "V")} className="rounded-md border border-slate-300 bg-transparent px-2 py-1 dark:border-slate-700">
            {(["M", "V"] as const).map((k) => <option key={k} value={k}>{t(`st.ribs.${k}`)}</option>)}
          </select>
        )}
        {show === "raftMap" && (
          <select aria-label={t("st.map.soil")} value={soil} onChange={(e) => setSoil(Number(e.target.value))} className="rounded-md border border-slate-300 bg-transparent px-2 py-1 dark:border-slate-700">
            {SOILS.map((k) => (
              <option key={k} value={k}>{t(`st.map.soil.${k === 0.5 ? "soft" : k === 1 ? "mid" : "stiff"}`)}</option>
            ))}
          </select>
        )}
        {show !== "structure" && show !== "raftMap" && (
          <select aria-label={t("st.m3d.loadCase")} value={onMap || onRibs ? mapLoad : load} onChange={(e) => setLoad(e.target.value as LoadKey)} className="rounded-md border border-slate-300 bg-transparent px-2 py-1 dark:border-slate-700">
            {LOADS.filter((l) => !(onMap || onRibs) || !LATERAL.has(l)).map((l) => (
              <option key={l} value={l}>
                {t(`st.m3d.load.${l}`)}
              </option>
            ))}
          </select>
        )}
        <button onClick={() => setNodesOn((v) => !v)} aria-pressed={nodesOn} className={cn("rounded-md border px-2.5 py-1", nodesOn ? "border-brand-teal bg-brand-teal text-white dark:border-electric-400 dark:bg-electric-400 dark:text-slate-950" : "border-slate-300 hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800")}>
          {t("st.m3d.nodes")}
        </button>
        <button onClick={() => setNamesOn((v) => !v)} aria-pressed={namesOn} className={cn("rounded-md border px-2.5 py-1", namesOn ? "border-brand-teal bg-brand-teal text-white dark:border-electric-400 dark:bg-electric-400 dark:text-slate-950" : "border-slate-300 hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800")}>
          {t("st.m3d.names")}
        </button>
        <button onClick={() => setAxesOn((v) => !v)} aria-pressed={axesOn} className={btn(axesOn)}>
          {t("st.m3d.axes")}
        </button>
        {(isForce(show) || onRibs || show === "loads") && (
          <button onClick={() => setValuesOn((v) => !v)} aria-pressed={valuesOn} className={btn(valuesOn)}>
            {t("st.m3d.values")}
          </button>
        )}
        {(isForce(show) || onRibs || show === "loads") && (
          <label className="flex items-center gap-2">
            {t("st.m3d.grow")}
            <input type="range" min={0.5} max={6} step={0.5} value={grow} onChange={(e) => setGrow(Number(e.target.value))} className="w-24" />
          </label>
        )}
        <button onClick={() => setSingle((v) => !v)} disabled={onMap || onRibs} aria-pressed={single} className={cn(btn(single), "disabled:opacity-60")}>
          {t("st.m3d.single")}
        </button>
        <label className="flex items-center gap-2">
          {t(single ? "st.m3d.floor" : "st.m3d.upTo")}
          <input type="range" min={0} max={storeys - 1} value={top} onChange={(e) => setUpTo(Number(e.target.value))} />
          <span className="w-14 text-xs text-slate-500">{model.storeys[top]?.name}</span>
        </label>
      </div>

      <div className="grid gap-3 lg:grid-cols-[13rem_minmax(0,1fr)]">
      <ModelExplorer
        model={model}
        top={top}
        onFloor={(k) => { setUpTo(k); setSpot(null); setPanelOn(null); }}
        chosen={onMap ? (panelOn ? { kind: "slab", id: panelOn } : null) : pk >= 0 ? { kind: model.members[pk].kind === "column" || model.members[pk].kind === "wall" ? "column" : "beam", id: model.members[pk].id } : null}
        onMember={(id) => { if (onMap) { setShow("structure"); setView("iso"); } setPicked(id); }}
        onSlab={(id) => { if (show !== "slabMap") { setShow("slabMap"); setView("top"); } setSpot(null); setPanelOn(id); }}
      />
      <div ref={box} className="relative min-w-0 self-start overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-950">
        <canvas
          ref={canvas}
          style={{ width: size.w, height: size.h, touchAction: "none", cursor: drag.current ? "grabbing" : "grab" }}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerLeave={() => { setHover(null); setUnder(null); }}
        />
        {under && (
          <div className="pointer-events-none absolute rounded-md bg-slate-900/90 px-2 py-1 text-xs text-white" style={{ left: under.x + 12, top: under.y + 12 }} dir="ltr">
            {under.v.toFixed(kind === "w" ? 2 : 1)} {MAP_UNIT[kind]}
          </div>
        )}
        {hm && hover && (
          <div className="pointer-events-none absolute rounded-md bg-slate-900/90 px-2 py-1 text-xs text-white" style={{ left: hover.x + 12, top: hover.y + 12 }} dir="ltr">
            {hm.id} · {hm.kind === "column" ? `${hm.b}×${hm.h}` : `${hm.b}×${hm.h}`} mm
          </div>
        )}
      </div>

      </div>
      {onMap && (map?.tris.length ? (
        <>
          <MapLegend kind={kind} levels={levels} map={map} dark={dark} raft={show === "raftMap"} />
          {spot && reading && <MapPoint at={spot} reading={reading} panel={map.panels[reading.panel] ?? null} onClose={() => { setSpot(null); setPanelOn(null); }} />}
        </>
      ) : <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100">{t(map?.flat ? `st.flat.why.${map.skipped[0]?.why === "failed" ? "failed" : "outline"}` : "st.map.none")}</p>)}
      {flat && <FlatResults floor={flat} ultimate={mapLoad === "ULS"} />}
      {ribs && <RibResults floor={ribs.floor} checks={ribs.checks} slabs={ribs.slabs} ultimate={mapLoad === "ULS"} punching={model ? punchingOf(design, model.storeys[top].kind, model.storeys[top].floor) : []} />}
      {onMap && map && <MapPanels map={map} chosen={panelOn} onPick={(id) => { setSpot(null); setPanelOn(id); }} raft={show === "raftMap"} />}
      {pk >= 0 && !onMap && <MemberData model={model} design={design} k={pk} ends={forces?.[pk] ?? null} loadName={t(`st.m3d.load.${load}`)} onClose={() => setPicked(null)} />}
      {wallsOut && <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100">{t("st.m3d.wallsOut")}</p>}
      {isForce(show) && <p className="text-xs text-slate-500">{t(`st.m3d.sign.${show}`)} ({UNIT[show]})</p>}

      <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500">
        <span>
          {t("st.m3d.stats", { n: model.nodes.length, m: model.members.length, c: cols, f: model.storeys.length, h: H.toFixed(1) })}
          {deformed && " · " + t("st.m3d.maxDisp", { d: (deformed.max * 1000).toFixed(1), l: (deformed.maxLat * 1000).toFixed(1) })}
        </span>
        <span className="flex flex-wrap gap-3">
          <Swatch color={P.column} label={t("st.m3d.legend.columns")} />
          <Swatch color={P.beam} label={t("st.m3d.legend.beams")} />
          {model.notes.includes("flat-strips") && <Swatch color={P.strip} label={t("st.m3d.legend.strips")} dashed />}
          {deformed ? <Swatch color={P.moved} label={t("st.m3d.legend.deformed")} /> : <Swatch color={P.slabKey} label={t("st.m3d.legend.slabs")} />}
        </span>
      </div>
      <p className="text-xs text-slate-500">{t("st.m3d.mouse")}</p>
    </div>
  );
}

function Swatch({ color, label, dashed }: { color: string; label: string; dashed?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="inline-block h-0.5 w-5" style={{ background: dashed ? `repeating-linear-gradient(90deg, ${color} 0 5px, transparent 5px 8px)` : color, height: 3 }} />
      {label}
    </span>
  );
}

/** what the analysis and the design know of one member: its place, section, connections, forces and check */
function MemberData({ model, design, k, ends, loadName, onClose }: { model: BuildingModel; design: DesignResult; k: number; ends: Parameters<typeof memberDiagram>[0] | null; loadName: string; onClose: () => void }) {
  const { t } = useI18n();
  const m = model.members[k], a = model.nodes[m.i], b = model.nodes[m.j], st = model.storeys[m.storey];
  const L = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z), column = m.kind === "column";
  const at = (n: typeof a) => `(${n.x.toFixed(2)}, ${n.y.toFixed(2)}, ${n.z.toFixed(2)})`;
  const joined = (i: number) => {
    const others = [...new Set(model.members.filter((q, x) => x !== k && (q.i === i || q.j === i)).map((q) => q.ref))];
    return [model.nodes[i].storey === -1 ? t("st.m3d.d.fixed") : "", others.join("، ")].filter(Boolean).join(" · ") || t("st.m3d.d.free");
  };
  // the element's own design: on the floor this member is in
  const other = st.floor !== undefined ? design.otherFloors?.[st.floor] : undefined;
  const beams = st.kind === "roof" ? design.roof?.beams ?? design.beams : other?.beams ?? design.beams;
  const own: { ok: boolean } | undefined = column
    ? design.columns.find((c) => c.id === m.ref)
    : design.transfers?.find((q) => q.id === m.ref) ?? (other?.slopedBeams ?? design.slopedBeams)?.find((q) => q.id === m.ref) ?? beams.find((q) => q.id === m.ref);
  // a transfer beam has a first size only: its deflection, its ends and its earthquake behaviour are the engineer's
  const first = !column && !!design.transfers?.some((q) => q.id === m.ref);
  const val = (v: number) => (Math.abs(v) < 0.05 ? "0" : v.toFixed(1));
  const F = (kind: ForceKind) => (ends ? `${val(peak(memberDiagram(ends, kind, column)))} ${UNIT[kind]}` : "—");
  const rows: [string, string][] = [
    [t("st.m3d.d.floor"), st.name],
    [t("st.m3d.d.section"), `${m.b} × ${m.h} mm${m.angle ? ` · ${m.angle}°` : ""}`],
    [t("st.m3d.d.material"), `${model.material.name} · E ${Math.round(model.material.E / 1000)} MPa · I × ${m.iMod}`],
    [t("st.m3d.d.length"), `${L.toFixed(2)} m`],
    [t("st.m3d.d.from"), `${a.id} ${at(a)}`],
    [t("st.m3d.d.to"), `${b.id} ${at(b)}`],
    ["N", F("N")],
    ["V", F("V")],
    ["M", F("M")],
    ["T", F("T")],
  ];
  return (
    <div className="rounded-lg border border-slate-200 p-3 text-xs dark:border-slate-800">
      <div className="flex items-center justify-between gap-3">
        <b className="text-sm">
          {t(column ? "st.m3d.d.column" : "st.m3d.d.beam")} <span dir="ltr">{m.id}</span>{" "}
          <span className={!own ? "text-slate-500" : !own.ok ? "text-rose-700 dark:text-rose-300" : first ? "text-amber-700 dark:text-amber-300" : "text-emerald-700 dark:text-emerald-300"}>{t(!own ? "st.m3d.d.none" : !own.ok ? "st.m3d.d.fail" : first ? "st.m3d.d.first" : "st.m3d.d.ok")}</span>
        </b>
        <button onClick={onClose} aria-label={t("st.m3d.close")} className="rounded px-2 py-0.5 hover:bg-slate-100 dark:hover:bg-slate-800">✕</button>
      </div>
      <p className="mt-1 text-slate-500">{t("st.m3d.d.under", { load: loadName })}</p>
      <dl className="mt-2 grid grid-cols-2 gap-x-6 gap-y-1 sm:grid-cols-3 lg:grid-cols-5">
        {rows.map(([n, v]) => (
          <div key={n}>
            <dt className="text-slate-500">{n}</dt>
            <dd className="font-medium"><bdi dir="ltr">{v}</bdi></dd>
          </div>
        ))}
      </dl>
      <p className="mt-2">{t("st.m3d.d.joinI")}: {joined(m.i)}</p>
      <p>{t("st.m3d.d.joinJ")}: {joined(m.j)}</p>
    </div>
  );
}
