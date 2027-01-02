"use client";
// The whole deliverable in one ZIP: drawings (AutoCAD DXF, PDF, SVG), the
// calculation report, the schedules, and the 3-D analysis model for ETABS /
// SAP2000 / any program, with a READ-ME in Arabic and English.
import { checkStatus, statusLines } from "../engine/checkStatus";
import type { DesignInputs, DesignResult, Layout } from "../engine/types";
import type { DrawingSet } from "../engine/drawings";
import { PAPER } from "../engine/drawings";
import { drawingSetDxf, sheetSvg } from "../engine/sheetRender";
import { canvasMeasure } from "../engine/cadArabic";
import { buildModel, type ForceCheck } from "../engine/buildingModel";
import { modelCsv, toE2k, toS2k, withLateralCombos } from "../engine/modelExport";
import { imagesPdf, makeZip, type ZipEntry } from "../engine/zip";
import { dxfToDwg } from "./dwgExport";

export interface PackageInput {
  set: DrawingSet;
  lang: "ar" | "en";
  baseName: string;
  title: string;
  /** the calculation report (HTML, prints to PDF) */
  reportHtml: string;
  /** schedules and bar bending schedule as CSV */
  csv: { name: string; text: string }[];
  layout: Layout;
  design: DesignResult;
  inputs: DesignInputs;
  /** the number of this design (versions.ts), in every file's name and in the read-me */
  revision?: string;
  onProgress?: (done: number, total: number) => void;
}

// the sheets' pictures in the PDF: at 150 the smallest letters were six points high (DL-18); less only where a device cannot draw that large
const DPIS = [300, 220, 150];

