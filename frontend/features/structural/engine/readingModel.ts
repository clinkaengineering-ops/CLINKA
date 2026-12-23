// Turns the platform's own reading model on: importing this file makes the
// wall reader (walls.ts) and the layers list (layerRoles.ts) ask the model what
// every layer holds. The page imports it once; tests that do not, read with the
// hand rules alone.
import type { ParsedDrawing } from "./types";
import { wallReading } from "./walls";
import { drawingScale, layerStats } from "./layerFeatures";
import { forestVotes, readLayer, type Forest, type LayerVerdict } from "./layerModel";
import { sheetFeatures } from "./sheetFeatures";
import { lineFeatures, type LineFeatures } from "./lineFeatures";
import { pairFeatures } from "./wallPairFeatures";
import type { Segment } from "./types";
import { sheetReading, type SheetVerdict } from "./sheetReading";
import model from "./models/layerModel.json";
import sheets from "./models/sheetModel.json";
import wallLines from "./models/lineModel.json";
import wallPairs from "./models/pairModel.json";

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

let LINES = new WeakMap<ParsedDrawing, { lf: LineFeatures; vote: Float64Array; map: Map<Segment, number> }>();
let lineForest: Forest | null = null;

/** every line of a drawing with what the wall-line forest in use says of it (kept per drawing) */
function lineVotes(forest: Forest, d: ParsedDrawing) {
  let v = LINES.get(d);
  if (!v) {
    const wall = forest.classes.indexOf("wall");
    const lf = lineFeatures(d);
    const vote = new Float64Array(lf.lines.length);
    const map = new Map<Segment, number>();
    for (let i = 0; i < lf.lines.length; i++) map.set(lf.lines[i], (vote[i] = forestVotes(forest, lf.x[i])[wall]));
    LINES.set(d, (v = { lf, vote, map }));
  }
  return v;
}

/** Uses this forest to say which lines are wall faces where the layers do not tell (null: every double line, as before). */
export function setLineModel(forest: Forest | null) {
  lineForest = forest;
  LINES = new WeakMap();
  PAIRS = new WeakMap();
  wallReading.lines = forest ? (d) => lineVotes(forest, d).map : null;
}

type PairVotes = { line: Map<Segment, number>; pair: Map<Segment, Map<Segment, number>> };
let PAIRS = new WeakMap<ParsedDrawing, PairVotes>();

/**
 * Uses this forest to judge whole walls — two lines taken together — where the layers do not tell (null: the
 * wall-line model alone). It reads what the wall-line forest in use says of each face, so that one comes first.
 */
export function setPairModel(first: Forest | null) {
  PAIRS = new WeakMap();
  wallReading.pairs = first
    ? (d) => {
        let v = PAIRS.get(d);
        if (!v) {
          v = { line: new Map(), pair: new Map() };
          if (lineForest) {
            const { lf, vote } = lineVotes(lineForest, d);
            const pf = pairFeatures(lf, vote);
            const wall = first.classes.indexOf("wall");
            const said = Float64Array.from(pf.x, (x) => forestVotes(first, x)[wall]);
            for (let p = 0; p < said.length; p++) {
              const a = lf.lines[pf.a[p]], b = lf.lines[pf.b[p]];
              // a line is as much a wall's face as the best pair it is in
              for (const s of [a, b]) if ((v.line.get(s) ?? -1) < said[p]) v.line.set(s, said[p]);
              let up = v.pair.get(a);
              if (!up) v.pair.set(a, (up = new Map()));
              up.set(b, said[p]);
            }
          }
          PAIRS.set(d, v);
        }
        return v;
      }
    : null;
}

export const LAYER_MODEL = model as unknown as Forest;
export const SHEET_MODEL = sheets as unknown as Forest;
export const LINE_MODEL = wallLines as unknown as Forest;
export const PAIR_MODEL = wallPairs as unknown as Forest;
setLayerModel(LAYER_MODEL);
setSheetModel(SHEET_MODEL);
setLineModel(LINE_MODEL);
setPairModel(PAIR_MODEL);
