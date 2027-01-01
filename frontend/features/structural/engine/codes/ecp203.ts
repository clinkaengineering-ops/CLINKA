// ECP 203 — Egyptian Code for Design and Construction of Concrete Structures.
// Ultimate limit state values used by the engine. Every value appears here
// only, as a rule with its status. Clause numbers are filled in only after
// checking the official printed edition: ECP 203-2025, the sixth update (ministerial decree 894 of 2025). The rules
// with a clause below were read on its pages on 2026-12-29 (a scanned copy, read by the platform's assistant: the
// page is written with each, for the engineer to read it again); every other rule is still "draft".
import type { CodeRef, RuleInfo } from "./types";

const REF: CodeRef = { code: "ECP 203", edition: "2025", clause: null };
/** `clause`: where the rule was read on the code's own pages — it is then "verified-text" */
const rule = (id: string, en: string, ar: string, equation: string, note?: RuleInfo["note"], clause?: string): RuleInfo => ({
  id: `ECP203.${id}`,
  ref: clause ? { ...REF, clause } : REF,
  title: { en, ar },
  equation,
  status: clause ? "verified-text" : "draft",
  note,
});

export const ECP203_RULES = {
  gammaC: rule("material.gammaC", "Material factor for concrete", "معامل أمان الخرسانة", "γc = 1.5", { en: "For bending with compression the code raises both factors while e/t is under 0.5 (Eq. 3-16: × (7/6 − (e/t)/3)); the platform's column sections do so.", ar: "مع الانحناء المصحوب بضغط يزيد الكود المعاملين ما دامت e/t أقل من 0.5 (معادلة 3-16: × (7/6 − (e/t)/3))، وتطبق المنصة ذلك في قطاعات الأعمدة." }, "Eq. 3-15-a (p. 3-5)"),
  gammaS: rule("material.gammaS", "Material factor for steel", "معامل أمان حديد التسليح", "γs = 1.15", { en: "For bending with compression the code raises both factors while e/t is under 0.5 (Eq. 3-16: × (7/6 − (e/t)/3)); the platform's column sections do so.", ar: "مع الانحناء المصحوب بضغط يزيد الكود المعاملين ما دامت e/t أقل من 0.5 (معادلة 3-16: × (7/6 − (e/t)/3))، وتطبق المنصة ذلك في قطاعات الأعمدة." }, "Eq. 3-15-b (p. 3-5)"),
  unitWeight: rule("loads.concreteUnitWeight", "Unit weight of reinforced concrete", "وزن وحدة الحجوم للخرسانة المسلحة", "25 kN/m³"),
  gravityCombo: rule("loads.gravity", "Ultimate gravity load combination", "تجميعة الأحمال القصوى الرأسية", "U = 1.4 D + 1.6 L", undefined, "Eq. 3-1 (p. 3-2)"),
  seismicCombo: rule(
    "loads.seismic",
    "Load combinations with earthquake",
    "تجميعات الأحمال مع الزلازل",
    "U = 1.12 D + α L + S ;  U = 0.9 D + S",
    {
      en: "Columns use 0.75·Pu and 0.55·Pu of the gravity Pu as an approximation of these two combinations.",
      ar: "تستخدم الأعمدة 0.75 و0.55 من الحمل الرأسي الأقصى تقريباً للتجميعتين.",
    },
    "Eq. 3-5, 3-6 (p. 3-3)",
  ),
  windCombo: rule("loads.wind", "Load combination with wind", "تجميعة الأحمال مع الرياح", "U = 0.8 (1.4 D + 1.6 L + 1.6 W) → wind × 1.28", undefined, "Eq. 3-4 (p. 3-3)"),
  stressBlock: rule("flexure.stressBlock", "Rectangular stress block", "مستطيل الإجهادات المكافئ", "0.67 fcu / γc over a = 0.8 c", undefined, "§4-2-1-1, Fig. 4-4 (p. 4-4)"),
  cMax: rule("flexure.cMax", "Maximum neutral axis depth (ductility)", "أقصى عمق لمحور التعادل", "c ≤ (2/3)·600/(600 + fy/γs)·d"),
  shearQcu: rule(
    "shear.qcu",
    "Concrete shear strength: without shear steel / its share with stirrups",
    "مقاومة الخرسانة للقص: دون تسليح قص / نصيبها مع الكانات",
    "qcu = 0.16 √(fcu/γc) (no shear steel) ; 0.12 √(fcu/γc) (concrete share, stirrups take qu − 0.12 √(fcu/γc))",
    {
      en: "As the code writes them: 0.16 before cracking (Eq. 4-29), 0.12 after it (Eq. 4-30), the stirrups taking qu − qcu(cracked) (Eq. 4-33). Fig. 4-9 draws the shear falling from the support to mid-span, the stirrups with it: the critical section is d/2 from the support's face (the platform designs at the support's axis, on the safe side).",
      ar: "كما يكتبها الكود: 0.16 قبل التشرخ (معادلة 4-29) و0.12 بعده (معادلة 4-30)، وتأخذ الكانات qu − qcu بعد التشرخ (معادلة 4-33). ويرسم شكل 4-9 القص متناقصاً من الركيزة إلى منتصف البحر والكانات معه؛ والقطاع الحرج على بعد d/2 من وجه الركيزة (والمنصة تصمم عند محور الركيزة، في الجانب الآمن).",
    },
    "Eq. 4-29, 4-30, 4-33; Fig. 4-9 (pp. 4-19 to 4-21)",
  ),
  shearQmax: rule(
    "shear.qmax",
    "Maximum ultimate shear stress",
    "أقصى إجهاد قص أقصى",
    "qu,max = 0.7 √(fcu/γc) ≤ 4 N/mm²",
    {
      en: "The code's cap is 4.4 N/mm²; the platform keeps 4.0, on the safe side: they differ only for concrete over 49 N/mm².",
      ar: "حد الكود 4.4 ن/مم²، والمنصة تُبقي 4.0 في الجانب الآمن: ولا يختلفان إلا لخرسانة تزيد على 49 ن/مم².",
    },
    "Eq. 4-27, Table 4-3 (p. 4-18)",
  ),
  torsion: rule(
    "torsion.beam",
    "Beam in torsion with shear (a balcony with no slab behind it)",
    "كمرة عليها لَيّ مع القص (بلكونة لا بلاطة خلفها)",
    "qtu = Mtu / (2 Ao te), Ao = 0.85 Aoh, te = Aoh / ph ; left out under 0.06 √(fcu/γc) ; √(qu² + qtu²) ≤ qu,max ; one leg = Mtu / (2 Ao fyst/γs) ; bars = leg · ph · fyst/fy ; spacing ≤ min(ph/8, 200 mm)",
    {
      en: "As the code writes it, with its least bars (Eq. 4-63-b) and least stirrups (Eq. 4-62).",
      ar: "كما يكتبها الكود، بأقل أسياخ طولية (معادلة 4-63-ب) وأقل كانات (معادلة 4-62).",
    },
    "Eq. 4-28, 4-57, 4-58, 4-60 to 4-63 (pp. 4-18, 4-43 to 4-47)",
  ),
  ribShear: rule("shear.ribs", "Concrete shear strength of ribs (ribbed slabs, no stirrups)", "مقاومة الخرسانة للقص في الأعصاب (دون كانات)", "qcu,rib = 1.1 × 0.16 √(fcu/γc)"),
  punching: rule(
    "punching.qcup",
    "Punching shear strength",
    "مقاومة القص الثاقب",
    "qcup = λs · min(0.316(0.5 + a/b), 0.8(αd/b0 + 0.2), 0.316) · √(fcu/γc) ≤ 1.70, λs = (1000/d)^0.25 ≤ 1 (ECP 203-2025 Eq. 4-46)",
    {
      en: "As the code writes it, α = 4 inside, 3 at an edge, 2 at a corner. Where a drop panel is not enough in a slab 250 mm thick or more, stirrups carry it (Eq. 4-47: a rule of its own).",
      ar: "كما يكتبها الكود، وα = 4 للعمود الداخلي و3 للطرفي و2 للركن. وإذا لم تكفِ بلاطة السقوط في بلاطة بسمك 250 مم فأكثر، تقاومه كانات (معادلة 4-47، ولها قاعدة مستقلة).",
    },
    "Eq. 4-46-a, 4-46-b, 4-46-c (p. 4-28)",
  ),
  punchingSteel: rule(
    "punching.stirrups",
    "Stirrups carrying punching shear",
    "كانات مقاومة القص الثاقب",
    "qup = 0.12 λs √(fcu/γc) + Ast fy / (s b0 γs) ≤ 0.45 √(fcu/γc), fy ≤ 350 ; slab ≥ 250 mm ; s ≤ d/2, legs ≤ 2d apart, 2 rows at least ; outside the last row at d/2: the concrete alone (Eq. 4-46) ; reach from the column's axis: L/6 of the longer bay at least, a quarter of the shorter at most",
    {
      en: "Used only where the slab with its drop panel fails. The first row stands s/2 from the column's face, legs no closer than 100 mm and rows no closer than 100 mm: the platform's own rules, not the code's. Where the shorter bay is too short for the reach the concrete needs, no stirrups are given and the column stays failing.",
      ar: "لا تُستخدم إلا حيث لا تكفي البلاطة مع بلاطة السقوط. والصف الأول على بعد نصف المسافة بين الصفوف من وجه العمود، ولا تقل المسافة بين الأفرع أو بين الصفوف عن 100 مم: وهذه قواعد المنصة لا الكود. وإذا كانت الباكية الأصغر أقصر من الامتداد اللازم فلا توضع كانات ويبقى العمود غير محقق.",
    },
    "Eq. 4-47-a, 4-47-b, 4-47-c; Figures 4-12, 4-14-a, 4-14-b (pp. 4-26 to 4-31)",
  ),
  lap: rule(
    "bars.lap",
    "Lap and anchorage length of bars in tension",
    "طول الوصلة والتماسك لأسياخ الشد",
    "Ld = α β η (fy/γs) / (4 fbu) · Φ, fbu = 0.30 √(fcu/γc) ; β = 0.75 deformed bars in tension, η = 1.3 top bars over more than 300 mm of concrete ; lap = Ld (staggered, steel ≥ twice what is needed, no more than half the bars lapped at a section), else 1.3 Ld ; the platform: L = max((fy/γs) / (4 fbu), 1.3 Ld) · Φ, rounded up to 5 Φ",
    {
      en: "The platform's length is the code's with α = β = η = 1: a third longer than the development length of a deformed bar (β = 0.75), so it covers the 1.3 of a lap that does not meet the three conditions (1.3 × 0.75 = 0.975) and the 1.3 of a top bar's development — but not both at once: a top bar over more than 300 mm of concrete, lapped where it is in tension without those conditions, needs 1.27 of it, and the general notes say so. Never less than 40 Φ or 300 mm (the platform's is never under 40 Φ for the grades it offers). Table 4-9 may be used instead of the equation: 55 Φ for fcu 25 and steel 350 to 420.",
      ar: "طول المنصة هو طول الكود بمعاملات α = β = η = 1: أطول بالثلث من طول تماسك السيخ ذي النتوءات (β = 0.75)، فيغطي معامل 1.3 للوصلة التي لا تحقق الشروط الثلاثة (1.3 × 0.75 = 0.975) ومعامل 1.3 لتماسك السيخ العلوي، ولا يغطيهما معاً: السيخ العلوي الذي تحته أكثر من 300 مم خرسانة إذا وُصل في منطقة شد دون تلك الشروط يلزمه 1.27 منه، وهذا مكتوب في الملاحظات العامة. ولا يقل عن 40 قطراً أو 300 مم. ويجوز استخدام جدول 4-9 بدل المعادلة: 55 قطراً لخرسانة 25 وحديد 350 إلى 420.",
    },
    "Eq. 4-66, 4-67; Tables 4-7, 4-8, 4-9; §4-2-5-4-1 (pp. 4-50 to 4-58)",
  ),
  slabPanel: rule(
    "slabs.panel",
    "Slab panel: what it is and the bars it was given",
    "باكية البلاطة: بياناتها وتسليحها",
    "bars by bending in the rectangular stress block, per metre: a solid panel both ways by the share of the load each way takes; a rib as a T-section with its top bars over the beams; a flat slab's column and middle strips from the equivalent frames",
    {
      en: "A record of what each panel is and was given, so that no panel is on a sheet and in no calculation. The moments are checked by the validation's own statics (slabs, ribs); a panel the design could not carry fails here.",
      ar: "سجلّ بما هي كل باكية وما أُعطيته من تسليح، حتى لا توجد باكية على لوحة وليست في أي حساب. والعزوم يراجعها الفحص المستقل باستاتيكا خاصة به (البلاطات والأعصاب)؛ والباكية التي لم يستطع التصميم حملها تُسجَّل هنا غير مستوفاة.",
    },
  ),
  plateAnalysis: rule(
    "analysis.plate",
    "Slab that is not a rectangle: plate analysis by finite elements, Wood–Armer design moments",
    "البلاطة غير المستطيلة: تحليل ألواح بالعناصر المحدودة وعزوم تصميم Wood–Armer",
    "D ∇⁴w = q on the slab's real outline (Morley triangles, elastic, uncracked, ν = 0.2); Mx* = Mx + |Mxy|, My* = My + |Mxy|",
    {
      en: "A method of the platform, not a clause of the code. Sagging: the mean of all sides simply supported and continuous sides fixed; hogging: the fixed case; the value exceeded over 2 % of the area. Checked against Timoshenko's closed-form plates (within 6–10 %). The beams are taken as not deflecting; bars along X and Y.",
      ar: "طريقة المنصة وليست بنداً في الكود. العزم الموجب: متوسط حالتي الارتكاز البسيط وتثبيت الجوانب المستمرة؛ والسالب: حالة التثبيت؛ بالقيمة التي تتجاوزها 2% من المساحة. رُوجعت على حلول تيموشينكو (في حدود 6–10%). الكمرات مفترضة غير هابطة والتسليح في اتجاهي X وY.",
    },
  ),
  equilibrium: rule(
    "analysis.equilibrium",
    "Equilibrium of every load pattern and every storey of the 3-D analysis",
    "اتزان كل حالة تحميل وكل دور في التحليل ثلاثي الأبعاد",
    "Σ reactions = Σ applied for each pattern; Σ column axial at a storey = Σ loads at and above its slab",
    { en: "Statics, not a clause of the code. Tolerances 0.5 % (pattern) and 1 % (storey).", ar: "استاتيكا وليست بنداً في الكود. التفاوت 0.5% للحالة و1% للدور." },
  ),
  transferBeam: rule(
    "beams.transfer",
    "Transfer beam under a planted column (preliminary size)",
    "كمرة التحويل تحت العمود المزروع (مقاس مبدئي)",
    "simply supported: M = w L²/8 + P a b / L, V = w L/2 + P·max(a, b)/L ; cantilever: M = P a + w a²/2, V = P + w a",
    {
      en: "A starting size by statics, not the beam's design: deflection, shear at the supports (a deep beam works as a strut and tie), the supporting columns and the seismic behaviour of the discontinuous column are the engineer's.",
      ar: "مقاس مبدئي بالاستاتيكا وليس تصميم الكمرة: الترخيم، والقص عند الركائز (الكمرة العميقة تعمل كضاغط وشداد)، والأعمدة الحاملة، وسلوك العمود غير المستمر في الزلازل على المهندس.",
    },
  ),
  columnAxial: rule("columns.axial", "Axially loaded short column capacity", "حمل العمود القصير المحوري", "Pu = 0.35 fcu (Ac − As) + 0.67 fy As (ECP 203-2025 Eq. 4-12-a)", undefined, "Eq. 4-12-a (p. 4-11)"),
  columnPM: rule(
    "columns.pm",
    "Column under axial load and bending (strain compatibility)",
    "العمود تحت ضغط وعزم (توافق الانفعالات)",
    "εcu = 0.003, Es = 200 GPa, bars equal on both faces at 50 mm",
  ),
  columnMinSteel: rule("columns.minSteel", "Minimum column steel used by the platform", "أقل تسليح للأعمدة في المنصة", "As ≥ 0.8 % Ac", { en: "The code asks 0.8 % of the area the load needs (0.6 % of the real one at least) of a short column, and 0.25 + 0.052 λb % of a slender one (Eq. 6-49).", ar: "يطلب الكود 0.8% من المساحة اللازمة للحمل (و0.6% من الفعلية على الأقل) للعمود القصير، و0.25 + 0.052 λb % للعمود النحيف (معادلة 6-49)." }, "§6-4-7 (p. 6-55)"),
  footingMinSteel: rule("footings.minSteel", "Minimum bottom steel of footings and rafts (as for slabs)", "أقل تسليح سفلي للقواعد واللبشة (كما في البلاطات)", "As ≥ 0.6 / fy · b · d each way, and ≥ 0.075 % b·h"),
  columnGravityMoment: rule(
    "columns.gravityMoment",
    "Gravity moment on edge and corner columns (biaxial at corners)",
    "عزم الأحمال الرأسية على أعمدة الطرف والركن (عزم في اتجاهين للركن)",
    "exterior M = w·L²/16 (beams), 0.30·w·L²/8 (flat slab) ; interior M = 0.07((fD + ½fL)·w1·L1² − fD·w2·L2²) ; ½ to the storey (all at the top) ; Mx/Mux + My/Muy ≤ 1",
    {
      en: "Approximate frame coefficients (not from the printed ECP 203); the linear biaxial interaction is on the safe side. To be replaced by the code's frame method after checking the printed code.",
      ar: "معاملات تقريبية للإطار (ليست من نص الكود المطبوع)، وطريقة الجمع الخطي للعزمين في الجانب الآمن. تُستبدل بطريقة الكود بعد المراجعة على النسخة المطبوعة.",
    },
  ),
  frameAnalysis: rule(
    "analysis.subFrame",
    "Gravity analysis: each floor's beam lines as plane frames with the columns above and below (stiffness method)",
    "تحليل الأحمال الرأسية: كل خط كمرات إطار مستوٍ مع الأعمدة التي فوقه وتحته (طريقة الجساءة)",
    "far column ends fixed, no sway ; E = 4400 √fcu, gross sections ; live load on all / alternate / adjacent spans, 1.0 D on unloaded spans ; top storey: columns below only",
    {
      en: "Sub-frame method; the columns' moments come from the same analysis. Beam T-flanges and cracking are not modelled (gross rectangular sections).",
      ar: "طريقة الإطار الجزئي؛ عزوم الأعمدة من التحليل نفسه. شفة الكمرة (T) والتشقق غير ممثَّلين (قطاعات مستطيلة كاملة).",
    },
  ),
  analysis3d: rule(
    "analysis.space",
    "Check of the whole building in 3-D (space frame, as ETABS / SAP2000 frame objects)",
    "مراجعة المبنى كاملاً بنموذج ثلاثي الأبعاد (إطار فراغي كما في ETABS / SAP2000)",
    "6 DOF per node, every storey's columns and beams, fixed feet, rigid diaphragm per floor ; DEAD + SDL + LIVE (slab loads as 45° trapezoids / one way along the ribs) ; ultimate combinations of the code ; design forces ≥ 95 % of the 3-D forces, else the steel (or section) is raised",
    {
      en: "Linear elastic, gross sections; solver checked against closed-form solutions to 1e-9. The same model is exported to ETABS (.e2k) and SAP2000 (.s2k).",
      ar: "تحليل خطي مرن بقطاعات كاملة؛ رُوجع المحلّل على حلول تحليلية مغلقة بدقة 1e-9. النموذج نفسه يُصدَّر إلى ETABS (.e2k) وSAP2000 (.s2k).",
    },
  ),
  deflection: rule(
    "serviceability.deflection",
    "Beam deflection under service loads",
    "ترخيم الكمرات تحت أحمال التشغيل",
    "Ie = Icr + (Ig − Icr)(Mcr/Ma)³, Mcr = 0.6√fcu·Ig/yt ; δ = 5wL⁴/384EIe − (M1+M2)L²/16EIe ; total = δ(D+L) + 2·δ(D+0.25L) ≤ L/250 ; live δ ≤ L/360",
    {
      en: "The code's α for creep is ξ/(1 + 50μ′) with ξ = 2.0 after five years: the platform takes 2.0 and leaves out the help of the top bars, on the safe side, on D + 0.25 L (the live load's lasting part is the platform's figure).",
      ar: "معامل الزحف α في الكود = ξ/(1 + 50μ′) وξ = 2.0 بعد خمس سنوات: تأخذ المنصة 2.0 وتهمل أثر الحديد العلوي، في الجانب الآمن، على الميت + ربع الحي (ونسبة الحي الدائم من المنصة).",
    },
    "Eq. 4-70 to 4-74, 4-76 (pp. 4-60 to 4-63)",
  ),
  spanDepth: rule(
    "serviceability.spanDepth",
    "Clear span / total depth with no deflection calculation",
    "نسبة البحر الخالص إلى العمق الكلي دون حساب الترخيم",
    "Ln/t ≤ simple / one end continuous / both / cantilever: dropped beams 12 / 14 / 16 / 5 ; ribbed slabs and hidden beams 20 / 23 / 24 / 8 ; solid one-way slabs 25 / 28 / 31 / 10 — steel 420; other steels up to 500: ÷ (0.40 + fy/700) ; spans to 6 m, cantilevers under 2 m",
    {
      en: "The platform had 16 / 18.5 / 21 here: the American code's values, a third more lenient than these (P-286). Nothing was designed from them: a beam's depth starts at span/10 to span/14 and every beam's deflection is calculated (≤ L/250, Eq. 4-74); they only counted the beams the report names as past the ratio. Not applied: the factor δ of a T-section (Fig. 4-32, 0.8 to 1.0).",
      ar: "كانت المنصة تضع هنا 16 / 18.5 / 21، وهي قيم الكود الأمريكي وأكثر تساهلاً من هذه بالثلث (P-286). ولم يُصمَّم منها شيء: عمق الكمرة يبدأ من البحر/10 إلى البحر/14 وترخيم كل كمرة محسوب (≤ البحر/250، معادلة 4-74)؛ كانت تعدّ فقط الكمرات التي يذكر التقرير أنها تجاوزت النسبة. وغير مطبق: معامل δ للقطاعات على شكل T (شكل 4-32، من 0.8 إلى 1.0).",
    },
    "Table 4-10, Eq. 4-81 (p. 4-65)",
  ),
  stair: rule(
    "stairs.waistSlab",
    "Stair waist slab (flight + landing, simply supported)",
    "بلاطة السلم المائلة (الشاحط + البسطة، بسيطة الارتكاز)",
    "t ≥ span/25 ≥ 140 mm ; w = t·25/cosθ + riser/2·25 + finishes, live ≥ 3 kN/m² ; M = wL²/8 ; distribution ≥ 20 % ; top ≥ 50 %",
    {
      en: "Span/depth, the stair live load and the riser range (140–190 mm) to be checked on the printed codes (ECP 203 / ECP 201).",
      ar: "نسبة البحر إلى السُمك، والحمل الحي للسلالم، ومدى القائمة (14–19 سم) تُراجَع على الكود المطبوع (ECP 203 / ECP 201).",
    },
  ),
  cantilever: rule(
    "slabs.cantilever",
    "Cantilever slab (balcony) and its load on the edge beam",
    "البلاطة الكابولية (البلكونة) وحملها على الكمرة الطرفية",
    "t ≥ L/10 ≥ max(120 mm, floor slab) ; w = t·25 + finishes, live ≥ 3 kN/m² ; parapet 0.12 m × 1.0 m brick at the tip ; M = wL²/2 + P·L ; top bars back ≥ 1.5 L (≥ 1 m) ; beam load = wL + P",
    {
      en: "Span/depth for cantilever slabs, the balcony live load and the parapet weight to be checked on the printed codes. The torsion this puts on the edge beam is taken by the floor slab behind (continuous top bars).",
      ar: "نسبة البحر إلى السُمك للكوابيل، والحمل الحي للبلكونات، ووزن الجدار الحاجز تُراجَع على الكود المطبوع. العزم عند الكمرة الطرفية تقاومه بلاطة الدور الخلفية (التسليح العلوي مستمر).",
    },
  ),
  roof: rule(
    "loads.roof",
    "Roof slab loads and floor-by-floor column loads",
    "أحمال سقف السطح وأحمال الأعمدة دور بدور",
    "roof: finishes 3.0 kN/m² (insulation + screed + tiles), live 2.0 (accessible) / 1.0 kN/m², no partitions, 1.0 m × 120 mm brick parapet on the outline ; columns: (n − 1) typical floors + the roof ; lowest storey at its own height",
    {
      en: "Roof finishes and live loads to be checked on ECP 201; water tanks and stair / lift rooms on the roof are not included yet (add them as loads).",
      ar: "تشطيبات السطح وحمله الحي تُراجَع على ECP 201؛ الخزانات وغرف السلم والمصعد فوق السطح تُضاف كأحمال.",
    },
  ),
  retainingWall: rule(
    "walls.basement",
    "Basement retaining wall (earth and water pressure), fixed on the raft, held by the ground floor slab",
    "الجدار الساند للقبو (ضغط التربة والمياه)، مثبت في اللبشة ومسنود بسقف البدروم",
    "p = 1.6 [K0 (γ z + q) + γw zw] , K0 = 0.5, γ = 18 (8 under water), q = 10 kN/m² ; fixed–pinned: M_base = pH²/15 (triangle) + qH²/8 (uniform), M_span = 0.0298 pH² + 9qH²/128 ; shear ≤ 0.16 √(fcu/γc) ; t ≥ 250 mm",
    {
      en: "K0, soil unit weight, surcharge and the earth-pressure factor to be taken from the soil report and checked on the printed codes; water assumed up to ground level when 'high water table' is chosen.",
      ar: "K0 ووزن التربة والحمل الإضافي ومعامل ضغط التربة تؤخذ من تقرير التربة وتُراجَع على الكود المطبوع؛ وعند اختيار «مياه جوفية مرتفعة» يُفترض منسوب المياه عند سطح الأرض.",
    },
  ),
  tieBeam: rule(
    "foundations.tieBeam",
    "Tie beams between footings: ground-floor wall + own weight, and a tie force",
    "الميدات بين القواعد: جدار الدور الأرضي ووزنه، وقوة الربط",
    "wu = 1.4 (γ t H_ground + 25 b h) ; M = wu L² / 10 ; T = 0.1 × larger column Pu, half each face ; b ≥ 250, h ≥ 500 and L/12 ; stirrups Φ8@200",
    {
      en: "The 10 % tie force follows common practice for footings tied against seismic movement; to be confirmed on the printed ECP 201/203. Tie beams on soil are not taken as carrying the slab.",
      ar: "قوة الربط 10% وفق الممارسة المعتادة لربط القواعد ضد حركة الزلازل؛ ويجب مراجعتها على الكود المطبوع. الميدات غير محسوبة لحمل أرضية الدور.",
    },
  ),
  roofRoom: rule(
    "roof.room",
    "Stair / lift room and water tanks on the roof, carried by the core columns",
    "غرفة السلم والمصعد وخزانات المياه على السطح، محمولة على أعمدة بيت السلم",
    "room = 1.4 [walls 2(lx+ly) × 3 m × (γ 0.12 + 0.6) + slab A (0.12 × 25 + 3)] + 1.6 × 1.0 A ; tanks = 1.6 × 10 V + 1.4 × 1.5 V ; shared equally by the columns within 1.5 m of the core (at least the nearest 4)",
    {
      en: "Tanks assumed on the room's slab over the stair core; the share between the core columns is equal, not by tributary area. Lift machine loads (if a machine room) to be added from the supplier.",
      ar: "يُفترض أن الخزانات على سقف غرفة السلم فوق بيت السلم؛ ويُوزَّع الحمل بالتساوي على أعمدة بيت السلم لا بحسب مساحة التحميل. حمل ماكينة المصعد (إن وُجدت غرفة ماكينة) يُضاف من بيانات المورّد.",
    },
  ),
  uplift: rule(
    "basement.uplift",
    "Water uplift under the basement: the building must not float, and the floor slab carries the water pressure upward",
    "ضغط المياه إلى الأعلى تحت البدروم: المبنى لا يطفو، وأرضية البدروم تقاوم ضغط المياه إلى الأعلى",
    "U = γw (H + t) A ; W (permanent, unfactored) ≥ 1.1 U ; floor: w = 1.6 γw (H + t) − 0.9 × 25 t , M = w L² / 10 each way (top in the span, bottom at the columns) ; shear ≤ 0.16 √(fcu/γc)",
    {
      en: "Water assumed up to ground level. Safety factor 1.1 against floating with permanent loads only (no live load, no partitions). The floor is taken as an upside-down flat slab between columns; the factors must be checked on the printed code.",
      ar: "يُفترض منسوب المياه عند سطح الأرض. معامل أمان 1.1 ضد الطفو بالأحمال الدائمة فقط (دون الحمل الحي والطوب). تُحسب الأرضية كفلات سلاب مقلوبة بين الأعمدة؛ ويجب مراجعة المعاملات على الكود المطبوع.",
    },
  ),
  columnMinEccentricity: rule("columns.minEccentricity", "Minimum eccentricity (covered by the axial formula)", "أقل لامركزية (مشمولة في معادلة الحمل المحوري)", "e_min = 0.05 t ≥ 20 mm", undefined, "Eq. 4-11 (p. 4-11); §6-4-3 (p. 6-42)"),
  columnSlenderness: rule(
    "columns.slenderness",
    "Slenderness of columns and additional moment",
    "نحافة الأعمدة والعزم الإضافي",
    "braced: λ = 0.85 H / t ; λ > 15 → Madd = Pu · λ² · t / 2000 ; unbraced: λ = (1.2 … 1.5) Ho / t, limit 10, Madd = Pu · δav",
    {
      en: "A direction is braced only where concrete walls hold it (§6-4-2, Eq. 6-31). Otherwise the limit is 10, He is 1.2 Ho or more (Tables 6-7, 6-10-b), and every column of the storey takes the mean added displacement at its ends (Eq. 6-40, 6-41). The added moment is not carried into the beams, and whether the walls stand symmetric in the plan is the engineer's to judge.",
      ar: "لا يُعدّ الاتجاه مقيداً إلا بحوائط خرسانية تكفيه (بند 6-4-2 ومعادلة 6-31). ودونها يكون الحد 10 وHe لا يقل عن 1.2 Ho (جدولا 6-7 و6-10-ب)، ويأخذ كل عمود في الدور متوسط الإزاحة الإضافية عند طرفيه (معادلتا 6-40 و6-41). ولا يُنقل العزم الإضافي إلى الكمرات، ويبقى تماثل الحوائط في المسقط لتقدير المهندس.",
    },
  ),
} as const;

