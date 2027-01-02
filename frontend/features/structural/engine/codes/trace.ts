// Calculation records: every result of a design run, tied to the code rule
// that produced it, with its inputs, outputs and the check verdict. The
// calculation report and the review screen are built from these records
// only, so nothing appears in a report that the engine did not compute.
import type { DesignInputs, DesignResult } from "../types";
import type { CalcRecord } from "./types";
import { ECP203_RULES } from "./ecp203";
import { BEAM_COVER, STAIR, balconySpanDepth, upliftSafety, columnAxial, concreteE, family, fyd, lapDiameters, profileId, shearQmax, stressBlock, blockDepthRatio, cMaxRatio, withCode } from "./active";
import { ACI318_RULES, ACI_OWN_RULES, SBC304_RULES, SBC_OWN_RULES, type OwnKey } from "./aci318";
import { ASCE7_RULES, SBC301_RULES } from "./sbc301";
import { EN1992_RULES } from "./en1992";
import { EN1998_RULES } from "./en1998";
import { METHOD_RULES, type MethodKey } from "./methods";

const concreteRules = () => (profileId === "US" ? ACI318_RULES : profileId === "UK" ? EN1992_RULES : SBC304_RULES);
const loadRules = () => (profileId === "US" ? ASCE7_RULES : SBC301_RULES);
type AciKey = keyof typeof ACI318_RULES;
/** the rule of the code in force: SBC 304, ACI 318 or EN 1992 where it has its own, else the platform's method rule */
const pick = (ecp: { id: string }, aci: AciKey) => (family !== "ECP" ? concreteRules()[aci].id : ecp.id);
/** a calculation the project's code has no rule for here: said as what it is, never under the Egyptian code's name alone (methods.ts) */
const method = (k: MethodKey) => {
  if (family === "ECP") return ECP203_RULES[k].id;
  const own = family === "ACI" ? (profileId === "US" ? ACI_OWN_RULES : SBC_OWN_RULES) : null;
  return own && k in own ? own[k as OwnKey].id : METHOD_RULES[k].id;
};
import { ECP201, ECP201_RULES } from "./ecp201";
import { NO_WALL } from "../bracing";
import { solidFrom } from "../hourdi";
import { biaxialUse, momentCovered } from "../gravityMoments";
import { builtFloors } from "../floorSet";
import { beamStirrups, shearCapacity, shearDepth } from "../stirrups";
import { MID_SHEAR, middleStirrups } from "../stirrupZones";
import { designTwist } from "../torsion";

const r2 = (v: number) => Math.round(v * 100) / 100;
const r4 = (v: number) => Math.round(v * 10000) / 10000;

/** The heaviest member of every type (what the schedule is designed for). */
function worstOfType<T extends { type: string }>(items: T[], key: (t: T) => number): T[] {
  const m = new Map<string, T>();
  for (const it of items) if (!m.has(it.type) || key(it) > key(m.get(it.type)!)) m.set(it.type, it);
  return [...m.values()].sort((a, b) => a.type.localeCompare(b.type, "en", { numeric: true }));
}

export function traceDesign(design: DesignResult, inputs: DesignInputs) : CalcRecord[] {
  return withCode(inputs.profile, () => traceDesignImpl(design, inputs));
}

/** A stair's riser between its two limits. Outside them the storey's height or the steps drawn are in question, not the slab's strength. */
function stairCheck(s: NonNullable<DesignResult["stairs"]>[number]): CalcRecord["check"] {
  const off = s.notes.includes("stair-riser"), strong = s.ok && s.landingBeam.ok, low = off && s.riser < STAIR.riserMin;
  return { demand: s.riser, capacity: low ? STAIR.riserMin : STAIR.riserMax, unit: "mm riser", ok: strong && !off, ...(low ? { least: true } : {}), ...(off && strong ? { ask: true } : {}) };
}

