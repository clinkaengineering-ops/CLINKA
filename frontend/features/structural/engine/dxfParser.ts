// Minimal ASCII DXF reader for architectural plans (AutoCAD "Save As → DXF").
// Reads LINE, LWPOLYLINE, POLYLINE/VERTEX, ARC, CIRCLE, TEXT/MTEXT, SOLID/TRACE, HATCH (extent) and expands
// INSERT block references (doors, windows, furniture) with their transform.
// Everything is converted to millimetres.
import "./readingModel"; // the platform's own layer model: on wherever a drawing is read
import type { Arc, DrawingText, Fill, ParsedDrawing, Pt, Segment } from "./types";

type Pair = { code: number; value: string };

interface RawEntity {
  type: string;
  pairs: Pair[];
}

interface Transform {
  dx: number;
  dy: number;
  sx: number;
  sy: number;
  rot: number; // radians
}

const IDENTITY: Transform = { dx: 0, dy: 0, sx: 1, sy: 1, rot: 0 };

export class DxfError extends Error {}

/** DXF writes non-ASCII characters as \U+XXXX in many files. */
const unescapeUnicode = (v: string) =>
  v.includes("\\U+") ? v.replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16))) : v;

function readPairs(text: string): Pair[] {
  const lines = text.split(/\r?\n/);
  const pairs: Pair[] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = parseInt(lines[i].trim(), 10);
    if (Number.isNaN(code)) continue;
    pairs.push({ code, value: unescapeUnicode(lines[i + 1].trim()) });
  }
  return pairs;
}

/** $DWGCODEPAGE values (ANSI_1256, DOS720…) → a TextDecoder label. */
function codepageLabel(cp: string): string | null {
  const m = /^(?:ANSI|DOS)_?(\d{3,4})$/i.exec(cp.trim());
  if (!m) return null;
  const n = m[1];
  if (/^ANSI/i.test(cp)) return `windows-${n}`;
  return n === "720" ? "ibm866" /* nearest the browser offers */ : `ibm${n}`;
}

/**
 * Reads a DXF file's bytes as text. Files written by AutoCAD 2007 and later are
 * UTF-8; older ones (and converters such as LibreDWG) keep the drawing's own
 * Windows code page — ANSI_1256 for Arabic — so decode with that instead.
 */
export function decodeDxfBytes(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    // look for the header's code page in the first part of the file (ASCII)
    const head = new TextDecoder("latin1").decode(bytes.subarray(0, Math.min(bytes.length, 200_000)));
    const m = /\$DWGCODEPAGE\s*\r?\n\s*3\s*\r?\n([^\r\n]+)/.exec(head);
    const label = (m && codepageLabel(m[1])) || "windows-1256";
    try {
      return new TextDecoder(label).decode(bytes);
    } catch {
      return new TextDecoder("windows-1256").decode(bytes);
    }
  }
}

/** A drawing that only points at other DWG files (an Xref "plot" sheet). */
export function isXrefOnly(text: string): boolean {
  return /\n\s*1\s*\r?\n[^\r\n]*\.dwg\s*\r?\n/i.test(text);
}

/** Splits a run of pairs into entities (each starts at a group-code 0). */
function splitEntities(pairs: Pair[]): RawEntity[] {
  const out: RawEntity[] = [];
  let cur: RawEntity | null = null;
  for (const p of pairs) {
    if (p.code === 0) {
      if (cur) out.push(cur);
      cur = { type: p.value, pairs: [] };
    } else if (cur) {
      cur.pairs.push(p);
    }
  }
  if (cur) out.push(cur);
  return out;
}

function sections(pairs: Pair[]): Record<string, Pair[]> {
  const out: Record<string, Pair[]> = {};
  for (let i = 0; i < pairs.length; i++) {
    if (pairs[i].code === 0 && pairs[i].value === "SECTION" && pairs[i + 1]?.code === 2) {
      const name = pairs[i + 1].value;
      const start = i + 2;
      let j = start;
      while (j < pairs.length && !(pairs[j].code === 0 && pairs[j].value === "ENDSEC")) j++;
      out[name] = pairs.slice(start, j);
      i = j;
    }
  }
  return out;
}