// ---- values (the only place they are written) ----
export const GAMMA_C = 1.5;
export const GAMMA_S = 1.15;
export const CONCRETE_UNIT = 25; // kN/m³

/** Intensity of the rectangular stress block, N/mm². */
export const stressBlock = (fcu: number) => (0.67 * fcu) / GAMMA_C;
/** Maximum neutral-axis depth / d for under-reinforced sections. */
export const cMaxRatio = (fy: number) => (2 / 3) * (600 / (600 + fy / GAMMA_S));
/** Design yield stress, N/mm². */
export const fyd = (fy: number) => fy / GAMMA_S;
/** Load factors of U = 1.4 D + 1.6 L. */
export const DEAD_FACTOR = 1.4;
export const LIVE_FACTOR = 1.6;
/** Ultimate gravity load, same units as D and L. */
export const gravityUltimate = (dead: number, live: number) => DEAD_FACTOR * dead + LIVE_FACTOR * live;
/** Factor on the wind force in 0.8(1.4D + 1.6L + 1.6W). */
export const WIND_FACTOR = 0.8 * 1.6;
/** Seismic combinations as fractions of the gravity Pu (approximation, see rule note). */
export const SEISMIC_AXIAL = { high: 0.75, low: 0.55 } as const;
/** Concrete shear strength of beams, N/mm². */
export const shearQcu = (fcu: number) => 0.16 * Math.sqrt(fcu / GAMMA_C);
/** Concrete's share of the shear when there is shear steel (stirrups / wall web steel), N/mm². */
export const shearQcuCracked = (fcu: number) => 0.12 * Math.sqrt(fcu / GAMMA_C);
/** Concrete shear strength of hourdi ribs (no stirrups), N/mm² (10 % above slabs). */
export const ribShearQcu = (fcu: number) => 1.1 * shearQcu(fcu);
/** Maximum ultimate shear stress, N/mm². */
export const shearQmax = (fcu: number) => Math.min(0.7 * Math.sqrt(fcu / GAMMA_C), 4);
/** Basic punching strength factor √(fcu/γc). */
export const punchingRoot = (fcu: number) => Math.sqrt(fcu / GAMMA_C);
/** Size factor of punching, ECP 203-2025 Eq. 4-46: λs = (1000/d)^0.25 ≤ 1 (reduces only past d = 1 m). */
export const punchingSize = (d: number) => (d > 0 ? Math.min(1, Math.pow(1000 / d, 0.25)) : 1);
/** Upper bound of the concrete punching strength, ECP 203-2025 Eq. 4-46-c, N/mm². */
export const PUNCHING_MAX = 1.7;
/** Punching strength, N/mm² (a, b column sides; alpha 4/3/2; d depth; b0 critical perimeter), ECP 203-2025 Eq. 4-46. */
export const punchingQcup = (fcu: number, a: number, b: number, alpha: number, d: number, b0: number) => {
  const k = punchingSize(d) * punchingRoot(fcu);
  return Math.min(0.316 * (0.5 + a / b) * k, 0.8 * ((alpha * d) / b0 + 0.2) * k, 0.316 * k, PUNCHING_MAX);
};
/**
 * Stirrups that carry punching, ECP 203-2025 §4-2-2-3 (pp. 4-26 to 4-31): the slab 250 mm or more; the cracked concrete's
 * share and the most of both (Eq. 4-47-a, 4-47-c), N/mm²; their yield not over 350; rows no more than d/2 apart and two at
 * least, legs no more than 2d (Figure 4-14); they reach a sixth of the longer bay from the column's axis, and not past
 * a quarter of the shorter.
 */
