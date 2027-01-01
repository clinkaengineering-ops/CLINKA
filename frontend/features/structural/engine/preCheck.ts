// The file check before the design: what the platform understood of the uploaded drawing, and what it could not.
//
// An engineer uploads what he has, not always what the platform reads best: a structural sheet, an elevation, walls
// drawn as single lines, several buildings on one sheet, a file with no unit. Each reader of the engine already says
// its own doubt (planCheck.ts, drawingScale.ts, sheets.ts, typicalFloor.ts) — in different places of the page. This
// file gathers them into ONE list, said right after the upload and before anything is designed.
//
// It reads nothing itself: it takes what the readers produced (`Loaded` of planLayout.ts and the page's own facts) and
// answers with findings. It changes no drawing, no reading and no design; it hides no doubt; and no rule here knows a
// project or a file. `stop` is kept for a drawing on which a design would mean nothing (not a floor plan); everything
// else is `warn`, and the engineer goes on. `ok` is information, not a fault.
import { DOOR } from "./drawingScale";
import type { PlanDoubt } from "./planCheck";
import type { Loaded } from "./planLayout";
import type { PickReason } from "./typicalFloor";
import type { ParsedDrawing, Wall } from "./types";

export type PreCheckLevel = "ok" | "warn" | "stop";

export type PreCheckCode =
  | "not-architectural"
  | "plan-unproven"
  | "no-doors"
  | "walls-few"
  | "several-buildings"
  | "size-implausible"
  | "unit-guessed"
  | "scale-doubt"
  | "scale-applied"
  | "design-floor-unsure"
  | "sheets-unsure"
  | "floors-unnamed"
  | "no-axes-no-columns"
  | "storeys-not-drawn"
  | "hidden-drawn"
  | "repeats-differ"
  | "no-stairs";

export interface PreCheckFinding {
  level: PreCheckLevel;
  /** stable: the page, the tests and the corpus tell findings apart by it, never by the text */
  code: PreCheckCode;
  /** what was found and what the engineer should do, in formal Arabic */
  message: string;
  /** the same in English, for the page shown in English */
  messageEn: string;
  /** the figures the finding was raised on */
  numbers: Record<string, number | string>;
}

/** What was understood of the plan, in counts: the first half of the card. */
export interface PreCheckSummary {
  title: string;
  walls: number;
  /** the walls' total length, m */
  wallM: number;
  doors: number;
  windows: number;
  archColumns: number;
  /** the architect's axis lines, both ways */
  axes: number;
  stairs: number;
  /** the size of what was read as walls, m */
  widthM: number;
  heightM: number;
  /** the drawing unit as read: mm, cm, m, in, ft */
  unit: string;
  unitSource: ParsedDrawing["unitSource"];
  /** sheets found in the file, and those taken for floor plans (1 and 1 for a file of one plan) */
  sheets: number;
  plans: number;
}

/** What the readers produced, as the check needs it. Every field is a fact already read elsewhere. */
export interface PreCheckFacts {
  title: string;
  walls: Wall[];
  /** where the door swings are */
  doors: { x: number; y: number }[];
  /** where the architect's own columns are */
  archColumns: { x: number; y: number }[];
  axes: number;
  stairs: number;
  windows: number;
  drawing: Pick<ParsedDrawing, "unitScale" | "unitSource" | "drawnScale" | "scaleFrom" | "scaleDoubt">;
  /** planCheck.ts: why this may be no architect's plan; null: it looks like one */
  doubt: PlanDoubt;
  /** the engineer has confirmed it is a floor plan (the page's own confirmation) */
  planConfirmed?: boolean;
  /** the engineer has said the size is right as read, or has given it */
  scaleSaid?: boolean;
  /** the file's sheets: found, taken for plans, those whose kind the platform is not sure of, plans with no floor name */
  sheets?: { found: number; plans: number; unsure: number; unnamed: number };
  /** the plan the platform picked by itself to design from; null: the engineer chose it, or there is one plan */
  pick?: { reason: PickReason; confident: boolean } | null;
  /** parts of ONE sheet standing apart, each as large as a floor (sheets.ts plansApart); 0 or 1: none */
  partsApart?: number;
  /** the engineer has said those parts are one building */
  partsAnswered?: boolean;
  /** lines of this plan on layers the architect's own program does not show, and those layers (RD-04) */
  hidden?: { lines: number; layers: string[]; entities: number };
  /** storeys taken for repeats of another by their walls, with other wells, stairs or columns (buildingFloors.ts) */
  repeats?: { title: string; of: string }[];
  /** storeys the engineer entered, and whether any sheet of the file shows a stair */
  storeys?: number;
  stairsElsewhere?: boolean;
  /** storey levels were read from an elevation, a section or level marks */
  levelsKnown?: boolean;
}

