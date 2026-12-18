// The structural code library: which codes and editions the platform knows,
// grouped into design profiles that must not be mixed, and every rule with
// its verification status.
import { ECP201_RULES } from "./ecp201";
import { ECP203_RULES } from "./ecp203";
import { ASSUMPTIONS } from "./assumptions";
import type { CodeId, RuleInfo, RuleStatus } from "./types";

export * from "./types";

/**
 * A design profile: one consistent set of codes (loads + concrete). A project
 * uses one profile; mixing codes from different profiles is refused unless
 * the engineer records an explicit, reasoned override.
 */
export interface CodeProfile {
  id: "EG" | "US" | "SA" | "UK";
  name: { en: string; ar: string };
  codes: { role: "loads" | "seismic" | "wind" | "concrete"; code: CodeId; edition: string }[];
  /** concrete strength as the code defines it */
  concreteStrength: "cube" | "cylinder";
  /** available in the engine today */
  available: boolean;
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
  },
  {
    id: "US",
    name: { en: "American codes", ar: "الأكواد الأمريكية" },
    codes: [
      { role: "loads", code: "ASCE 7", edition: "to choose" },
      { role: "seismic", code: "ASCE 7", edition: "to choose" },
      { role: "wind", code: "ASCE 7", edition: "to choose" },
      { role: "concrete", code: "ACI 318", edition: "to choose" },
    ],
    concreteStrength: "cylinder",
    available: false,
  },
  {
    id: "UK",
    name: { en: "British (Eurocodes with UK National Annex)", ar: "البريطاني (يوروكود مع الملحق البريطاني)" },
    codes: [
      { role: "loads", code: "EN 1991", edition: "to choose" },
      { role: "wind", code: "EN 1991", edition: "to choose" },
      { role: "seismic", code: "EN 1998-1", edition: "to choose" },
      { role: "concrete", code: "EN 1992-1-1", edition: "to choose" },
    ],
    concreteStrength: "cylinder",
    available: false,
  },
];

export type ProfileId = CodeProfile["id"];

/** Every code rule known to the engine. */
export const ALL_RULES: RuleInfo[] = [...Object.values(ECP203_RULES), ...Object.values(ECP201_RULES)];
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
