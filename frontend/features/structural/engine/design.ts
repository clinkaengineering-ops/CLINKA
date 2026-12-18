// Preliminary reinforced-concrete design following the Egyptian code
// (ECP 203, limit states). Produces sizes and reinforcement an engineer then
// reviews — not a final design.
import type {
  BarSet,
  Beam,
  BeamDesign,
  ColumnDesign,
  DesignInputs,
  DesignResult,
  Layout,
  SlabDesign,
  SlabPanel,
} from "./types";

const GAMMA_C = 1.5;
const GAMMA_S = 1.15;
const CONCRETE_UNIT = 25; // kN/m³
const STEEL_DENSITY = 7.85; // t/m³
const STIRRUP_FY = 240; // mild steel stirrups

const area = (d: number) => (Math.PI * d * d) / 4;
const up = (v: number, step: number) => Math.ceil(v / step - 1e-9) * step;

export const DEFAULT_INPUTS: DesignInputs = {
  buildingType: "residential",
  floors: 4,
  floorHeight: 3000,
  fcu: 25,
  fy: 360,
  liveLoad: 2,
  floorCover: 1.5,
  wallUnitWeight: 18,
  cover: 20,
  maxSpan: 5500,
  minSpan: 2500,
};

/** Typical live loads (kN/m²) and spans per building type. */
export const PRESETS: Record<DesignInputs["buildingType"], Partial<DesignInputs>> = {
  villa: { floors: 3, liveLoad: 2, maxSpan: 5500, minSpan: 2500 },
  residential: { floors: 6, liveLoad: 2, maxSpan: 5500, minSpan: 2500 },
  office: { floors: 6, liveLoad: 3, maxSpan: 6500, minSpan: 3000 },
  hospital: { floors: 5, liveLoad: 4, maxSpan: 7000, minSpan: 3000 },
  factory: { floors: 1, liveLoad: 5, maxSpan: 8000, minSpan: 4000, floorHeight: 6000, fcu: 30 },
};

/**
 * Flexural design of a rectangular section (ECP equivalent stress block).
 * Returns required steel (mm²) or null when the section is too small.
 */
export function flexureSteel(mu: number, b: number, d: number, fcu: number, fy: number): number | null {
  if (mu <= 0) return 0;
  const m = mu * 1e6; // N·mm
  const k = (0.67 * fcu) / GAMMA_C; // stress block intensity
  const disc = d * d - (2 * m) / (k * b);
  if (disc <= 0) return null;
  const a = d - Math.sqrt(disc);
  const c = a / 0.8;
  const cMax = (2 / 3) * (600 / (600 + fy / GAMMA_S)) * d;
  if (c > cMax) return null;
  return m / ((fy / GAMMA_S) * (d - a / 2));
}

/** Slab bars per metre: at least 5 bars/m, spacing ≤ 200 mm. */
export function slabBars(asPerM: number): BarSet {
  for (const dia of [10, 12, 16]) {
    const n = Math.max(5, Math.ceil(asPerM / area(dia)));
    if (n <= 10) return { count: n, dia, label: `${n}Φ${dia}/m'`, area: n * area(dia) };
  }
  const n = Math.max(5, Math.ceil(asPerM / area(16)));
  return { count: n, dia: 16, label: `${n}Φ16/m'`, area: n * area(16) };
}

/** Beam bars: smallest bar that fits (max two layers). */
export function beamBars(as: number, b: number): BarSet {
  const clear = b - 2 * 25 - 2 * 8;
  for (const dia of [12, 16, 18, 20, 22, 25]) {
    const n = Math.max(2, Math.ceil(as / area(dia)));
    const gap = Math.max(25, dia);
    const perLayer = Math.max(2, Math.floor((clear + gap) / (dia + gap)));
    if (n <= perLayer) return { count: n, dia, label: `${n}Φ${dia}`, area: n * area(dia) };
    if (n <= 2 * perLayer && dia >= 16) return { count: n, dia, label: `${n}Φ${dia} (2 layers)`, area: n * area(dia) };
  }
  const n = Math.max(2, Math.ceil(as / area(25)));
  return { count: n, dia: 25, label: `${n}Φ25 (2 layers)`, area: n * area(25) };
}

