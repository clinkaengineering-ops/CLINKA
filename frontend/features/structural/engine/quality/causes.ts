// Where a fault comes from, and what may be done about it: one entry for every kind of fault the checks can find.
//
// `module` is the first stage that can have made it, not the one that showed it: a beam standing in the 3-D view after
// it was deleted is a fault of the model the view is made from. `cls` is what the platform may do by itself:
//   A  put right without judgement (a thing twice in one place), written down, and the design made and checked again
//   B  proposed; done only by the engineer (anything that moves, sizes, supports or removes an element)
//   C  cannot be settled from what was given: asked for, never invented
import type { IssueKind } from "../issues";

export type CorrectionClass = "A" | "B" | "C";
export interface Cause {
  module: string;
  cls: CorrectionClass;
  /** what an engineer loses if it stays */
  impact: { en: string; ar: string };
  fix: { en: string; ar: string };
}
const c = (module: string, cls: CorrectionClass, impact: [string, string], fix: [string, string]): Cause => ({ module, cls, impact: { en: impact[0], ar: impact[1] }, fix: { en: fix[0], ar: fix[1] } });

const LOAD: [string, string] = ["loads do not follow the way they would in the building", "الأحمال لا تنتقل كما ستنتقل في المبنى"];
const STRENGTH: [string, string] = ["a member may be weaker than its load", "قد يكون العنصر أضعف من حمله"];
const PAPER: [string, string] = ["the site would build something other than the design", "قد يُنفَّذ في الموقع غير ما صُمِّم"];
const DATA: [string, string] = ["everything after it rests on a doubt", "كل ما بعده مبني على شك"];

export const ISSUE_CAUSES: Record<IssueKind, Cause> = {
  colTwice: c("layout", "A", LOAD, ["take one of the two away", "إزالة أحد العمودين المتطابقين"]),
  beamTwice: c("layout", "A", LOAD, ["take one of the two away", "إزالة إحدى الكمرتين المتطابقتين"]),
  colNoBeam: c("layout", "B", LOAD, ["bring a beam to it, or end it below", "مدّ كمرة إليه، أو إيقافه أسفل هذا الدور"]),
  colVoid: c("openings", "B", STRENGTH, ["confirm that it stands in the open hall", "تأكيد وقوفه داخل الصالة المفتوحة"]),
  colPlanted: c("floorEdits", "B", LOAD, ["carry it to the foundations, or a transfer beam", "مدّه إلى الأساسات، أو كمرة تحويل"]),
  colOffset: c("floorEdits", "B", STRENGTH, ["stand the two on one centre", "ضبط العمودين على مركز واحد"]),
  beamEnd: c("layout", "B", LOAD, ["a column or a beam under its end", "عمود أو كمرة تحت طرفها"]),
  beamNoSlab: c("layout", "B", LOAD, ["draw the missing slab, or take the beam out", "رسم البلاطة الناقصة، أو حذف الكمرة"]),
  beamInVoid: c("openings", "B", PAPER, ["stop it at the opening's edge", "إيقافها عند حد الفتحة"]),
  slabShape: c("slabEdges", "B", STRENGTH, ["draw its outline again", "إعادة رسم حدودها"]),
  slabOverlap: c("slabEdges", "B", LOAD, ["move the side between them", "ضبط الحد بينهما"]),
  slabEdge: c("slabEdges", "B", STRENGTH, ["a beam under the side, or say it is free", "كمرة تحت الضلع، أو تأكيد أنه حر"]),
  slabGap: c("layout", "C", LOAD, ["say whether it is slab or opening", "تحديد هل المكان بلاطة أم فتحة"]),
  domeClosed: c("specialElements", "C", LOAD, ["say whether it is a dome, its span and its rise", "تحديد هل هي قبة، وقطرها وارتفاعها"]),
  noPath: c("buildingModel", "B", LOAD, ["join it to the building", "ربطه بباقي المبنى"]),
  modelMissing: c("buildingModel", "B", PAPER, ["a fault of the platform: report it", "خطأ في المنصة: يُبلَّغ عنه"]),
  modelDiffers: c("solids", "B", PAPER, ["a fault of the platform: report it", "خطأ في المنصة: يُبلَّغ عنه"]),
};