const num = (e: RawEntity, code: number, def = 0) => {
  const p = e.pairs.find((q) => q.code === code);
  return p ? parseFloat(p.value) : def;
};
const str = (e: RawEntity, code: number, def = "") => e.pairs.find((q) => q.code === code)?.value ?? def;

function apply(t: Transform, p: Pt): Pt {
  const x = p.x * t.sx;
  const y = p.y * t.sy;
  const c = Math.cos(t.rot);
  const s = Math.sin(t.rot);
  return { x: x * c - y * s + t.dx, y: x * s + y * c + t.dy };
}

function compose(outer: Transform, inner: Transform): Transform {
  // apply inner first, then outer
  const o = apply(outer, { x: inner.dx, y: inner.dy });
  return { dx: o.x, dy: o.y, sx: outer.sx * inner.sx, sy: outer.sy * inner.sy, rot: outer.rot + inner.rot };
}

/** $INSUNITS → mm factor. 0 = unitless. */
const UNIT_TO_MM: Record<number, number> = { 1: 25.4, 2: 304.8, 4: 1, 5: 10, 6: 1000 };

const CANDIDATE_SCALES = [1, 10, 1000, 25.4, 304.8]; // mm, cm, m, in, ft

const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

/**
 * Drawing unit → mm from content. Door swings (quarter arcs) are 0.6–1.4 m;
 * wall faces are 0.08–0.45 m apart. Returns null when the evidence is unclear.
 */
export function inferUnitScale(segments: Segment[], arcs: Arc[], texts: { height: number }[] = []): number | null {
  // 1) Walls on a wall layer are the strongest evidence: their thickness (80–400 mm)
  //    fits one unit only. Door arcs can be confused with furniture and fixtures
  //    (seen in the dataset: 12 cm walls in metres read as feet from sink arcs).
  const wallSegs = segments.filter((s) => /wall|حائط|حوائط|^w$/i.test(s.layer));
  const wallFit = gapScale(wallSegs, 5);
  if (wallFit !== null) return wallFit;
  // Room names and notes are 10–60 cm tall on a plan: a second, independent clue
  // (project 11: bay curves taken for doors made metres look like feet; its
  // 0.17 m texts settle it).
  const heights = texts.map((t) => t.height).filter((h) => h > 0);
  const textFit = heights.length >= 5 ? (() => {
    const h = median(heights);
    const fits = CANDIDATE_SCALES.filter((s) => h * s >= 100 && h * s <= 600);
    return fits.length === 1 ? fits[0] : null;
  })() : null;
  // 2) Door swings are drawn as arcs of roughly 60–100° (some offices draw 75°).
  // When the drawing has a door layer, only its arcs count.
  const swingArcs = arcs.filter((a) => {
    let sw = (a.end - a.start) % 360;
    if (sw < 0) sw += 360;
    return sw >= 60 && sw <= 100 && a.r > 0;
  });
  const onDoorLayer = swingArcs.filter((a) => /^(d|dr|door|doors)$|door|باب|ابواب|أبواب/i.test(a.layer));
  const swings = (onDoorLayer.length >= 3 ? onDoorLayer : swingArcs).map((a) => a.r);
  if (swings.length >= 3) {
    // Quarter arcs also appear in sanitary fixtures and furniture, so count
    // how many arcs would be door-sized under each unit and take the clear winner.
    const votes = CANDIDATE_SCALES.map((s) => ({ s, n: swings.filter((r) => r * s >= 550 && r * s <= 1400).length }))
      .sort((a, b) => b.n - a.n);
    if (votes[0].n >= 3 && votes[0].n >= 1.5 * votes[1].n) {
      // the doors must agree with the texts, unless they win by a wide margin
      const sure = votes[0].n >= 6 && votes[0].n >= 3 * votes[1].n;
      if (textFit === null || textFit === votes[0].s || sure) return votes[0].s;
      return textFit;
    }
  }
  if (textFit !== null) return textFit;
  // 3) Fall back to the most common gap between close parallel lines of any layer.
  return gapScale(segments, 10);
}