function slabThicknessFor(p: SlabPanel): { t: number; la: number; lb: number; oneWay: boolean } {
  const wx = p.max.x - p.min.x;
  const wy = p.max.y - p.min.y;
  const la = Math.min(wx, wy);
  const lb = Math.max(wx, wy);
  const oneWay = lb / la > 2;
  const contCount = [p.cont.left, p.cont.right, p.cont.bottom, p.cont.top].filter(Boolean).length;
  let div: number;
  if (oneWay) {
    const shortIsX = wx <= wy;
    const c = shortIsX ? [p.cont.left, p.cont.right] : [p.cont.bottom, p.cont.top];
    const n = c.filter(Boolean).length;
    div = n === 0 ? 25 : n === 1 ? 30 : 35;
  } else {
    div = [30, 32, 35, 37, 40][contCount];
  }
  return { t: Math.max(120, up(la / div, 10)), la, lb, oneWay };
}

function momentDivisor(contA: boolean, contB: boolean) {
  const n = Number(contA) + Number(contB);
  return n === 0 ? 8 : n === 1 ? 10 : 12;
}

export function designSlab(p: SlabPanel, t: number, inputs: DesignInputs): SlabDesign {
  const wx = p.max.x - p.min.x;
  const wy = p.max.y - p.min.y;
  const shortIsX = wx <= wy;
  const la = Math.min(wx, wy);
  const lb = Math.max(wx, wy);
  const r = lb / la;
  const oneWay = r > 2;
  const [cs1, cs2] = shortIsX ? [p.cont.left, p.cont.right] : [p.cont.bottom, p.cont.top];
  const [cl1, cl2] = shortIsX ? [p.cont.bottom, p.cont.top] : [p.cont.left, p.cont.right];
  const wu = 1.4 * ((t / 1000) * CONCRETE_UNIT + inputs.floorCover) + 1.6 * inputs.liveLoad; // kN/m²
  const d = t - inputs.cover - 6;
  const asMin = (0.6 / inputs.fy) * 1000 * d;
  const notes: string[] = [];

  const laM = la / 1000;
  const lbM = lb / 1000;
  let mShort: number, mLong: number, mNeg: number;
  if (oneWay) {
    mShort = (wu * laM * laM) / momentDivisor(cs1, cs2);
    mLong = 0;
    mNeg = cs1 || cs2 ? (wu * laM * laM) / 10 : 0;
  } else {
    const r4 = r ** 4;
    const alpha = r4 / (1 + r4);
    const beta = 1 / (1 + r4);
    const marcus = 1 - (5 / 6) * ((r * r) / (1 + r4));
    mShort = (marcus * alpha * wu * laM * laM) / momentDivisor(cs1, cs2);
    mLong = (marcus * beta * wu * lbM * lbM) / momentDivisor(cl1, cl2);
    const negS = cs1 || cs2 ? (alpha * wu * laM * laM) / 10 : 0;
    const negL = cl1 || cl2 ? (beta * wu * lbM * lbM) / 10 : 0;
    mNeg = Math.max(negS, negL);
  }

  let ok = true;
  const need = (m: number, dd: number) => {
    const as = flexureSteel(m, 1000, dd, inputs.fcu, inputs.fy);
    if (as === null) {
      ok = false;
      return asMin * 2;
    }
    return Math.max(as, asMin);
  };
  const bottomShort = slabBars(need(mShort, d));
  const bottomLong = slabBars(oneWay ? Math.max(asMin, 0.2 * bottomShort.area) : need(mLong, d - 10));
  const top = slabBars(mNeg > 0 ? need(mNeg, d) : asMin);
  if (!ok) notes.push("increase-thickness");
  if (oneWay) notes.push("one-way");

  return { id: p.id, la, lb, type: oneWay ? "one-way" : "two-way", thickness: t, wu, bottomShort, bottomLong, top, ok, notes };
}

