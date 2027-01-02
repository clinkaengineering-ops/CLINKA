// The calculation report: an A4 document (print → PDF) built ONLY from what
// the engine produced — the design basis, the assumptions, the calculation
// records and the rules they come from with their verification status.
// Nothing is written into the report that the engine did not compute.
import { checkStatus } from "../checkStatus";
import type { DesignInputs, DesignResult } from "../types";
import { columnAxial, withCode } from "./active";
import { METHOD_LABEL, mixedCodeNote } from "./methods";
import { ALL_ASSUMPTIONS, PROFILES, ruleById, verificationSummary } from "./index";
import type { CalcRecord, RuleInfo, RuleStatus } from "./types";
import { editionLabel, unitsText, validationDetail } from "../validationText";
import type { DrawingSet } from "../drawings";
import { arLabel } from "../drawings";
import type { ReportNames } from "../elementNames";
import { floorRange, type ColumnTypeLevels } from "../levels";

type Lang = "ar" | "en";
type T = { en: string; ar: string };

export interface ReportMeta {
  project: string;
  engineer?: string;
  date: string;
  /** file or sheet the plan came from */
  source?: string;
  /** the design the report was made from (versions.ts) */
  revision?: string;
}

export interface ReportNotes {
  /** review notes, already in the report language */
  warnings: string[];
  /** assumptions to confirm, already in the report language */
  assumptions: string[];
  /** the foundations of the drawing set (system, schedule, soil pressure) */
  foundation?: Pick<DrawingSet, "foundation" | "footings" | "raft" | "piles" | "ties">;
  /** members named by the axes they stand on, as the sheets name them; without it, by the engine's numbers */
  names?: ReportNames;
  /** the columns of every storey, as the schedule on the sheets has them */
  columns?: ColumnTypeLevels[];
}

const esc = (s: unknown) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const STATUS: Record<RuleStatus, T> = {
  draft: { en: "Draft — not yet checked against the printed code", ar: "مسودة — لم تُراجع على نص الكود المطبوع" },
  "verified-text": { en: "Checked against the printed code", ar: "تمت مراجعتها على نص الكود" },
  "verified-example": { en: "Reproduces a published worked example", ar: "تطابق مثالاً محلولاً منشوراً" },
  "engineer-reviewed": { en: "Reviewed by a licensed engineer", ar: "راجعها مهندس مرخّص" },
};

const L = (lang: Lang, t: T) => (lang === "ar" ? t.ar : t.en);

const USE: Record<DesignInputs["buildingType"], T> = {
  villa: { en: "Villa", ar: "فيلا" },
  residential: { en: "Residential building", ar: "عمارة سكنية" },
  office: { en: "Office building", ar: "مبنى إداري" },
  hospital: { en: "Hospital", ar: "مستشفى" },
  factory: { en: "Factory", ar: "مصنع" },
  assembly: { en: "Mosque / assembly hall", ar: "مسجد / قاعة" },
};
const SYSTEM: Record<NonNullable<DesignInputs["system"]>, T> = {
  solid: { en: "Solid slabs on dropped beams", ar: "بلاطات مصمتة وكمرات ساقطة" },
  hourdi: { en: "Hollow-block ribbed slabs (hourdi) with hidden beams", ar: "هوردي (أعصاب) وكمرات مخفية" },
  flat: { en: "Flat slab", ar: "فلات سلاب" },
  hidden: { en: "Solid slabs with hidden beams", ar: "بلاطات مصمتة بكمرات مدفونة" },
  auto: { en: "Mixed, per panel: solid on dropped beams, hourdi, beam grids over halls", ar: "مختلط بحسب كل جزء: مصمتة بكمرات ساقطة، وهوردي، وكمرات متقاطعة في الصالات" },
};

function kv(o: Record<string, number | string>) {
  return Object.entries(o)
    .map(([k, v]) => `<span class="kv"><b>${esc(k)}</b> = ${esc(v)}</span>`)
    .join(" ");
}

/** the code, edition and clause of a rule — or, for a method, that it is not a clause of the project's code */
function reference(rule: RuleInfo, lang: Lang) {
  if (rule.method) return esc(L(lang, METHOD_LABEL[rule.method]));
  return `${esc(rule.ref.code)} — ${esc(editionLabel(rule.ref.edition, lang))} — ${lang === "ar" ? "البند" : "clause"}: ${esc(rule.ref.clause ?? (lang === "ar" ? "لم يُحدد بعد" : "not yet recorded"))}`;
}

function recordRow(rec: CalcRecord, lang: Lang, n: number) {
  const rule = ruleById(rec.rule);
  const verdict = rec.check
    ? `<span class="${rec.check.ok ? "ok" : "bad"}">${rec.check.ok ? "✔" : "✘"} ${esc(rec.check.demand)} ${rec.check.least ? (rec.check.ok ? "≥" : "&lt;") : rec.check.ok ? "≤" : ">"} ${esc(rec.check.capacity)} ${esc(rec.check.unit)}</span>`
    : "—";
  return `<tr>
    <td class="num">${n}</td>
    <td>${esc(L(lang, rec.subject))}</td>
    <td>${rule ? esc(L(lang, rule.title)) : esc(rec.rule)}<div class="eq" dir="ltr">${rule ? esc(rule.equation) : ""}</div>
      <div class="ref">${rule ? reference(rule, lang) : ""}</div></td>
    <td dir="ltr" class="vals">${kv(rec.inputs)}</td>
    <td dir="ltr" class="vals">${kv(rec.output)}</td>
    <td dir="ltr">${verdict}</td>
  </tr>`;
}

export function buildCalcReport(design: DesignResult, inputs: DesignInputs, meta: ReportMeta, notes: ReportNotes, lang: Lang) : string {
  return withCode(inputs.profile, () => buildCalcReportImpl(design, inputs, meta, notes, lang));
}

