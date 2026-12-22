// Turns the platform's own reading model on: importing this file makes the
// wall reader (walls.ts) and the layers list (layerRoles.ts) ask the model what
// every layer holds. The page imports it once; tests that do not, read with the
// hand rules alone.
import type { ParsedDrawing } from "./types";
import { wallReading } from "./walls";
import { drawingScale, layerStats } from "./layerFeatures";
import { readLayer, type Forest, type LayerVerdict } from "./layerModel";
import model from "./models/layerModel.json";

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

export const LAYER_MODEL = model as unknown as Forest;
setLayerModel(LAYER_MODEL);