/** Equivalent uniform slab load (kN/m) a beam receives from one panel edge. */
function edgeLoad(p: SlabPanel, edgeLen: number, wu: number): number {
  const wx = p.max.x - p.min.x;
  const wy = p.max.y - p.min.y;
  const la = Math.min(wx, wy) / 1000;
  const lb = Math.max(wx, wy) / 1000;
  const r = lb / la;
  const isLongEdge = Math.abs(edgeLen / 1000 - lb) < 1e-6 && lb > la + 1e-6;
  if (r > 2) return isLongEdge || Math.abs(lb - la) < 1e-6 ? (wu * la) / 2 : (wu * la) / 6;
  if (Math.abs(lb - la) < 1e-6) return (wu * la) / 3; // square panel: triangles
  return isLongEdge ? ((wu * la) / 2) * (1 - 1 / (3 * r * r)) : (wu * la) / 3;
}

export function designBeams(layout: Layout, t: number, inputs: DesignInputs): BeamDesign[] {
  const wuSlab = 1.4 * ((t / 1000) * CONCRETE_UNIT + inputs.floorCover) + 1.6 * inputs.liveLoad;
  const xs = layout.grid.x.map((g) => g.pos);
  const ys = layout.grid.y.map((g) => g.pos);
  const panelAt = new Map(layout.slabs.map((s) => [`${s.xi},${s.yi}`, s]));

  return layout.beams.map((bm: Beam) => {
    // Slab load: length-weighted over the grid intervals the beam crosses.
    let slabLoad = 0;
    for (let k = bm.from; k < bm.to; k++) {
      const seg = bm.axis === "X" ? xs[k + 1] - xs[k] : ys[k + 1] - ys[k];
      const sides =
        bm.axis === "X"
          ? [panelAt.get(`${k},${bm.line - 1}`), panelAt.get(`${k},${bm.line}`)]
          : [panelAt.get(`${bm.line - 1},${k}`), panelAt.get(`${bm.line},${k}`)];
      let w = 0;
      for (const p of sides) if (p) w += edgeLoad(p, seg, wuSlab);
      slabLoad += w * (seg / bm.length);
    }
    const L = bm.length / 1000;
    const b = bm.length > 7000 ? 300 : 250;
    const div = bm.contStart && bm.contEnd ? 12 : bm.contStart || bm.contEnd ? 10 : 8;
    let h = Math.max(400, up(bm.length / (div + 2), 50));
    const notes: string[] = [];
    let result: BeamDesign | null = null;

    for (; h <= 1200; h += 50) {
      const self = 1.4 * (b / 1000) * ((h - t) / 1000) * CONCRETE_UNIT;
      const wall = bm.carriesWall
        ? 1.4 * (bm.wallThickness / 1000) * ((inputs.floorHeight - h) / 1000) * inputs.wallUnitWeight
        : 0;
      const wu = slabLoad + self + wall;
      const mPos = (wu * L * L) / div;
      const mNeg = bm.contStart || bm.contEnd ? (wu * L * L) / 10 : 0;
      const d = h - 25 - 8 - 10;
      const asPos = flexureSteel(mPos, b, d, inputs.fcu, inputs.fy);
      const asNeg = flexureSteel(mNeg, b, d, inputs.fcu, inputs.fy);
      const vu = (wu * L) / 2 * (bm.contStart || bm.contEnd ? 1.15 : 1);
      const qu = (vu * 1000) / (b * d);
      const qcu = 0.24 * Math.sqrt(inputs.fcu / GAMMA_C);
      const quMax = Math.min(0.7 * Math.sqrt(inputs.fcu / GAMMA_C), 4.4);
      if (asPos === null || asNeg === null || qu > quMax) continue; // deepen

      const asMin = Math.max((0.225 * Math.sqrt(inputs.fcu)) / inputs.fy, 1.1 / inputs.fy) * b * d;
      const pick = (as: number) => Math.max(as, Math.min(asMin, 1.3 * as), area(12) * 2);
      const bottom = beamBars(pick(asPos), b);
      const top = beamBars(mNeg > 0 ? pick(asNeg) : area(12) * 2, b);

      // Stirrups: 2 legs; ECP shear with qcu/2 taken by concrete.
      const qsu = Math.max(0, qu - qcu / 2);
      let stirrups = "5Φ8/m'";
      if (qsu > 0) {
        for (const dia of [8, 10, 12]) {
          const s = (2 * area(dia) * (STIRRUP_FY / GAMMA_S)) / (qsu * b);
          const spacing = Math.min(200, Math.floor(s / 25) * 25);
          if (spacing >= 100) {
            stirrups = `${Math.ceil(1000 / spacing)}Φ${dia}/m'`;
            break;
          }
        }
      }
      result = {
        id: bm.id,
        type: "",
        b,
        h,
        length: bm.length,
        wu,
        mPos,
        mNeg,
        vu,
        bottom,
        top,
        stirrups,
        ok: true,
        notes,
      };
      break;
    }
    if (!result) {
      return {
        id: bm.id, type: "", b, h: 1200, length: bm.length, wu: slabLoad, mPos: 0, mNeg: 0, vu: 0,
        bottom: beamBars(0, b), top: beamBars(0, b), stirrups: "-", ok: false, notes: ["span-too-long"],
      };
    }
    if (bm.carriesWall) notes.push("carries-wall");
    return result;
  });
}