function buildCalcReportImpl(design: DesignResult, inputs: DesignInputs, meta: ReportMeta, notes: ReportNotes, lang: Lang): string {
  const records = design.records ?? [];
  const profile = PROFILES.find((p) => p.id === inputs.profile);
  const status = verificationSummary(inputs.profile ?? "EG");
  const used = [...new Set(records.map((r) => r.rule))].map((id) => ruleById(id)).filter(Boolean) as RuleInfo[];
  const failed = records.filter((r) => r.check && !r.check.ok);
  const Lat = design.lateral;
  const mixed = mixedCodeNote(inputs.profile);
  const tr = (en: string, ar: string) => (lang === "ar" ? ar : en);

  const basisRows: [string, string][] = [
    [tr("Design codes", "أكواد التصميم"), profile ? profile.codes.filter((c, i, a) => a.findIndex((x) => x.code === c.code) === i).map((c) => `${c.code} (${editionLabel(c.edition, lang)})`).join(" + ") : "—"],
    [tr("Building use", "استخدام المبنى"), L(lang, USE[inputs.buildingType])],
    [tr("Structural system", "النظام الإنشائي"), L(lang, SYSTEM[inputs.system ?? "solid"])],
    [tr("Floors × floor height", "عدد الأدوار × ارتفاع الدور"), `${inputs.floors} × ${inputs.floorHeight / 1000} m`],
    [tr("Concrete / steel", "الخرسانة / الحديد"), `fcu = ${inputs.fcu} N/mm² (${profile?.concreteStrength ?? "cube"}) ; fy = ${inputs.fy} N/mm²`],
    [tr("Soil", "التربة"), `${inputs.soilSource ?? "—"} ; ${(inputs.soilBearing / 100).toFixed(2)} kg/cm²${inputs.soilBearingFromReport ? tr(" (soil report)", " (من تقرير التربة)") : tr(" (typical value)", " (قيمة معتادة)")}`],
    [tr("Seismic zone / soil class", "منطقة الزلازل / تصنيف التربة"), Lat ? `${Lat.zone} (ag = ${Math.round(Lat.ag * 1000) / 1000}g) / ${Lat.soil}` : String(inputs.seismicZone ?? "—")],
    [tr("Basic wind speed", "سرعة الرياح الأساسية"), `${inputs.windSpeed ?? 33} m/s`],
    [tr("Live load / finishes", "الحمل الحي / التشطيبات"), `${inputs.liveLoad} / ${inputs.floorCover} kN/m²`],
  ];

  const storeys = Lat
    ? `<table><thead><tr><th>${tr("Floor", "الدور")}</th><th>z (m)</th><th>W (kN)</th><th>F ${tr("seismic", "زلازل")} (kN)</th><th>${tr("Wind X / Y", "رياح X / Y")} (kN)</th></tr></thead><tbody>
      ${[...Lat.storeys].reverse().map((s) => `<tr><td class="num">${s.level}</td><td dir="ltr">${s.z.toFixed(1)}</td><td dir="ltr">${s.w}</td><td dir="ltr">${s.fx}</td><td dir="ltr">${s.wx} / ${s.wy}</td></tr>`).join("")}
      </tbody></table>`
    : "";

  const title = tr("STRUCTURAL CALCULATION REPORT — PRELIMINARY", "تقرير الحسابات الإنشائية — مبدئي");
  const cs = checkStatus(design);
  return `<!DOCTYPE html>
<html lang="${lang}" dir="${lang === "ar" ? "rtl" : "ltr"}">
<head>
<meta charset="utf-8" />
<title>${esc(meta.project)} — ${esc(title)}</title>
<style>
  @page { size: A4; margin: 14mm 12mm; }
  * { box-sizing: border-box; }
  body { font-family: Arial, "Segoe UI", Tahoma, sans-serif; font-size: 10.5pt; color: #111; margin: 0; }
  h1 { font-size: 17pt; margin: 0 0 4mm; }
  h2 { font-size: 13pt; margin: 8mm 0 3mm; border-bottom: 2px solid #c97a51; padding-bottom: 1mm; }
  table { width: 100%; border-collapse: collapse; margin: 2mm 0; page-break-inside: auto; }
  tr { page-break-inside: avoid; }
  th, td { border: 1px solid #999; padding: 1.4mm 2mm; vertical-align: top; text-align: start; }
  th { background: #f1ece8; }
  .num { text-align: center; width: 8mm; }
  .eq { font-family: Consolas, monospace; font-size: 8.5pt; color: #333; margin-top: 1mm; }
  .ref { font-size: 8pt; color: #a85f3a; margin-top: 1mm; }
  .vals { font-size: 8.5pt; }
  .kv { display: inline-block; margin-inline-end: 3mm; white-space: nowrap; }
  .ok { color: #0a7a3c; font-weight: bold; }
  .bad { color: #c01818; font-weight: bold; }
  .banner { border: 3px double #c01818; color: #c01818; padding: 3mm; text-align: center; font-weight: bold; margin: 3mm 0; }
  .muted { color: #555; font-size: 9pt; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 1mm 6mm; }
  ul { margin: 1mm 0; padding-inline-start: 6mm; }
  .sig td { height: 18mm; }
</style>
</head>
<body>
  <h1>${esc(title)}</h1>
  <div class="grid">
    <div><b>${tr("Project", "المشروع")}:</b> ${esc(meta.project)}</div>
    <div><b>${tr("Date", "التاريخ")}:</b> <span dir="ltr">${esc(meta.date)}</span></div>${meta.revision ? `
<div><b>${tr("Design revision", "نسخة التصميم")}:</b> <span dir="ltr">${esc(meta.revision)}</span></div>` : ""}
    <div><b>${tr("Structural engineer", "المهندس الإنشائي")}:</b> ${esc(meta.engineer || "....................")}</div>
    <div><b>${tr("Source drawing", "اللوحة المعمارية")}:</b> ${esc(meta.source ?? "—")}</div>
  </div>
  <div class="banner">${tr(
    "DRAFT FOR REVIEW — NOT FOR CONSTRUCTION. Prepared by the CLINKA structural assistant; must be reviewed, completed and approved by a registered structural engineer.",
    "مسودة للمراجعة — غير صالحة للتنفيذ. أعدّها المساعد الإنشائي في منصة كلينكا، ويجب مراجعتها واستكمالها واعتمادها من مهندس إنشائي مقيد بالنقابة.",
  )}</div>
  <div class="banner" style="${cs.status === "fail" ? "border:2px solid #b91c1c;color:#b91c1c;font-weight:bold" : cs.status === "pass" ? "" : "border:1.5px solid #b45309;color:#92400e"}">${esc(L(lang, cs.line))} — ${esc(L(lang, cs.note))} (${tr("pass", "سليم")} ${cs.counts.pass} · ${tr("review", "للمراجعة")} ${cs.counts.review} · ${tr("fail", "غير سليم")} ${cs.counts.fail}). <b>${esc(L(lang, cs.notApproval))}</b>.${cs.failed.length ? `<br>${tr("Failed", "غير السليم")}: ${cs.failed.map((f) => esc(L(lang, f))).join(" · ")}` : ""}</div>

  ${mixed ? `<div class="banner" style="border:1.5px solid #b45309;color:#92400e">${esc(L(lang, mixed))}</div>` : ""}

  <h2>1. ${tr("Summary", "الملخص")}</h2>
  <ul>
    <li>${tr("Calculation steps", "خطوات الحساب")}: ${records.length} — ${tr("checks failing", "فحوص غير مستوفاة")}: <span class="${failed.length ? "bad" : "ok"}">${failed.length}</span></li>
    ${Lat ? `<li>${tr("Lateral system", "النظام الأفقي")}: ${Lat.needsDynamic ? `<span class="bad">${tr("beyond the preliminary method — full lateral analysis required", "خارج حدود الطريقة المبدئية — يلزم تحليل أفقي كامل")}</span>` : `<span class="ok">${tr("within the equivalent static method", "داخل حدود القوى الاستاتيكية المكافئة")}</span>`}</li>` : ""}
    ${design.validation ? `<li>${tr("Independent validation", "التحقق المستقل")}: ${design.validation.counts.pass} ${tr("pass", "سليم")}, <span class="${design.validation.counts.review ? "bad" : "ok"}">${design.validation.counts.review} ${tr("to review", "يراجَع")}</span>, <span class="${design.validation.counts.fail ? "bad" : "ok"}">${design.validation.counts.fail} ${tr("fail", "غير سليم")}</span></li>` : ""}
    <li>${tr("Code rules", "قواعد الكود")}: ${status.draft} ${tr("draft (not yet checked on the printed code)", "مسودة (لم تُراجع على الكود المطبوع)")}, ${status["verified-text"] + status["verified-example"] + status["engineer-reviewed"]} ${tr("verified", "مُراجعة")}</li>
  </ul>

  <h2>2. ${tr("Design basis", "أساس التصميم")}</h2>
  <table><tbody>${basisRows.map(([k, v]) => `<tr><th style="width:38%">${esc(k)}</th><td>${esc(unitsText(v, lang))}</td></tr>`).join("")}</tbody></table>

  <h2>3. ${tr("Assumptions", "الافتراضات")}</h2>
  <p class="muted">${tr("Values the engineer did not enter — the usual value was used and must be confirmed:", "قيم لم يُدخلها المهندس — استُخدمت القيمة المعتادة ويجب تأكيدها:")}</p>
  <ul>${notes.assumptions.map((a) => `<li>${esc(a)}</li>`).join("") || "<li>—</li>"}</ul>
  <p class="muted">${tr("Modelling assumptions of the platform (engineering simplifications, not code requirements):", "افتراضات النمذجة في المنصة (تبسيطات هندسية وليست من الكود):")}</p>
  <ul>${ALL_ASSUMPTIONS.map((a) => `<li>${esc(L(lang, a.title))}: <span dir="ltr">${esc(a.equation)}</span></li>`).join("")}</ul>

  ${Lat ? `<h2>4. ${tr("Lateral loads", "الأحمال الأفقية")}</h2>
  <div class="grid">
    <div>T1 = <span dir="ltr">${Lat.period} s</span></div><div>Sd(T1) = <span dir="ltr">${Lat.sd}g</span></div>
    <div>W = <span dir="ltr">${Lat.weight} kN</span></div><div>Fb = <span dir="ltr">${Lat.baseShearSeismic} kN</span></div>
    <div>${tr("Wind base shear", "قص الرياح")} = <span dir="ltr">${Lat.baseShearWind.x} / ${Lat.baseShearWind.y} kN</span></div>
    <div>${tr("Drift", "الإزاحة")} = <span dir="ltr">${Lat.drift.x} / ${Lat.drift.y} (≤ ${Lat.drift.limit})</span></div>
  </div>
  ${storeys}` : ""}

  <h2>${Lat ? 5 : 4}. ${tr("Calculation steps and checks", "خطوات الحساب والفحوص")}</h2>
  <table>
    <thead><tr><th>#</th><th>${tr("Element", "العنصر")}</th><th>${tr("Rule / equation / reference", "القاعدة / المعادلة / المرجع")}</th><th>${tr("Inputs", "المدخلات")}</th><th>${tr("Results", "النتائج")}</th><th>${tr("Check", "الفحص")}</th></tr></thead>
    <tbody>${records.map((r, i) => recordRow(notes.names ? { ...r, subject: notes.names.subject(r.subject) } : r, lang, i + 1)).join("")}</tbody>
  </table>
  ${notes.columns?.length ? columnSection(notes.columns, inputs, lang) : ""}

  ${design.geometry ? `<h2>${tr("Geometry check before the analysis", "التحقق الهندسي قبل التحليل")}</h2>
  <p class="muted">${tr(
    "The model itself, checked as shapes before it was analysed. A failure here kept the model out of the 3-D analysis.",
    "النموذج نفسه مفحوصاً كأشكال قبل تحليله. الفشل هنا يمنع إرسال النموذج إلى التحليل ثلاثي الأبعاد.",
  )}</p>
  <table><thead><tr><th>${tr("Check", "الفحص")}</th><th>${tr("Result", "النتيجة")}</th><th>${tr("Details", "التفاصيل")}</th></tr></thead><tbody>
  ${design.geometry.items
    .map((v) => `<tr><td>${esc(L(lang, v.title))}</td><td class="${v.status === "pass" ? "ok" : "bad"}">${v.status === "pass" ? tr("✔ pass", "✔ سليم") : v.status === "review" ? tr("⚠ review", "⚠ يراجَع") : tr("✘ fail", "✘ غير سليم")}</td><td dir="auto">${esc(validationDetail(v.detail, lang))}${v.fix ? `<br><i>${esc(L(lang, v.fix))}</i>` : ""}</td></tr>`)
    .join("")}
  </tbody></table>
  ${design.geometry.notChecked.length ? `<p class="muted">${tr("Not checked", "لم يُفحص")}: ${design.geometry.notChecked.map((x) => esc(validationDetail(x, lang))).join(" · ")}</p>` : ""}` : ""}

  ${design.validation ? `<h2>${tr("Independent validation", "التحقق المستقل")}</h2>
  <p class="muted">${tr(
    "Checks of the result only, recomputed with plain statics — not by the code that produced the design.",
    "فحوص للنتيجة فقط، أُعيد حسابها بالاستاتيكا البسيطة — وليست بالشيفرة نفسها التي أجرت التصميم.",
  )}</p>
  <table><thead><tr><th>${tr("Check", "الفحص")}</th><th>${tr("Result", "النتيجة")}</th><th>${tr("Details", "التفاصيل")}</th></tr></thead><tbody>
  ${design.validation.items
    .map((v) => `<tr><td>${esc(L(lang, v.title))}</td><td class="${v.status === "pass" ? "ok" : "bad"}">${v.status === "pass" ? tr("✔ pass", "✔ سليم") : v.status === "review" ? tr("⚠ review", "⚠ يراجَع") : tr("✘ fail", "✘ غير سليم")}</td><td dir="auto" class="vals">${esc(validationDetail(v.detail, lang))}</td></tr>`)
    .join("")}
  </tbody></table>` : ""}

  ${notes.foundation ? foundationSection(notes.foundation, inputs, lang, notes.names) : ""}

  ${design.slopedBeams?.length ? slopedSection(design.slopedBeams, lang) : ""}

  ${design.special ? specialSection(design, tr) : ""}

  <h2>${Lat ? 6 : 5}. ${tr("Review notes", "ملاحظات المراجعة")}</h2>
  <ul>${notes.warnings.map((w) => `<li>${esc(w)}</li>`).join("") || `<li>—</li>`}</ul>

  <h2>${Lat ? 7 : 6}. ${tr("Code rules used and their status", "قواعد الكود المستخدمة وحالتها")}</h2>
  <table>
    <thead><tr><th>${tr("Rule", "القاعدة")}</th><th>${tr("Code / edition / clause", "الكود / الإصدار / البند")}</th><th>${tr("Status", "الحالة")}</th></tr></thead>
    <tbody>${used
      .map(
        (r) => `<tr><td>${esc(L(lang, r.title))}<div class="eq" dir="ltr">${esc(r.equation)}</div>${r.note ? `<div class="muted">${esc(L(lang, r.note))}</div>` : ""}</td>
        <td dir="${r.method ? "auto" : "ltr"}">${r.method ? reference(r, lang) : `${esc(r.ref.code)} — ${esc(editionLabel(r.ref.edition, lang))} — ${esc(r.ref.clause ?? "—")}`}</td>
        <td class="${r.status === "draft" ? "bad" : "ok"}">${esc(L(lang, STATUS[r.status]))}</td></tr>`,
      )
      .join("")}</tbody>
  </table>

  <h2>${Lat ? 8 : 7}. ${tr("Review and approval", "المراجعة والاعتماد")}</h2>
  <table class="sig"><tbody>
    <tr><th style="width:38%">${tr("Reviewed by (name, syndicate no.)", "راجعه (الاسم، رقم القيد)")}</th><td></td></tr>
    <tr><th>${tr("Signature / stamp / date", "التوقيع / الختم / التاريخ")}</th><td></td></tr>
  </tbody></table>
  <p class="muted">${tr(
    "This report lists only what the engine computed. The platform never approves a design; approval is the responsibility of the reviewing engineer.",
    "يعرض هذا التقرير ما حسبه المحرك فقط. المنصة لا تعتمد أي تصميم؛ الاعتماد مسؤولية المهندس المراجع.",
  )}</p>
  <script>window.addEventListener("load", function () { setTimeout(function () { window.print(); }, 300); });</script>
</body>
</html>`;
}

