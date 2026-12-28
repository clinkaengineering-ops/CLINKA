// The words of the quality system: stages (gates), checks, and what a verdict means.
import type { Pt } from "../types";

/** the stages a project passes, in order; each one's result is the next one's input */
export const GATES = ["input", "recognition", "geometry", "model", "analysis", "design", "reinforcement", "drawings", "review"] as const;
export type GateId = (typeof GATES)[number];

/**
 * pass           every check of the stage was made and holds
 * warn           it holds, with something worth knowing (or a check that could not be made)
 * review         an engineer has to look before it is relied on
 * blocked        a check failed: what comes from this stage is not to be presented as valid
 * not-validated  it was not checked, or it was made from a stage that is blocked. Never turned into a pass.
 */
export type GateStatus = "pass" | "warn" | "review" | "blocked" | "not-validated";
export type CheckVerdict = "pass" | "warn" | "review" | "fail" | "not-run";

export interface QualityCheck {
  /** not made because the building has nothing of the kind: it is no gap */
  notNeeded?: boolean;
  id: string;
  gate: GateId;
  verdict: CheckVerdict;
  title: { en: string; ar: string };
  /** the numbers behind the verdict, language-neutral; for a check not made, why */
  detail: string;
  elements: string[];
  at: Pt[];
  /** the slab's number, 0 the building */
  floor: number;
  /** who found it: the quality system's own arithmetic, or a check the platform already had */
  by: "independent" | "geometry" | "validation" | "issues" | "calc";
}

export interface GateReport {
  id: GateId;
  status: GateStatus;
  checks: QualityCheck[];
  /** the earlier stage that is blocked, which this one was made from */
  heldBy?: GateId;
}

export interface QualityReport {
  gates: GateReport[];
  checks: QualityCheck[];
  overall: GateStatus;
  /** ms it took */
  ms: number;
}