export const punchingSteel = {
  minThickness: 250,
  maxYield: 350,
  rowGap: 1 / 2,
  legGap: 2,
  minRows: 2,
  reachLeast: 1 / 6,
  reachMost: 1 / 4,
  qCracked: (fcu: number, d: number) => 0.12 * punchingSize(d) * punchingRoot(fcu),
  qMax: (fcu: number) => 0.45 * punchingRoot(fcu),
};
/** Punching strength for footings and rafts (column shape term only), N/mm²; d gives the size factor. */
export const punchingQcupFooting = (fcu: number, a: number, b: number, d?: number) => {
  const k = punchingSize(d ?? 0) * punchingRoot(fcu);
  return Math.min(0.316 * k, 0.316 * (0.5 + a / b) * k, PUNCHING_MAX);
};
/** Axial capacity of a short column, kN (Ac, As in mm²), ECP 203-2025 Eq. 4-12-a: 0.35 fcu (Ac − As) + 0.67 fy As. */
export const columnAxial = (fcu: number, fy: number, ac: number, as: number) => (0.35 * fcu * (ac - as) + 0.67 * fy * as) / 1000;
/** Steel needed for an axial load Pu (kN) on Ac (mm²), mm² (may be ≤ 0), from Eq. 4-12-a. */
export const columnAxialSteel = (pu: number, fcu: number, fy: number, ac: number) => (pu * 1000 - 0.35 * fcu * ac) / (0.67 * fy - 0.35 * fcu);
/** Concrete area for Pu (kN) with 1 % steel, mm². */
export const columnAreaFor = (pu: number, fcu: number, fy: number) => (pu * 1000) / (0.35 * fcu * 0.99 + 0.67 * fy * 0.01);
/**
 * The least steel of any section in bending as a share of the concrete area,
 * ECP 203-2025 §4-2-1-2-ح and §6-2-1-2-3: 0.25 % with mild steel (fy ≤ 240),
 * else 0.15 % up to fcu 30 and 0.18 % from fcu 40, linear in between.
 */
