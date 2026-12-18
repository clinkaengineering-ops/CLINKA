// Column sections stepped up the building: the bottom floors carry every
// floor above, the top ones only a few, so each column type gets smaller
// sections every `floorsPerGroup` floors (keeping its width for formwork).
import type { BarSet, DesignInputs, DesignResult, Layout } from "./types";
import { columnBars, designColumns } from "./design";
import { columnSteelWithMoments } from "./columnPM";
import { columnAxialSteel } from "./codes/ecp203";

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

export function columnLevels(layout: Layout, design: DesignResult, inputs: DesignInputs): ColumnTypeLevels[] {
  const n = Math.max(1, inputs.floors);
  const g = Math.max(1, Math.min(n, Math.round(inputs.floorsPerGroup || n)));
  const typeOf = new Map(design.columns.map((c) => [c.id, c]));
  const types = [...new Set(design.columns.map((c) => c.type))].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));

  const rows: ColumnTypeLevels[] = types.map((type) => ({
    type,
    count: design.columns.filter((c) => c.type === type).length,
    levels: [],
  }));

  for (let start = 1; start <= n; start += g) {
    const end = Math.min(n, start + g - 1);
    const carried = n - start + 1; // floors this level's columns hold up
    const atLevel = designColumns(layout, design.beams, design.slabThickness, { ...inputs, floors: carried });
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
      const t = Math.min(baseT, Math.max(400, archT, needT));
      let asReq = Math.max(0, columnAxialSteel(pu, inputs.fcu, inputs.fy, b * t));
      // earthquake / wind moments of the frames at this storey (they shrink going up)
      const L = design.lateral;
      if (L) {
        const ratio = L.shearRatio[start - 1] ?? 1;
        const ms = L.columnMoments.filter((m) => base.some((c) => c.id === m.id));
        const strong = Math.max(0, ...ms.map((m) => m.strong)) * ratio;
        const weak = Math.max(0, ...ms.map((m) => m.weak)) * ratio;
        if (strong > 0 || weak > 0) {
          const pm = columnSteelWithMoments(b, t, pu, strong, weak, inputs.fcu, inputs.fy);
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
