// Turns the platform's own reading model on: importing this file makes the
// wall reader (walls.ts) and the layers list (layerRoles.ts) ask the model what
// every layer holds. The page imports it once; tests that do not, read with the
// hand rules alone.
import type { ParsedDrawing } from "./types";
import { wallReading } from "./walls";
import { drawingScale, layerStats } from "./layerFeatures";
import { forestVotes, readLayer, type Forest, type LayerVerdict } from "./layerModel";
import { sheetFeatures } from "./sheetFeatures";
import { lineFeatures } from "./lineFeatures";
import type { Segment } from "./types";
import { sheetReading, type SheetVerdict } from "./sheetReading";
import model from "./models/layerModel.json";
import sheets from "./models/sheetModel.json";
import wallLines from "./models/lineModel.json";

const CACHE = new WeakMap<ParsedDrawing, Map<string, LayerVerdict>>();

/** what a forest takes every layer of a drawing for (kept per drawing: the reader asks often) */
export function judgeLayers(forest: Forest, d: ParsedDrawing): Map<string, LayerVerdict> {
  const scale = drawingScale(d);
  const out = new Map<string, LayerVerdict>();
  for (const st of layerStats(d)) {
    // a scrap of a few lines tells the model nothing
    if (st.segs.length < 6 && st.texts < 3 && st.fills < 3) continue;
    out.set(st.name, readLayer(forest, st, scale));
  }
  return out;
}

/** Uses this forest for every reading from now on (null: back to the hand rules). */
export function setLayerModel(forest: Forest | null) {
  wallReading.judge = forest
    ? (d) => {
        let v = CACHE.get(d);
        if (!v) CACHE.set(d, (v = judgeLayers(forest, d)));
        return v;
      }
    : null;
}

/**
 * Uses this forest to say what a sheet with no telling title is (null: the rules of thumb alone).
 * The sheet's numbers include what its layers hold, by the layer model in use.
 */
export function setSheetModel(forest: Forest | null) {
  sheetReading.judge = forest
    ? (crop, counts): SheetVerdict => {
        const verdicts = wallReading.judge ? wallReading.judge(crop) : null;
        const votes = forestVotes(forest, sheetFeatures(crop, counts, (name) => { const v = verdicts?.get(name); return v && v.sure >= 0.5 ? v.role : undefined; }));
        let top = 0;
        for (let c = 1; c < votes.length; c++) if (votes[c] > votes[top]) top = c;
        return { role: forest.classes[top] as SheetVerdict["role"], sure: votes[top] };
      }
    : null;
}

const LINES = new WeakMap<ParsedDrawing, Map<Segment, number>>();

/** Uses this forest to say which lines are wall faces where the layers do not tell (null: every double line, as before). */
export function setLineModel(forest: Forest | null) {
  const wall = forest ? forest.classes.indexOf("wall") : 0;
  wallReading.lines = forest
    ? (d) => {
        let v = LINES.get(d);
        if (!v) {
          const { lines, x } = lineFeatures(d);
          v = new Map();
          for (let i = 0; i < lines.length; i++) v.set(lines[i], forestVotes(forest, x[i])[wall]);
          LINES.set(d, v);
        }
        return v;
      }
    : null;
}

export const LAYER_MODEL = model as unknown as Forest;
export const SHEET_MODEL = sheets as unknown as Forest;
export const LINE_MODEL = wallLines as unknown as Forest;
setLayerModel(LAYER_MODEL);
setSheetModel(SHEET_MODEL);
setLineModel(LINE_MODEL);
