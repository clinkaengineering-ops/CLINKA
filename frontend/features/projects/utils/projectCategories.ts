// Service categories shown as chips on the homepage and in the "Post a project"
// form. Each one asks its own short questions; the answers are written into the
// project description as a clear list, so engineers get the same complete brief
// every time. Stored in the existing description field: no database change.
import type { ServiceType } from "../api/project.api";

type L = { ar: string; en: string };

export type CategoryField =
  | { id: string; label: L; type: "select"; options: L[]; required?: boolean }
  | { id: string; label: L; type: "multi"; options: L[]; required?: boolean }
  | { id: string; label: L; type: "number"; unit?: L; placeholder?: string; required?: boolean }
  | { id: string; label: L; type: "text"; placeholder?: L; required?: boolean };

export interface ProjectCategory {
  id: string;
  label: L;
  /** Short line under the chip / at the top of the form */
  hint: L;
  serviceType: ServiceType;
  fields: CategoryField[];
}

const m2: L = { ar: "م²", en: "m²" };

const buildingTypes: L[] = [
  { ar: "فيلا / بيت مستقل", en: "Villa / house" },
  { ar: "عمارة سكنية", en: "Residential building" },
  { ar: "مبنى تجاري / إداري", en: "Commercial / office" },
  { ar: "محل أو مطعم أو كافيه", en: "Shop, restaurant or café" },
  { ar: "منشأة صناعية / مخزن", en: "Industrial / warehouse" },
  { ar: "منشأة رياضية أو ترفيهية", en: "Sports or leisure facility" },
  { ar: "أخرى", en: "Other" },
];

const location: CategoryField = {
  id: "location",
  label: { ar: "مكان المشروع (المدينة / الدولة)", en: "Project location (city / country)" },
  type: "text",
  placeholder: { ar: "مثلاً: الشروق، القاهرة", en: "e.g. Riyadh, Saudi Arabia" },
};