/** one sheet drawn by the browser (exact Arabic shaping) into a JPEG */
async function sheetJpeg(svg: string, dpi: number): Promise<{ jpeg: Uint8Array; px: number; py: number }> {
  const px = Math.round((PAPER.w / 25.4) * dpi), py = Math.round((PAPER.h / 25.4) * dpi);
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    const img = new Image();
    img.decoding = "async";
    await new Promise<void>((ok, bad) => {
      img.onload = () => ok();
      img.onerror = () => bad(new Error("sheet image"));
      img.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = px;
    canvas.height = py;
    const g = canvas.getContext("2d");
    if (!g) throw new Error("canvas");
    g.fillStyle = "#fff";
    g.fillRect(0, 0, px, py);
    g.drawImage(img, 0, 0, px, py);
    // a canvas larger than the device allows draws nothing and does not say so
    if (g.getImageData(0, 0, 1, 1).data[3] !== 255) throw new Error("canvas");
    const blob = await new Promise<Blob>((ok, bad) => canvas.toBlob((b) => (b ? ok(b) : bad(new Error("jpeg"))), "image/jpeg", 0.85));
    canvas.width = canvas.height = 0; // free the memory at once
    return { jpeg: new Uint8Array(await blob.arrayBuffer()), px, py };
  } finally {
    URL.revokeObjectURL(url);
  }
}

const csvOf = (rows: (string | number)[][]) => "\uFEFF" + rows.map((r) => r.map((v) => (typeof v === "number" ? String(v) : `"${v.replace(/"/g, '""')}"`)).join(",")).join("\r\n");

/** what is wrong with a package's files before it is closed: a file that is empty, cut short, or not there (exported for its test) */
export function packageProblems(files: ZipEntry[], sheets: number): string[] {
  const out: string[] = [], of = (end: string) => files.filter((f) => f.name.endsWith(end));
  for (const f of files) if (!f.data.length) out.push(`empty: ${f.name}`);
  for (const end of [".dxf", ".pdf", "-calc-report.html", ".e2k", ".s2k"]) if (!of(end).length) out.push(`missing: ${end}`);
  if (of(".svg").length !== sheets) out.push(`sheets: ${of(".svg").length} of ${sheets}`);
  for (const f of of(".dxf")) if (typeof f.data !== "string" || !f.data.trimEnd().endsWith("EOF")) out.push(`cut short: ${f.name}`);
  for (const f of of("-calc-report.html")) if (typeof f.data !== "string" || !f.data.includes("</html>")) out.push(`cut short: ${f.name}`);
  if (new Set(files.map((f) => f.name)).size !== files.length) out.push("two files of one name");
  return out;
}

/** the package's own list: every file with its size, and what should be in it and is not (exported for its test) */
export function readme(p: Pick<PackageInput, "title" | "design" | "revision">, folder: string, files: { name: string; size: number }[]): string {
  const dwg = files.some((f) => f.name.endsWith(".dwg"));
  const m = p.design.model3d;
  const ar = [
    `حزمة التصميم الإنشائي المبدئي — ${p.title}`,
    `من المساعد الإنشائي في منصة CLINKA — ${new Date().toISOString().slice(0, 10)}`,
    "",
    "⚠️ تصميم مبدئي للمراجعة: لا يصلح للتنفيذ قبل مراجعته واعتماده وختمه من مهندس إنشائي مرخّص.",
    `حالة الفحوص الآلية لهذا التصميم: ${statusLines(checkStatus(p.design)).ar}`,
    ...(p.revision ? [`نسخة التصميم: ${p.revision} (الرقم نفسه على كل لوحة وفي اسم كل ملف من هذه الحزمة)`] : []),
    "",
    "المحتويات:",
    "1-اللوحات: ملف أوتوكاد DXF (جميع اللوحات متجاورة بالمقاس الحقيقي)، " + (dwg ? "والملف نفسه بصيغة DWG (والأدق هو DXF)، " : "(لم يتيسر إعداد ملف DWG هذه المرة: افتح DXF في أوتوكاد واحفظه DWG)، ") + "وPDF بمقاس A1 (كل لوحة في صفحة)، وSVG لكل لوحة (يُفتح في المتصفح ويُطبع vector).",
    "2-الحسابات: تقرير الحسابات (افتحه في المتصفح واحفظه PDF)، وجداول الأعمدة والكمرات، وجدول تفريد حديد التسليح (Excel/CSV).",
    "3-نموذج-التحليل: النموذج ثلاثي الأبعاد نفسه الذي حلّلته المنصة:",
    "   • ETABS: من File > Import > ETABS .e2k Text File اختار الملف .e2k",
    "   • SAP2000: من File > Import > SAP2000 .s2k Text File اختار الملف .s2k",
    "   • جداول CSV للنموذج (العقد، العناصر، الأحمال، التركيبات) لأي برنامج آخر أو Excel.",
    "   • 3d-check.csv: مقارنة قوى التصميم بقوى التحليل ثلاثي الأبعاد لكل عمود وكمرة.",
    "",
    "النموذج: إطار فراغي (أعمدة وكمرات جميع الأدوار بقطاعاتها)، قواعد مثبتة، ديافرام صلب لكل دور، أحمال DEAD وSDL وLIVE وEQX وEQY وWX وWY وTQX وTQY (لَيّ الزلازل العارض)،",
    "وأحمال البلاطات على الكمرات شبه منحرفة ومثلثية (أو في اتجاه الأعصاب للهوردي). الوزن الذاتي مُدخل كأحمال (Self weight multiplier = 0)،",
    "ليحلّل البرنامج الأحمال نفسها تماماً، ويجب أن تطابق النتائج نتائج المنصة.",
    "الجساءة بقطاعات متشققة كما يطلب الكود (الكود المصري 201 بند 8-7-1: أعمدة 0.70، كمرات 0.50، فلات سلاب 0.25)، ومكتوبة في الملفات بصيغة I2Mod / I3Mod.",
    m
      ? `التحقق ثلاثي الأبعاد: ${m.dof} درجة حرية، ردود الأفعال/الأحمال = ${m.equilibrium}. زِيد تسليح: ${[...m.upgraded.columns, ...m.upgraded.beams].join("، ") || "لا شيء"}.`
      : "",
    "",
    "ملاحظات صريحة:",
    "• ملفات .e2k و.s2k كُتبت وفق صيغة النصوص المنشورة للبرنامجين، ولم تُجرَّب على نسخة ETABS/SAP2000 لدينا. إن أظهر البرنامج أي رسالة عند الاستيراد فأرسلها إلينا.",
    "• البلاطات مُدخلة في النموذج كأحمال على الكمرات، لا كعناصر shell. في الفلات سلاب تُمثَّل الشرائح ككمرات عريضة (طريقة الإطار المكافئ)؛ ولتحليل البلاطة نفسها ببرنامج آخر (مثل SAFE) يلزم رسمها فيه، فملف ETABS هنا لا يحتوي على بلاطات.",
    "• السلالم محسوبة منفردة وغير مُدخلة في النموذج.",
    "• قيم الأكواد مسودة إلى أن تُراجَع على النسخ الرسمية.",
  ];
  const en = [
    "",
    "----------------------------------------------------------------",
    `Preliminary structural design package — ${p.title} — CLINKA structural assistant`,
    "Preliminary, for review: not for construction until reviewed, approved and stamped by a licensed structural engineer.",
    `State of the automated checks of this design: ${statusLines(checkStatus(p.design)).en}`,
    ...(p.revision ? [`Design revision: ${p.revision} (the same number on every sheet and in the name of every file of this package)`] : []),
    "1-drawings: AutoCAD DXF, " + (dwg ? "the same sheets as DWG (the DXF is the exact one), " : "(NO DWG this time, it could not be made: open the DXF in AutoCAD and save it as DWG), ") + "A1 PDF (one sheet per page), SVG per sheet.",
    "2-calculations: calculation report (open in a browser, save as PDF), schedules and bar bending schedule (CSV).",
    "3-analysis-model: ETABS .e2k (File > Import > ETABS .e2k Text File), SAP2000 .s2k (File > Import > SAP2000 .s2k Text File),",
    "   CSV tables, and 3d-check.csv (design vs 3-D forces). The slabs are loads on the beams in these files, not shells: nothing in them can be sent on to SAFE.",
    "Self weight is given as explicit loads (multiplier 0) so the programs analyse exactly the platform's loads.",
    "Cracked-section stiffness as the code requires (ECP 201 8-7-1: columns 0.70, beams 0.50, flat slabs 0.25; ACI 318 6.6.3; EN 1998 4.3.1), written as I2Mod / I3Mod.",
    "The .e2k / .s2k files follow the published text formats and were not opened in ETABS / SAP2000 by us: report any import message.",
    "",
    "Files:",
    ...files.map((f) => `  ${f.name.replace(folder, "")}  (${Math.max(1, Math.round(f.size / 1024))} KB)`),
  ];
  return [...ar, ...en].join("\r\n");
}

export async function buildPackage(p: PackageInput): Promise<Blob> {
  const folder = `${p.baseName}-CLINKA/`;
  const entries: ZipEntry[] = [], named = (n: string) => (p.revision ? n.replace(/(\.[^.]+)$/, `-${p.revision}$1`) : n);
  const size = (d: ZipEntry["data"]) => (typeof d === "string" ? new TextEncoder().encode(d).length : d.length);
  const total = p.set.sheets.length + 3;
  let done = 0;
  const tick = () => p.onProgress?.(++done, total);
  // drawings
  const dxf = drawingSetDxf(p.set.sheets, { lang: p.lang, measure: canvasMeasure() });
  entries.push({ name: `${folder}1-drawings/${p.baseName}-structural.dxf`, data: dxf });
  // the same sheets as DWG, when the server can write it (else the package has the DXF only: it opens in AutoCAD)
  const dwg = await dxfToDwg(dxf);
  if (dwg) entries.push({ name: `${folder}1-drawings/${p.baseName}-structural.dwg`, data: dwg });
  tick();
  const pages: Parameters<typeof imagesPdf>[0] = [];
  let at = 0;
  for (const s of p.set.sheets) {
    const svg = sheetSvg(s, p.lang);
    entries.push({ name: `${folder}1-drawings/svg/${named(`${s.no}.svg`)}`, data: svg });
    let img: Awaited<ReturnType<typeof sheetJpeg>> | null = null;
    while (!img) {
      try { img = await sheetJpeg(svg, DPIS[at]); } catch (e) { if (++at >= DPIS.length) throw e; }
    }
    pages.push({ ...img, wMm: PAPER.w, hMm: PAPER.h });
    tick();
    await new Promise((r) => setTimeout(r, 0)); // let the page breathe
  }
  entries.push({ name: `${folder}1-drawings/${p.baseName}-sheets-A1.pdf`, data: imagesPdf(pages, `${p.title} - CLINKA`) });
  // calculations
  entries.push({ name: `${folder}2-calculations/${p.baseName}-calc-report.html`, data: p.reportHtml });
  for (const c of p.csv) entries.push({ name: `${folder}2-calculations/${c.name}`, data: c.text });
  tick();
  // the analysis model
  const model = buildModel(p.layout, p.design, p.inputs);
  const full = withLateralCombos(model, p.design, p.inputs);
  entries.push({ name: `${folder}3-analysis-model/${p.baseName}.e2k`, data: toE2k(full, p.baseName, statusLines(checkStatus(p.design)).en) });
  entries.push({ name: `${folder}3-analysis-model/${p.baseName}.s2k`, data: toS2k(full, p.baseName, statusLines(checkStatus(p.design)).en) });
  for (const c of modelCsv(model)) entries.push({ name: `${folder}3-analysis-model/csv/${named(c.name)}`, data: c.text });
  const cmp = p.design.model3d?.comparison;
  if (cmp) {
    const rows: (string | number)[][] = [["Element", "Type", "Force", "Design", "3-D analysis", "Design / 3-D"]];
    const add = (l: ForceCheck[], what: string) => l.forEach((x) => rows.push([x.id, x.type, what, x.design, x.model, x.ratio]));
    add(cmp.columns, "Pu (kN), foot of the lowest storey");
    add(cmp.beamsPos, "M+ (kN·m)");
    add(cmp.beamsNeg, "M− (kN·m)");
    entries.push({ name: `${folder}3-analysis-model/${named("3d-check.csv")}`, data: csvOf(rows) });
  }
  tick();
  entries.push({ name: `${folder}README.txt`, data: "\uFEFF" + readme(p, folder, entries.map((e) => ({ name: e.name, size: size(e.data) }))) });
  const wrong = packageProblems(entries, p.set.sheets.length);
  if (wrong.length) throw new Error(`package: ${wrong.join("; ")}`);
  const zip = makeZip(entries);
  return new Blob([zip.buffer as ArrayBuffer], { type: "application/zip" });
}
