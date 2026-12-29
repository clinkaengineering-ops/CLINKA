// What the platform calculates in a Saudi, American or British project by something other than a clause of that
// project's code: its own methods (statics, frame and plate analysis), and the Egyptian code's rules where the
// project's own are not written yet — the British projects; the Saudi and American ones have theirs (aci318.ts: OWN_ROWS). They used to be recorded under the Egyptian code's name with no word of why.
// Nothing here is a value: the values are where they were (ecp203.ts), and this file says whose they are.
import { ECP203_RULES } from "./ecp203";
import type { RuleInfo } from "./types";
import type { ProfileId } from "./index";

type T = { en: string; ar: string };

export const METHOD_LABEL: Record<NonNullable<RuleInfo["method"]>, T> = {
  platform: { en: "The platform's method — not a clause of a code", ar: "طريقة المنصة — وليست بنداً في كود" },
  egyptian: { en: "Egyptian code's method, used in place of the project's code — to be checked against the project's code", ar: "طريقة الكود المصري مستخدمة بدلاً من كود المشروع — تُراجَع على كود المشروع" },
};

const NOTE: Record<NonNullable<RuleInfo["method"]>, T> = {
  platform: { en: "Statics and analysis, the same in every code.", ar: "استاتيكا وتحليل، واحدة في كل الأكواد." },
  egyptian: {
    en: "The project's code has its own rule, not in the platform yet. Loads and material strengths are the project's code's; the method and its limits are the Egyptian code's.",
    ar: "لكود المشروع قاعدته الخاصة، ولم تُضَف إلى المنصة بعد. الأحمال ومقاومات المواد من كود المشروع، أما الطريقة وحدودها فمن الكود المصري.",
  },
};

/** the equation is given again where the Egyptian one names Egyptian factors that are not used here */
const of = (k: keyof typeof ECP203_RULES, method: NonNullable<RuleInfo["method"]>, equation?: string): RuleInfo => {
  const r: RuleInfo = ECP203_RULES[k];
  return {
    id: r.id.replace("ECP203.", "METHOD."),
    ref: { code: "CLINKA", edition: "—", clause: null },
    title: r.title,
    equation: equation ?? r.equation,
    status: "draft",
    method,
    note: NOTE[method],
  };
};

export const METHOD_RULES = {
  frameAnalysis: of("frameAnalysis", "platform", "far column ends fixed, no sway ; E of the project's code, gross sections ; live load on all / alternate / adjacent spans ; top storey: columns below only"),
  analysis3d: of("analysis3d", "platform"),
  equilibrium: of("equilibrium", "platform"),
  plateAnalysis: of("plateAnalysis", "platform"),
  slabPanel: of("slabPanel", "platform"),
  transferBeam: of("transferBeam", "platform"),
  columnGravityMoment: of("columnGravityMoment", "egyptian", "moments of the frame analysis (or approximate coefficients) + additional moment of a slender column, Egyptian formula ; Mx/Mux + My/Muy ≤ 1"),
  deflection: of("deflection", "egyptian", "Ie = Icr + (Ig − Icr)(Mcr/Ma)³ ; total = δ(D+L) + 2·δ(D+0.25L) ≤ L/250 ; live δ ≤ L/360"),
  stair: of("stair", "egyptian", "t ≥ span/25 ≥ 140 mm ; own weight on the slope + steps + finishes ; load factors of the project's code ; M = wL²/8 ; distribution ≥ 20 % ; top ≥ 50 %"),
  cantilever: of("cantilever", "egyptian", "t ≥ L/10 ≥ max(120 mm, floor slab) ; live ≥ 3 kN/m² ; parapet 0.12 m × 1.0 m brick at the tip ; load factors of the project's code ; M = wL²/2 + P·L ; top bars back ≥ 1.5 L (≥ 1 m)"),
  retainingWall: of("retainingWall", "egyptian", "p = 1.6 [K0 (γ z + q) + γw zw] , K0 = 0.5, γ = 18 (8 under water), q = 10 kN/m² ; fixed–pinned: M_base = pH²/15 + qH²/8 ; shear on the concrete strength of the project's code ; t ≥ 250 mm"),
  uplift: of("uplift", "egyptian", "U = γw (H + t) A ; W (permanent, unfactored) ≥ 1.1 U ; floor: w = 1.6 γw (H + t) − 0.9 × own weight , M = w L² / 10 each way"),
  roofRoom: of("roofRoom", "egyptian"),
} as const;
export type MethodKey = keyof typeof METHOD_RULES;

const CONCRETE: Record<Exclude<ProfileId, "EG">, string> = { SA: "SBC 304", US: "ACI 318", UK: "EN 1992-1-1" };

/** What must be said of a project that is not Egyptian: which parts of it are not by its own code — a line each for the sheets. */
export function mixedCodeLines(profile?: ProfileId): T[] {
  if (!profile || profile === "EG") return [];
  const code = CONCRETE[profile];
  if (profile !== "UK")
    return [
      {
        en: `Preliminary design to ${code}: the sections, the loads and the methods follow the project's codes.`,
        ar: `تصميم مبدئي وفق ${code}: القطاعات والأحمال وطرق الحساب بأكواد المشروع.`,
      },
      profile === "SA"
        ? {
            en: "The concrete figures are those of ACI 318-19 under the section numbers SBC 304 refers to: to be compared with SBC 304-CR before approval. Not covered: the special frames of seismic category D.",
            ar: "أرقام بنود الخرسانة مأخوذة من ACI 318-19 تحت أرقام البنود التي يحيل إليها SBC 304، وتجب مطابقتها مع SBC 304-CR قبل الاعتماد. غير مشمول: تفاصيل الإطارات الخاصة في فئة التصميم الزلزالي D.",
          }
        : {
            en: "To be checked against the codes in force at the site before approval. Not covered: the special frames of seismic category D.",
            ar: "تجب مراجعته على الأكواد السارية في الموقع قبل الاعتماد. غير مشمول: تفاصيل الإطارات الخاصة في فئة التصميم الزلزالي D.",
          },
    ];
  return [
    {
      en: `Preliminary design to ${code}: the concrete sections and the loads follow the project's codes.`,
      ar: `تصميم مبدئي وفق ${code}: القطاعات الخرسانية والأحمال بأكواد المشروع.`,
    },
    {
      en: "By the Egyptian code's method, to be checked against the project's code: column slenderness and ties, columns with earthquake, long-term deflection, stairs, balconies, basement walls, water uplift.",
      ar: "بطريقة الكود المصري، وتجب مراجعتها على كود المشروع: نحافة الأعمدة وكاناتها، والأعمدة مع الزلازل، والترخيم طويل المدى، والسلالم، والبلكونات، وحوائط البدروم، وطفو المياه.",
    },
  ];
}

/** the same in one text, for the report. null: an Egyptian project */
export function mixedCodeNote(profile?: ProfileId): T | null {
  const lines = mixedCodeLines(profile);
  return lines.length ? { en: lines.map((l) => l.en).join(" "), ar: lines.map((l) => l.ar).join(" ") } : null;
}
