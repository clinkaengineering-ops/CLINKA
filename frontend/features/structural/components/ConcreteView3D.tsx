"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Card } from "@/components/UI";
import { useI18n } from "@/i18n";
import { cn } from "@/utils/cn";
import { buildModel, type BuildingModel } from "../engine/buildingModel";
import { edgePieces, concreteSolids, floorDetail, type Solid, type SolidKind } from "../engine/solids";
import { storeyName } from "../engine/floorSet";
import type { FootingDesign, RaftDesign } from "../engine/footings";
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
  /** inside the editor: the view itself, already open, without its card */
  embedded?: boolean;
  /** the element selected in the editor, on each slab it is on (slab number → its label there), and a click selecting one with its slab */
  hot?: Map<number, string>;
  onPick?: (p: Picked | null, slab: number) => void;
}

/** concrete greys, a little different per element so the eye tells them apart */
const COLOR: Record<SolidKind, number> = { column: 0x9a968e, beam: 0xaaa69d, slab: 0xc4c0b6, footing: 0x8a867f, stair: 0xb8a98c, balcony: 0xd0cbbd, core: 0x8f8b84, site: 0x7f8a8c };
const KINDS: SolidKind[] = ["slab", "beam", "column", "footing", "stair", "balcony", "core", "site"];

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

