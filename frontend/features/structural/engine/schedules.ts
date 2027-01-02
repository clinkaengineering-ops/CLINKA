// Groups designed members by type for the schedules, and writes them as CSV.
import { checkStatus, statusLines } from "./checkStatus";
import { arLabel } from "./drawings";
import { columnPlans, realFloors, storeyRange } from "./floorSet";
import type { ColumnTypeLevels } from "./levels";
import { builtTransfers } from "./transferBeams";
import { stirrupsShown } from "./stirrupZones";
import type { BeamDesign, ColumnDesign, DesignInputs, DesignResult, Layout } from "./types";

export interface ColumnRow extends ColumnDesign {
  count: number;
  maxPu: number;
}
export interface BeamRow extends BeamDesign {
  count: number;
  maxLength: number;
}

const byType = (a: { type: string }, b: { type: string }) =>
  a.type.localeCompare(b.type, "en", { numeric: true });

export function columnSchedule(r: DesignResult): ColumnRow[] {
  const m = new Map<string, ColumnRow>();
  for (const c of r.columns) {
    const e = m.get(c.type);
    if (e) {
      e.count++;
      e.maxPu = Math.max(e.maxPu, c.pu);
    } else m.set(c.type, { ...c, count: 1, maxPu: c.pu });
  }
  return [...m.values()].sort(byType);
}

export function beamSchedule(r: DesignResult): BeamRow[] {
  const m = new Map<string, BeamRow>();
  for (const b of r.beams) {
    const e = m.get(b.type);
    if (e) {
      e.count++;
      e.maxLength = Math.max(e.maxLength, b.length);
    } else m.set(b.type, { ...b, count: 1, maxLength: b.length });
  }
  return [...m.values()].sort(byType);
}