/** The special elements: each one's method, its numbers and its checks. */
function specialSection(design: DesignResult, tr: (en: string, ar: string) => string): string {
  const sp = design.special!;
  const row = (k: string, v: string | number) => `<tr><td>${k}</td><td dir="ltr" class="vals">${v}</td></tr>`;
  const ok = (b: boolean) => `<span class="${b ? "ok" : "bad"}">${b ? tr("✔ OK", "✔ سليم") : tr("✘ review", "✘ يراجَع")}</span>`;
  const parts: string[] = [];
  if (sp.dome) {
    const d = sp.dome.design;
    parts.push(`<h3>${tr("Concrete dome", "القبة الخرسانية")} ${ok(d.ok)}</h3>
    <p class="muted">${tr("Membrane theory of spherical shells: Nφ = −wR/(1+cosφ), Nθ = wR(1/(1+cosφ) − cosφ); ring tension T = |Nφ| cosφ0 · a; buckling w ≤ 0.05 E (t/R)².", "نظرية الغشاء للقشريات الكروية: Nφ = −wR/(1+cosφ)، Nθ = wR(1/(1+cosφ) − cosφ)؛ شد الحلقة T = |Nφ| cosφ0 · a؛ الانبعاج w ≤ 0.05 E (t/R)².")}</p>
    <table><tbody>
      ${row(tr("Sphere radius / half-angle", "نصف قطر الكرة / نصف الزاوية"), `R = ${(d.R / 1000).toFixed(2)} m, φ0 = ${d.phi0}°`)}
      ${row(tr("Shell thickness", "سمك القشرة"), `${d.t} mm`)}
      ${row(tr("Loads (service / ultimate)", "الأحمال (تشغيلي / نهائي)"), `${d.w} / ${d.wu} kN/m²`)}
      ${row(tr("Forces at the base", "القوى عند القاعدة"), `Nφ = ${d.nPhi}, Nθ = ${d.nTheta} kN/m`)}
      ${row(tr("Buckling", "الانبعاج"), `${d.buckling.load} ≤ ${d.buckling.allowed} kN/m²`)}
      ${row(tr("Mesh / hoop steel", "الشبكة / التسليح الحلقي"), `${d.mesh} / ${d.hoopSteel} mm²/m`)}
      ${row(tr("Ring beam", "الكمرة الحلقية"), `${d.ring.b}×${d.ring.h} mm, T = ${d.ring.T} kN, As = ${d.ring.as} mm² (${d.ring.bars}), M = ${d.ring.bending} kN·m`)}
      ${row(tr("On the building", "على المبنى"), sp.dome.columns.length ? `${sp.dome.perColumn} kN × ${sp.dome.columns.length} ${tr("columns", "عمود")} (${sp.dome.columns.join(", ")})` : tr("not placed (no hall found)", "لم توضع (لا توجد صالة)"))}
    </tbody></table>`);
  }
  if (sp.minaret) {
    const m = sp.minaret;
    parts.push(`<h3>${tr("Minaret", "المئذنة")} ${ok(m.ok)}</h3>
    <p class="muted">${tr("A hollow RC cantilever: wind slice by slice (Cf 0.7), earthquake as the first mode, ring steel M = As fy 2r/π, raft within 1.33 × the allowable soil pressure.", "كابولي خرساني مجوّف: الرياح شريحةً شريحة (Cf 0.7)، والزلازل بالشكل الأول، وتسليح الحلقة M = As fy 2r/π، واللبشة ضمن 1.33 × جهد التربة.")}</p>
    <table><tbody>
      ${row(tr("Weight", "الوزن"), `${m.weight} kN`)}
      ${row(tr("Wind at the base (service)", "الرياح عند القاعدة (تشغيلي)"), `V = ${m.wind.shear} kN, M = ${m.wind.moment} kN·m`)}
      ${row(tr("Earthquake at the base", "الزلازل عند القاعدة"), `V = ${m.quake.shear} kN, M = ${m.quake.moment} kN·m`)}
      ${row(tr("Design moment", "العزم التصميمي"), `${m.mu} kN·m (${m.governs})`)}
      ${row(tr("Vertical / hoop steel", "رأسي / حلقات"), `${m.bars} (${m.ratio} %) / ${m.hoop}`)}
      ${row(tr("Base stress", "إجهاد القاعدة"), `${m.stress} N/mm²`)}
      ${row(tr("Raft", "اللبشة"), `${m.foundation.B} × ${m.foundation.B} × ${m.foundation.t / 1000} m, ${m.foundation.bars}, q = ${m.foundation.qmax} / ${m.foundation.qmin} kN/m²`)}
    </tbody></table>`);
  }
  if (sp.truss) {
    const t = sp.truss;
    parts.push(`<h3>${tr("Steel roof truss", "الجمالون الفولاذي")} ${ok(t.ok)}</h3>
    <p class="muted">${tr("Parallel-chord Pratt truss solved by direct stiffness; SHS members to AISC 360 (tension φ0.9FyA, compression E3); deflection ≤ L/250. Wind uplift and bracing to be checked by the engineer.", "جمالون «برات» متوازي الأوتار يُحلَّل بطريقة الجساءة؛ قطاعات SHS وفق AISC 360 (شد φ0.9FyA، ضغط E3)؛ الترخيم ≤ L/250. رفع الرياح والتربيط يراجعهما المهندس.")}</p>
    <table><tbody>
      ${row(tr("Panels", "الفواصل"), `${t.panels} × ${t.panel} m`)}
      ${t.groups.map((g) => row(g.group, `${g.section}: +${g.tension} / ${g.compression} kN, L = ${g.length} m, ${Math.round(g.ratio * 100)} %`)).join("")}
      ${row(tr("Reaction per column", "رد الفعل على العمود"), `${t.reaction} kN`)}
      ${row(tr("Deflection", "الترخيم"), `${t.deflection} ≤ ${t.deflectionAllowed} mm`)}
      ${row(tr("Steel", "الحديد"), `${t.kgPerM2} kg/m²`)}
    </tbody></table>`);
  }
  return `<h2>${tr("Special elements", "العناصر الخاصة")}</h2>${parts.join("")}`;
}

