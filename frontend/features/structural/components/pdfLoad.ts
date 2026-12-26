"use client";

// Reads a PDF in the browser with pdf.js (loaded only when a PDF is chosen).
import { pdfLayers, readPdfPage, type PdfPage, type PdfPathOps } from "../engine/pdfReader";

export async function loadPdfPages(file: File, maxPages = 12): Promise<PdfPage[]> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const layers = pdfLayers(await doc.getOptionalContentConfig());
  const pages: PdfPage[] = [];
  for (let p = 1; p <= Math.min(doc.numPages, maxPages); p++) {
    pages.push(await readPdfPage(await doc.getPage(p), pdfjs.OPS as unknown as PdfPathOps, layers));
  }
  await doc.destroy();
  return pages;
}