export const PROJECT_CATEGORIES: ProjectCategory[] = [
  {
    id: "architectural",
    label: { ar: "تصميم معماري", en: "Architectural design" },
    hint: { ar: "مساقط، واجهات، وتصميم كامل لمبناك", en: "Plans, elevations and a full design for your building" },
    serviceType: "DESIGN",
    fields: [
      { id: "buildingType", label: { ar: "نوع المبنى", en: "Building type" }, type: "select", options: buildingTypes, required: true },
      { id: "landArea", label: { ar: "مساحة الأرض", en: "Land area" }, type: "number", unit: m2, placeholder: "420", required: true },
      { id: "dimensions", label: { ar: "أبعاد الأرض (اختياري)", en: "Plot dimensions (optional)" }, type: "text", placeholder: { ar: "مثلاً: 17 × 20 م", en: "e.g. 17 × 20 m" } },
      { id: "floors", label: { ar: "عدد الأدوار", en: "Number of floors" }, type: "select", options: [
        { ar: "دور واحد", en: "1 floor" }, { ar: "دورين", en: "2 floors" }, { ar: "3 أدوار", en: "3 floors" },
        { ar: "4 أدوار أو أكثر", en: "4+ floors" }, { ar: "أرضي + أول + روف", en: "Ground + first + roof" },
      ], required: true },
      { id: "rooms", label: { ar: "المطلوب في المبنى", en: "What the building needs" }, type: "text", placeholder: { ar: "مثلاً: 4 غرف نوم، صالة، مجلس، مطبخ مفتوح، جراج", en: "e.g. 4 bedrooms, living room, open kitchen, garage" } },
      { id: "deliverables", label: { ar: "المخرجات المطلوبة", en: "Deliverables" }, type: "multi", options: [
        { ar: "مساقط أفقية 2D", en: "2D floor plans" }, { ar: "واجهات وتصميم 3D", en: "3D facades" },
        { ar: "لوحات تنفيذية", en: "Construction drawings" }, { ar: "لوحات الترخيص", en: "Permit drawings" },
        { ar: "تصميم داخلي", en: "Interior design" },
      ], required: true },
      location,
    ],
  },
  {
    id: "structural",
    label: { ar: "تصميم إنشائي", en: "Structural design" },
    hint: { ar: "تصميم الهيكل الخرساني أو المعدني ولوحاته", en: "Concrete or steel structure design and drawings" },
    serviceType: "DESIGN",
    fields: [
      { id: "buildingType", label: { ar: "نوع المبنى", en: "Building type" }, type: "select", options: buildingTypes, required: true },
      { id: "system", label: { ar: "النظام الإنشائي", en: "Structural system" }, type: "select", options: [
        { ar: "خرسانة مسلحة", en: "Reinforced concrete" }, { ar: "منشأ معدني", en: "Steel structure" },
        { ar: "مختلط", en: "Mixed" }, { ar: "غير محدد — أحتاج اقتراح", en: "Not sure — need advice" },
      ], required: true },
      { id: "builtArea", label: { ar: "مساحة الدور", en: "Floor area" }, type: "number", unit: m2, placeholder: "300", required: true },
      { id: "floors", label: { ar: "عدد الأدوار", en: "Number of floors" }, type: "number", placeholder: "3", required: true },
      { id: "architecturalReady", label: { ar: "هل التصميم المعماري جاهز؟", en: "Is the architectural design ready?" }, type: "select", options: [
        { ar: "نعم، المخططات جاهزة", en: "Yes, drawings are ready" }, { ar: "لا، أحتاجه أيضاً", en: "No, I need it too" },
      ], required: true },
      { id: "soilReport", label: { ar: "تقرير التربة", en: "Soil report" }, type: "select", options: [
        { ar: "متوفر", en: "Available" }, { ar: "غير متوفر", en: "Not available" },
      ] },
      { id: "deliverables", label: { ar: "المخرجات المطلوبة", en: "Deliverables" }, type: "multi", options: [
        { ar: "لوحات تنفيذية إنشائية", en: "Structural drawings" }, { ar: "مذكرة حسابية", en: "Calculation report" },
        { ar: "نموذج ETABS / SAFE", en: "ETABS / SAFE model" }, { ar: "حصر كميات", en: "Quantity take-off" },
      ], required: true },
      location,
    ],
  },
  {
    id: "review",
    label: { ar: "مراجعة مخططات", en: "Drawing review" },
    hint: { ar: "مهندس معتمد يراجع مخططاتك قبل التنفيذ", en: "A verified engineer checks your drawings before construction" },
    serviceType: "REVIEW",
    fields: [
      { id: "drawingType", label: { ar: "نوع المخططات", en: "Drawing type" }, type: "multi", options: [
        { ar: "معمارية", en: "Architectural" }, { ar: "إنشائية", en: "Structural" },
        { ar: "كهرباء / ميكانيكا", en: "Electrical / mechanical" }, { ar: "تصميم داخلي", en: "Interior" },
      ], required: true },
      { id: "sheets", label: { ar: "عدد اللوحات تقريباً", en: "Approx. number of sheets" }, type: "number", placeholder: "15" },
      { id: "purpose", label: { ar: "الهدف من المراجعة", en: "Purpose of the review" }, type: "select", options: [
        { ar: "التأكد قبل التنفيذ", en: "Check before construction" }, { ar: "استخراج ترخيص", en: "Permit submission" },
        { ar: "تقليل التكلفة", en: "Cost reduction" }, { ar: "رأي ثانٍ", en: "Second opinion" },
      ], required: true },
      { id: "format", label: { ar: "صيغة الملفات", en: "File format" }, type: "select", options: [
        { ar: "PDF", en: "PDF" }, { ar: "AutoCAD (DWG)", en: "AutoCAD (DWG)" }, { ar: "Revit", en: "Revit" },
      ] },
    ],
  },
  {
    id: "supervision",
    label: { ar: "إشراف على التنفيذ", en: "Site supervision" },
    hint: { ar: "مهندس يتابع التنفيذ في الموقع ويطابقه بالمخططات", en: "An engineer follows the work on site against the drawings" },
    serviceType: "SUPERVISION",
    fields: [
      { ...location, required: true },
      { id: "stage", label: { ar: "مرحلة التنفيذ الحالية", en: "Current construction stage" }, type: "select", options: [
        { ar: "لم يبدأ بعد", en: "Not started" }, { ar: "حفر وأساسات", en: "Excavation & foundations" },
        { ar: "هيكل خرساني", en: "Concrete structure" }, { ar: "تشطيبات", en: "Finishing" },
      ], required: true },
      { id: "duration", label: { ar: "مدة الإشراف المتوقعة", en: "Expected supervision period" }, type: "select", options: [
        { ar: "أقل من شهر", en: "Less than a month" }, { ar: "1 – 3 شهور", en: "1–3 months" },
        { ar: "3 – 6 شهور", en: "3–6 months" }, { ar: "أكثر من 6 شهور", en: "6+ months" },
      ], required: true },
      { id: "visits", label: { ar: "عدد الزيارات أسبوعياً", en: "Site visits per week" }, type: "select", options: [
        { ar: "زيارة واحدة", en: "1 visit" }, { ar: "2 – 3 زيارات", en: "2–3 visits" }, { ar: "متابعة يومية", en: "Daily" },
      ] },
    ],
  },
  {
    id: "interior",
    label: { ar: "تصميم داخلي و3D", en: "Interior & 3D" },
    hint: { ar: "تصميم داخلي وإظهار ثلاثي الأبعاد واقعي", en: "Interior design and realistic 3D renders" },
    serviceType: "DESIGN",
    fields: [
      { id: "spaceType", label: { ar: "نوع المكان", en: "Space type" }, type: "select", options: [
        { ar: "شقة", en: "Apartment" }, { ar: "فيلا", en: "Villa" }, { ar: "مكتب", en: "Office" },
        { ar: "محل أو مطعم أو كافيه", en: "Shop, restaurant or café" }, { ar: "أخرى", en: "Other" },
      ], required: true },
      { id: "area", label: { ar: "المساحة", en: "Area" }, type: "number", unit: m2, placeholder: "150", required: true },
      { id: "spaces", label: { ar: "الأماكن المطلوب تصميمها", en: "Spaces to design" }, type: "text", placeholder: { ar: "مثلاً: الريسبشن، المطبخ، غرفتين نوم", en: "e.g. reception, kitchen, 2 bedrooms" } },
      { id: "style", label: { ar: "الطابع المفضل", en: "Preferred style" }, type: "select", options: [
        { ar: "مودرن", en: "Modern" }, { ar: "كلاسيك", en: "Classic" }, { ar: "نيو كلاسيك", en: "Neo-classic" },
        { ar: "بسيط (مينيمال)", en: "Minimal" }, { ar: "غير محدد", en: "Not sure" },
      ] },
      { id: "deliverables", label: { ar: "المخرجات المطلوبة", en: "Deliverables" }, type: "multi", options: [
        { ar: "صور 3D", en: "3D renders" }, { ar: "مخطط فرش", en: "Furniture layout" },
        { ar: "لوحات تنفيذية للتشطيب", en: "Finishing drawings" }, { ar: "فيديو أو جولة 360", en: "Video / 360 tour" },
      ], required: true },
    ],
  },
  {
    id: "boq",
    label: { ar: "حصر كميات BOQ", en: "Quantities (BOQ)" },
    hint: { ar: "حصر كميات وتقدير تكلفة من مخططاتك", en: "Quantity take-off and cost estimate from your drawings" },
    serviceType: "REVIEW",
    fields: [
      { id: "scope", label: { ar: "نطاق الحصر", en: "Take-off scope" }, type: "multi", options: [
        { ar: "أعمال خرسانية", en: "Concrete works" }, { ar: "مباني", en: "Masonry" },
        { ar: "تشطيبات", en: "Finishing" }, { ar: "كهرباء وسباكة", en: "MEP" },
      ], required: true },
      { id: "builtArea", label: { ar: "إجمالي مساحة المباني", en: "Total built-up area" }, type: "number", unit: m2, placeholder: "600" },
      { id: "costEstimate", label: { ar: "هل تحتاج تقدير تكلفة؟", en: "Do you need a cost estimate?" }, type: "select", options: [
        { ar: "نعم", en: "Yes" }, { ar: "لا، الكميات فقط", en: "No, quantities only" },
      ] },
      { id: "format", label: { ar: "صيغة المخططات", en: "Drawing format" }, type: "select", options: [
        { ar: "PDF", en: "PDF" }, { ar: "AutoCAD (DWG)", en: "AutoCAD (DWG)" }, { ar: "Revit", en: "Revit" },
      ] },
    ],
  },
];

