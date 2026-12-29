"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Card } from "@/components/UI";
import { useI18n } from "@/i18n";
import { cn } from "@/utils/cn";
import { buildModel, type BuildingModel } from "../engine/buildingModel";
import { edgePieces, concreteSolids, floorDetail, type Solid, type SolidKind } from "../engine/solids";
import { storeyName } from "../engine/floorSet";
import type { FootingDesign, RaftDesign } from "../engine/footings";
import type { TieBeamDesign } from "../engine/tieBeams";
import type { DesignInputs, DesignResult, Layout } from "../engine/types";
import type { Picked } from "./PlanCanvas";

/** the element a solid is a piece of: its label on the plan (C3, B12, SB2, S4) */
const refOf = (s: Solid) => s.label.split(" ")[0];
/** a solid as an element of the plan (a footing is not one) */
const pickedOf = (s: Solid): Picked | null =>
  s.kind === "column" ? { kind: "column", id: refOf(s) } : s.kind === "beam" ? { kind: /^SB\d/.test(refOf(s)) ? "sloped" : "beam", id: refOf(s) } : s.kind === "slab" ? { kind: "slab", id: refOf(s) } : null;

interface Props {
  layout: Layout;
  design: DesignResult;
  inputs: DesignInputs;
  footings?: FootingDesign[];
  raft?: RaftDesign | null;
  /** the tie beams between the footings */
  ties?: TieBeamDesign[];
  /** inside the editor: the view itself, already open, without its card */
  embedded?: boolean;
  /** the element selected in the editor, on each slab it is on (slab number → its label there), and a click selecting one with its slab */
  hot?: Map<number, string>;
  onPick?: (p: Picked | null, slab: number) => void;
}

/** concrete greys, a little different per element so the eye tells them apart */
const COLOR: Record<SolidKind, number> = { column: 0x9a968e, beam: 0xaaa69d, slab: 0xc4c0b6, rib: 0xb7b3a8, footing: 0x8a867f, stair: 0xb8a98c, balcony: 0xd0cbbd, core: 0x8f8b84, site: 0x7f8a8c };
const KINDS: SolidKind[] = ["slab", "rib", "beam", "column", "footing", "stair", "balcony", "core", "site"];
/** the face a section cuts through the concrete */
const CUT_COLOR = 0xb4533c;

type View = "iso" | "top" | "bottom" | "front" | "back" | "right" | "left";
const VIEWS: View[] = ["iso", "top", "bottom", "front", "back", "right", "left"];
type CutAxis = "none" | "X" | "Y" | "Z";
/** how the building is shown: all of it is applied to the scene without building it again */
interface Shown {
  /** the storey shown up to (or alone) */
  top: number;
  only: boolean;
  ghost: boolean;
  hide: SolidKind[];
  ground: boolean;
  /** the foundations alone, with the columns standing on them */
  found: boolean;
  ortho: boolean;
  cut: { axis: CutAxis; at: number; flip: boolean };
  measure: boolean;
}
/** a distance measured between two points clicked, metres */
interface Measured { d: number; h: number; v: number }

/** the area of a solid on plan, m²: its outline less its openings, or its box */
const planArea = (s: Solid) => {
  const ring = (p: { x: number; y: number }[]) => Math.abs(p.reduce((a, c, i) => a + c.x * p[(i + 1) % p.length].y - p[(i + 1) % p.length].x * c.y, 0)) / 2;
  return s.poly ? ring(s.poly) - (s.holes ?? []).reduce((a, h) => a + ring(h), 0) : s.sx * s.sy;
};
/** what the engineer reads of a solid: its sizes, levels over the foundations' top, slope and concrete */
export function solidFacts(s: Solid) {
  const cos = s.rise ? Math.cos(s.rise.angle) : 1, run = s.rise ? (s.rise.axis === "x" ? s.sx : s.sy) : 0, half = s.rise ? (run / 2) * Math.abs(Math.tan(s.rise.angle)) : 0;
  const across = s.rise ? s.sz / 2 / cos : s.sz / 2;
  return {
    sx: s.rise?.axis === "x" ? s.sx / cos : s.sx,
    sy: s.rise?.axis === "y" ? s.sy / cos : s.sy,
    sz: s.sz,
    bottom: s.cz - half - across,
    top: s.cz + half + across,
    slope: s.rise ? Math.abs(Math.tan(s.rise.angle)) * 100 : null,
    volume: (planArea(s) * s.sz) / cos,
  };
}