/** Beams under sloped walls: how each was designed, and what it rests on. */
function slopedSection(beams: NonNullable<DesignResult["slopedBeams"]>, lang: Lang): string {
  const tr = (en: string, ar: string) => (lang === "ar" ? ar : en);
  const lab = (s: string) => esc(lang === "ar" ? arLabel(s) : s);
  const on = (s: (typeof beams)[number]["supports"][number]) =>
    s.kind === "column" ? `${lab(s.ref ?? "")}: ${s.reaction}`
    : s.kind === "beam" || s.kind === "sloped" ? `${tr("beam", "كمرة")} ${lab(s.ref ?? "")}: ${s.reaction}`
    : s.kind === "shared" ? `= ${lab(s.ref ?? "")}: ${s.reaction}`
    : `${tr("NEW COLUMN", "عمود جديد")}: ${s.reaction}`;
  return `<h2>${tr("Beams under sloped walls", "كمرات الحوائط المائلة")}</h2>
  <p class="muted">${tr(
    "The grid holds beams along X and Y only; each sloped wall gets a beam of its own. It carries the wall on it and its own weight (the slab spans between the grid's beams). Bending wL²/8 for one span and wL²/10 when continuous, for the longest span; shear, stirrups and long-term deflection as for the grid's beams. The wall's weight is also on the slab panel it stands on, which is how it reaches the columns and footings; the reactions below are for checking the beams that carry these.",
    "شبكة المحاور تحمل كمرات في اتجاهي X و Y فقط؛ لكل حائط مائل كمرة خاصة به تحمل الحائط ووزنها الذاتي (البلاطة ترتكز على كمرات الشبكة). الانحناء wL²/8 للبحر الواحد و wL²/10 للمستمرة، لأطول بحر؛ والقص والكانات والترخيم طويل الأمد كما في كمرات الشبكة. وزن الحائط داخل أيضاً في حمل البلاطة التي يقف عليها، وبهذا يصل إلى الأعمدة والأساسات؛ ردود الأفعال أدناه لمراجعة الكمرات الحاملة لهذه الكمرات.",
  )}</p>
  <table><thead><tr><th>${tr("Beam", "الكمرة")}</th><th>${tr("Length / spans / longest (m)", "الطول / البحور / الأطول (م)")}</th><th>b × h (cm)</th><th>wu (kN/m)</th><th>M+ / M− (kN·m)</th><th>Vu (kN)</th><th>${tr("Bottom", "سفلي")}</th><th>${tr("Top", "علوي")}</th><th>${tr("Stirrups", "كانات")}</th><th>${tr("Deflection / allowed (mm)", "الترخيم / المسموح (مم)")}</th><th>${tr("Rests on: reaction (kN)", "الارتكاز: رد الفعل (كن)")}</th></tr></thead><tbody>
  ${beams.map((b) => `<tr><td>${esc(b.id)}</td><td dir="ltr">${(b.length / 1000).toFixed(2)} / ${b.spans} / ${(b.span / 1000).toFixed(2)}</td><td dir="ltr">${b.b0 / 10} × ${b.h / 10}</td><td dir="ltr">${b.wu}</td><td dir="ltr">${b.mPos} / ${b.mNeg}</td><td dir="ltr">${b.vu}</td><td>${lab(b.bottom.label)}</td><td>${lab(b.top.label)}</td><td>${lab(b.stirrups)}</td><td dir="ltr" class="${b.deflection.ok ? "ok" : "bad"}">${b.deflection.total} / ${b.deflection.allowed}</td><td>${b.supports.map(on).join("<br>")}</td></tr>`).join("")}
  </tbody></table>`;
}

