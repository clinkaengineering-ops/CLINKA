// Independent validation of a design result — what a reviewing engineer checks
// before signing. It looks only at the RESULT (sizes, bars, loads), recomputes
// with plain statics and simple capacity formulas, and never calls the code
// that produced the design. A designer that checks itself is not a check.
//
//   pass    the result is consistent
//   review  unusual — an engineer should look at it
//   fail    inconsistent or unsafe as reported
import { carriedWall } from "./beamWall";
import { beamOwn } from "./beamSelf";
import { headsInBlocks, ribEnds, ribGoesOn, ribbedWeight, runsOf, solidFrom } from "./hourdi";
import { beamHalves } from "./drawings";
import { buildingHeight } from "./storeys";
import type { DesignInputs, DesignResult, Layout } from "./types";
import { shearCapacity } from "./stirrups";
import { middleStirrups } from "./stirrupZones";
import { BEAM_COVER, COLUMN_MIN_STEEL, CONCRETE_UNIT, DEAD_FACTOR, ROOF, SPAN_DEPTH, spanDepthLimit, columnAxial, deflectionLimits, family, fyd, shearQmax, stressBlock, withCode } from "./codes/active";
import { roofRoomLoads } from "./roofRoom";
import { specialElements } from "./special/link";
import { realFloors } from "./floorSet";

export type ValidationStatus = "pass" | "review" | "fail";

export interface ValidationItem {
  id: string;
  title: { en: string; ar: string };
  status: ValidationStatus;
  /** numbers behind the verdict (language-neutral) */
  detail: string;
}

export interface ValidationResult {
  items: ValidationItem[];
  counts: Record<ValidationStatus, number>;
}

const pct = (v: number) => `${Math.round(v * 100)}%`;
const toSteel = () => BEAM_COVER + 18; // mm, beam cover + stirrup + half bar (same as the bar layout drawn)

/** the share of the slabs' load that may be missing from the model: the rounding of its stations */
const LOST_LOAD = 0.01;
export function validateDesign(layout: Layout, design: DesignResult, inputs: DesignInputs) : ValidationResult {
  return withCode(inputs.profile, () => validateDesignImpl(layout, design, inputs));
}