/**
 * Unit from the most common gap between close parallel lines (horizontal and
 * vertical): wall faces are 80–400 mm apart. Null unless exactly one unit fits.
 */
function gapScale(segments: Segment[], minGaps: number): number | null {
  const gaps: number[] = [];
  for (const axis of ["h", "v"] as const) {
    const ls = segments
      .filter((s) =>
        axis === "h"
          ? Math.abs(s.a.y - s.b.y) <= 1e-6 * (Math.abs(s.a.x - s.b.x) + 1) && s.a.x !== s.b.x
          : Math.abs(s.a.x - s.b.x) <= 1e-6 * (Math.abs(s.a.y - s.b.y) + 1) && s.a.y !== s.b.y,
      )
      .map((s) =>
        axis === "h"
          ? { c: s.a.y, lo: Math.min(s.a.x, s.b.x), hi: Math.max(s.a.x, s.b.x) }
          : { c: s.a.x, lo: Math.min(s.a.y, s.b.y), hi: Math.max(s.a.y, s.b.y) },
      )
      .sort((p, q) => p.c - q.c);
    for (let i = 0; i < ls.length && gaps.length < 4000; i++) {
      for (let j = i + 1; j < ls.length && j < i + 12; j++) {
        const g = ls[j].c - ls[i].c;
        if (g <= 0) continue;
        const ov = Math.min(ls[i].hi, ls[j].hi) - Math.max(ls[i].lo, ls[j].lo);
        if (ov > 3 * g) {
          gaps.push(g);
          break;
        }
      }
    }
  }
  if (gaps.length < minGaps) return null;
  const g = median(gaps);
  const fits = CANDIDATE_SCALES.filter((s) => g * s >= 80 && g * s <= 400);
  return fits.length === 1 ? fits[0] : null;
}

/**
 * A text as typed, without MTEXT's formatting: "\\P" is a new line, "{\\fArial|b0;…}" a formatted group.
 * Only the braces of such a group are formatting. A brace on its own is a LETTER in the old Arabic CAD fonts
 * ("}" is د, "{" is ج): stripping every "}" took the د out of "الدور", "جدول", "الأعمدة" and "المسجد" on an
 * office's own file, and with it the sheets' titles.
 */