/** The foundations: the system the platform proposed and why, the soil pressure, and the schedule. */
/** Every column type in every storey range: its load against what its section and bars carry (the records hold the lowest storey alone). */
function columnSection(rows: ColumnTypeLevels[], inputs: DesignInputs, lang: Lang): string {
  const tr = (en: string, ar: string) => (lang === "ar" ? ar : en);
  const line = (r: ColumnTypeLevels, l: ColumnTypeLevels["levels"][number]) => {
    const cap = columnAxial(inputs.fcu, inputs.fy, l.b * l.t, l.bars.area), ok = l.pu! <= cap * 1.001;
    return `<tr><td>${esc(lang === "ar" ? arLabel(r.type) : r.type)}</td><td dir="ltr">${floorRange(l)}</td><td dir="ltr">${l.b / 10} × ${l.t / 10}</td><td>${esc(lang === "ar" ? arLabel(l.bars.label) : l.bars.label)}</td><td dir="ltr" class="${ok ? "ok" : "bad"}">${l.pu} ${ok ? "≤" : ">"} ${Math.round(cap)}</td></tr>`;
  };
  return `<h3>${tr("Columns, storey by storey", "الأعمدة دورًا بدور")}</h3>
  <table data-columns><thead><tr><th>${tr("Type", "النموذج")}</th><th>${tr("Storeys (1 = the lowest)", "الأدوار (1 = الأسفل)")}</th><th>${tr("Section (cm)", "القطاع (سم)")}</th><th>${tr("Bars", "التسليح")}</th><th>${tr("Ultimate load ≤ axial capacity (kN)", "الحمل النهائي ≤ المقاومة المحورية (كن)")}</th></tr></thead><tbody>
  ${rows.flatMap((r) => r.levels.filter((l) => l.pu !== undefined).map((l) => line(r, l))).join("")}
  </tbody></table>
  <p class="muted">${tr("The heaviest column of each type in the lowest storey of each range. The bars also carry the moments of the frames and of the earthquake or the wind; those are not in this table.", "أثقل عمود من كل نموذج في أسفل دور من كل مجموعة. ويقاوم التسليح أيضًا عزوم الإطارات والزلازل أو الرياح، وهي غير مبينة في هذا الجدول.")}</p>`;
}