function validateDesignImpl(layout: Layout, design: DesignResult, inputs: DesignInputs): ValidationResult {
  const items: ValidationItem[] = [];
  const add = (id: string, en: string, ar: string, status: ValidationStatus, detail: string) =>
    items.push({ id, title: { en, ar }, status, detail });
  const n = Math.max(1, inputs.floors);
  const t = design.slabThickness;
  // every floor the building has: the checks of beams and slabs below look at each of them, not at one floor for all
  const built0 = realFloors(layout, design, inputs), floorsAll = built0.length ? built0 : [{ key: "F", layout, design }];
  const allBeams = floorsAll.flatMap((f) => f.design.beams), allSlabs = floorsAll.flatMap((f) => f.design.slabs);

  // 1. Gravity load balance: what the slabs carry must arrive at the columns.
  const slabLoad = design.slabs.reduce((s, p) => s + (p.area ?? (p.la / 1000) * (p.lb / 1000)) * p.wu, 0);
  const beamSelf = design.beams.reduce((s, b) => s + DEAD_FACTOR * beamOwn(b, t) * (b.length / 1000), 0);
  // walls on beams the design actually has (in a flat slab the others are in the slab load)
  const built = new Set(design.beams.map((b) => b.id));
  const wallLoad = layout.beams
    .filter((b) => carriedWall(b) && built.has(b.id))
    .reduce((s, b) => s + DEAD_FACTOR * (carriedWall(b) / 1000) * Math.max(0, inputs.floorHeight / 1000 - 0.5) * (b.length / 1000) * inputs.wallUnitWeight, 0);
  const meanStorey = buildingHeight(inputs) / n; // mm: the storeys need not be alike (storeys.ts)
  const colSelf = design.columns.reduce((s, c) => s + DEAD_FACTOR * (c.b / 1000) * (c.t / 1000) * (meanStorey / 1000) * CONCRETE_UNIT, 0);
  // balconies hang from the outer beams: their load reaches the columns too
  const balconies = (design.cantilevers ?? []).reduce((s, c) => s + c.beamLoad * (c.length / 1000), 0);
  const typicalFloor = slabLoad + beamSelf + wallLoad + colSelf + balconies;
  // the roof, from its own slabs and beams and a parapet on the outline (not the designer's sum)
  let roofFloor = typicalFloor;
  // a one-storey building's only slab is its roof (roof loads, a parapet, no partitions)
  const roofSrc = n > 1 ? design.roof : { slabThickness: design.slabThickness, slabs: design.slabs, beams: design.beams };
  if (roofSrc) {
    const rt = roofSrc.slabThickness;
    const cellIn = (i: number, j: number) => !!layout.inside[i]?.[j];
    const outline = layout.beams.filter((b) => {
      for (let k = Math.min(b.from, b.to); k < Math.max(b.from, b.to); k++) {
        const one = b.axis === "X" ? cellIn(k, b.line - 1) : cellIn(b.line - 1, k);
        const two = b.axis === "X" ? cellIn(k, b.line) : cellIn(b.line, k);
        if (one !== two) return true;
      }
      return false;
    });
    roofFloor =
      roofSrc.slabs.reduce((s, p) => s + (p.area ?? (p.la / 1000) * (p.lb / 1000)) * p.wu, 0) +
      roofSrc.beams.reduce((s, b) => s + DEAD_FACTOR * beamOwn(b, rt) * (b.length / 1000), 0) +
      outline.reduce((s, b) => s + DEAD_FACTOR * (ROOF.parapetThickness / 1000) * ROOF.parapetHeight * (b.length / 1000) * inputs.wallUnitWeight, 0) +
      colSelf;
  }
  // the average floor the columns carry: (n − 1) typical floors and the roof
  // a basement: the ground floor slab over it is one more floor on the columns
  const basementFloor = design.basement ? design.basement.floorLoad + colSelf * ((inputs.basement?.height ?? 0) / meanStorey) : 0;
  // the stair room and tanks on the roof go straight to the core columns
  const onRoof = roofRoomLoads(layout, inputs);
  // and a dome over the hall on the columns round it (computed again here, independently)
  const domeLoad = inputs.special?.dome ? specialElements(layout, inputs)?.result.dome?.design.total ?? 0 : 0;
  const roomLoad = (onRoof ? onRoof.room + onRoof.tanks : 0) + (specialElements(layout, inputs)?.result.dome?.columns.length ? domeLoad : 0) + Object.values(design.site?.pool?.perColumn ?? {}).reduce((s, v) => s + v, 0);
  // floors that differ from the design floor: each replaces the design floor on `count` slabs.
  // Recomputed here from its own slabs, beams and the walls on them (not the designer's sum).
  const otherChange = (design.otherFloors ?? []).reduce((s, f) => {
    const own =
      f.slabs.reduce((a, p) => a + (p.area ?? (p.la / 1000) * (p.lb / 1000)) * p.wu, 0) +
      f.beams.reduce((a, b) => a + DEAD_FACTOR * beamOwn(b, f.slabThickness) * (b.length / 1000), 0) +
      f.beamWalls.reduce((a, w) => a + DEAD_FACTOR * (w.t / 1000) * Math.max(0, inputs.floorHeight / 1000 - 0.5) * (w.len / 1000) * inputs.wallUnitWeight, 0) +
      colSelf;
    return s + f.count * (own - typicalFloor);
  }, 0);
  const expected = (n > 1 ? (n - 1) * typicalFloor + roofFloor + otherChange : roofFloor + balconies) / n + basementFloor / n + roomLoad / n;
  // (what a transfer beam carries is in its own column's load and again in the columns that hold it: counted once)
  const twice = (design.transfers ?? []).reduce((s, t) => s + (t.ok && t.below > 0 ? t.P : 0), 0);
  const delivered = (design.columns.reduce((s, c) => s + c.pu, 0) - twice) / (1.1 * n); // design adds 10 % and repeats the floor n times
  const ratio = expected > 0 ? delivered / expected : 0;
  add(
    "load-balance",
    "Gravity load balance (floor loads reach the columns)",
    "اتزان الأحمال الرأسية (أحمال الدور توصل للأعمدة)",
    ratio >= 0.85 && ratio <= 1.25 ? "pass" : ratio >= 0.7 && ratio <= 1.5 ? "review" : "fail",
    `columns ${Math.round(delivered)} kN / floor ${Math.round(expected)} kN = ${pct(ratio)} (expected 85–125%)`,
  );

  // 1b. The slabs' areas against the floor's own area. The panels come from the grid's cells and the
  // cuts of the sloped edges; the floor's area from a raster the outside was poured round (outside.ts) —
  // two methods that share nothing. Far apart, a part of the floor has no slab or a slab lies outside the walls.
  if (layout.insideArea && layout.insideArea > 0) {
    const panels = layout.slabs.reduce((s, p) => s + (p.area ?? ((p.max.x - p.min.x) / 1000) * ((p.max.y - p.min.y) / 1000)), 0);
    const pieces = (layout.edgeCells ?? []).filter((c) => !c.inside).reduce((s, c) => s + c.area, 0);
    const r = (panels + pieces) / layout.insideArea;
    add(
      "slab-area",
      "Slab areas against the floor area inside the walls",
      "مساحات البلاطات مقابل مساحة الدور داخل الحوائط",
      r >= 0.93 && r <= 1.07 ? "pass" : "review",
      `slabs ${Math.round(panels + pieces)} m² / floor ${Math.round(layout.insideArea)} m² = ${pct(r)} (expected 93–107%)`,
    );
  }

  // 2. Beams: capacity of the bars actually given, and shear stress.
  const k = stressBlock(inputs.fcu), fy = fyd(inputs.fy), qmax = shearQmax(inputs.fcu);
  const mCap = (as: number, b: number, d: number) => {
    const a = (as * fy) / (k * b);
    return a >= d ? 0 : (as * fy * (d - a / 2)) / 1e6;
  };
  let beamFail = 0, beamReview = 0, worst = 0;
  const failedOn = new Set<string>();
  for (const f of floorsAll) for (const b of f.design.beams) {
    const d = b.h - toSteel();
    const pos = b.mPos / Math.max(1e-9, mCap(b.bottom.area, b.b, d));
    const neg = b.mNeg > 0 ? b.mNeg / Math.max(1e-9, mCap(b.top.area, b.b, d)) : 0;
    // the most the section takes, and what its own stirrups carry with the concrete
    // (and, where the middle half of the span has its own stirrups, what those carry against the shear there)
    const mid = middleStirrups(b);
    const shear = Math.max((b.vu * 1000) / (b.b * d) / qmax, b.ok ? b.vu / Math.max(1e-9, shearCapacity(b.stirrups, b.b, d, inputs.fcu)) : 0, b.ok && mid ? (b.vMid ?? b.vu) / Math.max(1e-9, shearCapacity(mid, b.b, d, inputs.fcu)) : 0);
    const r = Math.max(pos, neg, shear);
    worst = Math.max(worst, r);
    // the designer sizes beams to their capacity, so up to 1.00 is normal
    if (!b.ok || r > 1.05) { beamFail++; failedOn.add(f.key); }
    else if (r > 1.005) beamReview++;
  }
  add(
    "beams-capacity",
    "Beams: bars and section carry the moments and shear",
    "الكمرات: التسليح والقطاع يقاومان العزوم والقص",
    beamFail ? "fail" : beamReview ? "review" : "pass",
    `${allBeams.length} beams on ${floorsAll.length} floor plan${floorsAll.length === 1 ? "" : "s"} (${floorsAll.map((f) => f.key).join(", ")}), failing ${beamFail}${failedOn.size ? ` on ${[...failedOn].join(", ")}` : ""}, at the limit ${beamReview}, highest demand/capacity ${worst.toFixed(2)}`,
  );

  // 2b. Statics of every beam: whatever the analysis, the free moment wL²/8 must
  // be carried between the span and the supports (sagging + hogging ≥ wL²/8;
  // with one hogging value per beam, sagging + hogging is the most it can be).
  let staticsLow = 0, staticsWorst = Infinity;
  for (const b of allBeams) {
    if (b.analysis !== "frame") continue;
    const L = b.length / 1000;
    const free = (b.wu * L * L) / 8;
    if (free <= 0) continue;
    const r = (b.mPos + b.mNeg) / free;
    staticsWorst = Math.min(staticsWorst, r);
    if (r < 0.98) staticsLow++;
  }
  if (Number.isFinite(staticsWorst))
    add(
      "beams-statics",
      "Beams: span + support moments carry the free moment wL²/8 (statics of the analysis)",
      "الكمرات: عزم البحر + عزم الركيزة يوازنان العزم الحر wL²/8 (اتزان التحليل)",
      staticsLow ? "fail" : "pass",
      `${allBeams.filter((b) => b.analysis === "frame").length} analysed beams, below wL²/8: ${staticsLow}, lowest (M+ + M−)/(wL²/8) = ${staticsWorst.toFixed(2)}`,
    );

  // 2c. Beam stiffness: span / depth against the code's limits for beams
  // without a deflection calculation. Beyond them the design's own deflection
  // calculation must say it is fine — else an engineer looks.
  let slenderBeams = 0, deflFail = 0;
  // the limit of the project's code: L/250 on the whole, or L/480 under walls and L/240 elsewhere on what comes after them
  const [walled, plain] = [deflectionLimits(true).total, deflectionLimits(false).total];
  const sag = (L: string) => (walled === plain ? `${L}/${plain}` : `${L}/${walled} – ${L}/${plain}`);
  for (const f of floorsAll) {
   const cont = new Map(f.layout.beams.map((b) => [b.id, Number(b.contStart) + Number(b.contEnd)]));
   for (const b of f.design.beams) {
    // the Egyptian code's own table, by the beam's kind and its steel (ECP 203-2025 Table 4-10; it was the American table: P-286)
    const ends = (cont.get(b.id) ?? 0) as 0 | 1 | 2;
    const limit = family === "ECP" ? spanDepthLimit(b.hidden ? "ribbed" : "beam", ends, inputs.fy) : [SPAN_DEPTH.simple, SPAN_DEPTH.oneEnd, SPAN_DEPTH.bothEnds][ends];
    if (b.length / b.h > limit) slenderBeams++;
    if (b.deflection && !b.deflection.ok) deflFail++;
   }
  }
  add(
    "beams-deflection",
    `Beams: stiff enough (span/depth, deflection ≤ ${sag("L")})`,
    `الكمرات: جساءة كافية (البحر/العمق، والترخيم ≤ ${sag("البحر")})`,
    deflFail ? "review" : "pass",
    `${allBeams.length} beams, beyond span/depth ${slenderBeams} (checked by calculation), deflection over ${sag("L")} ${deflFail}`,
  );

  // 3. Columns: axial capacity and steel ratio limits.
  let colFail = 0, colReview = 0;
  for (const c of design.columns) {
    const ac = c.b * c.t, rho = c.bars.area / ac;
    const cap = columnAxial(inputs.fcu, inputs.fy, ac, c.bars.area); // code value from the library, not the designer
    // the least steel of the code in force (ECP 0.8 %, ACI 1 %, EC2 0.2 % and 0.10 NEd / fyd)
    const least = Math.max(COLUMN_MIN_STEEL * ac, family === "EC" ? (0.1 * c.pu * 1000) / fyd(inputs.fy) : 0);
    if (!c.ok || c.pu > cap * 1.02 || rho > 0.04 || c.bars.area < least * 0.98) colFail++;
    else if (rho < COLUMN_MIN_STEEL - 1e-6 || rho > 0.03) colReview++;
  }
  add(
    "columns-capacity",
    `Columns: axial capacity and steel ratio ${COLUMN_MIN_STEEL * 100}–4 %`,
    `الأعمدة: الحمل المحوري ونسبة التسليح ${COLUMN_MIN_STEEL * 100}–4%`,
    colFail ? "fail" : colReview ? "review" : "pass",
    `${design.columns.length} columns, failing ${colFail}, unusual steel ratio ${colReview}`,
  );

  // 4. Slabs: span / thickness and minimum steel.
  let slabReview = 0, slabFail = 0;
  for (const s of allSlabs) {
    if (!s.ok) slabFail++;
    else if (s.kind !== "ribbed" && s.la / s.thickness > 45) slabReview++;
  }
  add(
    "slabs",
    "Slabs: designed, span/thickness ≤ 45",
    "البلاطات: مصمَّمة، والبحر/السُمك ≤ 45",
    slabFail ? "fail" : slabReview ? "review" : "pass",
    `${allSlabs.length} panels, failing ${slabFail}, slender ${slabReview}, thickness ${floorsAll.map((f) => `${f.key} ${f.design.slabThickness}`).join(", ")} mm`,
  );

  // 4b. Ribs of hourdi slabs, by plain statics: the bottom bars carry wL²/12 of
  // a continuous rib (wL²/8 of a simply supported one), the top over a
  // continuous support wL²/10, lever arm 0.9 d.
  let ribFail = 0, ribs = 0;
  for (const f of floorsAll) for (const s of f.design.slabs) {
    if (s.kind !== "ribbed" || !s.rib) continue;
    const p = f.layout.slabs.find((q) => q.id === s.id);
    if (!p) continue;
    ribs++;
    const wx = p.max.x - p.min.x, wy = p.max.y - p.min.y;
    const shortIsX = wx <= wy;
    const L = s.la / 1000, r = s.lb / s.la;
    const share = s.rib.dir === "both" ? r ** 4 / (1 + r ** 4) : 1;
    const w = share * s.wu * (s.rib.spacing / 1000);
    const goesOn = (dir: "X" | "Y") => ([0, 1] as const).filter((e) => ribGoesOn(p, dir, e, f.layout.slabs, runsOf(f.design.slabs, f.layout.slabs))).length;
    const over = (dir: "X" | "Y") => (dir === "X" ? p.cont.left || p.cont.right : p.cont.bottom || p.cont.top);
    const d = s.thickness - 30;
    // capacity with the rectangular stress block: the 50 cm flange in compression
    // for the span (lever ≈ 0.97 d), the 10 cm web over the supports
    const cap = (as: number, width: number) => {
      const a = (as * fyd(inputs.fy)) / (stressBlock(inputs.fcu) * width);
      return (as * fyd(inputs.fy) * Math.max(0.5 * d, d - a / 2)) / 1e6;
    };
    const topArea = s.rib.topBar?.area ?? 0;
    // over the supports the compression is in the web — or in the whole width where
    // the blocks stop short of the beam (a solid zone wider than the usual 30 cm)
    const topWidth = (dir: "X" | "Y") => (Math.min(...ribEnds(dir).map((k) => solidFrom(s.rib!, k))) > 300 ? s.rib!.spacing : s.rib!.width);
    // each direction the ribs run, with its own share, span and ends
    const ways: ["X" | "Y", number, number][] = [[shortIsX ? "X" : "Y", w, L]];
    if (s.rib.dir === "both") ways.push([shortIsX ? "Y" : "X", (1 - share) * s.wu * (s.rib.spacing / 1000), s.lb / 1000]);
    if (ways.some(([dir, q, l]) => cap(s.bottomShort.area, s.rib!.spacing) < (0.95 * q * l * l) / [8, 10, 12][goesOn(dir)] || (over(dir) && cap(topArea, topWidth(dir)) < (0.95 * q * l * l) / 10))) ribFail++;
  }
  if (ribs)
    add(
      "ribs",
      "Hourdi ribs: bottom bars for the span, top bars over the beams",
      "أعصاب الهوردي: التسليح السفلي للبحر، والعلوي فوق الكمرات",
      ribFail ? "fail" : "pass",
      `${ribs} panels, failing ${ribFail}`,
    );

  // 4b'. Flat slabs: punching at every column of every floor, as the design found it. (A column that failed was a
  // warning only: the slabs' item above looks at bending, and no item held the result — P-288.)
  {
    const rows = floorsAll.flatMap((f) => (f.design.punching ?? []).map((p) => ({ f: f.key, p }))), bad = rows.filter((r) => !r.p.ok);
    if (rows.length)
      add(
        "punching",
        rows.every((r) => r.p.ribs) ? "Hollow-block slabs: punching round the columns inside a panel" : "Flat slabs: punching shear at every column",
        rows.every((r) => r.p.ribs) ? "بلاطات الهوردي: القص الثاقب حول الأعمدة الواقفة داخل باكية" : "البلاطات اللاكمرية: القص الثاقب عند كل عمود",
        bad.length ? "fail" : "pass",
        `${rows.length} columns on ${new Set(rows.map((r) => r.f)).size} floor plans, failing ${bad.length}${bad.length ? `: ${bad.slice(0, 8).map((r) => `${r.p.id} ${r.f} ${r.p.ratio}`).join(", ")}${bad.length > 8 ? ` +${bad.length - 8}` : ""}` : ""}, highest stress / strength ${Math.max(...rows.map((r) => r.p.ratio))}`,
      );
  }

  // 4c. The hollow floor's own weight, worked out apart: the floor as if all solid, less its blocks where the sheet
  // draws them (between the real beams), against what its slabs and beams were designed for. The load balance above
  // cannot see a wrong weight: it adds up the design's own.
  let solidAll = 0, counted = 0;
  for (const f of floorsAll) {
    if (!f.design.slabs.some((s) => s.rib)) continue;
    const beamOf = new Map(f.design.beams.map((b) => [b.id, b]));
    for (const p of f.layout.slabs) {
      const s = f.design.slabs.find((q) => q.id === p.id);
      if (!s?.rib || p.poly) continue;
      const wx = (p.max.x - p.min.x) / 1000, wy = (p.max.y - p.min.y) / 1000, A = wx * wy;
      const h = beamHalves(f.layout, f.design, p), gap = (k: "left" | "right" | "bottom" | "top") => Math.max(solidFrom(s.rib!, k), h[k] + 100) / 1000;
      const bx = wx - gap("left") - gap("right"), by = wy - gap("bottom") - gap("top");
      const blocks = bx < 0.6 || by < 0.6 ? 0 : (bx * by - headsInBlocks(p, s.rib.heads, (k) => gap(k) * 1000) / 1e6) * (s.rib.dir === "both" ? 0.64 : 0.8) * (s.rib.blockH / 1000); // m³
      solidAll += A * (s.thickness / 1000) * CONCRETE_UNIT - blocks * (CONCRETE_UNIT - 8);
      counted += A * ribbedWeight(s);
      // the inner half of the beams along its sides
      for (const bm of f.layout.beams) {
        const b = beamOf.get(bm.id);
        if (!b?.fill) continue;
        const X = bm.axis === "X", at = X ? bm.a.y : bm.a.x;
        const on = Math.min(X ? p.max.x : p.max.y, Math.max(X ? bm.a.x : bm.a.y, X ? bm.b.x : bm.b.y)) - Math.max(X ? p.min.x : p.min.y, Math.min(X ? bm.a.x : bm.a.y, X ? bm.b.x : bm.b.y));
        if (on > 0 && [X ? p.min.y : p.min.x, X ? p.max.y : p.max.x].some((e) => Math.abs(e - at) <= 50)) counted += (on / 1000) * (b.b / 2000) * b.fill;
      }
    }
  }
  if (solidAll > 0) {
    const r = counted / solidAll;
    add(
      "hourdi-weight",
      "Hourdi floor's own weight: concrete and blocks as drawn against the design's load",
      "وزن سقف الهوردي: الخرسانة والبلوك كما رُسما مقابل الحمل المستخدم في التصميم",
      r >= 0.97 ? "pass" : r >= 0.93 ? "review" : "fail",
      `design ${Math.round(counted)} kN / drawn ${Math.round(solidAll)} kN = ${pct(r)} (at least 97%)`,
    );
  }

  // 5. Quantities in the usual range (catches unit and modelling errors).
  const area = design.slabs.reduce((s, p) => s + (p.la / 1000) * (p.lb / 1000), 0);
  const cPerM2 = area > 0 ? design.quantities.concrete / area : 0;
  const kgPerM3 = design.quantities.concrete > 0 ? (design.quantities.steel * 1000) / design.quantities.concrete : 0;
  // hollow-block slabs use far less concrete than solid ones
  const cMin = design.system === "hourdi" ? 0.1 : 0.15;
  const qOk = cPerM2 >= cMin && cPerM2 <= 0.7 && kgPerM3 >= 50 && kgPerM3 <= 260;
  add(
    "quantities",
    "Quantities in the usual range",
    "الكميات في المدى المعتاد",
    qOk ? "pass" : "review",
    `concrete ${cPerM2.toFixed(2)} m³/m² (usual ${cMin}–0.70), steel ${Math.round(kgPerM3)} kg/m³ (usual 50–260)`,
  );

  // 6. Earthquake: base shear ratio and storey forces adding up.
  const L = design.lateral;
  if (L) {
    const sum = L.storeys.reduce((s, f) => s + f.fx, 0);
    const ratioW = L.weight > 0 ? L.baseShearSeismic / L.weight : 0;
    const closes = Math.abs(sum - L.baseShearSeismic) <= Math.max(2, 0.02 * L.baseShearSeismic);
    add(
      "seismic",
      "Earthquake: base shear / weight and storey forces add up",
      "الزلازل: قص القاعدة / الوزن، ومجموع قوى الأدوار",
      !closes ? "fail" : ratioW >= 0.02 && ratioW <= 0.3 ? "pass" : "review",
      `Fb/W = ${pct(ratioW)} (usual 2–30%), Σ storey forces ${Math.round(sum)} vs Fb ${L.baseShearSeismic} kN`,
    );
  }

  // 10. The whole building in 3-D (as ETABS / SAP2000): equilibrium, and the design ≥ 95 % of its forces
  const m3 = design.model3d;
  if (m3) {
    const a = m3.after, b = m3.before;
    const under = a.columns.under + a.beamsPos.under + a.beamsNeg.under + a.beamsShear.under;
    const minBefore = Math.min(b.columns.min, b.beamsPos.min, b.beamsNeg.min, b.beamsShear.min);
    add(
      "model-3d",
      "3-D analysis of the whole building (as ETABS / SAP2000): equilibrium, design ≥ 95 % of its forces",
      "تحليل ثلاثي الأبعاد للمبنى كاملاً (كما في ETABS / SAP2000): الاتزان، والتصميم ≥ 95% من قواه",
      // (the reactions can only equal the loads that are in the model: what of the slabs' load is not in it is asked apart)
      Math.abs(m3.equilibrium - 1) > 0.001 || m3.failed.length || (m3.unplaced?.share ?? 0) > LOST_LOAD ? "fail" : under ? "review" : "pass",
      `${m3.dof} DOF, reactions / loads = ${m3.equilibrium.toFixed(4)}; before the check: lowest design/3-D ${pct(minBefore)}; ` +
        `raised by the check: ${[...m3.upgraded.columns, ...m3.upgraded.beams].join(", ") || "none"}; after: ${a.columns.count} columns, ${a.beamsPos.count} beams, all ≥ 95%${under ? ` except ${under}` : ""}${m3.unplaced ? `; slabs' load that reached no beam: ${(100 * m3.unplaced.share).toFixed(1)}% (${m3.unplaced.slabs.join(", ")})` : ""}`,
    );
  }

  // 11. Inside the 3-D analysis: every load pattern and every storey in equilibrium (stability.ts)
  const sb = m3?.stability;
  if (sb) {
    add(
      "equilibrium",
      "Equilibrium of every load pattern and every storey",
      "اتزان كل حالة تحميل وكل دور",
      sb.worstPattern > 0.005 || sb.worstStorey > 0.01 ? "fail" : "pass",
      `reactions / applied: ${sb.patterns.map((p) => `${p.pattern} ${p.ratio.toFixed(4)}`).join(", ")}; storeys: columns' axial / loads above from ${Math.min(...sb.storeys.map((s) => s.axialBalance)).toFixed(4)} to ${Math.max(...sb.storeys.map((s) => s.axialBalance)).toFixed(4)} (tolerance 0.5% and 1%)`,
    );
    // 12. Second-order effects: the stability coefficient of every storey, by the code's own rule
    add(
      "second-order",
      "Second-order effects (P-Δ): stability coefficient of every storey",
      "تأثيرات الدرجة الثانية (P-Δ): معامل الاستقرار لكل دور",
      // the factor of the code is applied to the design (design.ts); past its range a true second-order analysis is asked for
      sb.verdict === "unstable" ? "fail" : sb.verdict === "none" || (sb.verdict === "amplify" && !!design.lateral?.secondOrder) ? "pass" : "review",
      `theta max ${sb.theta} at ${sb.at} (${sb.rule}; drift factor ${sb.driftFactor}); no effect to ${sb.limits.ignore}, amplify to ${sb.limits.amplify}, limit ${sb.limits.max}` +
        (sb.verdict === "amplify" || sb.verdict === "second-order"
          ? (sb.verdict === "second-order" ? "; a second-order analysis is required" : "") +
            (design.lateral?.secondOrder ? `; seismic shears and moments multiplied by ${design.lateral.secondOrder.x} along X and ${design.lateral.secondOrder.y} along Y (applied to the columns and walls)` : `; the seismic effects are to be multiplied by ${sb.amplification} (not applied by the platform)`) : sb.verdict === "unstable" ? "; the storey is too soft to carry the weight above it: stiffen the structure" : ""),
    );
  }
  // …and a building the 3-D analysis did not run on must not look as if it had passed it
  if (!m3 && design.lateral) {
    const mech = design.warnings.includes("3d-skipped"), large = design.warnings.some((w) => w.startsWith("3d-too-large")), geo = design.warnings.some((w) => w.startsWith("geometry-failed"));
    add(
      "model-3d",
      "3-D analysis of the whole building (as ETABS / SAP2000): equilibrium, design ≥ 95 % of its forces",
      "تحليل ثلاثي الأبعاد للمبنى كاملاً (كما في ETABS / SAP2000): الاتزان، والتصميم ≥ 95% من قواه",
      large ? "review" : "fail",
      mech ? "not analysed: the model is a mechanism (part of the floor stands on no column)" : geo ? "not analysed: the geometry check failed" : large ? "not analysed: the model is too large for the browser" : "not analysed",
    );
  }

  const counts: Record<ValidationStatus, number> = { pass: 0, review: 0, fail: 0 };
  for (const it of items) counts[it.status]++;
  return { items, counts };
}