const cell = (v: string | number) => {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** CSV (with BOM so Excel shows Arabic correctly). */
export function schedulesCsv(r: DesignResult, label: (k: string) => string): string {
  const rows: (string | number)[][] = [];
  // the state of the automated checks, before any number
  const st = statusLines(checkStatus(r));
  rows.push([st.ar]);
  rows.push([st.en]);
  rows.push([]);
  rows.push([label("st.sch.columns")]);
  rows.push([label("st.col.type"), label("st.col.size"), label("st.col.count"), label("st.col.load"), label("st.col.bars"), label("st.col.ties")]);
  for (const c of columnSchedule(r)) rows.push([c.type, `${c.b}x${c.t}`, c.count, Math.round(c.maxPu), c.bars.label, c.ties]);
  rows.push([]);
  rows.push([label("st.sch.beams")]);
  rows.push([label("st.col.type"), label("st.col.size"), label("st.col.count"), label("st.col.span"), label("st.col.bottom"), label("st.col.top"), label("st.col.stirrups")]);
  for (const b of beamSchedule(r)) rows.push([b.type, `${b.b}x${b.h}`, b.count, (b.maxLength / 1000).toFixed(2), b.bottom.label, b.top.label, stirrupsShown(b)]);
  rows.push([]);
  rows.push([label("st.sch.slabs"), `t = ${r.slabThickness} mm`]);
  rows.push([label("st.col.panel"), label("st.col.dims"), label("st.col.kind"), label("st.col.short"), label("st.col.long"), label("st.col.top")]);
  for (const s of r.slabs) {
    rows.push([s.id, `${(s.la / 1000).toFixed(2)} x ${(s.lb / 1000).toFixed(2)}`, label(`st.slab.${s.type}`), s.bottomShort.label, s.bottomLong.label, s.top.label]);
  }
  return "﻿" + rows.map((row) => row.map(cell).join(",")).join("\r\n");
}

/** The schedules of the whole building: the columns storey by storey, then every floor's own beams, slabs and balconies. */
export function buildingSchedulesCsv(layout: Layout, design: DesignResult, inputs: DesignInputs, levels: ColumnTypeLevels[], label: (k: string) => string, lang: "ar" | "en"): string {
  const rows: (string | number)[][] = [];
  const st = statusLines(checkStatus(design));
  rows.push([st.ar], [st.en], []);
  /** the mark the Arabic sheets write, beside the file's own */
  const mark = (m: string) => { const ar = lang === "ar" ? arLabel(m) : m; return ar === m ? m : `${m} = ${ar}`; };
  const plans = columnPlans(layout, design, inputs, levels);
  rows.push([label("st.sch.columns")]);
  rows.push([label("st.col.type"), label("st.col.load"), ...plans.map((p) => storeyRange(p.from, p.to, inputs)[lang]), label("st.col.ties")]);
  for (const c of columnSchedule(design)) rows.push([mark(c.type), Math.round(c.maxPu), ...plans.map((p) => { const cs = p.columns.filter((q) => q.type === c.type); return cs.length ? `${cs[0].b}x${cs[0].t} ${cs[0].bars.label} (${cs.length})` : "—"; }), c.ties]);
  for (const f of realFloors(layout, design, inputs, levels)) {
    const name = f.title[lang], d = f.design;
    rows.push([], [name, f.levels.map((z) => z.toFixed(2)).join(" / ")]);
    rows.push([`${label("st.sch.beams")} — ${name}`]);
    rows.push([label("st.col.type"), label("st.col.size"), label("st.col.count"), label("st.col.span"), label("st.col.bottom"), label("st.col.top"), label("st.col.stirrups")]);
    for (const b of beamSchedule(d)) rows.push([mark(b.type), `${b.b}x${b.h}`, b.count, (b.maxLength / 1000).toFixed(2), b.bottom.label, b.top.label, stirrupsShown(b)]);
    for (const b of d.slopedBeams ?? []) rows.push([b.id, `${b.b0}x${b.h}`, 1, (b.length / 1000).toFixed(2), b.bottom.label, b.top.label, b.stirrups]);
    if (f.kind !== "roof") for (const b of builtTransfers(design)) if (f.slabs.includes(b.below)) rows.push([b.id, `${b.b0}x${b.h}`, 1, (b.span / 1000).toFixed(2), b.bottom.label, b.top.label, b.stirrups]);
    rows.push([`${label("st.sch.slabs")} — ${name}`]);
    const strips = d.slabs.filter((s) => s.strips);
    if (strips.length < d.slabs.length) {
      rows.push([label("st.col.panel"), label("st.col.dims"), label("st.col.kind"), label("st.fl.t"), label("st.col.short"), label("st.col.long"), label("st.col.top")]);
      for (const s of d.slabs) if (!s.strips) rows.push([mark(s.id), `${(s.la / 1000).toFixed(2)} x ${(s.lb / 1000).toFixed(2)}`, label(`st.slab.${s.type}`), s.thickness, s.bottomShort.label, s.bottomLong.label, s.top.label]);
    }
    // a flat slab: two meshes over the whole panel and the column strips' own bars added to them, the same both ways
    if (strips.length) {
      rows.push([label("st.col.panel"), label("st.col.dims"), label("st.col.kind"), label("st.fl.t"), ...(lang === "ar" ? ["الشبكة السفلية", "الشبكة العلوية", "إضافي سفلي بشريحة الأعمدة", "إضافي علوي بشريحة الأعمدة"] : ["bottom mesh", "top mesh", "column strip, extra bottom", "column strip, extra top"])]);
      for (const s of strips) rows.push([mark(s.id), `${(s.la / 1000).toFixed(2)} x ${(s.lb / 1000).toFixed(2)}`, lang === "ar" ? "فلات سلاب" : "flat slab", s.thickness, s.strips!.msBot.label, s.strips!.msTop.label, s.strips!.csBot.label, s.strips!.csTop.label]);
    }
    if (d.cantilevers?.length) {
      rows.push([`${label("st.cant.title")} — ${name}`]);
      for (const c of d.cantilevers) rows.push([c.id, `${(c.projection / 1000).toFixed(2)} x ${(c.length / 1000).toFixed(2)}`, c.t, c.top.label, c.bottom.label]);
    }
  }
  return "\uFEFF" + rows.map((row) => row.map(cell).join(",")).join("\r\n");
}