export const leastSteelRatio = (fcu: number, fy: number) => (fy <= 240 ? 0.0025 : 0.0015 + 0.0003 * Math.min(1, Math.max(0, (fcu - 30) / 10)));
/** Least steel of a beam that no relaxation (1.3 × required) goes below, mm² (h = overall depth). */
export const beamFloorSteel = (fcu: number, fy: number, b: number, h: number) => leastSteelRatio(fcu, fy) * b * h;
/**
 * Least steel of a slab / footing / wall over width b, mm²: 0.6/fy of the
 * concrete area b·h (§6-2-1-2-3) and never under the least ratio. Without h the
 * overall depth is taken as d + 30 mm; without fcu, 30 N/mm².
 */
export const slabMinSteel = (fy: number, b: number, d: number, h?: number, fcu = 30) => {
  const ac = b * (h ?? d + 30);
  return Math.max(0.6 / fy, leastSteelRatio(fcu, fy)) * ac;
};
export const COLUMN_MIN_STEEL = 0.008;
/** Minimum eccentricity of a column side (mm): 0.05·side ≥ 20 mm. */
export const minEccentricity = (side: number) => Math.max(0.05 * side, 20);
/** Effective height factor of a braced column framed at both ends. */
export const EFFECTIVE_HEIGHT_BRACED = 0.85;
/**
 * The same with flexible beams (hidden beams, flat slab): ECP 203-2025 Eq. 6-33
 * He = Ho [0.85 + 0.05 αmin] ≤ Ho, and α (columns over beams) is large there, so He = Ho.
 */
