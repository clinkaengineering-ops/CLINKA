// What each layer of a drawing holds — walls, columns, axes, furniture… — and
// the engineer's say over it.
//
// Everything the platform reads starts from the layers: walls come from the
// layer that looks like walls, columns from the column layer, and furniture,
// dimensions and hatches are left out. Until now that was decided from the
// layer's NAME alone, silently. An architect who names layers "1", "2", "A"
// (or draws a wide flight of steps on the wall layer) is read wrong, and the
// engineer cannot see why.
//
//  · every layer gets a role: from its name when the name says it, else from
//    what is drawn on it (parallel wall faces, long lone lines, a dense pattern,
//    arcs, texts), marked as a guess;
//  · the engineer sees the list and corrects it with a click;
//  · a corrected layer is renamed, inside the drawing only, to a name every
//    reader of the engine already understands — so no reader changes.
import type { Arc, ParsedDrawing, Segment } from "./types";
import { pairedLength } from "./walls";

export type LayerRole = "wall" | "column" | "axis" | "opening" | "stairs" | "furniture" | "annotation" | "hatch" | "ignore" | "other";

export const LAYER_ROLES: LayerRole[] = ["wall", "column", "axis", "opening", "stairs", "furniture", "annotation", "hatch", "ignore", "other"];

/** the name a layer of each role takes inside the drawing: one every reader's own name test recognises */
const CANONICAL: Record<Exclude<LayerRole, "other">, string> = {
  wall: "WALL",
  column: "COLUMN",
  axis: "AXIS",
  opening: "DOOR",
  stairs: "STAIRS",
  furniture: "FURNITURE",
  annotation: "DIM-TEXT",
  hatch: "HATCH",
  ignore: "HATCH-DIM-TEXT-IGNORED",
};

const NAME: [LayerRole, RegExp][] = [
  ["annotation", /dim|text|txt|anno|note|title|frame|border|defpoints|tag|ابعاد|أبعاد|نص|كتاب/i],
  ["hatch", /hatch|pattern|tile|fill|تهشير|تكسي|بلاط/i],
  ["axis", /(^|[-_ .])(cen|center|centre|cl|axis|axes|axe|grid|grids)([-_ .]|$)|محاور|محور/i],
  ["column", /(^|[-_ .])(col|cols|colm|column|columns|clmn)([-_ .]|$)|عمود|اعمدة|أعمدة/i],
  ["stairs", /stair|step|سلم|سلالم|درج/i],
  ["opening", /^(d|w|dr|win)$|door|window|wind|glaz|glass|opening|باب|ابواب|أبواب|شباك|شبابيك/i],
  ["furniture", /furn|fern|fixt|equip|sanit|kitchen|bath|toilet|tree|land|plant|car|elec|plumb|hvac|mech|light|ceil|اثاث|أثاث|فرش|صحي|كهرب/i],
  ["wall", /wall|wal|mur|brick|block|جدار|حائط|حوائط|مباني|مبانى/i],
];

/** the role a layer's name states, or null when the name says nothing ("0", "2", "Layer1", "A") */
export function roleFromName(name: string): LayerRole | null {
  for (const [role, re] of NAME) if (re.test(name)) return role;
  return null;
}

export interface LayerInfo {
  name: string;
  segments: number;
  arcs: number;
  texts: number;
  /** drawn length, m */
  length: number;
  role: LayerRole;
  /** where the role comes from: the layer's name, what is drawn on it, or nothing to go by */
  by: "name" | "content" | "none";
}

interface Stats { segs: Segment[]; arcs: Arc[]; texts: number; length: number }

/** the share of the lines that sit in a pattern: four or more parallel lines beside them within a metre */
function patternShare(segs: Segment[]): number {
  const sample = segs.length > 1500 ? segs.filter((_, i) => i % Math.ceil(segs.length / 1500) === 0) : segs;
  const lines = sample.map((s) => {
    const dx = s.b.x - s.a.x, dy = s.b.y - s.a.y, len = Math.hypot(dx, dy) || 1;
    let ang = Math.atan2(dy, dx);
    if (ang < 0) ang += Math.PI;
    const ux = dx / len, uy = dy / len, p0 = s.a.x * ux + s.a.y * uy, p1 = s.b.x * ux + s.b.y * uy;
    return { k: Math.round((ang * 180) / Math.PI) % 180, nx: -uy, ny: ux, off: s.a.x * -uy + s.a.y * ux, lo: Math.min(p0, p1), hi: Math.max(p0, p1), ux, uy, s };
  });
  const buckets = new Map<number, number[]>();
  lines.forEach((l, i) => buckets.set(l.k, [...(buckets.get(l.k) ?? []), i]));
  let inPattern = 0;
  for (const [k, idx] of buckets) {
    const near = [...idx, ...(buckets.get((k + 1) % 180) ?? []), ...(buckets.get((k + 179) % 180) ?? [])];
    for (const i of idx) {
      const A = lines[i];
      let beside = 0;
      for (const j of near) {
        if (j === i) continue;
        const B = lines[j];
        const gap = Math.abs(A.off - (B.s.a.x * A.nx + B.s.a.y * A.ny));
        if (gap < 20 || gap > 1000) continue;
        const b0 = B.s.a.x * A.ux + B.s.a.y * A.uy, b1 = B.s.b.x * A.ux + B.s.b.y * A.uy;
        if (Math.min(A.hi, Math.max(b0, b1)) - Math.max(A.lo, Math.min(b0, b1)) < 100) continue;
        if (++beside >= 4) break;
      }
      if (beside >= 4) inPattern++;
    }
  }
  return lines.length ? inPattern / lines.length : 0;
}