/** Each type of footing that stands alone: punching, shear and bending of its hardest pressed one. */
function footingChecks(list: DrawingSet["footings"], lang: Lang, names?: ReportNames): string {
  const tr = (en: string, ar: string) => (lang === "ar" ? ar : en);
  const alone = list.filter((x) => x.check);
  if (!alone.length) return "";
  const use = (x: (typeof alone)[number]) => { const k = x.check!; return Math.max(k.punch.stress / k.punch.allowed, k.oneWay.stress / k.oneWay.allowed, k.bendL.need / k.bendL.given, k.bendB.need / k.bendB.given); };
  const worst = [...new Set(alone.map((x) => x.type))].sort((a, b) => a.localeCompare(b, "en", { numeric: true })).map((t) => alone.filter((x) => x.type === t).reduce((m, x) => (use(x) > use(m) ? x : m)));
  const cell = (a: number, b: number, digits: number, more = "") => `<td dir="ltr" class="${a <= b * 1.001 ? "ok" : "bad"}">${more}${a.toFixed(digits)} ${a <= b * 1.001 ? "≤" : ">"} ${b.toFixed(digits)}</td>`;
  const joined = list.length - alone.length;
  return `<h3>${tr("Strength of the footings", "مقاومة القواعد")}</h3>
  <table data-footing-checks><thead><tr><th>${tr("Type", "النموذج")}</th><th>${tr("At column", "عند العمود")}</th><th>Pu (kN)</th><th>${tr("Punching at d/2 (N/mm²)", "القص الثاقب عند d/2 (ن/مم²)")}</th><th>${tr("Shear at d (N/mm²)", "القص عند d (ن/مم²)")}</th><th>${tr("Along L: moment (kN·m/m); steel needed ≤ given (mm²/m)", "في اتجاه L: العزم (كن.م/م)؛ الحديد المطلوب ≤ الموجود (مم²/م)")}</th><th>${tr("Along B", "في اتجاه B")}</th></tr></thead><tbody>
  ${worst.map((x) => { const k = x.check!, n = names?.column(x.id); return `<tr><td>${esc(lang === "ar" ? arLabel(x.type) : x.type)}</td><td>${esc(n ? L(lang, n) : x.id)}${k.quake ? " *" : ""}</td><td dir="ltr">${Math.round(k.pu)}</td>${cell(k.punch.stress, k.punch.allowed, 2)}${cell(k.oneWay.stress, k.oneWay.allowed, 2)}${cell(k.bendL.need, k.bendL.given, 0, `${Math.round(k.bendL.m)}; `)}${cell(k.bendB.need, k.bendB.given, 0, `${Math.round(k.bendB.m)}; `)}</tr>`; }).join("")}
  </tbody></table>
  <p class="muted">${tr("The hardest pressed footing of each type, concrete alone in punching and shear; the steel needed includes the least the code allows.", "أكثر قاعدة إجهادًا من كل نموذج، بمقاومة الخرسانة وحدها في القص الثاقب والقص؛ والحديد المطلوب يشمل الحد الأدنى في الكود.")}${worst.some((x) => x.check!.quake) ? ` ${tr("* with the earthquake's or the wind's moment at the column's foot where it governs.", "* مع عزم الزلازل أو الرياح عند قاعدة العمود حيث يحكم.")}` : ""}${joined ? ` ${tr(`${joined} joined or core footing(s) are not in this table: check them by hand.`, `عدد ${joined} من القواعد المشتركة أو قواعد القلب غير مدرج في هذا الجدول: تُراجع يدويًا.`)}` : ""}</p>`;
}