export const EFFECTIVE_HEIGHT_FLEXIBLE = 1.0;
/** Slenderness limit of a short braced column (He / side). */
export const SHORT_COLUMN_LIMIT = 15;
/** a column's bar farther than this from a held one is held too, mm (6-4-7, p. 6-55) */
export const UNHELD = 150;
/** a building not held by walls (6-4-2, Table 6-7, 6-8, 6-10-b): α's limit, a short and the most slender column, He / Ho by the ends' cases 1 and 2 */
export const UNBRACED = { alphaMost: 0.6, short: 10, most: 23, effective: [[1.2, 1.3], [1.3, 1.5]] } as const;
/** least steel of a slender rectangular column, share of the section (Eq. 6-49) */
export const slenderLeast = (lambda: number) => (0.25 + 0.052 * lambda) / 100;
/** both material factors grow by this under axial load with bending at e / t (Eq. 3-16) */
export const eccentricFactor = (e: number) => Math.max(1, 7 / 6 - Math.max(0, e) / 3);
/** Additional moment of a long braced column, kN·m: Pu · λ² · side / 2000. */
export const slenderMoment = (pu: number, lambda: number, side: number, limit = SHORT_COLUMN_LIMIT) =>
  lambda > limit ? (pu * ((lambda * lambda * side) / 2000)) / 1000 : 0;
