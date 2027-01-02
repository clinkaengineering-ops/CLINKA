// Renders the drawing set: SVG (preview and PDF printing, Arabic or English)
// and an AutoCAD DXF with every sheet side by side at true size.
import type { Dim, DrawingSheet, Item, Layer } from "./drawings";
import { PAPER } from "./drawings";
import type { Pt } from "./types";
import { arabicDigits, cadEscape, EM_PER_CAP, estimateWidth, layoutLine, type Measure } from "./cadArabic";

const COLOR: Record<Layer, string> = {
  FRAME: "#0f172a", TITLE: "#0f172a", GRID: "#c97a51", DIM: "#475569", COLUMN: "#0f3d50", BEAM: "#196481",
  "SLAB-BOT": "#196481", "SLAB-TOP": "#c2410c", FOOTING: "#0f3d50", PC: "#64748b", STEEL: "#b91c1c",
  TABLE: "#0f172a", TEXT: "#0f172a", ARCH: "#94a3b8",
};
const WIDTH: Partial<Record<Layer, number>> = { FRAME: 0.6, FOOTING: 0.35, BEAM: 0.25, "SLAB-BOT": 0.35, "SLAB-TOP": 0.45, STEEL: 0.35 };

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** The string to show: the Arabic version with Arabic-Indic digits, or the English one. */
function textFor(it: Extract<Item, { k: "text" }>, lang: "ar" | "en"): string {
  if (lang !== "ar") return it.en;
  return arabicDigits(it.ar ?? it.en);
}