/** the quality system's own checks, and by the first word of its id any check of geometryCheck.ts or validation.ts */
export const CHECK_CAUSES: Record<string, Cause> = {
  "plan-fit": c("layout", "B", LOAD, ["stand the columns in the walls, stop the slab at the façade and the beam at the opening's edge", "نقل الأعمدة إلى داخل الحوائط، وإيقاف البلاطة عند الواجهة والكمرة عند حد الفتحة"]),
  "storeys-file": c("design", "A", LOAD, ["set the number of storeys and their height as in the sections, or confirm the ones entered", "ضبط عدد الأدوار وارتفاعها كما في القطاعات، أو تأكيد المُدخل"]),
  "columns-floors": c("layout", "B", LOAD, ["ask the architect which plan is right, then move, stop or add the column", "سؤال المعماري عن المسقط الصحيح، ثم نقل العمود أو إيقافه أو إضافته"]),
  "stair-well": c("solids", "B", PAPER, ["open the slab where the stair climbs, or put the stair in its place", "تفريغ البلاطة فوق السلم، أو ضبط مكان السلم"]),
  "floor-covered": c("layout", "C", LOAD, ["add the missing slab, or say that it is a yard or a fence", "إضافة البلاطة الناقصة، أو تأكيد أن المكان فناء أو سور"]),
  "rooms-covered": c("layout", "C", LOAD, ["close the gap in the outer wall or draw the slab, or say that it is open", "إغلاق الفتحة في الحائط الخارجي أو رسم البلاطة، أو تأكيد أن المكان مكشوف"]),
  "in-plan": c("planCheck", "C", DATA, ["choose the floor plan's sheet", "اختيار لوحة المسقط الصحيحة"]),
  "in-scale": c("dxfParser", "C", DATA, ["give one known length", "إدخال طول معروف واحد"]),
  "rec-walls": c("walls", "B", DATA, ["look at the marked walls", "مراجعة الحوائط المحددة"]),
  "rec-columns": c("archColumns", "B", DATA, ["add the missing columns, or confirm", "إضافة الأعمدة الناقصة، أو تأكيد حذفها"]),
  "rec-asks": c("readingReview", "C", DATA, ["answer the questions on the reading", "الإجابة عن أسئلة القراءة"]),
  "an-made": c("buildingModel", "B", STRENGTH, ["a fault of the platform: report it", "خطأ في المنصة: يُبلَّغ عنه"]),
  "an-balance": c("frame3d", "B", STRENGTH, ["a fault of the platform: report it", "خطأ في المنصة: يُبلَّغ عنه"]),
  "an-sway": c("lateral", "B", STRENGTH, ["stiffen the building: shear walls or larger columns", "زيادة جساءة المبنى: حوائط قص أو أعمدة أكبر"]),
  "an-members": c("design", "B", STRENGTH, ["a larger section for the members named", "تكبير قطاع العناصر المذكورة"]),
  "an-column-sway": c("columnSway", "B", STRENGTH, ["more steel or a larger section for the columns named", "زيادة حديد الأعمدة المذكورة أو تكبير قطاعها"]),
  "ds-apart": c("design", "B", STRENGTH, ["a larger section or another support for the elements named", "تكبير قطاع العناصر المذكورة أو إضافة ركيزة لها"]),
  "ds-minaret-base": c("special", "B", STRENGTH, ["a larger foundation under the minaret", "تكبير قاعدة المئذنة"]),
  "ds-notes": c("footings", "B", STRENGTH, ["read the notes of the foundation sheet", "مراجعة ملاحظات لوحة الأساسات"]),
  "ds-column-moment": c("columnPM", "B", STRENGTH, ["more steel or a larger section", "زيادة الحديد أو تكبير القطاع"]),
  "ds-foundation-all": c("footings", "B", LOAD, ["a fault of the platform: report it", "خطأ في المنصة: يُبلَّغ عنه"]),
  "ds-soil": c("footings", "B", STRENGTH, ["larger foundations, a raft or piles", "أساسات أكبر، أو لبشة، أو خوازيق"]),
  "ds-headroom": c("design", "B", ["a door or a passage under it may not fit", "قد لا يتسع المكان تحتها لباب أو ممر"], ["a wider and shallower beam, a column under it, or the beam raised above the slab where the architect allows", "كمرة أعرض وأقل عمقاً، أو عمود تحتها، أو كمرة مقلوبة فوق البلاطة إن سمح المعماري"]),
  "ds-punching": c("footings", "B", STRENGTH, ["a deeper footing", "زيادة سُمك القاعدة"]),
  "ds-column-axial": c("footings", "B", LOAD, ["a fault of the platform: report it", "خطأ في المنصة: يُبلَّغ عنه"]),
  "rf-schedule": c("bbs", "B", PAPER, ["a fault of the platform: report it", "خطأ في المنصة: يُبلَّغ عنه"]),
  "rf-weight": c("bbs", "B", PAPER, ["a fault of the platform: report it", "خطأ في المنصة: يُبلَّغ عنه"]),
  "rf-fits": c("design", "B", STRENGTH, ["a wider beam or larger bars", "كمرة أعرض أو أسياخ أكبر"]),
  "dr-current": c("drawings", "A", PAPER, ["make the design again", "إعادة التصميم"]),
  "dr-clean": c("drawings", "B", PAPER, ["a fault of the platform: report it", "خطأ في المنصة: يُبلَّغ عنه"]),
  "dr-members": c("drawings", "B", PAPER, ["a fault of the platform: report it", "خطأ في المنصة: يُبلَّغ عنه"]),
  "dr-bars": c("drawings", "B", PAPER, ["a fault of the platform: report it", "خطأ في المنصة: يُبلَّغ عنه"]),
  "dr-volume": c("solids", "B", PAPER, ["a fault of the platform: report it", "خطأ في المنصة: يُبلَّغ عنه"]),
  calc: c("design", "B", STRENGTH, ["look at the members named in the calculation sheet", "مراجعة العناصر المذكورة في المذكرة الحسابية"]),
  "calc-stair": c("stairs", "C", DATA, ["confirm the storey's height, or the number of steps drawn", "تأكيد ارتفاع الدور، أو عدد الدرجات المرسومة"]),
  geometry: c("layout", "B", LOAD, ["correct the element named", "تصحيح العنصر المذكور"]),
  validation: c("design", "B", STRENGTH, ["look at the members named", "مراجعة العناصر المذكورة"]),
};