/** Approximate frame coefficients for the gravity moment a floor puts on a column. */
export const GRAVITY_MOMENT = { exterior: 1 / 16, exteriorFlat: 0.3 / 8, interior: 0.07 } as const;
/** Deflection under service loads: limit span/250, creep ×2 on the sustained load (D + 0.25 L), fctr = 0.6 √fcu. */
export const DEFLECTION = { /** cantilevers: Eq. 4-75, p. 4-63 */ cantilever: 450, limit: 250, liveLimit: 360, creep: 2.0, sustainedLive: 0.25, ruptureFactor: 0.6 } as const;
/**
 * ACI 318 Table 9.3.1.1, beams and one-way joists: span / depth for fy = 420, × (0.4 + fy/700) for other steel. Used for
 * the ACI family only (a ribbed slab's depth, the count of beams past the ratio). It stood for the Egyptian code too,
 * which has its own, stricter table (P-286): SPAN_DEPTH_TABLE.
 */
export const SPAN_DEPTH = { simple: 16, oneEnd: 18.5, bothEnds: 21 } as const;
/**
 * ECP 203-2025 Table 4-10 (p. 4-65): clear span / total depth with no deflection calculation, for steel 420 —
 * [simple, one end continuous, both ends continuous, cantilever]. Spans to 6 m, cantilevers under 2 m.
 */