export interface PreCheckResult {
  summary: PreCheckSummary;
  findings: PreCheckFinding[];
  /** the worst level among the findings */
  level: PreCheckLevel;
}

/** A closed room has four walls: fewer were read, and there is no floor to speak of. */
export const MIN_WALLS = 4;
/**
 * The outer walls alone run once round the building, and the inner ones add as much again and more. Walls read for
 * less than half the perimeter of what is drawn (walls, doors, columns together) were not read as pairs of lines: they
 * are single lines, or they lie on layers with other things.
 */
export const WALL_PER_PERIMETER = 0.5;
/** …judged only where the doors and columns say how large the building is: with fewer than this there is no size to go by */
export const MIN_SIZE_POINTS = 3;
/**
 * mm. The larger side of one building's floor is seldom more than this: beyond it the sheet is a site plan, several
 * buildings read as one, or the unit was read wrongly (a plan in centimetres read in metres is 100 times its size).
 */
export const MAX_SIDE = 150_000;
/** mm. Less than a room across (the smallest sheet drawingScale.ts takes for anything but a detail): a detail, or a unit read too small. */
export const MIN_SIDE = 3000;
/** lines on hidden layers from this many on are more than a forgotten mark: a room's walls */
export const HIDDEN_LINES = 20;
/** Parts of one sheet standing apart from this many: the question "one building or several?" is open. */
export const PARTS_APART = 2;

const UNIT_NAMES: Record<number, string> = { 1: "mm", 10: "cm", 1000: "m", 25.4: "in", 304.8: "ft" };
/** The drawing unit by its name — the unit itself, without the factor of a drawing not drawn at its size. */
export function unitName(d: Pick<ParsedDrawing, "unitScale" | "drawnScale">): string {
  const u = Math.round((d.unitScale / (d.drawnScale ?? 1)) * 1000) / 1000;
  return UNIT_NAMES[u] ?? UNIT_NAMES[d.unitScale] ?? `×${d.unitScale}`;
}

const r1 = (v: number) => Math.round(v * 10) / 10;
const span = (v: number[]) => (v.length ? Math.max(...v) - Math.min(...v) : 0);

const PICK_AR: Record<PickReason, string> = { "typical-title": "عنوانها يقول إنها الدور المتكرر", "upper-floor": "عنوانها دور علوي", "most-walls": "هي أكثر اللوحات حوائط", "only-plan": "هي المسقط الوحيد", "ground-line": "الأدوار العلوية تبرز عن الدور الأرضي" };
const PICK_EN: Record<PickReason, string> = { "typical-title": "its title says it is the typical floor", "upper-floor": "it is titled an upper floor", "most-walls": "it has the most walls", "only-plan": "it is the only plan", "ground-line": "the upper floors stand out past the ground floor" };
const NOT_PLAN_AR: Record<"reinforcement" | "structural" | "elevation" | "levels", string> = {
  reinforcement: "اللوحة تبدو لوحة تسليح وليست مسقطاً معمارياً: عليها علامات أسياخ تسليح كثيرة.",
  structural: "اللوحة تبدو لوحة إنشائية وليست مسقطاً معمارياً: عليها علامات أعمدة أو كمرات أو جداول، ولا يوجد عليها اسم غرفة واحد.",
  elevation: "اللوحة معنونة واجهة أو قطاعاً، وليست مسقطاً أفقياً للدور.",
  levels: "على اللوحة مناسيب ولا يوجد عليها باب واحد: الأرجح أنها واجهة أو قطاع وليست مسقطاً أفقياً.",
};
const NOT_PLAN_EN: Record<keyof typeof NOT_PLAN_AR, string> = {
  reinforcement: "The sheet looks like a reinforcement sheet, not an architectural plan: it carries many bar marks.",
  structural: "The sheet looks like a structural sheet, not an architectural plan: it carries column or beam marks or schedules, and not one room name.",
  elevation: "The sheet is titled an elevation or a section, not a floor plan.",
  levels: "The sheet carries level marks and not one door: it is most likely an elevation or a section, not a floor plan.",
};
const FROM_AR = { dimensions: "أبعاد الرسم نفسها", header: "رأس الملف", engineer: "ما حدده المهندس" } as const;
const FROM_EN = { dimensions: "the drawing's own dimensions", header: "the file's header", engineer: "what the engineer gave" } as const;

