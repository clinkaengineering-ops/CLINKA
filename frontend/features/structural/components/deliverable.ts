"use client";
// The whole deliverable in one ZIP: drawings (AutoCAD DXF, PDF, SVG), the
// calculation report, the schedules, and the 3-D analysis model for ETABS /
// SAP2000 / any program, with a READ-ME in Arabic and English.
import type { DesignInputs, DesignResult, Layout } from "../engine/types";
import type { DrawingSet } from "../engine/drawings";
import { PAPER } from "../engine/drawings";
import { drawingSetDxf, sheetSvg } from "../engine/sheetRender";
import { canvasMeasure } from "../engine/cadArabic";
import { buildModel, type ForceCheck } from "../engine/buildingModel";
import { modelCsv, toE2k, toS2k } from "../engine/modelExport";
import { imagesPdf, makeZip, type ZipEntry } from "../engine/zip";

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
  onProgress?: (done: number, total: number) => void;
}

const DPI = 150;

/** one sheet drawn by the browser (exact Arabic shaping) into a JPEG */
async function sheetJpeg(svg: string): Promise<{ jpeg: Uint8Array; px: number; py: number }> {
  const px = Math.round((PAPER.w / 25.4) * DPI), py = Math.round((PAPER.h / 25.4) * DPI);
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
    const g = canvas.getContext("2d")!;
    g.fillStyle = "#fff";
    g.fillRect(0, 0, px, py);
    g.drawImage(img, 0, 0, px, py);
    const blob = await new Promise<Blob>((ok, bad) => canvas.toBlob((b) => (b ? ok(b) : bad(new Error("jpeg"))), "image/jpeg", 0.9));
    canvas.width = canvas.height = 0; // free the memory at once
    return { jpeg: new Uint8Array(await blob.arrayBuffer()), px, py };
  } finally {
    URL.revokeObjectURL(url);
  }
}

const csvOf = (rows: (string | number)[][]) => "\uFEFF" + rows.map((r) => r.map((v) => (typeof v === "number" ? String(v) : `"${v.replace(/"/g, '""')}"`)).join(",")).join("\r\n");

function readme(p: PackageInput, folder: string, files: string[]): string {
  const m = p.design.model3d;
  const ar = [
    `حزمة التصميم الإنشائي المبدئي — ${p.title}`,
    `من المساعد الإنشائي في منصة CLINKA — ${new Date().toISOString().slice(0, 10)}`,
    "",
    "⚠️ تصميم مبدئي للمراجعة: لا يصلح للتنفيذ قبل مراجعته واعتماده وختمه من مهندس إنشائي مرخّص.",
    "",
    "المحتويات:",
    "1-اللوحات: ملف أوتوكاد DXF (كل اللوح جنب بعض بالمقاس الحقيقي)، وPDF بمقاس A1 (كل لوحة صفحة)، وSVG لكل لوحة (يفتح في المتصفح ويتطبع vector).",
    "2-الحسابات: تقرير الحسابات (افتحه في المتصفح واحفظه PDF)، وجداول الأعمدة والكمرات، وجدول تكسيح الحديد (Excel/CSV).",
    "3-نموذج-التحليل: نفس النموذج ثلاثي الأبعاد اللي المنصة حللته:",
    "   • ETABS: من File > Import > ETABS .e2k Text File اختار الملف .e2k",
    "   • SAP2000: من File > Import > SAP2000 .s2k Text File اختار الملف .s2k",
    "   • SAFE: افتح ملف ETABS، واختار الدور، وExport > Story as SAFE .f2k (الطريقة المعتادة من ETABS لـ SAFE).",
    "   • جداول CSV للنموذج (العقد، العناصر، الأحمال، التركيبات) لأي برنامج تاني أو Excel.",
    "   • 3d-check.csv: مقارنة قوى التصميم بقوى التحليل ثلاثي الأبعاد لكل عمود وكمرة.",
    "",
    "النموذج: إطار فراغي (أعمدة وكمرات كل الأدوار بقطاعاتها)، قواعد مثبتة، ديافرام صلب لكل دور، أحمال DEAD وSDL وLIVE وEQX وEQY وWX وWY،",
    "وأحمال البلاطات على الكمرات شبه منحرف ومثلث (أو في اتجاه الأعصاب للهوردي). الوزن الذاتي مكتوب كأحمال (Self weight multiplier = 0)،",
    "عشان البرنامج يحلل نفس الأحمال بالظبط، والنتائج لازم تطابق نتايج المنصة.",
    "الجساءة بقطاعات متشرخة زي ما الكود بيطلب (الكود المصري 201 بند 8-7-1: أعمدة 0.70، كمرات 0.50، فلات سلاب 0.25)، ومكتوبة في الملفات كـ I2Mod / I3Mod.",
    m
      ? `التحقق ثلاثي الأبعاد: ${m.dof} درجة حرية، ردود الأفعال/الأحمال = ${m.equilibrium}. اتعلّى تسليح: ${[...m.upgraded.columns, ...m.upgraded.beams].join("، ") || "ولا عنصر"}.`
      : "",
    "",
    "ملاحظات صريحة:",
    "• ملفات .e2k و.s2k اتكتبت حسب صيغة النصوص المنشورة للبرنامجين، ومتجرّبتش على نسخة ETABS/SAP2000 عندنا. لو البرنامج طلّع أي رسالة وقت الاستيراد ابعتها لنا.",
    "• البلاطات داخلة في النموذج كأحمال على الكمرات، مش كعناصر shell. في الفلات سلاب الشرائح متمثلة ككمرات عريضة (طريقة الإطار المكافئ)؛ لتحليل البلاطة نفسها استخدم SAFE.",
    "• السلالم محسوبة لوحدها ومش داخلة في النموذج.",
    "• قيم الأكواد لسه مسودة لحد ما تتراجع على النسخ الرسمية.",
  ];
  const en = [
    "",
    "----------------------------------------------------------------",
    `Preliminary structural design package — ${p.title} — CLINKA structural assistant`,
    "Preliminary, for review: not for construction until reviewed, approved and stamped by a licensed structural engineer.",
    "1-drawings: AutoCAD DXF, A1 PDF (one sheet per page), SVG per sheet.",
    "2-calculations: calculation report (open in a browser, save as PDF), schedules and bar bending schedule (CSV).",
    "3-analysis-model: ETABS .e2k (File > Import > ETABS .e2k Text File), SAP2000 .s2k (File > Import > SAP2000 .s2k Text File),",
    "   SAFE through ETABS (Export > Story as SAFE .f2k), CSV tables, and 3d-check.csv (design vs 3-D forces).",
    "Self weight is given as explicit loads (multiplier 0) so the programs analyse exactly the platform's loads.",
    "Cracked-section stiffness as the code requires (ECP 201 8-7-1: columns 0.70, beams 0.50, flat slabs 0.25; ACI 318 6.6.3; EN 1998 4.3.1), written as I2Mod / I3Mod.",
    "The .e2k / .s2k files follow the published text formats and were not opened in ETABS / SAP2000 by us: report any import message.",
    "",
    "Files:",
    ...files.map((f) => "  " + f.replace(folder, "")),
  ];
  return [...ar, ...en].join("\r\n");
}

