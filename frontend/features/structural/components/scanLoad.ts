"use client";

// Opens a scanned sheet in the browser — a picture, or a page of a scanned PDF — and makes it ready to draw over
// (engine/scanImage.ts). Nothing leaves the device.
import { quarterTurn, scanLines, skewOf, turnBack, whiten, type Gray } from "../engine/scanImage";
import type { ScanSource } from "../engine/scanTrace";

/** the longest side worked on, px: an A1 sheet at about 130 dpi */
const LONGEST = 4500;

const canvasOf = (w: number, h: number) => { const c = document.createElement("canvas"); c.width = w; c.height = h; const g = c.getContext("2d", { willReadFrequently: true }); if (!g) throw new Error("canvas"); g.fillStyle = "#fff"; g.fillRect(0, 0, w, h); return { c, g }; };
function toGray(g: CanvasRenderingContext2D, w: number, h: number): Gray {
  const d = g.getImageData(0, 0, w, h).data, px = new Uint8Array(w * h);
  for (let i = 0; i < px.length; i++) px[i] = (d[i * 4] * 77 + d[i * 4 + 1] * 151 + d[i * 4 + 2] * 28) >> 8;
  return { w, h, px };
}
function toHref(p: Gray): string {
  const { c, g } = canvasOf(p.w, p.h), im = g.createImageData(p.w, p.h);
  for (let i = 0; i < p.px.length; i++) { im.data[i * 4] = im.data[i * 4 + 1] = im.data[i * 4 + 2] = p.px[i]; im.data[i * 4 + 3] = 255; }
  g.putImageData(im, 0, 0);
  return c.toDataURL("image/webp", 0.8);
}
const hashOf = (b: Uint8Array): string => {
  let h = 0x811c9dc5;
  for (let i = 0; i < b.length; i++) h = Math.imul(h ^ b[i], 0x01000193);
  return `${(h >>> 0).toString(36)}${b.length.toString(36)}`;
};
/** lets the page paint between two heavy steps */
const breathe = () => new Promise<void>((r) => setTimeout(r, 0));

async function straighten(name: string, hash: string, g0: Gray): Promise<ScanSource> {
  await breathe();
  const white = whiten(g0);
  await breathe();
  const turned = skewOf(white);
  await breathe();
  const g = turnBack(white, turned);
  await breathe();
  return { name, hash, href: toHref(g), w: g.w, h: g.h, turned, lines: scanLines(g), mm: null, walls: [], columns: [] };
}

export const isPicture = (name: string) => /\.(png|jpe?g|webp|bmp)$/i.test(name);

export async function loadPicture(file: File): Promise<ScanSource> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const im = await createImageBitmap(file, { imageOrientation: "from-image" });
  const k = Math.min(1, LONGEST / Math.max(im.width, im.height)), w = Math.round(im.width * k), h = Math.round(im.height * k);
  const { g } = canvasOf(w, h);
  g.imageSmoothingQuality = "high";
  g.drawImage(im, 0, 0, w, h);
  im.close();
  return straighten(file.name, hashOf(bytes), toGray(g, w, h));
}

/** one page (from 1) of a PDF that holds pictures instead of lines */
export async function loadScannedPage(file: File, page: number): Promise<ScanSource> {
  const bytes = new Uint8Array(await file.arrayBuffer()), hash = hashOf(bytes);
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
  const doc = await pdfjs.getDocument({ data: bytes }).promise;
  try {
    const p = await doc.getPage(page), one = p.getViewport({ scale: 1 });
    const viewport = p.getViewport({ scale: Math.min(LONGEST / Math.max(one.width, one.height), 6) });
    const w = Math.ceil(viewport.width), h = Math.ceil(viewport.height), { g } = canvasOf(w, h);
    await p.render({ canvasContext: g, viewport }).promise;
    return await straighten(file.name, `${hash}p${page}`, toGray(g, w, h));
  } finally {
    await doc.destroy();
  }
}

/** the straightened picture's pixels again (a project opened from the browser has only the picture) */
export async function pixelsOf(s: Pick<ScanSource, "href" | "w" | "h">): Promise<Gray> {
  const im = new Image();
  im.src = s.href;
  await im.decode();
  const { g } = canvasOf(s.w, s.h);
  g.drawImage(im, 0, 0);
  return toGray(g, s.w, s.h);
}

/** The sheet turned a quarter clockwise, with what was drawn on it. */
export async function quarterTurnScan(s: ScanSource): Promise<ScanSource> {
  const q = quarterTurn(await pixelsOf(s));
  const R = (p: { x: number; y: number }) => ({ x: s.h - p.y, y: p.x });
  return { ...s, href: toHref(q), w: q.w, h: q.h, lines: scanLines(q), walls: s.walls.map((w) => ({ ...w, a: R(w.a), b: R(w.b) })), columns: s.columns.map((c) => ({ ...c, at: R(c.at), w: c.h, h: c.w })) };
}