/** One sheet as a standalone SVG string (paper millimetres). */
export function sheetSvg(sheet: DrawingSheet, lang: "ar" | "en"): string {
  const H = PAPER.h;
  const Y = (y: number) => (H - y).toFixed(2);
  const parts: string[] = [];
  for (const it of sheet.items) {
    const stroke = COLOR[it.layer];
    const sw = WIDTH[it.layer] ?? 0.18;
    switch (it.k) {
      case "line":
        parts.push(`<line x1="${it.a.x.toFixed(2)}" y1="${Y(it.a.y)}" x2="${it.b.x.toFixed(2)}" y2="${Y(it.b.y)}" stroke="${stroke}" stroke-width="${sw}"${it.dash ? ' stroke-dasharray="3 1.2"' : ""}/>`);
        break;
      case "rect":
        parts.push(`<rect x="${it.x.toFixed(2)}" y="${Y(it.y + it.h)}" width="${it.w.toFixed(2)}" height="${it.h.toFixed(2)}" fill="${it.fill ? stroke : "none"}" stroke="${stroke}" stroke-width="${sw}"${it.dash ? ' stroke-dasharray="2 1"' : ""}/>`);
        break;
      case "circle":
        parts.push(`<circle cx="${it.c.x.toFixed(2)}" cy="${Y(it.c.y)}" r="${it.r.toFixed(2)}" fill="${it.fill ? stroke : "white"}" stroke="${stroke}" stroke-width="${sw}"/>`);
        break;
      case "text": {
        const s = textFor(it, lang);
        const ar = lang === "ar" && /[\u0600-\u06FF]/.test(s);
        const rtl = ar && !it.ltr;
        const right = rtl && it.arRight !== undefined;
        const align = right ? "r" : (it.align ?? "c");
        const tx = right ? it.arRight! : it.at.x;
        const anchor = align === "c" ? "middle" : (align === "l") !== rtl ? "start" : "end";
        const rot = it.rot ? ` transform="rotate(${-it.rot} ${tx.toFixed(2)} ${Y(it.at.y)})"` : "";
        // labels like "ك٢ (٢٥×٧٠)" read left to right, Arabic words inside keep their shape
        const body = ar && it.ltr
          ? esc(s).replace(/[\u0621-\u064A]{2,}/g, (w) => `<tspan direction="rtl" unicode-bidi="isolate">${w}</tspan>`)
          : esc(s);
        const dir = rtl ? ' direction="rtl"' : ar ? ' direction="ltr" unicode-bidi="bidi-override"' : "";
        parts.push(
          `<text x="${tx.toFixed(2)}" y="${Y(it.at.y)}" font-size="${it.h}" fill="${stroke}" text-anchor="${anchor}"${dir}${it.bold ? ' font-weight="700"' : ""}${rot}>${body}</text>`,
        );
        break;
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${PAPER.w} ${PAPER.h}" width="${PAPER.w}mm" height="${PAPER.h}mm" font-family="'IBM Plex Sans Arabic', 'Segoe UI', Tahoma, Arial, sans-serif" style="background:#fff">${parts.join("")}</svg>`;
}

/** Printable HTML: one A1 page per sheet; the browser's "Save as PDF" makes the PDF. */
/**
 * A sheet for a black-and-white plotter: every colour to black (white stays
 * white); the line weights and dash patterns still tell the elements apart.
 */
export const monoSvg = (svg: string) =>
  svg
    // the bars drawn heavier than the concrete, as on a black-and-white structural sheet
    .replace(new RegExp(`stroke="${COLOR.STEEL}" stroke-width="([\\d.]+)"`, "g"), (_m, w: string) => `stroke="#000000" stroke-width="${(Number(w) * 2).toFixed(2)}"`)
    .replace(/#[0-9a-fA-F]{6}\b/g, (c) => (c.toLowerCase() === "#ffffff" ? c : "#000000"));

export function printableHtml(sheets: DrawingSheet[], lang: "ar" | "en", title: string, opts: { mono?: boolean } = {}): string {
  const svgOf = (s: DrawingSheet) => (opts.mono ? monoSvg(sheetSvg(s, lang)) : sheetSvg(s, lang));
  return `<!doctype html><html lang="${lang}" dir="${lang === "ar" ? "rtl" : "ltr"}"><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>@page{size:841mm 594mm;margin:0}html,body{margin:0;background:#e2e8f0}.page{width:841mm;height:594mm;page-break-after:always;break-after:page;background:#fff;margin:0 auto}.page svg{display:block;width:841mm;height:594mm}@media screen{.page{margin:16px auto;box-shadow:0 2px 12px rgba(0,0,0,.15);zoom:.35}}</style>
</head><body>${sheets.map((s) => `<div class="page">${svgOf(s)}</div>`).join("")}<script>window.onload=function(){setTimeout(function(){window.print()},400)}</script></body></html>`;
}

// ---------------------------------------------------------------- DXF

const LAYERS: [Layer, number][] = [
  ["FRAME", 7], ["TITLE", 7], ["GRID", 30], ["DIM", 8], ["COLUMN", 5], ["BEAM", 4], ["SLAB-BOT", 4],
  ["SLAB-TOP", 1], ["FOOTING", 5], ["PC", 8], ["STEEL", 1], ["TABLE", 7], ["TEXT", 7], ["ARCH", 9],
];

/** Characters Arial may lack are swapped for safe ones. */
const cadClean = (s: string) => s.replace(/∥/g, "//").replace(/✕/g, "×");

const styleName = (k: number) => `CLINKA-${k}`;
/** how CAD redraws a dimension of a sheet at 1:k once it is edited: metres to the centimetre, ticks, the figure over its line */
const dimStyle = (k: number) =>
  // AutoCAD refuses an R12 file whose style leaves any of its variables out: every one is written
  `0\nDIMSTYLE\n2\n${styleName(k)}\n70\n0\n3\n\n4\n\n5\n\n6\n\n7\n\n40\n${k}\n41\n1\n42\n0\n43\n3.75\n44\n1.5\n45\n0\n46\n0\n47\n0\n48\n0\n140\n2.3\n141\n0\n142\n1\n143\n25.4\n144\n0.001\n145\n0\n146\n1\n147\n1\n71\n0\n72\n0\n73\n0\n74\n0\n75\n0\n76\n0\n77\n1\n78\n0\n170\n0\n171\n2\n172\n1\n173\n0\n174\n0\n175\n0\n176\n0\n177\n0\n178\n0`;

/** A dimension as CAD has it: the DIMENSION, and the block with its picture as it is on paper (R12 needs both). */
function dimensionDxf(d: Dim, name: string, k: number, P: (p: Pt) => Pt, lang: "ar" | "en"): { block: string; entity: string } {
  const H = d.way === "H", on = (q: Pt, past = 0): Pt => (H ? { x: q.x, y: d.at + past } : { x: d.at + past, y: q.y });
  const xy = (p: Pt, i: number) => `${10 + i}\n${p.x.toFixed(1)}\n${20 + i}\n${p.y.toFixed(1)}\n${30 + i}\n0`;
  const line = (a: Pt, b: Pt) => `0\nLINE\n8\nDIM\n${xy(P(a), 0)}\n${xy(P(b), 1)}`;
  const A = on(d.a), B = on(d.b), parts = [line(A, B)];
  for (const [foot, end] of [[d.a, on(d.a, d.past)], [d.b, on(d.b, d.past)]] as const) if (Math.hypot(foot.x - end.x, foot.y - end.y) > 1e-6) parts.push(line(foot, end));
  for (const c of [A, B]) parts.push(line({ x: c.x - d.tick, y: c.y - d.tick }, { x: c.x + d.tick, y: c.y + d.tick }));
  const cap = d.h / EM_PER_CAP, s = lang === "ar" ? arabicDigits(d.s) : d.s, rot = H ? 0 : 90;
  parts.push(`0\nTEXT\n8\nDIM\n${xy(P(d.text), 0)}\n40\n${(cap * k).toFixed(1)}\n1\n${cadEscape(s)}\n50\n${rot}\n7\nAR\n72\n1\n${xy(P(d.text), 1)}`);
  const mid = H ? { x: d.text.x, y: d.text.y + cap / 2 } : { x: d.text.x - cap / 2, y: d.text.y };
  return {
    block: `0\nBLOCK\n8\n0\n2\n${name}\n70\n1\n10\n0\n20\n0\n30\n0\n3\n${name}\n${parts.join("\n")}\n0\nENDBLK\n8\n0`,
    // 70: level or upright (0), its figure where we put it (128); the figure itself is measured, never typed
    entity: `0\nDIMENSION\n8\nDIM\n2\n${name}\n${xy(P(B), 0)}\n${xy(P(mid), 1)}\n70\n128\n${xy(P(d.a), 3)}\n${xy(P(d.b), 4)}\n50\n${rot}\n3\n${styleName(k)}`,
  };
}

export interface DxfOptions {
  /** text language; Arabic uses Arial and is laid out right to left by us */
  lang?: "ar" | "en";
  /** width of a text in paper mm for a cap height in paper mm (Arial) */
  measure?: Measure;
}

export function drawingSetDxf(sheets: DrawingSheet[], opts: DxfOptions = {}): string {
  const lang = opts.lang ?? "ar";
  const measure = opts.measure ?? estimateWidth;
  const out: string[] = [];
  // each dimension's own picture is a block of its own, and the style it is redrawn with when it is edited goes by the sheet's scale
  const blocks: string[] = [], styles = new Set<number>();
  // dashed lines are one line of a dashed type, whose dashes are as long as on paper at each scale drawn at
  const dashes = new Set<number>(), dashOf = (k: number) => { dashes.add(k); return `6\nDASHED-${k}\n`; };
  let ox = 0;
  // sheets with no single scale (general notes, special elements) are laid out at the scale of the first plan, so
  // that they stand beside the others the size of a sheet — not shrunk to a point (scale 0) or to paper size (1)
  const planScale = sheets.find((s) => s.scale > 1)?.scale ?? 100;
  for (const sheet of sheets) {
    const k = sheet.scale > 1 ? sheet.scale : planScale; // paper mm → real mm
    const P0 = (p: Pt) => ({ x: ox + p.x * k, y: p.y * k });
    // the item being written: a detail with a scale of its own is drawn about its point at THAT scale (it measures
    // true); everything else at the sheet's scale
    let cur: { ds?: number; dorg?: Pt } = {};
    const P = (p: Pt) => (cur.ds && cur.dorg ? { x: ox + cur.dorg.x * k + (p.x - cur.dorg.x) * cur.ds, y: cur.dorg.y * k + (p.y - cur.dorg.y) * cur.ds } : P0(p));
    const K = () => cur.ds ?? k;
    const line = (a: Pt, b: Pt, layer: Layer, dash?: boolean) => {
      const A = P(a), B = P(b);
      {
        out.push(`0\nLINE\n8\n${layer}\n${dash ? dashOf(K()) : ""}10\n${A.x.toFixed(1)}\n20\n${A.y.toFixed(1)}\n30\n0\n11\n${B.x.toFixed(1)}\n21\n${B.y.toFixed(1)}\n31\n0`);
      }
    };
    /** a closed outline as one object, to be picked and edited as one */
    const outline = (pts: Pt[], layer: Layer, dash?: boolean) => out.push(
      `0\nPOLYLINE\n8\n${layer}\n${dash ? dashOf(K()) : ""}66\n1\n10\n0\n20\n0\n30\n0\n70\n1`,
      ...pts.map(P).map((p) => `0\nVERTEX\n8\n${layer}\n10\n${p.x.toFixed(1)}\n20\n${p.y.toFixed(1)}\n30\n0`),
      `0\nSEQEND\n8\n${layer}`,
    );
    // the sheet's name and scale under it, so the file says what each sheet is and how to read it
    {
      const hasDetails = (sheet.items as Item[]).some((i) => i.ds && i.ds !== k);
      const label = `${sheet.no}  ${lang === "ar" ? sheet.title.ar : sheet.title.en}  1:${sheet.scale > 1 ? sheet.scale : "-"}${hasDetails ? "  (details at their own scale, true size)" : ""}`;
      out.push(`0\nTEXT\n8\nTITLE\n10\n${ox.toFixed(1)}\n20\n${(-12 * k).toFixed(1)}\n30\n0\n40\n${(5 * k).toFixed(1)}\n1\n${cadEscape(cadClean(/[\u0600-\u06FF]/.test(label) ? `${sheet.no}  1:${sheet.scale > 1 ? sheet.scale : "-"}` : label))}\n7\nAR`);
    }
    for (const it of sheet.items as Item[]) {
      if (it.paper) continue; // a dimension: below
      cur = it;
      switch (it.k) {
        case "line":
          line(it.a, it.b, it.layer, it.dash);
          break;
        case "rect": {
          const c = [{ x: it.x, y: it.y }, { x: it.x + it.w, y: it.y }, { x: it.x + it.w, y: it.y + it.h }, { x: it.x, y: it.y + it.h }];
          // (a detail at a scale of its own keeps its four lines: what its tests measure)
          if (it.ds) for (let i = 0; i < 4; i++) line(c[i], c[(i + 1) % 4], it.layer, it.dash);
          else outline(c, it.layer, it.dash);
          if (it.fill) {
            const [a, b, , d] = c.map(P);
            const cc = P(c[2]);
            out.push(`0\nSOLID\n8\n${it.layer}\n10\n${a.x.toFixed(1)}\n20\n${a.y.toFixed(1)}\n30\n0\n11\n${b.x.toFixed(1)}\n21\n${b.y.toFixed(1)}\n31\n0\n12\n${d.x.toFixed(1)}\n22\n${d.y.toFixed(1)}\n32\n0\n13\n${cc.x.toFixed(1)}\n23\n${cc.y.toFixed(1)}\n33\n0`);
          }
          break;
        }
        case "circle": {
          const c = P(it.c);
          out.push(`0\nCIRCLE\n8\n${it.layer}\n10\n${c.x.toFixed(1)}\n20\n${c.y.toFixed(1)}\n30\n0\n40\n${(it.r * K()).toFixed(1)}`);
          break;
        }
        case "text": {
          const s = cadClean(textFor(it, lang));
          if (!s.trim()) break;
          const cap = it.h / EM_PER_CAP; // same look as the SVG font size
          const rot = it.rot ?? 0;
          const text = (at: Pt, str: string, h72: number) => {
            const p = P(at);
            const second = h72 ? `\n72\n${h72}\n11\n${p.x.toFixed(1)}\n21\n${p.y.toFixed(1)}\n31\n0` : "";
            out.push(`0\nTEXT\n8\n${it.layer}\n10\n${p.x.toFixed(1)}\n20\n${p.y.toFixed(1)}\n30\n0\n40\n${(cap * K()).toFixed(1)}\n1\n${cadEscape(str)}\n50\n${rot}\n7\nAR${second}`);
          };
          if (!/[\u0600-\u06FF]/.test(s)) {
            text(it.at, s, it.align === "l" ? 0 : it.align === "r" ? 2 : 1);
            break;
          }
          // left-aligned paragraphs start from the right in Arabic
          const rtl = !it.ltr;
          const anchorX = rtl && it.arRight !== undefined ? it.arRight : it.at.x;
          const align = rtl && it.arRight !== undefined ? "r" : it.align;
          // Arabic: our own layout, one TEXT per word / number / mark
          const { runs, width } = layoutLine(s, cap, rtl ? "rtl" : "ltr", measure);
          const dx = Math.cos((rot * Math.PI) / 180), dy = Math.sin((rot * Math.PI) / 180);
          // distance from the anchor to the right end of the line
          const right = align === "l" ? width : align === "r" ? 0 : width / 2;
          for (const r of runs) {
            const off = right - r.rightOffset;
            text({ x: anchorX + dx * off, y: it.at.y + dy * off }, r.text, 2);
          }
          break;
        }
      }
    }
    for (const d of sheet.dims ?? []) {
      styles.add(k);
      const { block, entity } = dimensionDxf(d, `*D${blocks.length + 1}`, k, P0, lang);
      blocks.push(block); out.push(entity);
    }
    ox += (PAPER.w + 60) * k;
  }
  const layerTable = LAYERS.map(([n, c]) => `0\nLAYER\n2\n${n}\n70\n0\n62\n${c}\n6\nCONTINUOUS`).join("\n");
  return [
    "0\nSECTION\n2\nHEADER\n9\n$ACADVER\n1\nAC1009\n9\n$INSUNITS\n70\n4\n9\n$LUNITS\n70\n2\n9\n$LUPREC\n70\n2\n9\n$TEXTSTYLE\n7\nAR\n0\nENDSEC",
    // the line type the layers name is defined in the file (a reader that checks it — a DWG converter — warned without it)
    `0\nSECTION\n2\nTABLES\n0\nTABLE\n2\nLTYPE\n70\n${1 + dashes.size}\n0\nLTYPE\n2\nCONTINUOUS\n70\n0\n3\nSolid line\n72\n65\n73\n0\n40\n0.0\n${[...dashes].map((k) => `0\nLTYPE\n2\nDASHED-${k}\n70\n0\n3\nDashed, 1:${k} __ __ __\n72\n65\n73\n2\n40\n${(4.2 * k).toFixed(1)}\n49\n${(3 * k).toFixed(1)}\n49\n${(-1.2 * k).toFixed(1)}\n`).join("")}0\nENDTAB\n` +
    `0\nTABLE\n2\nLAYER\n70\n${LAYERS.length}\n${layerTable}\n0\nENDTAB\n` +
      `0\nTABLE\n2\nSTYLE\n70\n1\n0\nSTYLE\n2\nAR\n70\n0\n40\n0\n41\n1\n50\n0\n71\n0\n42\n2.5\n3\narial.ttf\n4\n\n0\nENDTAB\n${styles.size ? `0\nTABLE\n2\nDIMSTYLE\n70\n${styles.size}\n${[...styles].map(dimStyle).join("\n")}\n0\nENDTAB\n` : ""}0\nENDSEC`,
    ...(blocks.length ? ["0\nSECTION\n2\nBLOCKS", ...blocks, "0\nENDSEC"] : []),
    "0\nSECTION\n2\nENTITIES",
    ...out,
    "0\nENDSEC\n0\nEOF\n",
  ].join("\n");
}