const hiddenIn = (d: ParsedDrawing): Pick<PreCheckFacts, "hidden"> => {
  if (!d.hidden) return {};
  const off = new Set(d.hidden.layers), on = new Map<string, number>();
  for (const s of d.segments) if (off.has(s.layer)) on.set(s.layer, (on.get(s.layer) ?? 0) + 1);
  const layers = [...on].sort((a, b) => b[1] - a[1]).map(([l]) => l);
  return { hidden: { lines: [...on.values()].reduce((s, n) => s + n, 0), layers, entities: d.hidden.entities } };
};

/** The facts of one plan as it was read, with what the page knows around it. */
export function factsOfPlan(loaded: Pick<Loaded, "sheetTitle" | "name" | "walls" | "doors" | "archColumns" | "axes" | "stairs" | "roundStairs" | "windows" | "drawing">, more: Pick<PreCheckFacts, "doubt" | "planConfirmed" | "scaleSaid" | "sheets" | "pick" | "partsApart" | "partsAnswered" | "levelsKnown" | "repeats" | "storeys" | "stairsElsewhere">): PreCheckFacts {
  return {
    title: loaded.sheetTitle || loaded.name,
    walls: loaded.walls,
    doors: loaded.doors.map((d) => d.c),
    archColumns: loaded.archColumns.map((c) => c.at),
    axes: loaded.axes ? loaded.axes.x.length + loaded.axes.y.length : 0,
    stairs: loaded.stairs.length + (loaded.roundStairs?.length ?? 0),
    windows: loaded.windows ?? 0,
    drawing: loaded.drawing,
    ...hiddenIn(loaded.drawing),
    ...more,
  };
}