export const getCategory = (id: string | null | undefined) =>
  PROJECT_CATEGORIES.find((c) => c.id === id) ?? null;

export type CategoryAnswers = Record<string, string | string[]>;

const pick = (l: L, lang: "ar" | "en") => l[lang];

/** Field is answered enough to count (for required checks). */
export function isAnswered(v: string | string[] | undefined) {
  return Array.isArray(v) ? v.length > 0 : !!v && String(v).trim().length > 0;
}

/** Missing required fields, by id. */
export function missingRequired(cat: ProjectCategory, answers: CategoryAnswers) {
  return cat.fields.filter((f) => f.required && !isAnswered(answers[f.id])).map((f) => f.id);
}

/** The answers as a readable list, written into the project description. */
export function answersToText(cat: ProjectCategory, answers: CategoryAnswers, lang: "ar" | "en") {
  const lines = [`${lang === "ar" ? "الخدمة" : "Service"}: ${pick(cat.label, lang)}`];
  for (const f of cat.fields) {
    const v = answers[f.id];
    if (!isAnswered(v)) continue;
    const value = Array.isArray(v) ? v.join(lang === "ar" ? "، " : ", ") : String(v).trim();
    const unit = f.type === "number" && f.unit ? ` ${pick(f.unit, lang)}` : "";
    lines.push(`• ${pick(f.label, lang).replace(/ \((اختياري|optional)\)$/, "")}: ${value}${unit}`);
  }
  return lines.join("\n");
}

/** A suggested title such as "تصميم معماري — فيلا — 420 م²". */
export function suggestTitle(cat: ProjectCategory, answers: CategoryAnswers, lang: "ar" | "en") {
  const parts = [pick(cat.label, lang)];
  const type = answers.buildingType ?? answers.spaceType;
  if (typeof type === "string" && type) parts.push(type.split(" / ")[0]);
  const area = answers.landArea ?? answers.area ?? answers.builtArea;
  if (typeof area === "string" && area) parts.push(`${area} ${lang === "ar" ? "م²" : "m²"}`);
  return parts.join(" — ").slice(0, 100);
}

export const labelOf = pick;