export function plainText(raw: string): string {
  let s = raw.replace(/\\P/g, " ");
  // formatted groups, innermost first
  for (let k = 0; k < 6; k++) {
    const next = s.replace(/\{\\[^;{}]*;([^{}]*)\}/g, "$1");
    if (next === s) break;
    s = next;
  }
  // an opening code left without its end (cut text): the code goes, its text stays
  s = s.replace(/\{\\[^;{}]*;/g, "");
  // a whole text wrapped in one plain group
  const whole = /^\{([^{}]*)\}$/.exec(s);
  return whole ? whole[1] : s;
}

/** `trustHeader`: the file was written by the platform itself (from a PDF), its units are certain. */
export function parseDxf(text: string, opts: { trustHeader?: boolean } = {}): ParsedDrawing {
  if (text.startsWith("AutoCAD Binary DXF")) {
    throw new DxfError("binary");
  }
  const pairs = readPairs(text);
  const secs = sections(pairs);
  if (!secs.ENTITIES) throw new DxfError("no-entities");

  // Header units
  let unitScale = 1;
  let unitSource: ParsedDrawing["unitSource"] = "guessed";
  const header = secs.HEADER ?? [];
  const ui = header.findIndex((p) => p.code === 9 && p.value === "$INSUNITS");
  if (ui >= 0 && header[ui + 1]) {
    const u = parseInt(header[ui + 1].value, 10);
    if (UNIT_TO_MM[u]) {
      unitScale = UNIT_TO_MM[u];
      unitSource = "header";
    }
  }

  // Blocks
  const blocks = new Map<string, RawEntity[]>();
  if (secs.BLOCKS) {
    const ents = splitEntities(secs.BLOCKS);
    let name: string | null = null;
    let base: Pt = { x: 0, y: 0 };
    let body: RawEntity[] = [];
    for (const e of ents) {
      if (e.type === "BLOCK") {
        name = str(e, 2);
        base = { x: num(e, 10), y: num(e, 20) };
        body = [];
      } else if (e.type === "ENDBLK") {
        if (name) {
          // shift so the base point is the origin
          blocks.set(
            name,
            body.map((b) => ({ ...b, pairs: b.pairs, base } as RawEntity & { base: Pt })),
          );
        }
        name = null;
      } else if (name) {
        body.push(e);
      }
    }
  }

  const segments: Segment[] = [];
  const arcs: Arc[] = [];
  const texts: DrawingText[] = [];
  const fills: Fill[] = [];
  const layers = new Set<string>();

  // the handle of the entity of the drawing a line came from (the block reference's, for a line inside a block):
  // what ties a wall, and whatever is built on it, back to the architect's file
  let src = "";
  const addSeg = (t: Transform, a: Pt, b: Pt, layer: string) => {
    segments.push(src ? { a: apply(t, a), b: apply(t, b), layer, src } : { a: apply(t, a), b: apply(t, b), layer });
  };

  function walk(entities: RawEntity[], t: Transform, depth: number, parentLayer?: string) {
    for (let i = 0; i < entities.length; i++) {
      const e = entities[i];
      if (depth === 0) src = str(e, 5, "");
      let layer = str(e, 8, parentLayer ?? "0");
      if (layer === "0" && parentLayer) layer = parentLayer; // block entities on layer 0 inherit
      layers.add(layer);
      const base = (e as RawEntity & { base?: Pt }).base ?? { x: 0, y: 0 };
      const local = (p: Pt): Pt => ({ x: p.x - base.x, y: p.y - base.y });
      switch (e.type) {
        case "LINE":
          addSeg(t, local({ x: num(e, 10), y: num(e, 20) }), local({ x: num(e, 11), y: num(e, 21) }), layer);
          break;
        case "LWPOLYLINE": {
          const xs = e.pairs.filter((p) => p.code === 10).map((p) => parseFloat(p.value));
          const ys = e.pairs.filter((p) => p.code === 20).map((p) => parseFloat(p.value));
          const closed = (num(e, 70) & 1) === 1;
          const pts = xs.map((x, k) => local({ x, y: ys[k] ?? 0 }));
          for (let k = 0; k + 1 < pts.length; k++) addSeg(t, pts[k], pts[k + 1], layer);
          if (closed && pts.length > 2) addSeg(t, pts[pts.length - 1], pts[0], layer);
          break;
        }
        case "POLYLINE": {
          const closed = (num(e, 70) & 1) === 1;
          const pts: Pt[] = [];
          let j = i + 1;
          while (j < entities.length && entities[j].type === "VERTEX") {
            pts.push(local({ x: num(entities[j], 10), y: num(entities[j], 20) }));
            j++;
          }
          if (entities[j]?.type === "SEQEND") j++;
          for (let k = 0; k + 1 < pts.length; k++) addSeg(t, pts[k], pts[k + 1], layer);
          if (closed && pts.length > 2) addSeg(t, pts[pts.length - 1], pts[0], layer);
          i = j - 1;
          break;
        }
        case "ARC":
        case "CIRCLE": {
          const c = apply(t, local({ x: num(e, 10), y: num(e, 20) }));
          const r = num(e, 40) * Math.abs(t.sx);
          const rotDeg = (t.rot * 180) / Math.PI;
          arcs.push({
            c,
            r,
            start: e.type === "ARC" ? num(e, 50) + rotDeg : 0,
            end: e.type === "ARC" ? num(e, 51) + rotDeg : 360,
            layer,
          });
          break;
        }
        case "TEXT":
        case "MTEXT": {
          const raw = str(e, 1);
          texts.push({
            at: apply(t, local({ x: num(e, 10), y: num(e, 20) })),
            text: plainText(raw),
            height: num(e, 40) * Math.abs(t.sy),
            layer,
          });
          break;
        }
        case "SOLID":
        case "TRACE": {
          // corners come in zig-zag order (1, 2, 4, 3); a triangle repeats its 3rd corner
          const c = [10, 11, 12, 13].map((k) => local({ x: num(e, k), y: num(e, k + 10) }));
          const ring = [c[0], c[1], c[3], c[2]].filter((p, k, a) => k === 0 || Math.hypot(p.x - a[k - 1].x, p.y - a[k - 1].y) > 1e-9);
          if (ring.length >= 3) fills.push({ pts: ring.map((p) => apply(t, p)), layer });
          break;
        }
        case "HATCH": {
          // boundary points only: each path starts at code 92 and ends at 97
          // (the elevation point before and the seed points after are skipped)
          const xs: number[] = [], ys: number[] = [];
          let inPath = false;
          for (let k = 0; k + 1 < e.pairs.length; k++) {
            const p = e.pairs[k], q = e.pairs[k + 1];
            if (p.code === 92) inPath = true;
            else if (p.code === 97 || p.code === 75) inPath = false;
            else if (inPath && ((p.code === 10 && q.code === 20) || (p.code === 11 && q.code === 21))) {
              xs.push(parseFloat(p.value)); ys.push(parseFloat(q.value));
            }
          }
          if (xs.length >= 3) {
            const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
            fills.push({ pts: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }].map((p) => apply(t, local(p))), layer });
          }
          break;
        }
        case "INSERT": {
          if (depth > 4) break;
          const name = str(e, 2);
          const block = blocks.get(name);
          if (!block) break;
          const inner: Transform = {
            dx: num(e, 10) - base.x,
            dy: num(e, 20) - base.y,
            sx: num(e, 41, 1),
            sy: num(e, 42, 1),
            rot: (num(e, 50) * Math.PI) / 180,
          };
          const before = segments.length;
          walk(block, compose(t, inner), depth + 1, layer);
          // "*X…" anonymous blocks are hatches saved the old way: their lines fill a region
          if (/^\*X/i.test(name) && segments.length > before) {
            let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
            for (let k = before; k < segments.length; k++) for (const p of [segments[k].a, segments[k].b]) {
              x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y);
            }
            fills.push({ pts: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }], layer });
          }
          break;
        }
        default:
          break;
      }
    }
  }

  walk(splitEntities(secs.ENTITIES), IDENTITY, 0);

  if (segments.length === 0) throw new DxfError("empty");

  // Guess units when the header does not say: typical buildings are 8–80 m.
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const s of segments) {
    for (const p of [s.a, s.b]) {
      minX = Math.min(minX, p.x); minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y);
    }
  }
  // Architects often leave the header wrong or stack many sheets in one file,
  // so trust what is drawn: door swings and wall thicknesses have known sizes.
  // (text heights only help when the header says nothing: they never overrule it)
  const fromContent = opts.trustHeader && unitSource === "header" ? null : inferUnitScale(segments, arcs, unitSource === "header" ? [] : texts);
  if (fromContent !== null && (unitSource === "guessed" || fromContent !== unitScale)) {
    unitScale = fromContent;
    unitSource = "content";
  } else if (unitSource === "guessed") {
    const size = Math.max(maxX - minX, maxY - minY);
    unitScale = size < 300 ? 1000 : size < 8000 ? 10 : 1; // m, cm or mm
  }

  const k = unitScale;
  const sc = (p: Pt): Pt => ({ x: p.x * k, y: p.y * k });
  return {
    segments: segments.map((s) => (s.src ? { a: sc(s.a), b: sc(s.b), layer: s.layer, src: s.src } : { a: sc(s.a), b: sc(s.b), layer: s.layer })),
    arcs: arcs.map((a) => ({ ...a, c: sc(a.c), r: a.r * k })),
    texts: texts.map((tx) => ({ ...tx, at: sc(tx.at), height: tx.height * k })),
    fills: fills.map((f) => ({ ...f, pts: f.pts.map(sc) })),
    layers: [...layers],
    unitScale: k,
    unitSource,
    bounds: { min: { x: minX * k, y: minY * k }, max: { x: maxX * k, y: maxY * k } },
  };
}