function traceDesignImpl(design: DesignResult, inputs: DesignInputs): CalcRecord[] {
  const out: CalcRecord[] = [];

  // Loads
  // every floor the building has, with its own loads (a plan met twice — a mezzanine again above — is recorded once)
  const floors = builtFloors(design, inputs).filter((f, i, all) => all.findIndex((g) => g.beams === f.beams && g.slabs === f.slabs) === i);
  for (const f of floors) {
    const s = f.slabs[0];
    out.push({
      rule: pick(ECP203_RULES.gravityCombo, "loads"),
      subject: f.title,
      inputs: { finishes: f.finishes, live: f.live, slab: s?.thickness ?? f.slabThickness },
      output: { wu: r2(s?.wu ?? 0) },
    });
  }

  // Gravity analysis: how the beam and column moments were found
  if (design.analysis) {
    const framed = design.beams.filter((b) => b.analysis === "frame");
    out.push({
      rule: method("frameAnalysis"),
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
      rule: method("analysis3d"),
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

  // Inside the 3-D analysis: every pattern and every storey in equilibrium, and the storeys' second-order stability
  const sb = m3?.stability;
  if (sb) {
    out.push({
      rule: method("equilibrium"),
      subject: { en: "3-D analysis: load patterns and storeys", ar: "التحليل ثلاثي الأبعاد: حالات التحميل والأدوار" },
      inputs: { patterns: sb.patterns.length, storeys: sb.storeys.length },
      output: { ...Object.fromEntries(sb.patterns.map((p) => [`${p.pattern} reacted/applied`, p.ratio])), "storeys axial/loads (worst off 1)": r4(sb.worstStorey) },
      check: { demand: r4(Math.max(sb.worstPattern, sb.worstStorey / 2)), capacity: 0.005, unit: "off 1.000", ok: sb.worstPattern <= 0.005 && sb.worstStorey <= 0.01 },
    });
    const at = sb.storeys.find((s) => `${s.name} X` === sb.at || `${s.name} Y` === sb.at);
    const dirX = sb.at.endsWith("X");
    out.push({
      rule: (family === "EC" ? EN1998_RULES.secondOrder : family === "ACI" ? loadRules().secondOrder : ECP201_RULES.secondOrder).id,
      subject: { en: `storey ${sb.at}`, ar: `الدور ${sb.at}` },
      inputs: at ? { "P kN": at.Ptheta, "V kN": dirX ? at.Vx : at.Vy, "h m": at.height, "elastic drift mm": dirX ? at.dx : at.dy, "drift factor": sb.driftFactor } : {},
      output: { theta: sb.theta, verdict: sb.verdict, "1/(1−θ)": sb.amplification, "applied to the design": design.lateral?.secondOrder ? `yes: × ${design.lateral.secondOrder.x} along X, × ${design.lateral.secondOrder.y} along Y` : sb.verdict === "none" ? "not needed" : "no" },
      check: { demand: sb.theta, capacity: sb.limits.max, unit: "θ", ok: sb.verdict !== "unstable" },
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
  const bending = design.columns.filter((c) => c.gravity && (c.gravity.dX > 0 || c.gravity.dY > 0) && (c.gravity.position !== "interior" || !!design.sway));
  if (design.sway) {
    const s = design.sway, said = (w: "X" | "Y") => (s.alpha[w] >= NO_WALL ? "no concrete walls" : r2(s.alpha[w]));
    out.push({
      rule: ECP203_RULES.columnSlenderness.id,
      subject: { en: "the building held sideways by concrete walls, or not (then every column takes its storey's displacement)", ar: "تقييد المبنى جانبياً بحوائط خرسانية (وفي غير المقيد يأخذ كل عمود إزاحة الدور)" },
      inputs: { "α X": said("X"), "α Y": said("Y"), "α limit": r2(s.alpha.limit), H: s.height },
      output: { X: s.X ? "unbraced" : "braced", Y: s.Y ? "unbraced" : "braced", ...(s.X ? { "δav X mm": Math.max(s.X.addLow, s.X.addTypical) } : {}), ...(s.Y ? { "δav Y mm": Math.max(s.Y.addLow, s.Y.addTypical) } : {}) },
    });
  }
  for (const c of worstOfType(bending, (k) => (k.gravity!.dX + k.gravity!.dY) / Math.max(1, k.b * k.t))) {
    const g = c.gravity!;
    const long = Math.max(c.b, c.t), short = Math.min(c.b, c.t);
    const dx = g.xIsLong ? long : short, dy = g.xIsLong ? short : long;
    // within the minimum eccentricity the axial formula is the check (record shows 0)
    const use = momentCovered(dx, dy, c.pu, g.dX, g.dY) ? 0 : biaxialUse(dx, dy, c.bars.area, c.pu, g.dX, g.dY, inputs.fcu, inputs.fy);
    out.push({
      rule: method("columnGravityMoment"),
      subject: {
        en: `column ${c.type} (${c.id}), ${g.position}, lowest floor`,
        ar: `العمود ${c.type} (${c.id})، ${g.position === "corner" ? "ركن" : g.position === "interior" ? "داخلي" : "طرف"}، أسفل دور`,
      },
      inputs: { b: c.b, t: c.t, Pu: Math.round(c.pu), MX: g.dX, MY: g.dY, bars: c.bars.label, slender: g.slender ? "yes" : "no" },
      output: { "Mx/Mux + My/Muy": Number.isFinite(use) ? r2(use) : "—" },
      check: { demand: Number.isFinite(use) ? r2(use) : 99, capacity: 1, unit: "", ok: use <= 1 + 1e-6 },
    });
  }

  // Beams: shear stress against the code maximum
  const qmax = shearQmax(inputs.fcu);
  // a beam no section carries has no forces of its own: said for what stopped it, with what the last section tried had to
  // carry. (It was written as a shear stress of 0 against the maximum, "failing": P-221.)
  for (const f of floors) for (const b of f.beams.filter((k) => k.failed && !k.ok)) {
    const x = b.failed!, d = shearDepth(x.h), shear = x.by === "shear", dd = x.h - BEAM_COVER - 18, a = blockDepthRatio(inputs.fcu) * cMaxRatio(inputs.fy) * dd;
    // the most the stirrups may carry at their closest: often below the concrete's own maximum
    let q = qmax;
    while (shear && q > 0.1 && beamStirrups(q, x.b, d, inputs.fcu) === null) q -= 0.02;
    const most = shear ? (q * x.b * d) / 1000 : (stressBlock(inputs.fcu) * x.b * a * (dd - a / 2)) / 1e6;
    out.push({
      rule: shear ? pick(ECP203_RULES.shearQmax, "shear") : pick(ECP203_RULES.stressBlock, "flexure"),
      subject: { en: `beam ${b.id}: no section carries it (${x.by}) — ${f.title.en}`, ar: `الكمرة ${b.id}: لا يكفيها أي قطاع (${shear ? "قص" : "عزم انحناء"}) — ${f.title.ar}` },
      inputs: { b: x.b, h: x.h, L: b.length, fcu: inputs.fcu },
      output: { "Mu kN·m": r2(x.mu), "Vu kN": r2(x.vu) },
      check: { demand: r2(shear ? x.vu : x.mu), capacity: r2(most), unit: shear ? "kN" : "kN·m", ok: false },
    });
  }
  // a beam not carried, of a design made before what stopped it was written down: said as that, with no figure made up
  for (const f of floors) for (const b of f.beams.filter((k) => !k.ok && !k.failed)) {
    out.push({
      rule: pick(ECP203_RULES.stressBlock, "flexure"),
      subject: { en: `beam ${b.id}: its section does not carry its forces — ${f.title.en}`, ar: `الكمرة ${b.id}: قطاعها لا يحمل قواها — ${f.title.ar}` },
      inputs: { b: b.b, h: b.h, L: b.length, fcu: inputs.fcu },
      output: { "Mu kN·m": r2(Math.max(b.mPos, b.mNeg)), "Vu kN": r2(b.vu), notes: b.notes.join(", ") || "—" },
      check: { demand: 1, capacity: 0, unit: b.notes.join(", ") || "not carried", ok: false },
    });
  }
  for (const f of floors) for (const b of worstOfType(f.beams.filter((k) => !k.failed || k.ok), (k) => k.vu)) {
    const d = shearDepth(b.h);
    const qu = (b.vu * 1000) / (b.b * d);
    out.push({
      rule: pick(ECP203_RULES.shearQmax, "shear"),
      subject: { en: `beam ${b.type} (${b.id}) — ${f.title.en}`, ar: `الكمرة ${b.type} (${b.id}) — ${f.title.ar}` },
      inputs: { b: b.b, h: b.h, Vu: Math.round(b.vu), fcu: inputs.fcu },
      output: { qu: r2(qu), qmax: r2(qmax), stirrups: b.stirrups, bottom: b.bottom.label, top: b.top.label },
      // (on its shear alone: a beam the 3-D analysis' moment was too much for was written here as a shear stress of 0.48
      // against 2.86, "failing" — P-325; what stopped it has its own line, above or below)
      check: { demand: r2(qu), capacity: r2(qmax), unit: "N/mm²", ok: qu <= qmax + 1e-9 },
    });
    // …and what the concrete with the stirrups given carries
    if (b.ok) {
      const cap = shearCapacity(b.stirrups, b.b, d, inputs.fcu);
      out.push({
        rule: pick(ECP203_RULES.shearQmax, "shear"),
        subject: { en: `beam ${b.type} (${b.id}), stirrups — ${f.title.en}`, ar: `الكمرة ${b.type} (${b.id})، الكانات — ${f.title.ar}` },
        inputs: { b: b.b, d, stirrups: b.stirrups, fcu: inputs.fcu },
        output: { "Vu kN": r2(b.vu), "concrete + stirrups kN": r2(cap) },
        check: { demand: r2(b.vu), capacity: r2(cap), unit: "kN", ok: b.vu <= cap * 1.02 },
      });
    }
  }
  // …and the stirrups of the middle half of the span, where a type has its own there (stirrupZones.ts): the beam of the
  // type with the largest shear in its middle half
  for (const f of floors) for (const b of worstOfType(f.beams.filter((k) => k.ok && middleStirrups(k) && k.vMid !== undefined), (k) => k.vMid!)) {
    const d = shearDepth(b.h), mid = middleStirrups(b)!, cap = shearCapacity(mid, b.b, d, inputs.fcu);
    out.push({
      rule: pick(ECP203_RULES.shearQmax, "shear"),
      subject: { en: `beam ${b.type} (${b.id}), stirrups of the middle half of the span — ${f.title.en}`, ar: `الكمرة ${b.type} (${b.id})، كانات النصف الأوسط من البحر — ${f.title.ar}` },
      inputs: { b: b.b, d, stirrups: mid, fcu: inputs.fcu, "largest Vu kN": r2(b.vu), "share of it taken": MID_SHEAR },
      output: { "Vu in the middle half kN": r2(b.vMid!), "concrete + stirrups kN": r2(cap) },
      check: { demand: r2(b.vMid!), capacity: r2(cap), unit: "kN", ok: b.vMid! <= cap * 1.02 },
    });
  }

  // Flat slabs: punching at the columns, floor by floor (punching.ts) — every column that fails, and the worst of those
  // that stand. (A failing column was a warning and a row of a sheet's table only: no record, and no check, said it: P-288.)
  {
    const sets: { title: { en: string; ar: string }; rows: NonNullable<DesignResult["punching"]> }[] = [
      { title: { en: "design floor", ar: "الدور المتكرر" }, rows: design.punching ?? [] },
      ...(design.otherFloors ?? []).map((f, k) => ({ title: { en: f.title || `floor plan ${k + 1}`, ar: f.title || `مسقط ${k + 1}` }, rows: f.punching ?? [] })),
      { title: { en: "roof", ar: "السطح" }, rows: design.roof?.punching ?? [] },
      { title: { en: "slab over the basement", ar: "سقف البدروم" }, rows: design.basement?.punching ?? [] },
    ];
    for (const { title, rows } of sets) {
      const worst = [...rows].sort((a, b) => b.ratio - a.ratio)[0];
      for (const p of rows.filter((q) => !q.ok || q === worst))
        out.push({
          rule: pick(ECP203_RULES.punching, "punching"),
          subject: p.ribs
            ? { en: `column ${p.id} inside the hollow-block slab ${p.ribs.panel}, punching — ${title.en}`, ar: `العمود ${p.id} داخل بلاطة الهوردي ${p.ribs.panel}، القص الثاقب — ${title.ar}` }
            : { en: `column ${p.id}, punching of the flat slab (${p.kind}) — ${title.en}`, ar: `العمود ${p.id}، القص الثاقب للبلاطة اللاكمرية — ${title.ar}` },
          inputs: p.ribs
            ? { "reaction kN": p.ribs.reaction, "brought by the slab kN": p.ribs.slab, "column mm": p.ribs.size.join(" × "), "solid past the faces mm": p.ribs.past }
            : { "V kN": p.v, "share of its area's load": p.share, "drop panel": p.drop ? "yes" : "no", ...(p.lost ? { "perimeter lost to openings": p.lost } : {}) },
          output: { "stress / strength": p.ratio, ...(p.ribs ? { "at the column": p.ribs.column, "ribs at the solid part's edge": p.ribs.edge } : {}) },
          check: { demand: p.ratio, capacity: 1, unit: "", ok: p.ok },
        });
      // the top bars over a column inside a hollow-block panel
      for (const p of rows) for (const way of ["x", "y"] as const) {
        const b = p.ribs?.top?.[way];
        if (!b) continue;
        out.push({
          rule: pick(ECP203_RULES.stressBlock, "flexure"),
          subject: { en: `column ${p.id} inside the hollow-block slab ${p.ribs!.panel}, top steel along ${way.toUpperCase()} — ${title.en}`, ar: `العمود ${p.id} داخل بلاطة الهوردي ${p.ribs!.panel}، الحديد العلوي في اتجاه ${way === "x" ? "س" : "ص"} — ${title.ar}` },
          inputs: { "M− kN·m per m": b.m, fcu: inputs.fcu, fy: inputs.fy, "width mm": way === "x" ? b.y1 - b.y0 : b.x1 - b.x0 },
          output: { "top bars": b.bars.label, "length mm": way === "x" ? b.x1 - b.x0 : b.y1 - b.y0 },
          check: { demand: b.use, capacity: 1, unit: "steel asked / given", ok: b.use <= 1 },
        });
      }
      // the stirrups that carry it, where neither the slab nor a drop does alone
      for (const p of rows) {
        const s = p.stirrups;
        if (!s) continue;
        out.push({
          rule: ECP203_RULES.punchingSteel.id,
          subject: { en: `column ${p.id}, stirrups carrying the punching — ${title.en}`, ar: `العمود ${p.id}، كانات مقاومة القص الثاقب — ${title.ar}` },
          inputs: { "qup N/mm²": r2(s.q), "legs crossing the section": s.crossing, Φ: s.dia, "s mm": s.s, fcu: inputs.fcu, "drop panel": p.drop ? "yes" : "no" },
          output: { "concrete + stirrups N/mm²": r2(s.qu), "most the code allows N/mm²": r2(s.qMax), "outside the last row, stress / strength": r2(s.outside), "reach mm": Math.round(Math.max(...s.arms.map((a) => a.reach))) },
          check: { demand: r2(s.q), capacity: r2(s.qu), unit: "N/mm²", ok: s.q <= s.qu && s.outside <= 1 },
        });
      }
    }
  }

  // Beams a balcony twists: the strut under shear and torsion together
  for (const f of floors) for (const b of f.beams) {
    if (!b.twist) continue;
    const w = designTwist(b.twist.t, b.vu, b.b, b.h, BEAM_COVER, inputs.fcu, inputs.fy);
    out.push({
      rule: pick(ECP203_RULES.torsion, "torsion"),
      subject: { en: `beam ${b.type} (${b.id}), torsion of the balcony — ${f.title.en}`, ar: `الكمرة ${b.type} (${b.id})، لَيّ البلكونة — ${f.title.ar}` },
      inputs: { b: b.b, h: b.h, "T kN·m": b.twist.t, "Vu kN": r2(b.vu), fcu: inputs.fcu },
      output: { "closed stirrups": b.stirrups, "bars around mm²": b.twist.along, side: b.side?.label ?? "—" },
      check: { demand: r2(w.strut), capacity: 1, unit: "", ok: w.ok },
    });
  }

  // Beams: bending, the worst member of each type — the moment against what the bars given can carry
  {
    const k = stressBlock(inputs.fcu), fy = fyd(inputs.fy);
    const mCap = (as: number, bw: number, d: number) => { const a = (as * fy) / (k * bw); return a >= d ? 0 : (as * fy * (d - a / 2)) / 1e6; };
    for (const f of floors) for (const b of worstOfType(f.beams.filter((x) => x.ok), (x) => Math.max(x.mPos, x.mNeg))) {
      const d = b.h - BEAM_COVER - 18;
      const sag = mCap(b.bottom.area, b.b, d), hog = mCap(b.top.area, b.b, d);
      const use = Math.max(b.mPos / Math.max(1e-9, sag), b.mNeg > 0 ? b.mNeg / Math.max(1e-9, hog) : 0);
      out.push({
        rule: pick(ECP203_RULES.stressBlock, "flexure"),
        subject: { en: `beam ${b.type} (${b.id}), bending — ${f.title.en}`, ar: `الكمرة ${b.type} (${b.id})، الانحناء — ${f.title.ar}` },
        inputs: { b: b.b, h: b.h, d, "M+": r2(b.mPos), "M−": r2(b.mNeg), fcu: inputs.fcu, fy: inputs.fy, bottom: b.bottom.label, top: b.top.label },
        output: { "capacity M+": r2(sag), "capacity M−": r2(hog) },
        check: { demand: r2(use), capacity: 1, unit: "M / capacity", ok: use <= 1.02 },
      });
    }
  }

  // Slabs that are not rectangles: designed from their own plate analysis
  {
    const k = stressBlock(inputs.fcu), fy = fyd(inputs.fy);
    const mCap = (as: number, d: number) => { const a = (as * fy) / (k * 1000); return a >= d ? 0 : (as * fy * (d - a / 2)) / 1e6; };
    for (const f of floors) for (const s of f.slabs.filter((x) => x.plate)) {
      const p = s.plate!, d = s.thickness - inputs.cover - 6;
      // the two bottom layers: the stronger carries the larger moment (which is which follows the panel's short side)
      const capA = mCap(s.bottomShort.area, d), capB = mCap(s.bottomLong.area, d - 10), capTop = mCap(s.top.area, d);
      const use = Math.max(Math.max(p.mX, p.mY) / Math.max(1e-9, Math.max(capA, capB)), Math.min(p.mX, p.mY) / Math.max(1e-9, Math.min(capA, capB)), p.mNeg > 0 ? p.mNeg / Math.max(1e-9, capTop) : 0);
      out.push({
        rule: method("plateAnalysis"),
        subject: { en: `slab ${s.id} (${p.shape}) — ${f.title.en}`, ar: `البلاطة ${s.id} (${p.shape}) — ${f.title.ar}` },
        inputs: { "area m²": s.area ?? 0, t: s.thickness, wu: r2(s.wu), triangles: p.triangles, "reactions/load": p.equilibrium, wells: p.wells, "continuity known": p.continuityKnown ? "yes" : "no" },
        output: { "Mx*": p.mX, "My*": p.mY, "M− edge": p.mNeg, "elastic w mm": p.wElastic, bottom: `${s.bottomShort.label} / ${s.bottomLong.label}`, top: s.top.label },
        check: { demand: r2(use), capacity: 1, unit: "M / capacity", ok: s.ok && use <= 1.02 && Math.abs(p.equilibrium - 1) <= 0.01 },
      });
    }
  }

  // Slabs: every different panel of a floor, by its own bars — the widest of each kind stands for the others like it.
  // (Only the panels that are not rectangles had a record: a rectangular panel and a ribbed one were in the sheets and
  // in no calculation record — P-290.) A panel's bars are checked against its moments by the validation's own statics;
  // here it is said what the panel is and what it was given, and a panel the design could not carry fails.
  for (const f of floors) {
    const kinds = new Map<string, { s: (typeof f.slabs)[number]; n: number }>();
    for (const s of f.slabs.filter((x) => !x.plate)) {
      const key = [s.kind ?? "solid", s.type, s.thickness, s.bottomShort.label, s.bottomLong.label, s.top.label, s.rib ? `${s.rib.dir}|${s.rib.bars}|${s.rib.top ?? ""}|${s.rib.cross ?? 0}` : "", s.strips ? Object.values(s.strips).map((b) => b.label).join("|") : "", s.ok].join("/");
      const k = kinds.get(key);
      if (!k) kinds.set(key, { s, n: 1 });
      else { k.n++; if (s.la > k.s.la) k.s = s; }
    }
    for (const { s, n } of kinds.values()) {
      const ribbed = s.kind === "ribbed" && s.rib, flat = s.kind === "flat" && s.strips;
      out.push({
        rule: method("slabPanel"),
        subject: {
          en: `${ribbed ? "ribbed slab" : flat ? "flat slab" : "slab"} ${s.id}${n > 1 ? ` and ${n - 1} like it` : ""} — ${f.title.en}`,
          ar: `${ribbed ? "بلاطة الأعصاب" : flat ? "البلاطة اللاكمرية" : "البلاطة"} ${s.id}${n > 1 ? ` و${n - 1} مثلها` : ""} — ${f.title.ar}`,
        },
        inputs: { "short span mm": s.la, "long span mm": s.lb, way: s.type, t: s.thickness, wu: r2(s.wu), ...(ribbed ? { "ribs along": s.rib!.dir, "rib spacing mm": s.rib!.spacing, "rib width mm": s.rib!.width, "block mm": s.rib!.blockH } : {}) },
        output: ribbed
          ? { "rib bars": s.rib!.bars, "top over the beams": s.rib!.top ?? "—", "cross ribs": s.rib!.cross ?? 0, "solid from the beam mm": s.rib!.zones ? (["left", "right", "bottom", "top"] as const).map((k) => `${k} ${solidFrom(s.rib!, k)}`).join(", ") : (s.rib!.solidStrip ?? 300), "topping mesh": s.top.label }
          : flat
            ? { "column strip top": s.strips!.csTop.label, "column strip bottom": s.strips!.csBot.label, "middle strip top": s.strips!.msTop.label, "middle strip bottom": s.strips!.msBot.label }
            : { ...(s.moments ? { "M short kN·m/m": s.moments.short, "M long kN·m/m": s.moments.long, "M top kN·m/m": s.moments.top } : {}), "bottom, short way": s.bottomShort.label, "bottom, long way": s.bottomLong.label, top: s.top.label },
        ...(s.ok ? {} : { check: { demand: 1, capacity: 0, unit: s.notes.join(", ") || "not carried", ok: false } }),
      });
    }
  }

  // Transfer beams under planted columns: a preliminary size by statics
  for (const tb of design.transfers ?? []) {
    const d = tb.h - BEAM_COVER - 22, qu = tb.ok ? (tb.vu * 1000) / (tb.b0 * d) : 0, far = (Math.round(tb.span / 100) / 10).toFixed(1);
    // (one that no section carries was written as a shear stress of 0 against 2.86, "failing": P-396)
    const why = tb.ok ? null : tb.why === "no-support" ? { en: "no column under it to rest on", ar: "لا يوجد تحتها عمود ترتكز عليه" } : { en: `no depth up to 2.50 m carries it over ${far} m`, ar: `لا يكفيها عمق حتى 2.50 م على بحر ${far} م` };
    out.push({
      rule: method("transferBeam"),
      subject: { en: `transfer beam ${tb.id} under column ${tb.column}${tb.cantilever ? " (cantilever)" : ""}${why ? ` — ${why.en}` : ""}`, ar: `كمرة التحويل ${tb.id} تحت العمود ${tb.column}${tb.cantilever ? " (كابولي)" : ""}${why ? ` — ${why.ar}` : ""}` },
      inputs: { "P kN": tb.P, "w kN/m": tb.wu, "span mm": tb.span, "a mm": tb.at, supports: tb.supports.filter(Boolean).join(" ") || "none" },
      output: tb.ok ? { b: tb.b0, h: tb.h, "M kN·m": tb.mu, "V kN": tb.vu, bottom: tb.bottom.label, top: tb.top.label, stirrups: tb.stirrups, deep: tb.deep ? "yes: strut and tie" : "no" } : { result: tb.why ?? "no section" },
      check: tb.ok ? { demand: r2(qu), capacity: r2(qmax), unit: "N/mm²", ok: true } : { demand: tb.P, capacity: 0, unit: "kN", ok: false },
    });
  }

  // Bars: the lap and anchorage length the sheets and the bar schedule use
  out.push({
    rule: pick(ECP203_RULES.lap, "lap"),
    subject: { en: "bars in tension", ar: "أسياخ الشد" },
    inputs: { fcu: inputs.fcu, fy: inputs.fy },
    output: { "length (Φ)": lapDiameters(inputs.fcu, inputs.fy), "Φ16 mm": lapDiameters(inputs.fcu, inputs.fy) * 16 },
  });

  // Beams: long-term deflection of the worst member of each type
  for (const f of floors) for (const b of worstOfType(f.beams.filter((q) => q.deflection), (k) => k.deflection!.total / Math.max(1e-9, k.deflection!.allowed))) {
    const dfl = b.deflection!;
    out.push({
      rule: method("deflection"),
      subject: { en: `beam ${b.type} (${b.id})${b.hidden ? ", hidden" : ""} — ${f.title.en}`, ar: `الكمرة ${b.type} (${b.id})${b.hidden ? "، مخفية" : ""} — ${f.title.ar}` },
      inputs: { b: b.b, h: b.h, L: b.length, bottom: b.bottom.label },
      output: { "δ (mm)": dfl.total, [`L/${dfl.allowed > 0 ? Math.round(b.length / dfl.allowed / 10) * 10 : 250} (mm)`]: dfl.allowed },
      check: { demand: dfl.total, capacity: dfl.allowed, unit: "mm", ok: dfl.ok },
    });
  }

  // Stairs: the waist slab of each stair
  for (const s of design.stairs ?? []) {
    out.push({
      rule: method("stair"),
      subject: { en: `stair ${s.id}`, ar: `السلم ${s.id}` },
      inputs: { span: s.span, t: s.t, risers: s.risers, riser: s.riser, going: s.going, wu: s.wu },
      output: { Mu: s.mu, main: s.main.label, distribution: s.distribution.label, top: s.top.label },
      check: stairCheck(s),
    });
  }

  // Balconies: cantilever slabs
  for (const f of floors) for (const c of f.cantilevers) {
    out.push({
      rule: method("cantilever"),
      subject: { en: `balcony ${c.id} on beam ${c.beamId}`, ar: `البلكونة ${c.id} على الكمرة ${c.beamId}` },
      inputs: { L: c.projection, t: c.t, wu: c.wu, parapet: c.parapet },
      output: { Mu: c.mu, top: c.top.label, bottom: c.bottom.label, "beam load (kN/m)": c.beamLoad },
      check: { demand: c.projection / c.t, capacity: r2(balconySpanDepth(inputs.fy)), unit: "L/t", ok: c.ok && c.projection / c.t <= balconySpanDepth(inputs.fy) + 1e-9 },
    });
  }

  // Basement retaining walls
  if (design.basement) {
    const w = design.basement.wall;
    out.push({
      rule: method("retainingWall"),
      subject: { en: "basement retaining wall", ar: "الجدار الساند للقبو" },
      inputs: { H: w.H, t: w.t, "p base": w.pBase, surcharge: w.qSur },
      output: { "M base": w.mBase, "M span": w.mSpan, "V base": w.vBase, outside: w.outside.label, inside: w.inside.label },
      check: { demand: w.t, capacity: 600, unit: "mm", ok: w.ok },
    });
    const u = design.basement.uplift;
    if (u)
      out.push({
        rule: method("uplift"),
        subject: { en: "water uplift under the basement", ar: "ضغط المياه تحت البدروم" },
        inputs: { "head m": u.head, "area m²": u.area, "floor t": u.floorT, "span m": u.span },
        output: { "uplift kN": u.uplift, "weight kN": u.weight, "safety factor": u.fs, "w net": u.wNet, top: u.top.label, bottom: u.bottom.label },
        check: { demand: Math.round(upliftSafety() * u.uplift), capacity: u.weight, unit: "kN", ok: u.ok },
      });
  }

  // Stair room and tanks on the roof
  const rr = design.roofRoom;
  if (rr) {
    const cols = Object.keys(rr.perColumn);
    out.push({
      rule: method("roofRoom"),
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
    out.push({ rule: loadRules().sdc.id, subject: { en: "building", ar: "المبنى" }, inputs: { SDS: s.sds, SD1: s.sd1 }, output: { category: s.sdc, system: s.system, R: L.R, Cd: s.Cd, ...(s.rho ? { rho: s.rho } : {}) } });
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
      inputs: { R: L.R, displacement: ECP201.drift.displacement, nu: ECP201.drift.nu },
      output: { driftX: L.drift.x, driftY: L.drift.y },
      check: { demand: Math.max(L.drift.x, L.drift.y), capacity: L.drift.limit, unit: "h", ok: L.drift.ok },
    });
    out.push({
      rule: ECP201_RULES.staticLimits.id,
      subject: { en: "building", ar: "المبنى" },
      inputs: { T1: L.period, floors: inputs.floors },
      output: { allowed: L.needsDynamic ? "no" : "yes", reasons: L.reasons.join(", ") || "—" },
      check: { demand: L.needsDynamic ? 1 : 0, capacity: 0, unit: "", ok: !L.needsDynamic, ...(L.needsDynamic ? { ask: true } : {}) },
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
        // (the wall's shear is judged here on its shear alone: a wall whose ends' steel is not enough was written as a shear
        // stress of 0.14 against 2.86, "failing" — 77 of 640 real drawings designed read that way: P-323)
        check: { demand: r2(qu), capacity: r2(qmax), unit: "N/mm²", ok: qu <= qmax + 1e-9 && !w.notes.includes("shear") },
      });
      if (w.notes.includes("flexure")) {
        const core = L.cores?.find((c) => c.legs.includes(w.id)), use = core && typeof core.use === "number" && Number.isFinite(core.use) ? core.use : null;
        out.push({
          rule: pick(ECP203_RULES.stressBlock, "flexure"),
          subject: { en: `shear wall ${w.id}: the steel at its ends does not carry its bending${core ? ` (core of ${core.legs.join(", ")})` : ""}`, ar: `الحائط الخرساني ${w.id}: حديد أطرافه لا يكفي عزم الانحناء${core ? ` (قلب ${core.legs.join("، ")})` : ""}` },
          inputs: { t: w.thickness, L: w.length, Mu: core ? Math.max(Math.abs(core.mx), Math.abs(core.my)) : w.mu },
          output: { ends: w.ends, "end length mm": Math.round(w.endLength), "M / capacity": use === null ? "no steel within the code's most carries it" : r2(use) },
          check: { demand: use === null ? 99 : r2(use), capacity: 1, unit: "M / capacity", ok: false },
        });
      }
    }
  }
  return out;
}
