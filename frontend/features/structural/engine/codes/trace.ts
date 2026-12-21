// Calculation records: every result of a design run, tied to the code rule
// that produced it, with its inputs, outputs and the check verdict. The
// calculation report and the review screen are built from these records
// only, so nothing appears in a report that the engine did not compute.
import type { DesignInputs, DesignResult } from "../types";
import type { CalcRecord } from "./types";
import { ECP203_RULES } from "./ecp203";
import { CANTILEVER, STAIR, columnAxial, concreteE, family, profileId, shearQmax, withCode } from "./active";
import { ACI318_RULES, SBC304_RULES } from "./aci318";
import { ASCE7_RULES, SBC301_RULES } from "./sbc301";
import { EN1992_RULES } from "./en1992";
import { EN1998_RULES } from "./en1998";

const concreteRules = () => (profileId === "US" ? ACI318_RULES : profileId === "UK" ? EN1992_RULES : SBC304_RULES);
const loadRules = () => (profileId === "US" ? ASCE7_RULES : SBC301_RULES);
type AciKey = keyof typeof ACI318_RULES;
/** the rule of the code in force: SBC 304, ACI 318 or EN 1992 where it has its own, else the platform's method rule */
const pick = (ecp: { id: string }, aci?: AciKey) => (family !== "ECP" && aci ? concreteRules()[aci].id : ecp.id);
import { ECP201, ECP201_RULES } from "./ecp201";
import { biaxialUse, momentCovered } from "../gravityMoments";

const r2 = (v: number) => Math.round(v * 100) / 100;

/** The heaviest member of every type (what the schedule is designed for). */
function worstOfType<T extends { type: string }>(items: T[], key: (t: T) => number): T[] {
  const m = new Map<string, T>();
  for (const it of items) if (!m.has(it.type) || key(it) > key(m.get(it.type)!)) m.set(it.type, it);
  return [...m.values()].sort((a, b) => a.type.localeCompare(b.type, "en", { numeric: true }));
}

export function traceDesign(design: DesignResult, inputs: DesignInputs) : CalcRecord[] {
  return withCode(inputs.profile, () => traceDesignImpl(design, inputs));
}