/**
 * The role of a layer from what is drawn on it. Only the cases that can be
 * told with some certainty; null leaves the layer to the readers' own rules.
 */
export function roleFromContent(st: Stats, extent: number): LayerRole | null {
  const n = st.segs.length;
  if (st.texts >= 3 && n <= st.texts * 3) return "annotation";
  if (n < 6) return null;
  const lens = st.segs.map((s) => Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y)).sort((a, b) => a - b);
  const median = lens[lens.length >> 1];
  // a hatch, tiles or any dense pattern
  if (n >= 40 && patternShare(st.segs) >= 0.7) return "hatch";
  // walls: a fair share of the drawn length is pairs of faces a wall's thickness apart
  const paired = pairedLength(st.segs);
  if (st.length >= 20_000 && paired * 2 >= 0.45 * st.length) return "wall";
  // axes: a few lone lines, each running most of the way across the drawing (their bubbles are circles)
  if (n <= 80 && median >= 0.45 * extent) return "axis";
  // doors and furniture: curves take a large part of the layer
  if (st.arcs.length >= 4 && st.arcs.length >= 0.25 * n) {
    const swings = st.arcs.filter((a) => a.r >= 550 && a.r <= 1300).length;
    return swings >= 0.6 * st.arcs.length ? "opening" : "furniture";
  }
  return null;
}

function statsByLayer(d: ParsedDrawing): Map<string, Stats> {
  const by = new Map<string, Stats>();
  const at = (name: string) => {
    let s = by.get(name);
    if (!s) by.set(name, (s = { segs: [], arcs: [], texts: 0, length: 0 }));
    return s;
  };
  for (const s of d.segments) {
    const st = at(s.layer);
    st.segs.push(s);
    st.length += Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y);
  }
  for (const a of d.arcs) at(a.layer).arcs.push(a);
  for (const t of d.texts) at(t.layer).texts++;
  return by;
}

/** Every layer that holds something, with the role the platform takes it for; the busiest first. */
export function guessLayerRoles(d: ParsedDrawing): LayerInfo[] {
  const extent = Math.max(d.bounds.max.x - d.bounds.min.x, d.bounds.max.y - d.bounds.min.y);
  const out: LayerInfo[] = [];
  for (const [name, st] of statsByLayer(d)) {
    const named = roleFromName(name);
    const seen = named ? null : roleFromContent(st, extent);
    out.push({
      name, segments: st.segs.length, arcs: st.arcs.length, texts: st.texts, length: Math.round(st.length / 100) / 10,
      role: named ?? seen ?? "other", by: named ? "name" : seen ? "content" : "none",
    });
  }
  return out.sort((a, b) => b.length - a.length || b.segments - a.segments);
}

/**
 * The drawing with the engineer's roles applied: each layer given a role is
 * renamed to the name the engine's readers recognise for it ("other" leaves it
 * as it is). When a wall layer was named by the engineer, walls come from the
 * wall layers only.
 */
export function applyLayerRoles(d: ParsedDrawing, roles: Record<string, LayerRole>): ParsedDrawing {
  const map = new Map<string, string>();
  for (const [name, role] of Object.entries(roles)) if (role !== "other") map.set(name, CANONICAL[role]);
  if (!map.size) return d;
  const re = <T extends { layer: string }>(x: T): T => (map.has(x.layer) ? { ...x, layer: map.get(x.layer)! } : x);
  return {
    ...d,
    segments: d.segments.map(re),
    arcs: d.arcs.map(re),
    texts: d.texts.map(re),
    fills: d.fills?.map(re),
    layers: [...new Set(d.layers.map((l) => map.get(l) ?? l))],
    wallLayersSet: Object.values(roles).includes("wall") || d.wallLayersSet,
  };
}
