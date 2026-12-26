// The gates between the stages: what the checks of a stage make of it, and what a blocked stage does to those after it.
import { GATES, type CheckVerdict, type GateId, type GateReport, type GateStatus, type QualityCheck } from "./types";

const RANK: Record<CheckVerdict, number> = { pass: 0, "not-run": 1, warn: 2, review: 3, fail: 4 };

/** a stage's own verdict. A check that was not made never counts as one that passed. */
export function gateStatus(checks: QualityCheck[]): GateStatus {
  const made = checks.filter((c) => c.verdict !== "not-run");
  if (!made.length) return "not-validated";
  const worst = made.reduce<CheckVerdict>((w, c) => (RANK[c.verdict] > RANK[w] ? c.verdict : w), "pass");
  if (worst === "fail") return "blocked";
  if (worst === "review") return "review";
  return worst === "warn" || made.length < checks.length ? "warn" : "pass";
}

/** All the gates. What was made from a blocked stage is not validated, however well it does by itself. */
export function runGates(checks: QualityCheck[]): GateReport[] {
  let held: GateId | undefined;
  return GATES.map((id) => {
    const own = checks.filter((c) => c.gate === id), status = gateStatus(own);
    const g: GateReport = { id, status: held && status !== "blocked" ? "not-validated" : status, checks: own, ...(held ? { heldBy: held } : {}) };
    if (status === "blocked") held ??= id;
    return g;
  });
}

const ORDER: GateStatus[] = ["pass", "warn", "review", "not-validated", "blocked"];
export const overallStatus = (gates: GateReport[]): GateStatus => gates.reduce<GateStatus>((w, g) => (ORDER.indexOf(g.status) > ORDER.indexOf(w) ? g.status : w), "pass");
