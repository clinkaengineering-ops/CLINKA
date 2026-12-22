// The platform's own reading model for layers.
//
// A random forest trained on the layers of some 1,400 real drawings from
// Egyptian and Saudi offices (the layers whose names state what they hold),
// to say what a layer holds from what is drawn on it — for the layers whose
// names say nothing. It runs here, in the browser: no drawing leaves the
// engineer's computer, and it costs nothing to run.
//
// The model is data (models/layerModel.json), made by
// drawings/working/ml/train-layers.cjs from layerFeatures.ts; its measured
// accuracy on files it never saw is in that folder's layers-report.txt.
import type { LayerRole } from "./layerRoles";
import { layerFeatures, type DrawingScale, type LayerStats } from "./layerFeatures";

export interface Forest {
  note?: string;
  classes: string[];
  features: number;
  /** per tree: feature of each node (−1 at a leaf), its threshold, the nodes to go to, and a leaf's share of each class */
  trees: { f: number[]; t: number[]; l: number[]; r: number[]; p: (number[] | null)[] }[];
}

/** the share of the trees' votes for each class, in the order of forest.classes */
export function forestVotes(forest: Forest, x: number[]): number[] {
  const out = new Array<number>(forest.classes.length).fill(0);
  for (const tr of forest.trees) {
    let n = 0;
    while (tr.f[n] >= 0) n = x[tr.f[n]] < tr.t[n] ? tr.l[n] : tr.r[n];
    const leaf = tr.p[n];
    if (leaf) for (let c = 0; c < out.length; c++) out[c] += leaf[c];
  }
  return out.map((v) => v / Math.max(1, forest.trees.length));
}

export interface LayerVerdict {
  role: LayerRole;
  /** the model's confidence in that role, 0…1 */
  sure: number;
  /** how far it takes the layer for walls, 0…1 */
  wall: number;
}

/** What the model takes a layer for. */
export function readLayer(forest: Forest, st: LayerStats, scale: DrawingScale): LayerVerdict {
  const votes = forestVotes(forest, layerFeatures(st, scale));
  let top = 0;
  for (let c = 1; c < votes.length; c++) if (votes[c] > votes[top]) top = c;
  return { role: forest.classes[top] as LayerRole, sure: votes[top], wall: votes[forest.classes.indexOf("wall")] ?? 0 };
}