export function designColumns(
  layout: Layout,
  beams: BeamDesign[],
  t: number,
  inputs: DesignInputs,
): ColumnDesign[] {
  const wuSlab = 1.4 * ((t / 1000) * CONCRETE_UNIT + inputs.floorCover) + 1.6 * inputs.liveLoad;
  const xs = layout.grid.x.map((g) => g.pos);
  const ys = layout.grid.y.map((g) => g.pos);
  const has = new Set(layout.columns.map((c) => `${c.xi},${c.yi}`));
  const beamById = new Map(beams.map((b) => [b.id, b]));
  const cellIn = (i: number, j: number) => !!layout.inside[i]?.[j];

  return layout.columns.map((c) => {
    // Tributary area: half the distance to neighbouring columns on each side,
    // counting only quarters that are inside the building.
    const reach = (dir: 1 | -1, axis: "x" | "y") => {
      let k = (axis === "x" ? c.xi : c.yi) + dir;
      const n = axis === "x" ? xs.length : ys.length;
      while (k >= 0 && k < n && !has.has(axis === "x" ? `${k},${c.yi}` : `${c.xi},${k}`)) k += dir;
      if (k < 0 || k >= n) return 0;
      const arr = axis === "x" ? xs : ys;
      return Math.abs(arr[k] - arr[axis === "x" ? c.xi : c.yi]) / 2 / 1000;
    };
    const l = reach(-1, "x"), r = reach(1, "x"), dn = reach(-1, "y"), u = reach(1, "y");
    const quarters =
      (cellIn(c.xi - 1, c.yi - 1) ? l * dn : 0) +
      (cellIn(c.xi, c.yi - 1) ? r * dn : 0) +
      (cellIn(c.xi - 1, c.yi) ? l * u : 0) +
      (cellIn(c.xi, c.yi) ? r * u : 0);
    const trib = quarters;

    // Beam self-weight + walls framing into this column (half of each beam).
    let beamLoad = 0;
    for (const bm of layout.beams) {
      const atStart = bm.axis === "X" ? bm.line === c.yi && bm.from === c.xi : bm.line === c.xi && bm.from === c.yi;
      const atEnd = bm.axis === "X" ? bm.line === c.yi && bm.to === c.xi : bm.line === c.xi && bm.to === c.yi;
      if (!atStart && !atEnd) continue;
      const d = beamById.get(bm.id);
      if (!d) continue;
      const self = 1.4 * (d.b / 1000) * ((d.h - t) / 1000) * CONCRETE_UNIT;
      const wall = bm.carriesWall
        ? 1.4 * (bm.wallThickness / 1000) * ((inputs.floorHeight - d.h) / 1000) * inputs.wallUnitWeight
        : 0;
      beamLoad += ((self + wall) * bm.length) / 1000 / 2;
    }
    const perFloor = trib * wuSlab + beamLoad;

    // Size: start at 250 wide, ECP short tied column with 1% steel, +10% for eccentricity.
    let b = 250;
    let tt = 400;
    let pu = 0;
    for (let iter = 0; iter < 20; iter++) {
      const self = 1.4 * (b / 1000) * (tt / 1000) * (inputs.floorHeight / 1000) * CONCRETE_UNIT;
      pu = 1.1 * inputs.floors * (perFloor + self);
      const acReq = (pu * 1000) / (0.35 * inputs.fcu + 0.67 * inputs.fy * 0.01);
      const tNeed = Math.max(400, up(acReq / b, 50));
      if (tNeed > 4 * b) {
        b += 50;
        continue;
      }
      if (tNeed === tt) break;
      tt = tNeed;
    }
    const ac = b * tt;
    const asReq = Math.max(0, (pu * 1000 - 0.35 * inputs.fcu * ac) / (0.67 * inputs.fy));
    const as = Math.max(asReq, 0.008 * ac);
    let bars: BarSet = { count: 4, dia: 16, label: "4Φ16", area: 4 * area(16) };
    for (const dia of [16, 18, 20, 22, 25]) {
      let n = Math.max(tt >= 500 ? 6 : 4, Math.ceil(as / area(dia)));
      if (n % 2) n++;
      if (n <= 12) {
        bars = { count: n, dia, label: `${n}Φ${dia}`, area: n * area(dia) };
        break;
      }
    }
    const tieSpacing = Math.min(200, 15 * bars.dia, b);
    const notes: string[] = [];
    if (c.inRoom) notes.push("in-room");
    return {
      id: c.id,
      type: "",
      b,
      t: tt,
      pu,
      tribArea: trib,
      bars,
      ties: `Φ8 @ ${Math.floor(tieSpacing / 25) * 25}`,
      ok: true,
      notes,
    };
  });
}