export const SPAN_DEPTH_TABLE = { beam: [12, 14, 16, 5], ribbed: [20, 23, 24, 8], slab: [25, 28, 31, 10] } as const;
/** …for any steel up to 500 N/mm²: the table's value ÷ (0.40 + fy/700) (Eq. 4-81). `ends`: 0 simple, 1, 2 continuous ends, 3 a cantilever. */
export const spanDepthLimit = (kind: keyof typeof SPAN_DEPTH_TABLE, ends: 0 | 1 | 2 | 3, fy: number) => SPAN_DEPTH_TABLE[kind][ends] / (0.4 + fy / 700);
/**
 * Bond, ECP 203-2025 §4-2-5 (pp. 4-50 to 4-58): the factors of the development length Ld = α β η (fy/γs) / (4 fbu) Φ with
 * fbu = 0.30 √(fcu/γc), and of a lap: Ld where the laps are staggered, the steel is twice what is needed and no more than
 * half the bars are lapped at a section — 1.3 Ld otherwise.
 */
export const BOND = { fbu: 0.3, straight: 1, hooked: 0.75, deformedTension: 0.75, deformedCompression: 0.45, plainTension: 1, top: 1.3, lap: 1.3, leastDeformed: 40, leastPlain: 35 } as const;
/** development length of a straight deformed bar in tension by the code's own factors, in diameters (not rounded) */
export const developmentDiameters = (fcu: number, fy: number, top = false) =>
  Math.max(BOND.leastDeformed, ((BOND.deformedTension * (top ? BOND.top : 1) * fy) / GAMMA_S) / (4 * BOND.fbu * Math.sqrt(fcu / GAMMA_C)));