/**
 * The whole building as concrete: every column, beam, slab and footing a solid
 * with its real size, floor by floor. Drag to turn, wheel to zoom, right-drag
 * to move. Built from the analysis model, so it is exactly what was designed.
 */
export function ConcreteView3D(props: Props) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  if (props.embedded) return <Viewer {...props} />;
  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-semibold">{t("st.c3d.title")}</h3>
          <p className="text-sm text-slate-500">{t("st.c3d.hint")}</p>
        </div>
        <Button size="sm" variant={open ? "secondary" : "primary"} onClick={() => setOpen((o) => !o)}>
          {open ? t("st.m3d.close") : t("st.c3d.open")}
        </Button>
      </div>
      {open && <Viewer {...props} />}
    </Card>
  );
}

function Viewer({ layout, design, inputs, footings, raft, ties, hot, onPick }: Props) {
  const { t, lang } = useI18n();
  const model = useMemo<BuildingModel | null>(() => {
    try {
      return buildModel(layout, design, inputs);
    } catch {
      return null;
    }
  }, [layout, design, inputs]);
  // the floor's openings go with it: a slab is drawn with its own outline and the holes through it
  const solids = useMemo<Solid[]>(() => (model ? concreteSolids(model, footings ?? [], raft ?? null, layout.openings ?? [], (floor) => edgePieces(layout, design, floor), floorDetail(layout, design, inputs), layout, ties ?? []) : []), [model, footings, raft, ties, layout, design, inputs]);
  const storeys = model?.storeys.length ?? 0;

  const [upTo, setUpTo] = useState(Infinity);
  /** the kinds of element taken out of the view */
  const [hide, setHide] = useState<SolidKind[]>([]);
  /** only the floor the slider is on, not every floor up to it */
  const [only, setOnly] = useState(false);
  /** the concrete seen through */
  const [ghost, setGhost] = useState(false);
  const [ground, setGround] = useState(true);
  const [found, setFound] = useState(false);
  const [ortho, setOrtho] = useState(false);
  /** a cut through the building: across X, across Y or level, at a share of its extent; the side kept can be turned */
  const [cut, setCut] = useState<Shown["cut"]>({ axis: "none", at: 0.5, flip: false });
  const [measure, setMeasure] = useState(false);
  /** the distance measured, on the solids it was measured on (a design made again has others) */
  const [measuredOn, setMeasured] = useState<{ of: Solid[]; m: Measured } | null>(null);
  /** the element clicked, with what is known of it */
  const [clicked, setInfo] = useState<Solid | null>(null);
  const [failed, setFailed] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  // what the scene needs to redraw without being rebuilt
  const api = useRef<{ apply: (s: Shown) => void; view: (v: View) => void; select: (hot: Map<number, string> | undefined) => void } | null>(null);
  // the selection and the click handler of the moment, for the scene (built once per model)
  const hotRef = useRef(hot), onPickRef = useRef(onPick);
  /** the number of the slab over storey 0 of the model: the ground slab over a basement is slab 0 */
  const slab0 = model?.storeys[0]?.kind === "ground" ? 0 : 1;
  const top = Math.min(upTo, Math.max(0, storeys - 1));
  const shown = useMemo<Shown>(() => ({ top, only, ghost, hide, ground, found, ortho, cut, measure }), [top, only, ghost, hide, ground, found, ortho, cut, measure]);
  /** how the building is shown now, for a scene built again after an edit */
  const shownRef = useRef(shown);
  /** where the building is looked at from: kept when the scene is built again after an edit */
  const lookFrom = useRef<{ span: number; pos: [number, number, number]; target: [number, number, number] } | null>(null);
  useEffect(() => { hotRef.current = hot; onPickRef.current = onPick; shownRef.current = shown; });

  useEffect(() => {
    const el = host.current;
    if (!el || !solids.length) return;
    let dispose = () => {};
    let cancelled = false;
    (async () => {
      try {
        const THREE = await import("three");
        const { OrbitControls } = await import("three/examples/jsm/controls/OrbitControls.js");
        if (cancelled) return;
        const dark = document.documentElement.classList.contains("dark");
        const sizeOf = () => { const w = el.clientWidth; return { w, h: Math.max(420, Math.min(680, w * 0.62)) }; };
        const { w, h } = sizeOf();
        const renderer = new THREE.WebGLRenderer({ antialias: true });
        renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
        renderer.setSize(w, h);
        renderer.shadowMap.enabled = true;
        renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        renderer.localClippingEnabled = true;
        el.appendChild(renderer.domElement);
        renderer.domElement.style.borderRadius = "12px";
        renderer.domElement.style.display = "block";

        const scene = new THREE.Scene();
        scene.background = new THREE.Color(dark ? 0x0b1220 : 0xe8eef2);

        // the building's extent (three's Y is up: plan x → X, plan y → −Z, level → Y)
        let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z1 = 0, zLo = 0;
        for (const s of solids) {
          const r = Math.max(s.sx, s.sy) / 2;
          x0 = Math.min(x0, s.cx - r); x1 = Math.max(x1, s.cx + r);
          y0 = Math.min(y0, s.cy - r); y1 = Math.max(y1, s.cy + r);
          z1 = Math.max(z1, s.cz + s.sz / 2);
          zLo = Math.min(zLo, s.cz - s.sz / 2);
        }
        const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
        const span = Math.max(x1 - x0, y1 - y0, z1);

        scene.add(new THREE.HemisphereLight(0xffffff, dark ? 0x1f2937 : 0x9aa5ad, dark ? 0.75 : 0.95));
        const sun = new THREE.DirectionalLight(0xfff4e0, 1.6);
        sun.position.set(span * 0.9, z1 + span * 1.1, span * 0.6);
        sun.castShadow = true;
        sun.shadow.mapSize.set(2048, 2048);
        const sc = sun.shadow.camera as InstanceType<typeof THREE.OrthographicCamera>;
        sc.left = -span; sc.right = span; sc.top = span; sc.bottom = -span; sc.near = 0.1; sc.far = span * 5;
        sun.shadow.bias = -0.0005;
        scene.add(sun);
        // the foundations are lit from below too: looked at from under, they were black
        const under = new THREE.DirectionalLight(0xffffff, 0.55);
        under.position.set(-span * 0.4, zLo - span, span * 0.3);
        scene.add(under);

        // The level the foundations' top is at, seen through: an opaque ground hid every footing and the raft under it
        // (P-278), and the eye could not go below it.
        const ground = new THREE.Mesh(
          new THREE.PlaneGeometry(span * 6, span * 6),
          new THREE.MeshStandardMaterial({ color: dark ? 0x111827 : 0xd5dde3, roughness: 1, transparent: true, opacity: 0.3, depthWrite: false, side: THREE.DoubleSide }),
        );
        ground.rotation.x = -Math.PI / 2;
        ground.position.y = -0.02;
        ground.receiveShadow = true;
        ground.renderOrder = 2;
        scene.add(ground);

        // one instanced mesh per kind: thousands of boxes in four draw calls; and its twin, the faces a section cuts
        const unit = new THREE.BoxGeometry(1, 1, 1);
        const capMat = new THREE.MeshBasicMaterial({ color: CUT_COLOR, side: THREE.BackSide });
        const meshes = new Map<SolidKind, { mesh: InstanceType<typeof THREE.InstancedMesh>; cap: InstanceType<typeof THREE.InstancedMesh>; items: Solid[] }>();
        const dummy = new THREE.Object3D();
        dummy.rotation.order = "YXZ";
        for (const kind of KINDS) {
          // a slab with an outline of its own is not a box: drawn apart, below
          const items = solids.filter((s) => s.kind === kind && !s.poly);
          if (!items.length) continue;
          const mat = new THREE.MeshStandardMaterial({ color: COLOR[kind], roughness: 0.92, metalness: 0.02 });
          const mesh = new THREE.InstancedMesh(unit, mat, items.length);
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          mesh.frustumCulled = false;
          scene.add(mesh);
          const cap = new THREE.InstancedMesh(unit, capMat, items.length);
          cap.instanceMatrix = mesh.instanceMatrix;
          cap.frustumCulled = false;
          cap.visible = false;
          scene.add(cap);
          meshes.set(kind, { mesh, cap, items });
        }
        // Solids that are not boxes — a slab cut by a sloped edge, L-shaped or with an opening through it, a raft with
        // its own outline: each pushed up through its thickness (the design works on this outline: slabEdges.ts).
        const shapedMats = new Map<SolidKind, InstanceType<typeof THREE.MeshStandardMaterial>>();
        const shapedMat = (kind: SolidKind) => {
          let m = shapedMats.get(kind);
          if (!m) { m = new THREE.MeshStandardMaterial({ color: COLOR[kind], roughness: 0.92, metalness: 0.02 }); shapedMats.set(kind, m); }
          return m;
        };
        const shaped: { mesh: InstanceType<typeof THREE.Mesh>; cap: InstanceType<typeof THREE.Mesh>; s: Solid }[] = [];
        for (const s of solids) {
          if (!s.poly || s.poly.length < 3) continue;
          const shape = new THREE.Shape(s.poly.map((q) => new THREE.Vector2(q.x - cx, q.y - cy)));
          for (const hole of s.holes ?? []) shape.holes.push(new THREE.Path(hole.map((q) => new THREE.Vector2(q.x - cx, q.y - cy))));
          const geo = new THREE.ExtrudeGeometry(shape, { depth: s.sz, bevelEnabled: false });
          geo.rotateX(-Math.PI / 2); // plan y → −Z, the thickness → up
          const mesh = new THREE.Mesh(geo, shapedMat(s.kind));
          mesh.position.y = s.cz - s.sz / 2;
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          scene.add(mesh);
          const cap = new THREE.Mesh(geo, capMat);
          cap.position.y = mesh.position.y;
          cap.visible = false;
          scene.add(cap);
          shaped.push({ mesh, cap, s });
        }

        // what is selected: in the editor (hot), and by a click here (sel)
        const hotMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.8, metalness: 0.02 });
        const selMat = new THREE.MeshStandardMaterial({ color: 0x14b8a6, roughness: 0.8, metalness: 0.02 });
        const plain = new THREE.Color(1, 1, 1), lit = new THREE.Color(2.2, 1.25, 0.25), picked = new THREE.Color(0.25, 1.9, 1.7);
        let sel: Solid | null = null, hotNow = hotRef.current;
        const paint = () => {
          const isHot = (s: Solid) => s.kind !== "footing" && s.kind !== "stair" && s.kind !== "balcony" && s.kind !== "core" && s.kind !== "site" && hotNow?.get(s.storey + slab0) === refOf(s);
          for (const { mesh, items } of meshes.values()) {
            items.forEach((s, i) => mesh.setColorAt(i, s === sel ? picked : isHot(s) ? lit : plain));
            if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
          }
          for (const q of shaped) q.mesh.material = q.s === sel ? selMat : isHot(q.s) ? hotMat : shapedMat(q.s.kind);
        };
        const select = (hot: Map<number, string> | undefined) => { hotNow = hot; paint(); };
        paint();

        const persp = new THREE.PerspectiveCamera(42, w / h, 0.1, span * 40);
        const orth = new THREE.OrthographicCamera(-1, 1, 1, -1, -span * 40, span * 40);
        let camera: InstanceType<typeof THREE.PerspectiveCamera> | InstanceType<typeof THREE.OrthographicCamera> = persp;
        const controls = new OrbitControls(persp, renderer.domElement);
        controls.enableDamping = true;
        controls.target.set(0, z1 / 2, 0);
        /** the parallel view takes in what the eye saw from where it stood */
        const frame = () => {
          const s = sizeOf(), half = orth.position.distanceTo(controls.target) * Math.tan((persp.fov * Math.PI) / 360);
          orth.left = (-half * s.w) / s.h; orth.right = (half * s.w) / s.h; orth.top = half; orth.bottom = -half; orth.zoom = 1;
          orth.updateProjectionMatrix();
        };
        const parallel = (on: boolean) => {
          if ((camera === orth) === on) return;
          const to = on ? orth : persp;
          to.position.copy(camera.position);
          to.quaternion.copy(camera.quaternion);
          if (on) frame();
          else persp.position.copy(controls.target).add(orth.position.clone().sub(controls.target).divideScalar(orth.zoom || 1));
          camera = to;
          controls.object = to;
          controls.update();
        };
        const view = (v: View) => {
          const d = span * 1.1, mid = z1 / 2;
          const at: Record<View, [number, number, number]> = {
            iso: [d * 0.85, z1 * 0.6 + d * 0.55, d * 0.95],
            top: [0, z1 + d * 1.2, 0.001],
            bottom: [0, zLo - d * 1.2, 0.001],
            front: [0, mid, d * 1.25],
            back: [0, mid, -d * 1.25],
            right: [d * 1.25, mid, 0],
            left: [-d * 1.25, mid, 0],
          };
          camera.position.set(...at[v]);
          controls.target.set(0, mid, 0);
          if (camera === orth) frame();
          controls.update();
        };
        view("iso");
        const was = lookFrom.current;
        if (was && Math.abs(was.span - span) < 0.02 * span) { camera.position.set(...was.pos); controls.target.set(...was.target); controls.update(); }

        // a section through the concrete: what is on one side of the plane is taken away, and the cut faces are filled
        const plane = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 0);
        let cutOn = false, measuring = false;
        const mats = () => [...[...meshes.values()].map((q) => q.mesh.material as InstanceType<typeof THREE.MeshStandardMaterial>), ...shapedMats.values(), hotMat, selMat];
        const apply = (s: Shown) => {
          const off = (q: Solid) => (s.found ? !(q.storey === -1 || (q.kind === "column" && q.storey === 0)) : (s.only ? q.storey !== s.top : q.storey > s.top) || s.hide.includes(q.kind));
          cutOn = s.cut.axis !== "none";
          // kept: the low side of the cut (plan x, plan y or the level below it; plan y runs to −Z), or the other when turned
          if (s.cut.axis === "X") plane.set(new THREE.Vector3(-1, 0, 0), x0 + (x1 - x0) * s.cut.at - cx);
          else if (s.cut.axis === "Y") plane.set(new THREE.Vector3(0, 0, 1), y0 + (y1 - y0) * s.cut.at - cy);
          else if (s.cut.axis === "Z") plane.set(new THREE.Vector3(0, -1, 0), zLo + (z1 - zLo) * s.cut.at);
          if (cutOn && s.cut.flip) plane.negate();
          const caps = cutOn && !s.ghost;
          for (const q of shaped) { q.mesh.visible = !off(q.s); q.cap.visible = caps && q.mesh.visible; }
          for (const { mesh, cap, items } of meshes.values()) {
            items.forEach((q, i) => {
              const hidden = off(q), cos = q.rise ? Math.cos(q.rise.angle) : 1;
              dummy.position.set(q.cx - cx, q.cz, -(q.cy - cy));
              // a box that climbs is turned about its own axis across the slope, and is as long as the slope
              dummy.rotation.set(q.rise?.axis === "y" ? q.rise.angle : 0, q.rot, q.rise?.axis === "x" ? q.rise.angle : 0);
              // a hidden box is squeezed to nothing (instances cannot be switched off one by one)
              dummy.scale.set(hidden ? 0 : q.sx / (q.rise?.axis === "x" ? cos : 1), hidden ? 0 : q.sz, hidden ? 0 : q.sy / (q.rise?.axis === "y" ? cos : 1));
              dummy.updateMatrix();
              mesh.setMatrixAt(i, dummy.matrix);
            });
            mesh.instanceMatrix.needsUpdate = true;
            // (where its boxes are is worked out again: a click looks there first)
            mesh.boundingSphere = null; cap.boundingSphere = null;
            cap.visible = caps;
          }
          capMat.clippingPlanes = cutOn ? [plane] : [];
          for (const m of mats()) {
            m.transparent = s.ghost;
            m.opacity = s.ghost ? 0.32 : 1;
            m.depthWrite = !s.ghost;
            m.clippingPlanes = cutOn ? [plane] : [];
            m.side = cutOn && s.ghost ? THREE.DoubleSide : THREE.FrontSide;
            m.needsUpdate = true;
          }
          ground.visible = s.ground && !s.found;
          parallel(s.ortho);
          if (measuring && !s.measure) clearMarks();
          measuring = s.measure;
        };

        // a distance between two points clicked: each is taken to the nearest corner of the box under it, when one is near
        const marks = new THREE.Group();
        scene.add(marks);
        const markMat = new THREE.MeshBasicMaterial({ color: 0xe11d48, depthTest: false }), lineMat = new THREE.LineBasicMaterial({ color: 0xe11d48, depthTest: false });
        const dot = new THREE.SphereGeometry(Math.max(0.05, span * 0.006), 12, 12);
        let ends: InstanceType<typeof THREE.Vector3>[] = [];
        const clearMarks = () => {
          for (const c of [...marks.children]) { marks.remove(c); if (c instanceof THREE.Line) c.geometry.dispose(); }
          ends = [];
          setMeasured(null);
        };
        const M = new THREE.Matrix4();
        const corner = (p: InstanceType<typeof THREE.Vector3>, mesh: InstanceType<typeof THREE.InstancedMesh>, id: number) => {
          mesh.getMatrixAt(id, M);
          let best = p, near = 0.35;
          for (const a of [-0.5, 0.5]) for (const b of [-0.5, 0.5]) for (const c of [-0.5, 0.5]) {
            const q = new THREE.Vector3(a, b, c).applyMatrix4(M), d = q.distanceTo(p);
            if (d < near) { near = d; best = q; }
          }
          return best;
        };
        const addEnd = (p: InstanceType<typeof THREE.Vector3>) => {
          if (ends.length >= 2) clearMarks();
          ends.push(p);
          const m = new THREE.Mesh(dot, markMat);
          m.position.copy(p);
          m.renderOrder = 5;
          marks.add(m);
          if (ends.length === 2) {
            const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(ends), lineMat);
            line.renderOrder = 5;
            marks.add(line);
            const [a, b] = ends;
            setMeasured({ of: solids, m: { d: a.distanceTo(b), h: Math.hypot(a.x - b.x, a.z - b.z), v: Math.abs(a.y - b.y) } });
          }
        };

        // a click (not a drag) on the building selects the element under the pointer, or takes a point to measure from
        const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
        let down: { x: number; y: number } | null = null;
        const onDown = (e: PointerEvent) => { down = { x: e.clientX, y: e.clientY }; };
        const onUp = (e: PointerEvent) => {
          const d = down;
          down = null;
          if (!d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4) return;
          const r = renderer.domElement.getBoundingClientRect();
          ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
          ray.setFromCamera(ndc, camera);
          const hits = ray.intersectObjects([...[...meshes.values()].map((q) => q.mesh), ...shaped.filter((q) => q.mesh.visible).map((q) => q.mesh)], false);
          for (const hit of hits) {
            // what the section cut took away is not there to be clicked
            if (cutOn && plane.distanceToPoint(hit.point) < 0) continue;
            const inst = [...meshes.values()].find((q) => q.mesh === hit.object);
            const s = inst ? (hit.instanceId !== undefined ? inst.items[hit.instanceId] : undefined) : shaped.find((q) => q.mesh === hit.object)?.s;
            if (!s) continue;
            if (measuring) { addEnd(inst && hit.instanceId !== undefined ? corner(hit.point, inst.mesh, hit.instanceId) : hit.point.clone()); return; }
            sel = s;
            paint();
            setInfo(s);
            const as = pickedOf(s);
            if (as) onPickRef.current?.(as, s.storey + slab0);
            return;
          }
          if (measuring) return;
          sel = null;
          paint();
          setInfo(null);
          onPickRef.current?.(null, 0);
        };
        renderer.domElement.addEventListener("pointerdown", onDown);
        renderer.domElement.addEventListener("pointerup", onUp);

        // a scene built again (the design changed) is shown as the one before it was
        apply(shownRef.current);
        let raf = 0;
        const loop = () => {
          controls.update();
          renderer.render(scene, camera);
          raf = requestAnimationFrame(loop);
        };
        loop();
        const ro = new ResizeObserver(() => {
          const s = sizeOf();
          renderer.setSize(s.w, s.h);
          persp.aspect = s.w / s.h;
          persp.updateProjectionMatrix();
          const half = orth.top;
          orth.left = (-half * s.w) / s.h; orth.right = (half * s.w) / s.h;
          orth.updateProjectionMatrix();
        });
        ro.observe(el);
        api.current = { apply, view, select };
        dispose = () => {
          lookFrom.current = { span, pos: camera.position.toArray(), target: controls.target.toArray() };
          renderer.domElement.removeEventListener("pointerdown", onDown);
          renderer.domElement.removeEventListener("pointerup", onUp);
          cancelAnimationFrame(raf);
          ro.disconnect();
          controls.dispose();
          for (const c of [...marks.children]) if (c instanceof THREE.Line) c.geometry.dispose();
          for (const m of [hotMat, selMat, capMat, markMat, lineMat, ...shapedMats.values()]) m.dispose();
          dot.dispose();
          for (const { mesh } of meshes.values()) (mesh.material as InstanceType<typeof THREE.Material>).dispose();
          for (const { mesh } of shaped) mesh.geometry.dispose();
          unit.dispose();
          ground.geometry.dispose();
          (ground.material as InstanceType<typeof THREE.Material>).dispose();
          renderer.dispose();
          renderer.domElement.remove();
          api.current = null;
        };
      } catch {
        if (!cancelled) setFailed(true); // no WebGL on this device
      }
    })();
    return () => {
      cancelled = true;
      dispose();
    };
  }, [solids, slab0]);

  useEffect(() => {
    api.current?.apply(shown);
  }, [shown]);
  useEffect(() => {
    api.current?.select(hot);
  }, [hot]);

  if (!model || !solids.length) return <p className="mt-3 text-sm text-amber-700 dark:text-amber-300">{t("st.m3d.none")}</p>;
  if (failed) return <p className="mt-3 text-sm text-amber-700 dark:text-amber-300">{t("st.c3d.noWebgl")}</p>;

  const count = (k: SolidKind) => solids.filter((s) => s.kind === k).length;
  // the storey under the slab the slider is on, in words: storey 1 is the ground floor, 0 the basement
  const floorName = (i: number) => storeyName(i + (model.storeys[0]?.kind === "ground" ? 0 : 1))[lang === "ar" ? "ar" : "en"];
  const chip = "rounded-md border px-2.5 py-1 text-sm";
  const on = "border-brand-teal bg-brand-teal text-white dark:border-electric-400 dark:bg-electric-400 dark:text-slate-950";
  const off = "border-slate-300 hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800";
  const kinds = KINDS.filter((k) => count(k) > 0);
  const m2 = (v: number) => v.toFixed(2);
  // (the element clicked and the distance measured belong to the solids they were taken on)
  const info = clicked && solids.includes(clicked) ? clicked : null, measured = measuredOn?.of === solids ? measuredOn.m : null;
  const facts = info ? solidFacts(info) : null;

  return (
    <div className="mt-4 space-y-3">
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t("st.c3d.views")}>
        {VIEWS.map((v) => (
          <button key={v} type="button" className={cn(chip, off)} onClick={() => api.current?.view(v)}>
            {t(`st.c3d.view.${v}`)}
          </button>
        ))}
        <button type="button" className={cn(chip, ortho ? on : off)} aria-pressed={ortho} onClick={() => setOrtho((v) => !v)}>
          {t("st.c3d.ortho")}
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t("st.c3d.kinds")}>
        {kinds.map((k) => (
          <button key={k} type="button" disabled={found} className={cn(chip, hide.includes(k) ? off : on, "disabled:opacity-50")} aria-pressed={!hide.includes(k)} onClick={() => setHide((h) => (h.includes(k) ? h.filter((x) => x !== k) : [...h, k]))}>
            {t(`st.c3d.kind.${k}`)}
          </button>
        ))}
        <button type="button" className={cn(chip, found ? on : off)} aria-pressed={found} onClick={() => setFound((v) => !v)}>
          {t("st.c3d.found")}
        </button>
        <button type="button" className={cn(chip, ground ? on : off)} aria-pressed={ground} onClick={() => setGround((v) => !v)}>
          {t("st.c3d.ground")}
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {storeys > 1 && (
          <label className="flex items-center gap-2 text-sm">
            <span className="text-slate-500">{t("st.m3d.upTo")}</span>
            <input type="range" min={0} max={storeys - 1} value={top} disabled={found} onChange={(e) => setUpTo(Number(e.target.value))} />
            <b>{floorName(top)}</b>
          </label>
        )}
        {storeys > 1 && (
          <button type="button" disabled={found} className={cn(chip, only ? on : off, "disabled:opacity-50")} aria-pressed={only} onClick={() => setOnly((v) => !v)}>
            {t("st.c3d.only")}
          </button>
        )}
        <button type="button" className={cn(chip, ghost ? on : off)} aria-pressed={ghost} onClick={() => setGhost((v) => !v)}>
          {t("st.c3d.ghost")}
        </button>
        <label className="flex items-center gap-2 text-sm">
          <span className="text-slate-500">{t("st.c3d.cut")}</span>
          <select value={cut.axis} onChange={(e) => setCut((c) => ({ ...c, axis: e.target.value as CutAxis }))} className="rounded-md border border-slate-300 bg-transparent px-2 py-1 dark:border-slate-700">
            <option value="none">{t("st.c3d.cut.none")}</option>
            <option value="X">{t("st.c3d.cut.x")}</option>
            <option value="Y">{t("st.c3d.cut.y")}</option>
            <option value="Z">{t("st.c3d.cut.z")}</option>
          </select>
          {cut.axis !== "none" && <input type="range" min={1} max={99} value={Math.round(cut.at * 100)} onChange={(e) => setCut((c) => ({ ...c, at: Number(e.target.value) / 100 }))} aria-label={t("st.c3d.cut")} />}
        </label>
        {cut.axis !== "none" && (
          <button type="button" className={cn(chip, cut.flip ? on : off)} aria-pressed={cut.flip} onClick={() => setCut((c) => ({ ...c, flip: !c.flip }))}>
            {t("st.c3d.cut.flip")}
          </button>
        )}
        <button type="button" className={cn(chip, measure ? on : off)} aria-pressed={measure} onClick={() => setMeasure((v) => !v)}>
          {t("st.c3d.measure")}
        </button>
      </div>
      {measure && (
        <p role="status" className="text-sm text-rose-700 dark:text-rose-300" data-testid="c3d-measure">
          {measured ? t("st.c3d.measure.result", { d: m2(measured.d), h: m2(measured.h), v: m2(measured.v) }) : t("st.c3d.measure.hint")}
        </p>
      )}
      <div ref={host} className="w-full overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800" />
      {info && facts ? (
        <dl data-testid="c3d-info" className="grid grid-cols-2 gap-x-4 gap-y-1 rounded-lg border border-slate-200 p-3 text-sm sm:grid-cols-3 dark:border-slate-800">
          <div><dt className="text-xs text-slate-500">{t("st.c3d.info.element")}</dt><dd className="font-semibold">{info.label}</dd></div>
          <div><dt className="text-xs text-slate-500">{t("st.c3d.info.kind")}</dt><dd>{t(`st.c3d.kind.${info.kind}`)}</dd></div>
          <div><dt className="text-xs text-slate-500">{t("st.c3d.info.storey")}</dt><dd>{info.storey < 0 ? t("st.c3d.kind.footing") : floorName(info.storey)}</dd></div>
          <div><dt className="text-xs text-slate-500">{t("st.c3d.info.size")}</dt><dd dir="ltr" className="text-start">{info.poly ? `${m2(planArea(info))} m² × ${m2(facts.sz)} m` : `${m2(facts.sx)} × ${m2(facts.sy)} × ${m2(facts.sz)} m`}</dd></div>
          <div><dt className="text-xs text-slate-500">{t("st.c3d.info.level")}</dt><dd dir="ltr" className="text-start">{`${m2(facts.bottom)} → ${m2(facts.top)} m`}</dd></div>
          <div><dt className="text-xs text-slate-500">{t("st.c3d.info.volume")}</dt><dd dir="ltr" className="text-start">{`${m2(facts.volume)} m³`}</dd></div>
          {facts.slope !== null && <div><dt className="text-xs text-slate-500">{t("st.c3d.info.slope")}</dt><dd dir="ltr" className="text-start">{`${facts.slope.toFixed(1)} %`}</dd></div>}
        </dl>
      ) : (
        <p className="text-xs text-slate-500">{t("st.c3d.info.none")}</p>
      )}
      <p className="text-xs text-slate-500">
        {t("st.c3d.stats", { c: count("column"), b: count("beam"), s: count("slab"), f: solids.filter((s) => s.kind === "footing" && !/^TB/.test(s.label)).length, n: storeys })}{count("balcony") > 0 && ` · ${t("st.c3d.balconies", { n: count("balcony") })}`}{count("stair") > 0 && ` · ${t("st.c3d.stairs")}`} · {t("st.c3d.mouse")}
      </p>
    </div>
  );
}
