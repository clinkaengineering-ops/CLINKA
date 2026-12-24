// Renders the drawing set: SVG (preview and PDF printing, Arabic or English)
// and an AutoCAD DXF with every sheet side by side at true size.
import type { DrawingSheet, Item, Layer } from "./drawings";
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
      if (!dash) {
        out.push(`0\nLINE\n8\n${layer}\n10\n${A.x.toFixed(1)}\n20\n${A.y.toFixed(1)}\n30\n0\n11\n${B.x.toFixed(1)}\n21\n${B.y.toFixed(1)}\n31\n0`);
        return;
      }
      // dashes drawn as real segments so every CAD shows them the same
      const len = Math.hypot(B.x - A.x, B.y - A.y);
      const on = 3 * K(), off = 1.2 * K();
      for (let s = 0; s < len; s += on + off) {
        const e = Math.min(len, s + on);
        const f = (u: number) => ({ x: A.x + ((B.x - A.x) * u) / len, y: A.y + ((B.y - A.y) * u) / len });
        const p = f(s), q = f(e);
        out.push(`0\nLINE\n8\n${layer}\n10\n${p.x.toFixed(1)}\n20\n${p.y.toFixed(1)}\n30\n0\n11\n${q.x.toFixed(1)}\n21\n${q.y.toFixed(1)}\n31\n0`);
      }
    };
    // the sheet's name and scale under it, so the file says what each sheet is and how to read it
    {
      const hasDetails = (sheet.items as Item[]).some((i) => i.ds && i.ds !== k);
      const label = `${sheet.no}  ${lang === "ar" ? sheet.title.ar : sheet.title.en}  1:${sheet.scale > 1 ? sheet.scale : "-"}${hasDetails ? "  (details at their own scale, true size)" : ""}`;
      out.push(`0\nTEXT\n8\nTITLE\n10\n${ox.toFixed(1)}\n20\n${(-12 * k).toFixed(1)}\n30\n0\n40\n${(5 * k).toFixed(1)}\n1\n${cadEscape(cadClean(/[\u0600-\u06FF]/.test(label) ? `${sheet.no}  1:${sheet.scale > 1 ? sheet.scale : "-"}` : label))}\n7\nAR`);
    }
    for (const it of sheet.items as Item[]) {
      cur = it;
      switch (it.k) {
        case "line":
          line(it.a, it.b, it.layer, it.dash);
          break;
        case "rect": {
          const c = [{ x: it.x, y: it.y }, { x: it.x + it.w, y: it.y }, { x: it.x + it.w, y: it.y + it.h }, { x: it.x, y: it.y + it.h }];
          for (let i = 0; i < 4; i++) line(c[i], c[(i + 1) % 4], it.layer, it.dash);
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
    ox += (PAPER.w + 60) * k;
  }
  const layerTable = LAYERS.map(([n, c]) => `0\nLAYER\n2\n${n}\n70\n0\n62\n${c}\n6\nCONTINUOUS`).join("\n");
  return [
    "0\nSECTION\n2\nHEADER\n9\n$ACADVER\n1\nAC1009\n9\n$INSUNITS\n70\n4\n0\nENDSEC",
    // the line type the layers name is defined in the file (a reader that checks it — a DWG converter — warned without it)
    `0\nSECTION\n2\nTABLES\n0\nTABLE\n2\nLTYPE\n70\n1\n0\nLTYPE\n2\nCONTINUOUS\n70\n0\n3\nSolid line\n72\n65\n73\n0\n40\n0.0\n0\nENDTAB\n` +
    `0\nTABLE\n2\nLAYER\n70\n${LAYERS.length}\n${layerTable}\n0\nENDTAB\n` +
      `0\nTABLE\n2\nSTYLE\n70\n1\n0\nSTYLE\n2\nAR\n70\n0\n40\n0\n41\n1\n50\n0\n71\n0\n42\n2.5\n3\narial.ttf\n4\n\n0\nENDTAB\n0\nENDSEC`,
    "0\nSECTION\n2\nENTITIES",
    ...out,
    "0\nENDSEC\n0\nEOF\n",
  ].join("\n");
}
