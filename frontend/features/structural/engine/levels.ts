// Column sections stepped up the building: the bottom floors carry every
// floor above, the top ones only a few, so each column type gets smaller
// sections every `floorsPerGroup` floors (keeping its width for formwork).
import type { BarSet, DesignInputs, DesignResult, Layout } from "./types";
import { columnBars, designColumns, mergeLoads, withGravity } from "./design";
import { columnSteelWithMoments } from "./columnPM";
import { PREFERRED_MAX_STEEL, gravityColumnSteel } from "./gravityMoments";
import { columnAxialSteel, withCode } from "./codes/active";

export interface ColumnLevel {
  fromFloor: number; // 1 = lowest floor
  toFloor: number;
  b: number;
  t: number;
  bars: BarSet;
  ties: string;
}

export interface ColumnTypeLevels {
  type: string;
  count: number;
  levels: ColumnLevel[];
}

const up = (v: number, step: number) => Math.ceil(v / step - 1e-9) * step;

export function columnLevels(layout: Layout, design: DesignResult, inputs: DesignInputs) : ColumnTypeLevels[] {
  return withCode(inputs.profile, () => columnLevelsImpl(layout, design, inputs));
}

function columnLevelsImpl(layout: Layout, design: DesignResult, inputs: DesignInputs): ColumnTypeLevels[] {
  const n = Math.max(1, inputs.floors);
  const g = Math.max(1, Math.min(n, Math.round(inputs.floorsPerGroup || n)));
  const typeOf = new Map(design.columns.map((c) => [c.id, c]));
  const colById = new Map(layout.columns.map((c) => [c.id, c]));
  const types = [...new Set(design.columns.map((c) => c.type))].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));

  const rows: ColumnTypeLevels[] = types.map((type) => ({
    type,
    count: design.columns.filter((c) => c.type === type).length,
    levels: [],
  }));

  for (let start = 1; start <= n; start += g) {
    const end = Math.min(n, start + g - 1);
    const carried = n - start + 1; // floors this level's columns hold up
    // the floors above this group: typical ones and, on top, the roof
    const roofLoad = design.roof ? new Map(Object.entries(design.roof.columnLoads)) : undefined;
    // the lowest group also carries the ground floor slab over a basement
    // and every group carries the stair room and tanks on the roof
    const extraLoad = mergeLoads(start === 1 && design.basement ? new Map(Object.entries(design.basement.columnLoads)) : undefined, design.roofRoom?.perColumn);
    const atLevel = designColumns(layout, design.beams, design.slabThickness, { ...inputs, floors: carried }, undefined, undefined, {
      roofLoad,
      extraLoad,
      extraHeight: start === 1 ? inputs.basement?.height : undefined,
    });
    for (const row of rows) {
      const base = design.columns.filter((c) => c.type === row.type);
      const members = atLevel.filter((c) => typeOf.get(c.id)?.type === row.type);
      const b = base[0].b;
      const baseT = base[0].t;
      const pu = Math.max(...members.map((c) => c.pu));
      const needT = Math.max(...members.map((c) => up((c.b * c.t) / b, 50)));
      const archT = Math.max(...base.map((c) => {
        const col = layout.columns.find((k) => k.id === c.id);
        return col?.arch ? Math.max(col.arch.w, col.arch.h) : 400;
      }));
      // gravity moments of edge / corner columns (they do not shrink going up;
      // the top storey takes the whole floor moment with the load of one floor)
      const gravitySteel = (tv: number) => {
        let need: number | null = 0;
        for (const m of members) {
          const col = colById.get(m.id);
          // the column moments of the design (frame analysis), not of this re-run
          const g = typeOf.get(m.id)?.gravity ?? m.gravity;
          if (!g) continue;
          const pos = g.position;
          const typ = { id: m.id, mX: g.mX, mY: g.mY, position: pos };
          const roof = { id: m.id, mX: g.mXTop, mY: g.mYTop, position: pos };
          const checks: [number, typeof typ][] = [[m.pu, n > 1 ? typ : roof]];
          if (end === n && n > 1) checks.push([m.pu / carried, roof]);
          for (const [p, gm] of checks) {
            if (!gm.mX && !gm.mY) continue;
            const d = gravityColumnSteel(col, b, tv, p, gm, 1, inputs).steel;
            need = d === null || need === null ? null : Math.max(need, d);
          }
        }
        return need;
      };
      // a smaller section up the building only while it needs no more than 3 % steel
      // never shallower than the width (the drift widening can make b > 400)
      let t = Math.max(b, Math.min(baseT, Math.max(400, archT, needT)));
      let gSteel = gravitySteel(t);
      while (t < baseT && (gSteel === null || gSteel > PREFERRED_MAX_STEEL * b * t)) {
        t = Math.min(baseT, t + 50);
        gSteel = gravitySteel(t);
      }
      let asReq = Math.max(0, columnAxialSteel(pu, inputs.fcu, inputs.fy, b * t), gSteel ?? 0.04 * b * t);
      // earthquake / wind moments of the frames at this storey (they shrink going up)
      const L = design.lateral;
      if (L) {
        const ratio = L.shearRatio[start - 1] ?? 1;
        const ms = L.columnMoments.filter((m) => base.some((c) => c.id === m.id));
        for (const mm of ms) {
          const member = members.find((k) => k.id === mm.id);
          const seismic = { strong: mm.strong * ratio, weak: mm.weak * ratio };
          if (seismic.strong <= 0 && seismic.weak <= 0) continue;
          const g = member ? withGravity(seismic, { b, t, gravity: member.gravity }, colById.get(mm.id)) : seismic;
          const pm = columnSteelWithMoments(b, t, member?.pu ?? pu, g.strong, g.weak, inputs.fcu, inputs.fy);
          asReq = Math.max(asReq, pm ?? 0.04 * b * t);
        }
      }
      const bars = columnBars(asReq, b, t);
      const ties = `Φ8 @ ${Math.floor(Math.min(200, 15 * bars.dia, b) / 25) * 25}`;
      // every type gets the same floor ranges so the schedule lines up
      row.levels.push({ fromFloor: start, toFloor: end, b, t, bars, ties });
    }
  }
  return rows;
}

/** "1–4" style floor range label. */
export const floorRange = (l: ColumnLevel) => (l.fromFloor === l.toFloor ? `${l.fromFloor}` : `${l.fromFloor}–${l.toFloor}`);