/**
 * The lap of a top bar with more than 300 mm of concrete under it, where it is lapped in tension without the three
 * conditions: 1.3 (lap) × 1.3 (top) × 0.75 (deformed) of the platform's length — rounded up to 5 Φ.
 */
export const topLapDiameters = (fcu: number, fy: number) => Math.ceil((BOND.lap * developmentDiameters(fcu, fy, true)) / 5) * 5;
/** Stairs: waist slab span/depth, minimum thickness (mm), comfortable riser range (mm), least live load (kN/m²). */
export const STAIR = { spanDepth: 25, minThickness: 140, riserMin: 140, riserMax: 190, liveMin: 3 } as const;
/** Cantilever slabs: span/depth, minimum thickness (mm), projection range found (mm), least live load (kN/m²), parapet (m), top bars back into the slab (× projection). */
export const CANTILEVER = {
  spanDepth: 10, minThickness: 120, minProjection: 700, maxProjection: 2500, liveMin: 3,
  parapetThickness: 0.12, parapetHeight: 1.0, anchorBackRatio: 1.5,
} as const;
/** Roof slab: finishes (insulation, screed, tiles) kN/m², live load accessible / not (kN/m²), brick parapet (m). */
export const ROOF = { finishes: 3.0, liveAccessible: 2.0, liveInaccessible: 1.0, parapetHeight: 1.0, parapetThickness: 120 } as const;
/**
 * The stair / lift room on the roof: wall height (m), brick wall thickness (m)
 * and plaster (kN/m² of wall), its slab (m), finishes and live load on it
 * (kN/m²); the weight of an empty tank per m³ of capacity (kN).
 */
/**
 * Tie beams between footings: least width and depth (mm), span/depth for the
 * first try, and the axial tie force as a share of the larger column load.
 */
export const TIE_BEAM = { minWidth: 250, minDepth: 500, spanDepth: 12, tieShare: 0.1 } as const;
export const ROOF_ROOM = { height: 3.0, wallThickness: 0.12, plaster: 0.6, slabThickness: 0.12, finishes: 3.0, live: 1.0, tankSelf: 1.5 } as const;
/**
 * Basement retaining walls: soil unit weight (kN/m³) and submerged, at-rest
 * pressure coefficient K0 = 1 − sin φ (φ ≈ 30°), surcharge at ground level
 * (kN/m²), water (kN/m³), load factor on earth and water pressure, least
 * wall thickness (mm), least ground-floor live load over a basement (kN/m²).
 */
export const BASEMENT = { soilUnit: 18, soilSubmerged: 8, K0: 0.5, surcharge: 10, waterUnit: 10, factor: 1.6, minWall: 250, groundLiveMin: 2 } as const;
/**
 * Uplift: safety factor against floating, the share of the floor's own weight
 * that may be counted against the factored water pressure, the least floor
 * thickness under water, and beyond what thickness weight alone is not the
 * answer (tension piles or anchors instead), mm.
 */
export const UPLIFT = { fs: 1.1, selfFactor: 0.9, minFloor: 300, maxFloor: 1500, concreteUnit: 25 } as const;
/** Modulus of elasticity of concrete, N/mm². */
export const concreteE = (fcu: number) => 4400 * Math.sqrt(fcu);
/** Dead load on spans without live load in the pattern cases, as a share of the factored dead load (1.0 D / 1.4 D). */
export const PATTERN_UNLOADED_DEAD = 1.0 / DEAD_FACTOR;