function Viewer({ layout, design, inputs, footings, raft, hot, onPick }: Props) {
  const { t, lang } = useI18n();
  const model = useMemo<BuildingModel | null>(() => {
    try {
      return buildModel(layout, design, inputs);
    } catch {
      return null;
    }
  }, [layout, design, inputs]);
  // the floor's openings go with it: a slab is drawn with its own outline and the holes through it
  const solids = useMemo<Solid[]>(() => (model ? concreteSolids(model, footings ?? [], raft ?? null, layout.openings ?? [], (floor) => edgePieces(layout, design, floor), floorDetail(layout, design, inputs), layout) : []), [model, footings, raft, layout, design, inputs]);
  const storeys = model?.storeys.length ?? 0;

  const [upTo, setUpTo] = useState(Infinity);
  const [slabs, setSlabs] = useState(true);
  /** only the floor the slider is on, not every floor up to it */
  const [only, setOnly] = useState(false);
  /** the concrete seen through */
  const [ghost, setGhost] = useState(false);
  /** a cut through the building: across X or across Y, at a share of its length */
  const [cut, setCut] = useState<{ axis: "none" | "X" | "Y"; at: number }>({ axis: "none", at: 0.5 });
  const [failed, setFailed] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  // what the scene needs to redraw without being rebuilt
  const api = useRef<{ show: (upTo: number, slabs: boolean, only: boolean) => void; view: (v: "iso" | "top" | "front") => void; look: (ghost: boolean, axis: "none" | "X" | "Y", at: number) => void; select: (hot: Map<number, string> | undefined) => void } | null>(null);
  // the selection and the click handler of the moment, for the scene (built once per model)
  const hotRef = useRef(hot), onPickRef = useRef(onPick);
  /** the number of the slab over storey 0 of the model: the ground slab over a basement is slab 0 */
  const slab0 = model?.storeys[0]?.kind === "ground" ? 0 : 1;
  /** how the building is shown now, for a scene built again after an edit */
  const shownRef = useRef({ upTo, slabs, only, ghost, cut });
  /** where the building is looked at from: kept when the scene is built again after an edit */
  const lookFrom = useRef<{ span: number; pos: [number, number, number]; target: [number, number, number] } | null>(null);
  useEffect(() => { hotRef.current = hot; onPickRef.current = onPick; shownRef.current = { upTo, slabs, only, ghost, cut }; });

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
        const w = el.clientWidth, h = Math.max(420, Math.min(680, w * 0.62));
        const renderer = new THREE.WebGLRenderer({ antialias: true });
        renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
        renderer.setSize(w, h);
        renderer.shadowMap.enabled = true;
        renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        el.appendChild(renderer.domElement);
        renderer.domElement.style.borderRadius = "12px";
        renderer.domElement.style.display = "block";

        const scene = new THREE.Scene();
        scene.background = new THREE.Color(dark ? 0x0b1220 : 0xe8eef2);

        // the building's extent (three's Y is up: plan x → X, plan y → −Z, level → Y)
        let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z1 = 0;
        for (const s of solids) {
          const r = Math.max(s.sx, s.sy) / 2;
          x0 = Math.min(x0, s.cx - r); x1 = Math.max(x1, s.cx + r);
          y0 = Math.min(y0, s.cy - r); y1 = Math.max(y1, s.cy + r);
          z1 = Math.max(z1, s.cz + s.sz / 2);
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

        const ground = new THREE.Mesh(
          new THREE.PlaneGeometry(span * 6, span * 6),
          new THREE.MeshStandardMaterial({ color: dark ? 0x111827 : 0xd5dde3, roughness: 1 }),
        );
        ground.rotation.x = -Math.PI / 2;
        ground.position.y = -0.02;
        ground.receiveShadow = true;
        scene.add(ground);

        // one instanced mesh per kind: thousands of boxes in four draw calls
        const unit = new THREE.BoxGeometry(1, 1, 1);
        const meshes = new Map<SolidKind, { mesh: InstanceType<typeof THREE.InstancedMesh>; items: Solid[] }>();
        const dummy = new THREE.Object3D();
        for (const kind of KINDS) {
          // a slab with an outline of its own is not a box: drawn apart, below
          const items = solids.filter((s) => s.kind === kind && !s.poly);
          if (!items.length) continue;
          const mat = new THREE.MeshStandardMaterial({ color: COLOR[kind], roughness: 0.92, metalness: 0.02 });
          const mesh = new THREE.InstancedMesh(unit, mat, items.length);
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          scene.add(mesh);
          meshes.set(kind, { mesh, items });
        }
        // Slabs that are not boxes — cut by a sloped edge, L-shaped, or with an opening through them: each its own
        // outline pushed up through its thickness (the design works on this outline: slabEdges.ts).
        const slabMat = new THREE.MeshStandardMaterial({ color: COLOR.slab, roughness: 0.92, metalness: 0.02 });
        const shaped: { mesh: InstanceType<typeof THREE.Mesh>; s: Solid }[] = [];
        for (const s of solids) {
          if (!s.poly || s.poly.length < 3) continue;
          const shape = new THREE.Shape(s.poly.map((q) => new THREE.Vector2(q.x - cx, q.y - cy)));
          for (const hole of s.holes ?? []) shape.holes.push(new THREE.Path(hole.map((q) => new THREE.Vector2(q.x - cx, q.y - cy))));
          const geo = new THREE.ExtrudeGeometry(shape, { depth: s.sz, bevelEnabled: false });
          geo.rotateX(-Math.PI / 2); // plan y → −Z, the thickness → up
          const mesh = new THREE.Mesh(geo, slabMat);
          mesh.position.y = s.cz - s.sz / 2;
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          scene.add(mesh);
          shaped.push({ mesh, s });
        }
        const place = (top: number, withSlabs: boolean, onlyTop = false) => {
          const off = (s: Solid) => (onlyTop ? s.storey !== top : s.storey > top);
          for (const { mesh, s } of shaped) mesh.visible = (withSlabs || s.kind === "footing" || s.kind === "site") && !off(s);
          for (const [kind, { mesh, items }] of meshes) {
            items.forEach((s, i) => {
              const hidden = off(s) || ((kind === "slab" || kind === "balcony") && !withSlabs);
              dummy.position.set(s.cx - cx, s.cz, -(s.cy - cy));
              dummy.rotation.set(0, s.rot, 0);
              // a hidden box is squeezed to nothing (instances cannot be switched off one by one)
              dummy.scale.set(hidden ? 0 : s.sx, hidden ? 0 : s.sz, hidden ? 0 : s.sy);
              dummy.updateMatrix();
              mesh.setMatrixAt(i, dummy.matrix);
            });
            mesh.instanceMatrix.needsUpdate = true;
          }
        };
        place(Infinity, true);

        // see-through concrete, and a cut through the building (the ground is not cut)
        const hotMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.8, metalness: 0.02 });
        const mats = [...[...meshes.values()].map((q) => q.mesh.material as InstanceType<typeof THREE.MeshStandardMaterial>), slabMat, hotMat];
        const plane = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 0);
        renderer.localClippingEnabled = true;
        let cutOn = false;
        const look = (seeThrough: boolean, axis: "none" | "X" | "Y", at: number) => {
          cutOn = axis !== "none";
          // kept: what is on the low side of the cut (plan x ≤ the cut, or plan y ≤ the cut; plan y runs to −Z)
          if (axis === "X") plane.set(new THREE.Vector3(-1, 0, 0), x0 + (x1 - x0) * at - cx);
          else if (axis === "Y") plane.set(new THREE.Vector3(0, 0, 1), y0 + (y1 - y0) * at - cy);
          for (const m of mats) {
            m.transparent = seeThrough;
            m.opacity = seeThrough ? 0.32 : 1;
            m.depthWrite = !seeThrough;
            m.clippingPlanes = axis === "none" ? [] : [plane];
            m.side = axis === "none" ? THREE.FrontSide : THREE.DoubleSide;
            m.needsUpdate = true;
          }
        };
        // the selected element, on the floors it is selected on, in the selection's colour
        const plain = new THREE.Color(1, 1, 1), lit = new THREE.Color(2.2, 1.25, 0.25);
        const select = (hot: Map<number, string> | undefined) => {
          const isHot = (s: Solid) => s.kind !== "footing" && s.kind !== "stair" && s.kind !== "balcony" && s.kind !== "core" && s.kind !== "site" && hot?.get(s.storey + slab0) === refOf(s);
          for (const { mesh, items } of meshes.values()) {
            items.forEach((s, i) => mesh.setColorAt(i, isHot(s) ? lit : plain));
            if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
          }
          for (const q of shaped) q.mesh.material = isHot(q.s) ? hotMat : slabMat;
        };
        select(hotRef.current);

        const camera = new THREE.PerspectiveCamera(42, w / h, 0.1, span * 40);
        const controls = new OrbitControls(camera, renderer.domElement);
        controls.enableDamping = true;
        controls.target.set(0, z1 / 2, 0);
        controls.maxPolarAngle = Math.PI / 2 - 0.02; // never under the ground
        const view = (v: "iso" | "top" | "front") => {
          const d = span * 1.1;
          if (v === "top") camera.position.set(0, z1 + d * 1.2, 0.001);
          else if (v === "front") camera.position.set(0, z1 * 0.55, d * 1.25);
          else camera.position.set(d * 0.85, z1 * 0.6 + d * 0.55, d * 0.95);
          controls.target.set(0, z1 / 2, 0);
          controls.update();
        };
        view("iso");
        const was = lookFrom.current;
        if (was && Math.abs(was.span - span) < 0.02 * span) { camera.position.set(...was.pos); controls.target.set(...was.target); controls.update(); }

        // a click (not a drag) on the building selects the element under the pointer
        const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
        let down: { x: number; y: number } | null = null;
        const onDown = (e: PointerEvent) => { down = { x: e.clientX, y: e.clientY }; };
        const onUp = (e: PointerEvent) => {
          const d = down;
          down = null;
          if (!d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4 || !onPickRef.current) return;
          const r = renderer.domElement.getBoundingClientRect();
          ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
          ray.setFromCamera(ndc, camera);
          const hits = ray.intersectObjects([...[...meshes.values()].map((q) => q.mesh), ...shaped.filter((q) => q.mesh.visible).map((q) => q.mesh)], false);
          for (const hit of hits) {
            // what the section cut took away is not there to be clicked
            if (cutOn && plane.distanceToPoint(hit.point) < 0) continue;
            const inst = [...meshes.values()].find((q) => q.mesh === hit.object);
            const s = inst ? (hit.instanceId !== undefined ? inst.items[hit.instanceId] : undefined) : shaped.find((q) => q.mesh === hit.object)?.s;
            const as = s ? pickedOf(s) : null;
            if (s && as) { onPickRef.current(as, s.storey + slab0); return; }
          }
          onPickRef.current(null, 0);
        };
        renderer.domElement.addEventListener("pointerdown", onDown);
        renderer.domElement.addEventListener("pointerup", onUp);

        let raf = 0;
        const loop = () => {
          controls.update();
          renderer.render(scene, camera);
          raf = requestAnimationFrame(loop);
        };
        loop();
        const ro = new ResizeObserver(() => {
          const nw = el.clientWidth, nh = Math.max(420, Math.min(680, nw * 0.62));
          renderer.setSize(nw, nh);
          camera.aspect = nw / nh;
          camera.updateProjectionMatrix();
        });
        ro.observe(el);
        // a scene built again (the design changed) is shown as the one before it was
        place(shownRef.current.upTo, shownRef.current.slabs, shownRef.current.only);
        look(shownRef.current.ghost, shownRef.current.cut.axis, shownRef.current.cut.at);
        api.current = { show: place, view, look, select };
        dispose = () => {
          lookFrom.current = { span, pos: camera.position.toArray(), target: controls.target.toArray() };
          renderer.domElement.removeEventListener("pointerdown", onDown);
          renderer.domElement.removeEventListener("pointerup", onUp);
          hotMat.dispose();
          cancelAnimationFrame(raf);
          ro.disconnect();
          controls.dispose();
          for (const { mesh } of meshes.values()) (mesh.material as InstanceType<typeof THREE.Material>).dispose();
          for (const { mesh } of shaped) mesh.geometry.dispose();
          slabMat.dispose();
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
    api.current?.show(upTo, slabs, only);
  }, [upTo, slabs, only]);
  useEffect(() => {
    api.current?.look(ghost, cut.axis, cut.at);
  }, [ghost, cut]);
  useEffect(() => {
    api.current?.select(hot);
  }, [hot]);

  if (!model || !solids.length) return <p className="mt-3 text-sm text-amber-700 dark:text-amber-300">{t("st.m3d.none")}</p>;
  if (failed) return <p className="mt-3 text-sm text-amber-700 dark:text-amber-300">{t("st.c3d.noWebgl")}</p>;

  const count = (k: SolidKind) => solids.filter((s) => s.kind === k).length;
  const top = Math.min(upTo, storeys - 1);
  // the storey under the slab the slider is on, in words: storey 1 is the ground floor, 0 the basement
  const floorName = (i: number) => storeyName(i + (model.storeys[0]?.kind === "ground" ? 0 : 1))[lang === "ar" ? "ar" : "en"];
  const chip = "rounded-md border px-2.5 py-1 text-sm";
  const on = "border-brand-teal bg-brand-teal text-white dark:border-electric-400 dark:bg-electric-400 dark:text-slate-950";
  const off = "border-slate-300 hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800";

  return (
    <div className="mt-4 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {(["iso", "top", "front"] as const).map((v) => (
          <button key={v} type="button" className={cn(chip, off)} onClick={() => api.current?.view(v)}>
            {t(`st.m3d.view.${v}`)}
          </button>
        ))}
        <button type="button" className={cn(chip, slabs ? on : off)} aria-pressed={slabs} onClick={() => setSlabs((s) => !s)}>
          {t("st.c3d.slabs")}
        </button>
        {storeys > 1 && (
          <label className="flex items-center gap-2 text-sm">
            <span className="text-slate-500">{t("st.m3d.upTo")}</span>
            <input type="range" min={0} max={storeys - 1} value={top} onChange={(e) => setUpTo(Number(e.target.value))} />
            <b>{floorName(top)}</b>
          </label>
        )}
        {storeys > 1 && (
          <button type="button" className={cn(chip, only ? on : off)} aria-pressed={only} onClick={() => setOnly((v) => !v)}>
            {t("st.c3d.only")}
          </button>
        )}
        <button type="button" className={cn(chip, ghost ? on : off)} aria-pressed={ghost} onClick={() => setGhost((v) => !v)}>
          {t("st.c3d.ghost")}
        </button>
        <label className="flex items-center gap-2 text-sm">
          <span className="text-slate-500">{t("st.c3d.cut")}</span>
          <select value={cut.axis} onChange={(e) => setCut((c) => ({ ...c, axis: e.target.value as "none" | "X" | "Y" }))} className="rounded-md border border-slate-300 bg-transparent px-2 py-1 dark:border-slate-700">
            <option value="none">{t("st.c3d.cut.none")}</option>
            <option value="X">{t("st.c3d.cut.x")}</option>
            <option value="Y">{t("st.c3d.cut.y")}</option>
          </select>
          {cut.axis !== "none" && <input type="range" min={2} max={98} value={Math.round(cut.at * 100)} onChange={(e) => setCut((c) => ({ ...c, at: Number(e.target.value) / 100 }))} aria-label={t("st.c3d.cut")} />}
        </label>
      </div>
      <div ref={host} className="w-full overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800" />
      <p className="text-xs text-slate-500">
        {t("st.c3d.stats", { c: count("column"), b: count("beam"), s: count("slab"), f: count("footing"), n: storeys })}{count("balcony") > 0 && ` · ${t("st.c3d.balconies", { n: count("balcony") })}`}{count("stair") > 0 && ` · ${t("st.c3d.stairs")}`} · {t("st.c3d.mouse")}
      </p>
    </div>
  );
}