export async function buildPackage(p: PackageInput): Promise<Blob> {
  const folder = `${p.baseName}-CLINKA/`;
  const entries: ZipEntry[] = [];
  const total = p.set.sheets.length + 3;
  let done = 0;
  const tick = () => p.onProgress?.(++done, total);
  // drawings
  entries.push({ name: `${folder}1-drawings/${p.baseName}-structural.dxf`, data: drawingSetDxf(p.set.sheets, { lang: p.lang, measure: canvasMeasure() }) });
  tick();
  const pages: Parameters<typeof imagesPdf>[0] = [];
  for (const s of p.set.sheets) {
    const svg = sheetSvg(s, p.lang);
    entries.push({ name: `${folder}1-drawings/svg/${s.no}.svg`, data: svg });
    const img = await sheetJpeg(svg);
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
  entries.push({ name: `${folder}3-analysis-model/${p.baseName}.e2k`, data: toE2k(model, p.baseName) });
  entries.push({ name: `${folder}3-analysis-model/${p.baseName}.s2k`, data: toS2k(model, p.baseName) });
  for (const c of modelCsv(model)) entries.push({ name: `${folder}3-analysis-model/csv/${c.name}`, data: c.text });
  const cmp = p.design.model3d?.comparison;
  if (cmp) {
    const rows: (string | number)[][] = [["Element", "Type", "Force", "Design", "3-D analysis", "Design / 3-D"]];
    const add = (l: ForceCheck[], what: string) => l.forEach((x) => rows.push([x.id, x.type, what, x.design, x.model, x.ratio]));
    add(cmp.columns, "Pu (kN), foot of the lowest storey");
    add(cmp.beamsPos, "M+ (kN·m)");
    add(cmp.beamsNeg, "M− (kN·m)");
    entries.push({ name: `${folder}3-analysis-model/3d-check.csv`, data: csvOf(rows) });
  }
  tick();
  entries.push({ name: `${folder}README.txt`, data: "\uFEFF" + readme(p, folder, entries.map((e) => e.name)) });
  const zip = makeZip(entries);
  return new Blob([zip.buffer as ArrayBuffer], { type: "application/zip" });
}