function traceDesignImpl(design: DesignResult, inputs: DesignInputs): CalcRecord[] {
  const out: CalcRecord[] = [];

  // Loads
  out.push({
    rule: pick(ECP203_RULES.gravityCombo, "loads"),
    subject: { en: "typical floor slab", ar: "بلاطة الدور المتكرر" },
    inputs: { finishes: inputs.floorCover, live: inputs.liveLoad, slab: design.slabThickness },
    output: { wu: r2(design.slabs[0]?.wu ?? 0) },
  });

  // Gravity analysis: how the beam and column moments were found
  if (design.analysis) {
    const framed = design.beams.filter((b) => b.analysis === "frame");
    out.push({
      rule: ECP203_RULES.frameAnalysis.id,
      subject: { en: "typical floor", ar: "الدور المتكرر" },
      inputs: { E: Math.round(concreteE(inputs.fcu)), H: inputs.floorHeight, frames: design.analysis.frames },
      output: {
        solves: design.analysis.solves,
        beams: `${framed.length} / ${design.beams.length}`,
        "max M+": r2(Math.max(0, ...framed.map((b) => b.mPos))),
        "max M−": r2(Math.max(0, ...framed.map((b) => b.mNeg))),
      },
    });
  }

  // The whole building in 3-D: equilibrium, and how close the design came to its forces
  const m3 = design.model3d;
  if (m3) {
    const a = m3.after, b = m3.before;
    out.push({
      rule: ECP203_RULES.analysis3d.id,
      subject: { en: "whole building", ar: "المبنى كله" },
      inputs: { DOF: m3.dof, storeys: inputs.floors, "drift X": m3.drift.x, "drift Y": m3.drift.y },
      output: {
        "reactions/loads": m3.equilibrium,
        "columns min (before)": b.columns.min,
        "beams M+ min (before)": b.beamsPos.min,
        "beams M− min (before)": b.beamsNeg.min,
        raised: [...m3.upgraded.columns, ...m3.upgraded.beams].join(" ") || "—",
      },
      check: { demand: 0.95, capacity: Math.min(a.columns.min, a.beamsPos.min, a.beamsNeg.min), unit: "design/3-D", ok: !m3.failed.length && Math.min(a.columns.min, a.beamsPos.min, a.beamsNeg.min) >= 0.95 - 1e-9 },
    });
  }

  // Columns: axial capacity of the governing member of each type
  for (const c of worstOfType(design.columns, (k) => k.pu)) {
    const cap = columnAxial(inputs.fcu, inputs.fy, c.b * c.t, c.bars.area);
    out.push({
      rule: pick(ECP203_RULES.columnAxial, "column"),
      subject: { en: `column ${c.type} (${c.id}), lowest floor`, ar: `العمود ${c.type} (${c.id})، أسفل دور` },
      inputs: { b: c.b, t: c.t, fcu: inputs.fcu, fy: inputs.fy, As: Math.round(c.bars.area), bars: c.bars.label },
      output: { Pu: Math.round(c.pu), capacity: Math.round(cap) },
      check: { demand: Math.round(c.pu), capacity: Math.round(cap), unit: "kN", ok: c.pu <= cap + 1e-6 },
    });
  }

  // Edge / corner columns: axial load + gravity moments (biaxial at corners),
  // the governing member of each type, on its final section and bars
  const bending = design.columns.filter((c) => c.gravity && (c.gravity.dX > 0 || c.gravity.dY > 0) && c.gravity.position !== "interior");
  for (const c of worstOfType(bending, (k) => (k.gravity!.dX + k.gravity!.dY) / Math.max(1, k.b * k.t))) {
    const g = c.gravity!;
    const long = Math.max(c.b, c.t), short = Math.min(c.b, c.t);
    const dx = g.xIsLong ? long : short, dy = g.xIsLong ? short : long;
    // within the minimum eccentricity the axial formula is the check (record shows 0)
    const use = momentCovered(dx, dy, c.pu, g.dX, g.dY) ? 0 : biaxialUse(dx, dy, c.bars.area, c.pu, g.dX, g.dY, inputs.fcu, inputs.fy);
    out.push({
      rule: ECP203_RULES.columnGravityMoment.id,
      subject: {
        en: `column ${c.type} (${c.id}), ${g.position}, lowest floor`,
        ar: `العمود ${c.type} (${c.id})، ${g.position === "corner" ? "ركن" : "طرف"}، أسفل دور`,
      },
      inputs: { b: c.b, t: c.t, Pu: Math.round(c.pu), MX: g.dX, MY: g.dY, bars: c.bars.label, slender: g.slender ? "yes" : "no" },
      output: { "Mx/Mux + My/Muy": Number.isFinite(use) ? r2(use) : "—" },
      check: { demand: Number.isFinite(use) ? r2(use) : 99, capacity: 1, unit: "", ok: use <= 1 + 1e-6 },
    });
  }

  // Beams: shear stress against the code maximum
  const qmax = shearQmax(inputs.fcu);
  for (const b of worstOfType(design.beams, (k) => k.vu)) {
    const d = b.h - 50;
    const qu = (b.vu * 1000) / (b.b * d);
    out.push({
      rule: pick(ECP203_RULES.shearQmax, "shear"),
      subject: { en: `beam ${b.type} (${b.id})`, ar: `الكمرة ${b.type} (${b.id})` },
      inputs: { b: b.b, h: b.h, Vu: Math.round(b.vu), fcu: inputs.fcu },
      output: { qu: r2(qu), qmax: r2(qmax), stirrups: b.stirrups, bottom: b.bottom.label, top: b.top.label },
      check: { demand: r2(qu), capacity: r2(qmax), unit: "N/mm²", ok: qu <= qmax + 1e-9 && b.ok },
    });
  }

  // Beams: long-term deflection of the worst member of each type
  const withDefl = design.beams.filter((b) => b.deflection);
  for (const b of worstOfType(withDefl, (k) => k.deflection!.total / Math.max(1e-9, k.deflection!.allowed))) {
    const dfl = b.deflection!;
    out.push({
      rule: ECP203_RULES.deflection.id,
      subject: { en: `beam ${b.type} (${b.id})${b.hidden ? ", hidden" : ""}`, ar: `الكمرة ${b.type} (${b.id})${b.hidden ? "، مخفية" : ""}` },
      inputs: { b: b.b, h: b.h, L: b.length, bottom: b.bottom.label },
      output: { "δ (mm)": dfl.total, "L/250 (mm)": dfl.allowed },
      check: { demand: dfl.total, capacity: dfl.allowed, unit: "mm", ok: dfl.ok },
    });
  }

  // Stairs: the waist slab of each stair
  for (const s of design.stairs ?? []) {
    out.push({
      rule: ECP203_RULES.stair.id,
      subject: { en: `stair ${s.id}`, ar: `السلم ${s.id}` },
      inputs: { span: s.span, t: s.t, risers: s.risers, riser: s.riser, going: s.going, wu: s.wu },
      output: { Mu: s.mu, main: s.main.label, distribution: s.distribution.label, top: s.top.label },
      check: { demand: s.riser, capacity: STAIR.riserMax, unit: "mm riser", ok: s.ok && !s.notes.includes("stair-riser") },
    });
  }

  // Balconies: cantilever slabs
  for (const c of design.cantilevers ?? []) {
    out.push({
      rule: ECP203_RULES.cantilever.id,
      subject: { en: `balcony ${c.id} on beam ${c.beamId}`, ar: `البلكونة ${c.id} على الكمرة ${c.beamId}` },
      inputs: { L: c.projection, t: c.t, wu: c.wu, parapet: c.parapet },
      output: { Mu: c.mu, top: c.top.label, bottom: c.bottom.label, "beam load (kN/m)": c.beamLoad },
      check: { demand: c.projection / c.t, capacity: CANTILEVER.spanDepth, unit: "L/t", ok: c.ok && c.projection / c.t <= CANTILEVER.spanDepth + 1e-9 },
    });
  }

  // Basement retaining walls
  if (design.basement) {
    const w = design.basement.wall;
    out.push({
      rule: ECP203_RULES.retainingWall.id,
      subject: { en: "basement retaining wall", ar: "الجدار الساند للقبو" },
      inputs: { H: w.H, t: w.t, "p base": w.pBase, surcharge: w.qSur },
      output: { "M base": w.mBase, "M span": w.mSpan, "V base": w.vBase, outside: w.outside.label, inside: w.inside.label },
      check: { demand: w.t, capacity: 600, unit: "mm", ok: w.ok },
    });
    const u = design.basement.uplift;
    if (u)
      out.push({
        rule: ECP203_RULES.uplift.id,
        subject: { en: "water uplift under the basement", ar: "ضغط المياه تحت البدروم" },
        inputs: { "head m": u.head, "area m²": u.area, "floor t": u.floorT, "span m": u.span },
        output: { "uplift kN": u.uplift, "weight kN": u.weight, "safety factor": u.fs, "w net": u.wNet, top: u.top.label, bottom: u.bottom.label },
        check: { demand: Math.round(1.1 * u.uplift), capacity: u.weight, unit: "kN", ok: u.ok },
      });
  }

  // Stair room and tanks on the roof
  const rr = design.roofRoom;
  if (rr) {
    const cols = Object.keys(rr.perColumn);
    out.push({
      rule: ECP203_RULES.roofRoom.id,
      subject: { en: "stair room and tanks on the roof", ar: "غرفة السلم والخزانات على السطح" },
      inputs: { "core m": `${((rr.max.x - rr.min.x) / 1000).toFixed(1)}×${((rr.max.y - rr.min.y) / 1000).toFixed(1)}`, from: rr.source },
      output: { "room kN": rr.room, "tanks kN": rr.tanks, columns: cols.join(" "), "each kN": cols.length ? rr.perColumn[cols[0]] : 0 },
    });
  }

  // Lateral loads
  const L = design.lateral;
  if (L?.ec8) {
    const e = L.ec8, R = EN1998_RULES;
    out.push({ rule: R.ground.id, subject: { en: "site", ar: "الموقع" }, inputs: { agR: e.agR, ground: e.ground }, output: { S: e.S, TC: e.TC } });
    out.push({ rule: R.importance.id, subject: { en: "building", ar: "المبنى" }, inputs: { agR: e.agR, gammaI: L.importance }, output: { ag: Math.round(L.ag * 1000) / 1000, "ag S": Math.round(L.ag * e.S * 1000) / 1000 } });
    if (e.veryLow) {
      out.push({ rule: R.veryLow.id, subject: { en: "building", ar: "المبنى" }, inputs: { "ag S": Math.round(L.ag * e.S * 1000) / 1000 }, output: { seismic: "not required", windX: L.baseShearWind.x, windY: L.baseShearWind.y } });
    } else {
      out.push({ rule: R.behaviour.id, subject: { en: "building", ar: "المبنى" }, inputs: { "ag S": Math.round(L.ag * e.S * 1000) / 1000, walls: L.walls.length ? "yes" : "no" }, output: { class: e.ductility, q: e.q } });
      out.push({ rule: R.period.id, subject: { en: "building", ar: "المبنى" }, inputs: { H: L.height, walls: L.walls.length ? "yes" : "no" }, output: { T1: L.period } });
      out.push({ rule: R.spectrum.id, subject: { en: "building", ar: "المبنى" }, inputs: { T1: L.period, ag: Math.round(L.ag * 1000) / 1000, ground: e.ground, q: e.q }, output: { Sd: L.sd } });
      out.push({ rule: R.baseShear.id, subject: { en: "building", ar: "المبنى" }, inputs: { Sd: L.sd, W: L.weight, lambda: e.lambda }, output: { Fb: L.baseShearSeismic, windX: L.baseShearWind.x, windY: L.baseShearWind.y } });
      out.push({
        rule: R.drift.id,
        subject: { en: "building", ar: "المبنى" },
        inputs: { q: e.q },
        output: { driftX: L.drift.x, driftY: L.drift.y },
        check: { demand: Math.max(L.drift.x, L.drift.y), capacity: L.drift.limit, unit: "h", ok: L.drift.ok },
      });
    }
    out.push({ rule: R.wind.id, subject: { en: "building", ar: "المبنى" }, inputs: { "vb,0": inputs.windSpeed ?? 0, H: L.height }, output: { windX: L.baseShearWind.x, windY: L.baseShearWind.y } });
  } else if (L?.sbc) {
    const s = L.sbc;
    out.push({ rule: (s.given ? loadRules().given : loadRules().site).id, subject: { en: "site", ar: "الموقع" }, inputs: { SS: inputs.ss ?? 0, S1: inputs.s1 ?? 0, site: inputs.siteClass ?? "D" }, output: { SDS: s.sds, SD1: s.sd1 } });
    out.push({ rule: loadRules().sdc.id, subject: { en: "building", ar: "المبنى" }, inputs: { SDS: s.sds, SD1: s.sd1 }, output: { category: s.sdc, system: s.system, R: L.R, Cd: s.Cd } });
    out.push({ rule: loadRules().period.id, subject: { en: "building", ar: "المبنى" }, inputs: { H: L.height, walls: L.walls.length ? "yes" : "no" }, output: { Ta: L.period } });
    out.push({ rule: loadRules().cs.id, subject: { en: "building", ar: "المبنى" }, inputs: { SDS: s.sds, SD1: s.sd1, T: L.period, R: L.R, Ie: L.importance, W: L.weight }, output: { Cs: s.cs, V: L.baseShearSeismic, windX: L.baseShearWind.x, windY: L.baseShearWind.y } });
    out.push({
      rule: loadRules().drift.id,
      subject: { en: "building", ar: "المبنى" },
      inputs: { Cd: s.Cd, Ie: L.importance },
      output: { driftX: L.drift.x, driftY: L.drift.y },
      check: { demand: Math.max(L.drift.x, L.drift.y), capacity: L.drift.limit, unit: "h", ok: L.drift.ok },
    });
  } else if (L) {
    out.push({
      rule: ECP201_RULES.ag.id,
      subject: { en: "site", ar: "الموقع" },
      inputs: { zone: String(L.zone) },
      output: { ag: L.ag },
    });
    out.push({
      rule: ECP201_RULES.period.id,
      subject: { en: "building", ar: "المبنى" },
      inputs: { H: L.height, Ct: L.walls.length ? ECP201.Ct.walls : ECP201.Ct.frame },
      output: { T1: L.period },
    });
    out.push({
      rule: ECP201_RULES.spectrum.id,
      subject: { en: "building", ar: "المبنى" },
      inputs: { T1: L.period, ag: L.ag, gammaI: L.importance, R: L.R, soil: L.soil },
      output: { Sd: L.sd },
    });
    out.push({
      rule: ECP201_RULES.baseShear.id,
      subject: { en: "building", ar: "المبنى" },
      inputs: { Sd: L.sd, W: L.weight },
      output: { Fb: L.baseShearSeismic, windX: L.baseShearWind.x, windY: L.baseShearWind.y },
    });
    out.push({
      rule: ECP201_RULES.drift.id,
      subject: { en: "building", ar: "المبنى" },
      inputs: { R: L.R, nu: ECP201.drift.nu },
      output: { driftX: L.drift.x, driftY: L.drift.y },
      check: { demand: Math.max(L.drift.x, L.drift.y), capacity: L.drift.limit, unit: "h", ok: L.drift.ok },
    });
    out.push({
      rule: ECP201_RULES.staticLimits.id,
      subject: { en: "building", ar: "المبنى" },
      inputs: { T1: L.period, floors: inputs.floors },
      output: { allowed: L.needsDynamic ? "no" : "yes", reasons: L.reasons.join(", ") || "—" },
      check: { demand: L.needsDynamic ? 1 : 0, capacity: 0, unit: "", ok: !L.needsDynamic },
    });
  }
  if (L) {
    for (const w of L.walls) {
      const qu = (w.vu * 1000) / (0.8 * w.length * w.thickness);
      out.push({
        rule: pick(ECP203_RULES.shearQmax, "shear"),
        subject: { en: `shear wall ${w.id}`, ar: `الحائط الخرساني ${w.id}` },
        inputs: { t: w.thickness, L: w.length, Vu: w.vu, Mu: w.mu },
        output: { qu: r2(qu), web: w.web, ends: w.ends, flexure: w.notes.includes("flexure") ? "not enough" : "ok" },
        check: { demand: r2(qu), capacity: r2(qmax), unit: "N/mm²", ok: w.ok },
      });
    }
  }
  return out;
}