function foundationSection(f: NonNullable<ReportNotes["foundation"]>, inputs: DesignInputs, lang: Lang, names?: ReportNames): string {
  const at = (id: string) => esc(names ? L(lang, names.column(id)) : lang === "ar" ? arLabel(id) : id);
  const tr = (en: string, ar: string) => (lang === "ar" ? ar : en);
  const lab = (s: string) => esc(lang === "ar" ? arLabel(s) : s);
  const m = (v: number) => (v / 1000).toFixed(2);
  const q = inputs.soilBearing;
  const kN = tr("kN/m²", "كن/م²");
  const system = f.foundation === "piles" ? tr("Piles and caps", "خوازيق وهامات") : f.foundation === "raft" ? tr("Raft", "لبشة مسلحة") : tr("Isolated footings and tie beams", "قواعد منفصلة وميدات");
  const why = f.foundation === "piles"
    ? tr("The soil cannot carry the building on footings or a raft (or the engineer chose piles): piles for every column's working load + 10 % for the cap, at three diameters, with the pile data the engineer entered from the soil report.", "التربة لا تتحمل المبنى على قواعد أو لبشة (أو اختار المهندس الخوازيق): خوازيق لحمل التشغيل لكل عمود + 10% للهامة، على مسافة ثلاثة أقطار، ببيانات الخازوق التي أدخلها المهندس من تقرير التربة.")
    : f.foundation === "raft"
      ? tr("Isolated footings would need more than half of the building's area or most of them would run into each other, so a raft under the whole building (bending on soil springs; edge pressure as a rigid raft, with the resultant's eccentricity).", "القواعد المنفصلة تحتاج إلى أكثر من نصف مساحة المبنى أو يتداخل معظمها، فاقتُرحت لبشة تحت المبنى كله (الانحناء على سوست تربة، وضغط الحرف كلبشة جاسئة مع لامركزية المحصلة).")
      : tr("Each footing's area = 1.1 × working load ÷ allowable soil pressure; depth from punching and one-way shear; bottom steel from bending at the column faces. Footings that would overlap are joined into combined footings.", "مساحة كل قاعدة = 1.1 × حمل التشغيل ÷ جهد التربة المسموح؛ والعمق من القص الثاقب والقص في اتجاه واحد؛ والتسليح السفلي من الانحناء عند وجه العمود. القواعد التي تتداخل تُجمع في قواعد مشتركة.");
  const head = `<h2>${tr("Foundations", "الأساسات")}</h2>
  <table><tbody>
    <tr><th style="width:38%">${tr("System", "النظام")}</th><td>${esc(system)}</td></tr>
    <tr><th>${tr("Allowable soil pressure", "جهد التربة المسموح")}</th><td><span dir="ltr">${Math.round(q)}</span> ${kN} (<span dir="ltr">${(q / 100).toFixed(2)}</span> ${tr("kg/cm²", "كجم/سم²")})</td></tr>
    <tr><th>${tr("Basis", "أساس الاختيار")}</th><td>${esc(why)}</td></tr>
    ${f.ties.length ? `<tr><th>${tr("Tie beams", "الميدات")}</th><td>${f.ties.length}</td></tr>` : ""}
  </tbody></table>`;
  const types = <X extends { type: string }>(list: X[]) => [...new Map(list.map((x) => [x.type, x])).values()].sort((a, b) => a.type.localeCompare(b.type, "en", { numeric: true }));
  if (f.piles) {
    const p = f.piles;
    return `${head}
  <table><tbody>
    <tr><th style="width:38%">${tr("Pile diameter / safe working load", "قطر الخازوق / الحمل الآمن")}</th><td><span dir="ltr">${p.diameter / 10} cm / ${Math.round(p.capacity)} kN</span> — ${tr("from the soil report, as entered by the engineer", "من تقرير التربة كما أدخله المهندس")}</td></tr>
    <tr><th>${tr("Piles in the building / spacing", "عدد الخوازيق / المسافة بين المحاور")}</th><td><span dir="ltr">${p.total} / ${m(p.spacing)} m</span></td></tr>
    <tr><th>${tr("Pile reinforcement", "تسليح الخازوق")}</th><td>${lab(p.pileBars)} — ${tr("spiral", "كانة حلزونية")} ${lab(p.pileSpiral)}</td></tr>
  </tbody></table>
  <table><thead><tr><th>${tr("Cap", "الهامة")}</th><th>${tr("No.", "العدد")}</th><th>${tr("Columns", "الأعمدة")}</th><th>${tr("Piles", "الخوازيق")}</th><th>L × B × h (m)</th><th>${tr("Working load (kN)", "حمل التشغيل (كن)")}</th><th>${tr("Ultimate load per pile (kN)", "الحمل النهائي للخازوق (كن)")}</th><th>${tr("Bottom steel X / Y", "التسليح السفلي X / Y")}</th><th>${tr("Top", "علوي")}</th></tr></thead><tbody>
  ${types(p.caps).map((c) => `<tr><td>${lab(c.type)}</td><td class="num">${p.caps.filter((g) => g.type === c.type).length}</td><td class="num">${c.parts?.length ?? 1}</td><td class="num">${c.piles.length}</td><td dir="ltr">${m(c.L)} × ${m(c.B)} × ${m(c.h)}</td><td dir="ltr">${c.pWork}</td><td dir="ltr">${c.pileUlt}</td><td>${lab(c.bottomX.label)} / ${lab(c.bottomY.label)}</td><td>${c.top ? lab(c.top.label) : "—"}</td></tr>`).join("")}
  </tbody></table>
  <p class="muted">${tr("Pile length, type and load tests are per the soil report. Caps are checked for the 45° strut, punching round the column and wide-beam shear.", "طول الخازوق ونوعه واختبارات التحميل حسب تقرير التربة. الهامات محققة على ميل 45° للدعامة، والقص الثاقب حول العمود، والقص في اتجاه واحد.")}</p>`;
  }
  if (f.raft) {
    const r = f.raft;
    const bad = r.qAverage > q, edge = !bad && r.qWork > q;
    // every column, the highest ratio first: what fixed the thickness, or how far it is from doing so
    const over = r.punching.filter((p) => p.ratio > 1), atEdge = r.punching.some((p) => p.edge);
    const punching = `<h3>${tr("Punching of the raft round each column", "القص الثاقب للبشة عند كل عمود")}</h3>
  <table data-raft-punching><thead><tr><th>${tr("Column", "العمود")}</th><th>${tr("Section (cm)", "القطاع (سم)")}</th><th>${tr("Governing case", "الحالة الحاكمة")}</th><th>${tr("Load (kN)", "الحمل (كن)")}</th><th>${tr("Moment (kN·m)", "العزم (كن.م)")}</th><th>${tr("Stress (N/mm²)", "الإجهاد (ن/مم²)")}</th><th>${tr("Strength (N/mm²)", "المقاومة (ن/مم²)")}</th><th>${tr("Ratio", "النسبة")} <span dir="ltr">(≤ 1)</span></th></tr></thead><tbody>
  ${r.punching.map((p) => `<tr><td>${at(p.id)}${p.type ? ` (${lab(p.type)})` : ""}${p.edge ? " *" : ""}</td><td dir="ltr">${p.b / 10} × ${p.t / 10}</td><td>${p.quake ? tr("With the earthquake or the wind", "مع الزلازل أو الرياح") : tr("Vertical loads", "الأحمال الرأسية")}</td><td dir="ltr">${p.quake?.p ?? p.p}</td><td dir="ltr">${p.quake?.m ?? "—"}</td><td dir="ltr">${p.q.toFixed(2)}</td><td dir="ltr">${p.qc.toFixed(2)}</td><td dir="ltr" class="${p.ratio > 1 ? "bad" : "ok"}">${(p.ratio > 1 ? Math.ceil(p.ratio * 100 - 1e-9) / 100 : p.ratio).toFixed(2)}</td></tr>`).join("")}
  </tbody></table>
  <p class="muted">${tr("At d/2 from the column's face with the raft's final thickness, concrete only, less the net soil pressure inside the section.", "عند مسافة d/2 من وجه العمود بالسُمك النهائي للبشة، بمقاومة الخرسانة وحدها، بعد خصم ضغط التربة الصافي داخل القطاع.")}${atEdge ? ` ${tr("* the raft's edge is near this column: the section has fewer than four sides.", "* حرف اللبشة قريب من هذا العمود: القطاع الحرج أقل من أربعة أضلاع.")}` : ""} ${tr("With the earthquake or the wind, the column's moment is taken one way at a time, by the share the shear carries, as for a footing of its own. Not in it: the small moment the vertical loads bring to the column's foot. Each column is taken alone, also where it joins a concrete wall or stands close to another.", "مع الزلازل أو الرياح يؤخذ عزم العمود في كل اتجاه على حدة بالنسبة التي ينقلها القص، كما في القواعد المنفصلة. لا يشمل: العزم الصغير الناتج من الأحمال الرأسية عند قاعدة العمود. ويُحسب كل عمود منفردًا، حتى لو اتصل بحائط خرساني أو تقارب مع عمود آخر.")}</p>
  ${over.length ? `<p class="bad">${tr("NOT ADEQUATE in punching at", "غير كافية في القص الثاقب عند")}: ${over.map((p) => at(p.id)).join(tr(", ", "، "))}</p>` : ""}`;
    return `${head}
  <table><tbody>
    <tr><th style="width:38%">${tr("Thickness / area", "السُمك / المساحة")}</th><td><span dir="ltr">${r.h / 10} cm / ${Math.round(r.area)} m²</span></td></tr>
    <tr><th>${tr("Bottom / top mesh, each way", "الشبكة السفلية / العلوية في الاتجاهين")}</th><td>${lab(r.bottom.label)} / ${lab(r.top.label)}</td></tr>
    <tr><th>${tr("Soil pressure: average / largest (edge) / allowable", "ضغط التربة: المتوسط / الأقصى عند الحرف / المسموح")}</th><td class="${bad || edge ? "bad" : "ok"}"><span dir="ltr">${Math.round(r.qAverage)} / ${Math.round(r.qWork)} / ${Math.round(q)}</span> ${kN}</td></tr>
    <tr><th>${tr("Resultant of the loads from the raft's centre", "بُعد محصلة الأحمال عن مركز اللبشة")}</th><td><span dir="ltr">ex ${(Math.abs(r.eccentricity.x) / 1000).toFixed(2)} m, ey ${(Math.abs(r.eccentricity.y) / 1000).toFixed(2)} m — q = P/A · (1 + 6ex/Lx + 6ey/Ly)</span></td></tr>
    <tr><th>${tr("Span used for shear", "البحر المستخدم للقص")}</th><td><span dir="ltr">${m(r.span)} m</span></td></tr>
    ${r.springs ? `<tr><th>${tr("Soil springs (estimated: 120 × allowable pressure, half and twice it)", "سوست التربة (تقديرية: 120 × الجهد المسموح، ونصفها وضعفها)")}</th><td><span dir="ltr">${r.springs.ks.map((k) => Math.round(k)).join(" / ")} kN/m³</span></td></tr>
    <tr><th>${tr("Ultimate moments: under a column / away from columns / top", "العزوم القصوى: تحت عمود / بعيدًا عن الأعمدة / علوي")}</th><td><span dir="ltr">${Math.round(r.springs.under)} / ${Math.round(r.springs.field)} / ${Math.round(r.springs.top)} kN·m/m</span></td></tr>
    <tr><th>${tr("Largest local soil pressure on the springs", "أكبر ضغط موضعي على السوست")}</th><td><span dir="ltr">${Math.round(r.springs.qPeak)}</span> ${kN}</td></tr>` : `<tr><th>${tr("Bending", "الانحناء")}</th><td class="bad">${tr("hand rule q·L²/10 × 1.25: the raft could not be solved on springs", "قاعدة يدوية q·L²/10 × 1.25: تعذّر حل اللبشة على السوست")}</td></tr>`}
    <tr><th>${tr("Extra bottom bars under columns", "حديد سفلي إضافي تحت الأعمدة")}</th><td>${r.extra.length ? `${r.extra.length} (${new Set(r.extra.map((e) => e.mark)).size} ${tr("kinds, on the raft details sheet", "نوع، في لوحة تفاصيل اللبشة")})` : tr("none needed", "غير مطلوب")}</td></tr>
  </tbody></table>
  ${bad ? `<p class="bad">${tr("NOT ADEQUATE: the average soil pressure is above the allowable — piles are needed (enter the pile diameter and safe load from the soil report).", "غير كافية: متوسط ضغط التربة أكبر من المسموح — يلزم خوازيق (أدخل قطر الخازوق وحمله الآمن من تقرير التربة).")}</p>` : edge ? `<p class="bad">${tr("ECCENTRIC: the edge pressure is above the allowable — extend the raft on the heavier side until the resultant is at its centre, or use piles.", "لامركزية: الضغط عند الحرف أكبر من المسموح — مُدّ اللبشة ناحية الأحمال الأثقل حتى تقع المحصلة في مركزها، أو استخدم خوازيق.")}</p>` : ""}
  ${punching}`;
  }
  return `${head}
  <table><thead><tr><th>${tr("Type", "النموذج")}</th><th>${tr("No.", "العدد")}</th><th>L × B × h (m)</th><th>${tr("Working load (kN)", "حمل التشغيل (كن)")}</th><th>${tr("Soil pressure", "ضغط التربة")} (${kN})</th><th>${tr("Bottom steel L / B", "التسليح السفلي L / B")}</th><th>${tr("Top", "علوي")}</th></tr></thead><tbody>
  ${types(f.footings).map((x) => {
    const worst = Math.max(...f.footings.filter((g) => g.type === x.type).map((g) => g.pWork));
    const p = (1.1 * worst) / ((x.L / 1000) * (x.B / 1000));
    return `<tr><td>${lab(x.type)}</td><td class="num">${f.footings.filter((g) => g.type === x.type).length}</td><td dir="ltr">${m(x.L)} × ${m(x.B)} × ${m(x.h)}</td><td dir="ltr">${Math.round(worst)}</td><td dir="ltr" class="${p > q * 1.001 ? "bad" : "ok"}">${Math.round(p)} ≤ ${Math.round(q)}</td><td>${lab(x.meshL.label)} / ${lab(x.meshB.label)}</td><td>${x.top ? lab(x.top.label) : "—"}</td></tr>`;
  }).join("")}
  </tbody></table>
  ${footingChecks(f.footings, lang, names)}`;
}