"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Card } from "@/components/UI";
import { useI18n } from "@/i18n";
import { cn } from "@/utils/cn";
import { buildModel, type BuildingModel } from "../engine/buildingModel";
import { concreteSolids, type Solid, type SolidKind } from "../engine/solids";
import type { FootingDesign, RaftDesign } from "../engine/footings";
import type { DesignInputs, DesignResult, Layout } from "../engine/types";

interface Props {
  layout: Layout;
  design: DesignResult;
  inputs: DesignInputs;
  footings?: FootingDesign[];
  raft?: RaftDesign | null;
  /** inside the editor: the view itself, already open, without its card */
  embedded?: boolean;
}

/** concrete greys, a little different per element so the eye tells them apart */
const COLOR: Record<SolidKind, number> = { column: 0x9a968e, beam: 0xaaa69d, slab: 0xc4c0b6, footing: 0x8a867f };
const KINDS: SolidKind[] = ["slab", "beam", "column", "footing"];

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

function Viewer({ layout, design, inputs, footings, raft }: Props) {
  const { t } = useI18n();
  const model = useMemo<BuildingModel | null>(() => {
    try {
      return buildModel(layout, design, inputs);
    } catch {
      return null;
    }
  }, [layout, design, inputs]);
  // the floor's openings go with it: a slab is drawn with its own outline and the holes through it
  const solids = useMemo<Solid[]>(() => (model ? concreteSolids(model, footings ?? [], raft ?? null, layout.openings ?? []) : []), [model, footings, raft, layout]);
  const storeys = model?.storeys.length ?? 0;

  const [upTo, setUpTo] = useState(Infinity);
  const [slabs, setSlabs] = useState(true);
  const [failed, setFailed] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  // what the scene needs to redraw without being rebuilt
  const api = useRef<{ show: (upTo: number, slabs: boolean) => void; view: (v: "iso" | "top" | "front") => void } | null>(null);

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
          if (s.kind !== "slab" || !s.poly || s.poly.length < 3) continue;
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
        const place = (top: number, withSlabs: boolean) => {
          for (const { mesh, s } of shaped) mesh.visible = withSlabs && s.storey <= top;
          for (const [kind, { mesh, items }] of meshes) {
            items.forEach((s, i) => {
              const hidden = s.storey > top || (kind === "slab" && !withSlabs);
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
        api.current = { show: place, view };
        dispose = () => {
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
  }, [solids]);

  useEffect(() => {
    api.current?.show(upTo, slabs);
  }, [upTo, slabs]);

  if (!model || !solids.length) return <p className="mt-3 text-sm text-amber-700 dark:text-amber-300">{t("st.m3d.none")}</p>;
  if (failed) return <p className="mt-3 text-sm text-amber-700 dark:text-amber-300">{t("st.c3d.noWebgl")}</p>;

  const count = (k: SolidKind) => solids.filter((s) => s.kind === k).length;
  const top = Math.min(upTo, storeys - 1);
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
            <b dir="ltr">{model.storeys[top]?.name}</b>
          </label>
        )}
      </div>
      <div ref={host} className="w-full overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800" />
      <p className="text-xs text-slate-500">
        {t("st.c3d.stats", { c: count("column"), b: count("beam"), s: count("slab"), f: count("footing"), n: storeys })} · {t("st.c3d.mouse")}
      </p>
    </div>
  );
}