/** Gives identical sections the same type name (C1, C2…; B1, B2…). */
function groupTypes<T extends { type: string }>(items: T[], key: (i: T) => string, prefix: string, order: (a: T, b: T) => number) {
  const sorted = [...items].sort(order);
  const names = new Map<string, string>();
  for (const it of sorted) {
    const k = key(it);
    if (!names.has(k)) names.set(k, `${prefix}${names.size + 1}`);
    it.type = names.get(k)!;
  }
}

export function designStructure(layout: Layout, inputs: DesignInputs): DesignResult {
  const warnings: string[] = [];
  const thick = layout.slabs.map(slabThicknessFor);
  const t = thick.length ? Math.max(...thick.map((s) => s.t)) : 120;
  if (t > 200) warnings.push("thick-slab");

  const slabs = layout.slabs.map((p) => designSlab(p, t, inputs));
  const beams = designBeams(layout, t, inputs);
  const columns = designColumns(layout, beams, t, inputs);

  groupTypes(columns, (c) => `${c.b}x${c.t}|${c.bars.label}`, "C", (a, b) => b.pu - a.pu);
  groupTypes(beams, (b) => `${b.b}x${b.h}|${b.bottom.label}|${b.top.label}|${b.stirrups}`, "B", (a, b) => b.mPos - a.mPos);

  // Quantities for one typical floor.
  let concrete = 0;
  let steel = 0; // m³ of steel
  for (const s of slabs) {
    const a = (s.la / 1000) * (s.lb / 1000);
    concrete += a * (t / 1000);
    steel += (s.bottomShort.area / 1e6) * a + (s.bottomLong.area / 1e6) * a + (s.top.area / 1e6) * a * 0.5;
  }
  for (const b of beams) {
    const L = b.length / 1000;
    concrete += (b.b / 1000) * ((b.h - t) / 1000) * L;
    const stir = (2 * (b.b + b.h) / 1000) * area(8) / 1e6 * 5 * L;
    steel += ((b.bottom.area + b.top.area) / 1e6) * L * 1.1 + stir;
  }
  for (const c of columns) {
    const H = inputs.floorHeight / 1000;
    concrete += (c.b / 1000) * (c.t / 1000) * H;
    steel += (c.bars.area / 1e6) * H * 1.1 + (2 * (c.b + c.t) / 1000) * area(8) / 1e6 * 6 * H;
  }

  if (slabs.some((s) => !s.ok)) warnings.push("slab-failed");
  if (beams.some((b) => !b.ok)) warnings.push("beam-failed");

  return {
    slabThickness: t,
    slabs,
    beams,
    columns,
    quantities: { concrete: Math.round(concrete * 10) / 10, steel: Math.round(steel * STEEL_DENSITY * 100) / 100 },
    warnings,
  };
}
