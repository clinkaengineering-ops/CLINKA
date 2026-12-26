// The structural code library: which codes and editions the platform knows,
// grouped into design profiles that must not be mixed, and every rule with
// its verification status.
import { ECP201_RULES } from "./ecp201";
import { ECP203_RULES } from "./ecp203";
import { ASSUMPTIONS } from "./assumptions";
import { ACI318_RULES, ACI_OWN_RULES, SBC304_RULES, SBC_OWN_RULES } from "./aci318";
import { ASCE7_RULES, SBC301_RULES } from "./sbc301";
import { EN1992_RULES } from "./en1992";
import { EN1998_RULES } from "./en1998";
import { METHOD_RULES } from "./methods";
import type { CodeId, RuleInfo, RuleStatus } from "./types";

export * from "./types";

/**
 * A design profile: one consistent set of codes (loads + concrete). A project
 * uses one profile; mixing codes from different profiles is refused unless
 * the engineer records an explicit, reasoned override.
 */
export interface CodeProfile {
  id: "EG" | "SA" | "US" | "UK";
  name: { en: string; ar: string };
  codes: { role: "loads" | "seismic" | "wind" | "concrete"; code: CodeId; edition: string }[];
  /** concrete strength as the code defines it */
  concreteStrength: "cube" | "cylinder";
  /** available in the engine today */
  available: boolean;
  /**
   * where the profile is used — a guide for the engineer, not a legal ruling:
   * the municipality / authority of the project decides the code
   */
  countries: { en: string; ar: string };
  /** the code family it is built on, when it is a national adaptation */
  basedOn?: { en: string; ar: string };
}

export const PROFILES: CodeProfile[] = [
  {
    id: "EG",
    name: { en: "Egyptian codes", ar: "الأكواد المصرية" },
    codes: [
      { role: "loads", code: "ECP 201", edition: "2012 (unconfirmed)" },
      { role: "seismic", code: "ECP 201", edition: "2012 (unconfirmed)" },
      { role: "wind", code: "ECP 201", edition: "2012 (unconfirmed)" },
      { role: "concrete", code: "ECP 203", edition: "unconfirmed" },
    ],
    concreteStrength: "cube",
    available: true,
    countries: { en: "Egypt", ar: "مصر" },
  },
  {
    id: "SA",
    name: { en: "Saudi Building Code (SBC)", ar: "الكود السعودي (SBC)" },
    codes: [
      { role: "loads", code: "SBC 301", edition: "2018 (unconfirmed)" },
      { role: "seismic", code: "SBC 301", edition: "2018 (unconfirmed)" },
      { role: "wind", code: "SBC 301", edition: "2018 (unconfirmed)" },
      { role: "concrete", code: "SBC 304", edition: "2018 (unconfirmed)" },
    ],
    concreteStrength: "cylinder",
    available: true,
    countries: { en: "Saudi Arabia (mandatory there)", ar: "السعودية (إلزامي فيها)" },
    basedOn: { en: "the American ACI 318 / ASCE 7, adapted to Saudi conditions", ar: "الكود الأمريكي ACI 318 / ASCE 7 بعد تعديله لظروف السعودية" },
  },
  {
    id: "US",
    name: { en: "American codes", ar: "الأكواد الأمريكية" },
    codes: [
      { role: "loads", code: "ASCE 7", edition: "7-16 / 7-22: type SDS, SD1 (7-10 tables from SS, S1) (unconfirmed)" },
      { role: "seismic", code: "ASCE 7", edition: "7-16 / 7-22: type SDS, SD1 (7-10 tables from SS, S1) (unconfirmed)" },
      { role: "wind", code: "ASCE 7", edition: "ultimate wind speed maps (unconfirmed)" },
      { role: "concrete", code: "ACI 318", edition: "318-19 (unconfirmed)" },
    ],
    concreteStrength: "cylinder",
    available: true,
    countries: {
      en: "USA; widely accepted in the Gulf (UAE, Kuwait, Qatar, Bahrain, Oman) and in Jordan",
      ar: "أمريكا، ومقبول على نطاق واسع في الخليج (الإمارات، الكويت، قطر، البحرين، عُمان) وفي الأردن",
    },
  },
  {
    id: "UK",
    name: { en: "British (Eurocodes with UK National Annex)", ar: "البريطاني (يوروكود مع الملحق البريطاني)" },
    codes: [
      { role: "loads", code: "EN 1991", edition: "EN 1990 / EN 1991-1-1, UK NA (unconfirmed)" },
      { role: "wind", code: "EN 1991", edition: "EN 1991-1-4, recommended values (unconfirmed)" },
      { role: "seismic", code: "EN 1998-1", edition: "2004, recommended values; agR from the authority map (unconfirmed)" },
      { role: "concrete", code: "EN 1992-1-1", edition: "2004 + UK NA (unconfirmed)" },
    ],
    concreteStrength: "cylinder",
    available: true,
    countries: {
      en: "UK and Europe; used in Qatar (QCS), the UAE, Oman and Bahrain, mostly on government and consultant-led projects",
      ar: "بريطانيا وأوروبا، ومستخدم في قطر (QCS) والإمارات وعُمان والبحرين، ولا سيما في المشاريع الحكومية ومشاريع الاستشاريين",
    },
  },
];

export type ProfileId = CodeProfile["id"];

/** Every code rule known to the engine. */
export const ALL_RULES: RuleInfo[] = [
  ...Object.values(ECP203_RULES),
  ...Object.values(ECP201_RULES),
  ...Object.values(SBC304_RULES),
  ...Object.values(SBC301_RULES),
  ...Object.values(ACI318_RULES),
  ...Object.values(ASCE7_RULES),
  ...Object.values(SBC_OWN_RULES),
  ...Object.values(ACI_OWN_RULES),
  ...Object.values(EN1992_RULES),
  ...Object.values(EN1998_RULES),
  ...Object.values(METHOD_RULES),
];
export const ALL_ASSUMPTIONS = Object.values(ASSUMPTIONS);

export function ruleById(id: string): RuleInfo | undefined {
  return ALL_RULES.find((r) => r.id === id);
}

/** How many rules of a profile are at each status (shown to the engineer and in reports). */
export function verificationSummary(profile: ProfileId): Record<RuleStatus, number> {
  const codes = new Set(PROFILES.find((p) => p.id === profile)?.codes.map((c) => c.code));
  const out: Record<RuleStatus, number> = { draft: 0, "verified-text": 0, "verified-example": 0, "engineer-reviewed": 0 };
  for (const r of ALL_RULES) if (codes.has(r.ref.code)) out[r.status]++;
  return out;
}