/** What was understood, and every doubt the readers have, before the design. */
export function preCheck(f: PreCheckFacts): PreCheckResult {
  const wallMm = f.walls.reduce((s, w) => s + Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y), 0);
  const wx = f.walls.flatMap((w) => [w.a.x, w.b.x]), wy = f.walls.flatMap((w) => [w.a.y, w.b.y]);
  const width = span(wx), height = span(wy), unit = unitName(f.drawing);
  const summary: PreCheckSummary = {
    title: f.title, walls: f.walls.length, wallM: r1(wallMm / 1000), doors: f.doors.length, windows: f.windows, archColumns: f.archColumns.length,
    axes: f.axes, stairs: f.stairs, widthM: r1(width / 1000), heightM: r1(height / 1000), unit, unitSource: f.drawing.unitSource,
    sheets: f.sheets?.found ?? 1, plans: f.sheets?.plans ?? 1,
  };
  const findings: PreCheckFinding[] = [];
  const say = (level: PreCheckLevel, code: PreCheckCode, message: string, messageEn: string, numbers: PreCheckFinding["numbers"]) => findings.push({ level, code, message, messageEn, numbers });

  // 1. is it a floor plan at all? (planCheck.ts — the page keeps its own confirmation; here it is said with the rest)
  if (f.doubt === "reinforcement" || f.doubt === "structural" || f.doubt === "elevation" || f.doubt === "levels") {
    const n = { kind: f.doubt, walls: f.walls.length, doors: f.doors.length };
    if (f.planConfirmed) say("warn", "not-architectural", `${NOT_PLAN_AR[f.doubt]} أكّد المهندس أنها مسقط معماري ويريد تصميمها: تُراجع النتائج كلها على هذا الأساس.`, `${NOT_PLAN_EN[f.doubt]} The engineer confirmed it is an architectural plan and wants it designed: every result is to be reviewed with that in mind.`, n);
    else say("stop", "not-architectural", `${NOT_PLAN_AR[f.doubt]} التصميم عليها لا معنى له. ارفع المسقط المعماري للدور، أو اختر لوحة أخرى من الملف. وإن كانت مسقطاً معمارياً فعلاً فأكّد ذلك في التنبيه المعروض في هذه الصفحة.`, `${NOT_PLAN_EN[f.doubt]} A design made on it would mean nothing. Upload the floor's architectural plan, or choose another sheet of the file. If it is an architectural plan after all, confirm it in the alert shown on this page.`, n);
  } else if (f.doubt === "unknown") {
    say("warn", "plan-unproven", `لا يوجد على اللوحة ما يدل على أنها مسقط دور: ${f.doors.length} باب، ولا اسم غرفة، ولا عنوان يقول إنها مسقط.${f.planConfirmed ? " أكّد المهندس أنها مسقط معماري." : " راجع اللوحة، ثم أكّد في التنبيه المعروض في هذه الصفحة أنها مسقط معماري قبل التصميم."}`, `Nothing on the sheet says it is a floor plan: ${f.doors.length} door(s), no room name, and no title that says plan.${f.planConfirmed ? " The engineer confirmed it is an architectural plan." : " Look at the sheet, then confirm in the alert shown on this page that it is an architectural plan before designing."}`, { doors: f.doors.length, walls: f.walls.length });
  } else if (f.doubt === "no-doors") {
    say("warn", "no-doors", "لم يُقرأ أي باب في المسقط. إن كانت الأبواب مرسومة فتأكد أنها أقواس فتح على طبقة الأبواب، وراجع الحوائط والفتحات المقروءة قبل الاعتماد عليها.", "No door was read on the plan. If doors are drawn, make sure they are swing arcs on the doors layer, and review the walls and openings read before relying on them.", { doors: 0, walls: f.walls.length });
  }

  // 2. the walls: too few for the size of what is drawn — most likely single lines, or not on a layer of their own
  const around = [...f.doors, ...f.archColumns], sized = around.length >= MIN_SIZE_POINTS;
  const perimeter = 2 * (span([...wx, ...around.map((p) => p.x)]) + span([...wy, ...around.map((p) => p.y)]));
  if (f.walls.length < MIN_WALLS || (sized && wallMm < WALL_PER_PERIMETER * perimeter)) {
    const n = { walls: f.walls.length, wallM: r1(wallMm / 1000), perimeterM: r1(perimeter / 1000), least: MIN_WALLS, share: WALL_PER_PERIMETER };
    say("warn", "walls-few", `قُرئ ${n.walls} حائط فقط بطول إجمالي ${n.wallM} م، ومحيط المرسوم نحو ${n.perimeterM} م. الأرجح أن الحوائط مرسومة بخط واحد، أو أنها ليست على طبقة خاصة بها. ارسم كل حائط بخطين على طبقة الحوائط، أو حدّد طبقات الحوائط في هذه الصفحة، ثم راجع الحوائط المقروءة على المسقط.`, `Only ${n.walls} wall(s) were read, ${n.wallM} m in all, while what is drawn is about ${n.perimeterM} m around. The walls are most likely drawn as single lines, or not on a layer of their own. Draw each wall as two lines on the walls layer, or name the wall layers on this page, then review the walls read on the plan.`, n);
  }

  // 3. several buildings on the sheet
  const parts = f.partsApart ?? 0;
  if (parts >= PARTS_APART && !f.partsAnswered) say("warn", "several-buildings", `المرسوم في اللوحة ${parts} أجزاء متباعدة، كل جزء بحجم دور كامل. هل هي مبانٍ مختلفة أم أدوار مبنى واحد؟ أجب عن السؤال المعروض في هذه الصفحة. والأفضل ملف لكل مبنى.`, `The sheet holds ${parts} parts standing apart, each as large as a floor. Are they different buildings, or floors of one building? Answer the question shown on this page. One file for each building is best.`, { parts });

  // 4. the size of what was read, and the unit it was read in
  const side = Math.max(width, height);
  if (f.walls.length >= MIN_WALLS && (side > MAX_SIDE || side < MIN_SIDE)) {
    const big = side > MAX_SIDE, n = { sideM: r1(side / 1000), limitM: (big ? MAX_SIDE : MIN_SIDE) / 1000, unit };
    say("warn", "size-implausible", big
      ? `أطول ضلع في المسقط المقروء ${n.sideM} م، وهو أكبر من المعتاد لمبنى واحد (${n.limitM} م). قد تكون اللوحة موقعاً عاماً أو عدة مبانٍ، أو أن وحدة الرسم (${unit}) غير صحيحة. راجع وحدة الرسم وحدود المبنى قبل التصميم.`
      : `أطول ضلع في المسقط المقروء ${n.sideM} م فقط، وهو أقل من عرض غرفة (${n.limitM} م). قد تكون اللوحة تفصيلة، أو أن وحدة الرسم (${unit}) غير صحيحة. راجع وحدة الرسم قبل التصميم.`, big
      ? `The larger side of the plan read is ${n.sideM} m, more than one building usually has (${n.limitM} m). The sheet may be a site plan or several buildings, or the drawing unit (${unit}) is wrong. Review the unit and the building's limits before designing.`
      : `The larger side of the plan read is only ${n.sideM} m, less than a room (${n.limitM} m). The sheet may be a detail, or the drawing unit (${unit}) is wrong. Review the unit before designing.`, n);
  }
  if (f.drawing.unitSource === "guessed") say("warn", "unit-guessed", `الملف لا يذكر وحدة الرسم، وما فيه لا يحسمها، فقدّرتها المنصة: ${unit}. أبعاد المسقط المقروء ${summary.widthM} × ${summary.heightM} م. إن لم تكن هذه أبعاد المبنى فالوحدة غير صحيحة: راجع مقياس الرسم قبل التصميم.`, `The file does not state its drawing unit and what is drawn does not settle it, so the platform assumed: ${unit}. The plan read is ${summary.widthM} × ${summary.heightM} m. If these are not the building's dimensions the unit is wrong: review the drawing's scale before designing.`, { unit, widthM: summary.widthM, heightM: summary.heightM });
  const sd = f.drawing.scaleDoubt;
  if (sd && !f.scaleSaid) say("warn", "scale-doubt", `عرض الأبواب كما قُرئ ${sd.door} مم، وهو ليس عرض باب معتاد (${DOOR.min} إلى ${DOOR.max} مم)، فمقياس الرسم مشكوك فيه.${sd.factor ? ` بمعامل ${sd.factor} تصبح الأبواب بعرضها المعتاد.` : ""} لم تغيّر المنصة شيئاً: حدّد المقياس الصحيح في بطاقة بيانات المبنى في هذه الصفحة.`, `The doors as read are ${sd.door} mm wide, not a usual door (${DOOR.min} to ${DOOR.max} mm), so the drawing's scale is in doubt.${sd.factor ? ` With a factor of ${sd.factor} the doors become door-sized.` : ""} The platform changed nothing: give the right scale in the building card on this page.`, { door: sd.door, ...(sd.factor ? { factor: sd.factor } : {}), doorMin: DOOR.min, doorMax: DOOR.max });
  if (f.drawing.drawnScale && f.drawing.drawnScale !== 1) {
    const from = f.drawing.scaleFrom ?? "dimensions";
    say("ok", "scale-applied", `الرسم ليس مرسوماً بحجمه الحقيقي: طُبِّق معامل ${f.drawing.drawnScale} مأخوذ من ${FROM_AR[from]}. أبعاد المسقط بعده ${summary.widthM} × ${summary.heightM} م: راجعها.`, `The drawing is not drawn at its true size: a factor of ${f.drawing.drawnScale} was applied, taken from ${FROM_EN[from]}. The plan is then ${summary.widthM} × ${summary.heightM} m: review it.`, { factor: f.drawing.drawnScale, from, widthM: summary.widthM, heightM: summary.heightM });
  }

  // 5. a file of several sheets: which floor is designed, and how sure
  const sh = f.sheets;
  if (sh && sh.found > 1) {
    if (f.pick && !f.pick.confident) say("warn", "design-floor-unsure", `في الملف ${sh.found} لوحة، منها ${sh.plans} مسقط. اختارت المنصة «${f.title}» لبدء التصميم لأن ${PICK_AR[f.pick.reason]}، ولا يوجد عنوان يحسم ذلك. تأكد أنها الدور المطلوب، أو غيّر اللوحة.`, `The file holds ${sh.found} sheets, ${sh.plans} of them plans. The platform picked "${f.title}" to design from because ${PICK_EN[f.pick.reason]}, and no title settles it. Make sure it is the floor you want, or change the sheet.`, { sheets: sh.found, plans: sh.plans, reason: f.pick.reason });
    if (sh.unsure > 0) say("warn", "sheets-unsure", `${sh.unsure} لوحة من ${sh.found} لم تتأكد المنصة من نوعها (مسقط أم واجهة أم قطاع أم غير ذلك). راجع نوع كل لوحة في خطوة اللوحات.`, `The platform is not sure what ${sh.unsure} of the ${sh.found} sheets are (plan, elevation, section or other). Review each sheet's kind on the sheets step.`, { unsure: sh.unsure, sheets: sh.found });
    if (sh.plans > 1 && sh.unnamed > 0) say("warn", "floors-unnamed", `${sh.unnamed} مسقط من ${sh.plans} بلا اسم دور واضح (أرضي، أول، متكرر، سطح…)، فترتيب الأدوار غير مؤكد. اكتب اسم كل دور تحت مسقطه في الرسم، أو راجع ترتيب الأدوار في هذه الصفحة.`, `${sh.unnamed} of the ${sh.plans} plans carry no clear floor name (ground, first, typical, roof…), so the order of the floors is not certain. Write each floor's name under its plan in the drawing, or review the floors' order on this page.`, { unnamed: sh.unnamed, plans: sh.plans });
  }

  // …and a storey taken for a repeat of another that is not one inside its walls
  if (f.repeats?.length) {
    const n = { floors: f.repeats.length, first: f.repeats[0].title, of: f.repeats[0].of };
    say("warn", "repeats-differ", `حوائط «${n.first}» مطابقة لحوائط «${n.of}»، فاعتبرتهما المنصة دوراً متكرراً واحداً، لكن المناور أو السلالم أو الأعمدة المرسومة فيهما مختلفة${n.floors > 1 ? ` (وكذلك ${n.floors - 1} دور آخر)` : ""}. ستُصمَّم بلاطة «${n.first}» كبلاطة «${n.of}»: راجع الفتحات والأعمدة، وعدّل ذلك الدور وحده إن لزم.`, `The walls of "${n.first}" are those of "${n.of}", so the platform took the two for one repeated floor, but the light wells, stairs or columns drawn in them differ${n.floors > 1 ? ` (and in ${n.floors - 1} more)` : ""}. The slab of "${n.first}" will be designed as that of "${n.of}": review its openings and columns, and edit that floor by itself where needed.`, n);
  }
  // …what the architect's own program does not show is read all the same
  if (f.hidden && f.hidden.lines >= HIDDEN_LINES) {
    const n = { lines: f.hidden.lines, layers: f.hidden.layers.slice(0, 5).join("، ") };
    say("warn", "hidden-drawn", `في هذا المسقط ${n.lines} خطاً على طبقات مخفية أو مجمّدة في ملف الأوتوكاد (${n.layers})، وقد قرأتها المنصة مع غيرها. إن لم تكن من المبنى فاجعل هذه الطبقات «تجاهل» في بطاقة الطبقات، ثم راجع الحوائط.`, `This plan has ${n.lines} lines on layers that are switched off or frozen in the CAD file (${n.layers}), and the platform read them with the rest. If they are not part of the building, set those layers to "ignore" in the layers card, then review the walls.`, n);
  }
  // …and a building of several storeys nobody can climb
  if ((f.storeys ?? 1) > 1 && !f.stairs && !f.stairsElsewhere && f.walls.length >= MIN_WALLS) {
    const n = { storeys: f.storeys! };
    say("warn", "no-stairs", `المبنى ${n.storeys} أدوار ولم يُقرأ فيه أي سلم، فستُصمَّم البلاطة كاملة بلا بئر سلم ولا حمل سلم. إن كان في المبنى سلم فارسم فتحته على المسقط بعد التصميم، أو أضف خطوط درجاته على طبقة السلالم وارفع الملف من جديد.`, `The building has ${n.storeys} storeys and no stair was read in it: the slab will be designed whole, with no stair well and no stair load. If it has a stair, draw its opening on the plan after the design, or draw its steps on a stairs layer and upload the file again.`, n);
  }

  // 6. information: nothing is wrong, the engineer is told what the platform will do instead
  if (!f.axes && !f.archColumns.length) say("ok", "no-axes-no-columns", "لا توجد محاور ولا أعمدة معمارية في اللوحة. هذا ليس خطأ: تقترح المنصة المحاور وأماكن الأعمدة من الحوائط، ويراجعها المهندس.", "The sheet has no axes and no architect's columns. This is no fault: the platform proposes the axes and the columns' places from the walls, for the engineer to review.", { axes: 0, archColumns: 0 });
  if (f.levelsKnown === false) say("ok", "storeys-not-drawn", "لا توجد في الملف واجهة أو قطاع بمناسيب، فعدد الأدوار وارتفاعاتها تؤخذ مما يدخله المهندس في هذه الصفحة.", "The file has no elevation or section with levels, so the number of storeys and their heights are taken from what the engineer enters on this page.", {});

  const level: PreCheckLevel = findings.some((x) => x.level === "stop") ? "stop" : findings.some((x) => x.level === "warn") ? "warn" : "ok";
  return { summary, findings, level };
}
