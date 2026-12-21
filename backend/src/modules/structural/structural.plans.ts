/**
 * Structural assistant plans — the one place for prices and project quotas.
 * Every plan gets the whole tool; plans differ only by the number of projects
 * a month (and support). Free is a lifetime allowance, not monthly.
 */
export type StructuralPlanId = "FREE" | "BASIC" | "PRO" | "OFFICE";
export type StructuralBilling = "MONTHLY" | "YEARLY";

export interface StructuralPlanDef {
  id: StructuralPlanId;
  /** Projects per month (FREE: lifetime). */
  projects: number;
  /** Monthly price in USD. */
  monthlyUsd: number;
}

export const STRUCTURAL_PLANS: Record<StructuralPlanId, StructuralPlanDef> = {
  FREE: { id: "FREE", projects: 3, monthlyUsd: 0 },
  BASIC: { id: "BASIC", projects: 10, monthlyUsd: 20 },
  PRO: { id: "PRO", projects: 30, monthlyUsd: 49 },
  OFFICE: { id: "OFFICE", projects: 100, monthlyUsd: 129 },
};

export const PAID_PLANS: StructuralPlanId[] = ["BASIC", "PRO", "OFFICE"];
export const YEARLY_DISCOUNT_PCT = 20;
export const MAX_PROMO_PCT = 90;

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Price of one billing period (a month, or a year), after the yearly discount and a promo code. */
export function planPrice(plan: StructuralPlanId, billing: StructuralBilling, promoPct = 0): number {
  const def = STRUCTURAL_PLANS[plan];
  const base = billing === "YEARLY" ? def.monthlyUsd * 12 * (1 - YEARLY_DISCOUNT_PCT / 100) : def.monthlyUsd;
  const pct = Math.max(0, Math.min(MAX_PROMO_PCT, Math.floor(promoPct)));
  return round2(base * (1 - pct / 100));
}

/** Adds calendar months, clamping to the month's last day (Jan 31 + 1 → Feb 28/29). */
export function addMonths(d: Date, months: number): Date {
  const r = new Date(d.getTime());
  const day = r.getUTCDate();
  r.setUTCDate(1);
  r.setUTCMonth(r.getUTCMonth() + months);
  const last = new Date(Date.UTC(r.getUTCFullYear(), r.getUTCMonth() + 1, 0)).getUTCDate();
  r.setUTCDate(Math.min(day, last));
  return r;
}

/**
 * The monthly cycle of a period that contains `now`: a yearly plan gives its
 * projects every month, so usage is counted per month from periodStart.
 */
export function currentCycle(periodStart: Date, periodEnd: Date, now: Date): { start: Date; end: Date } {
  let k = 0;
  let start = periodStart;
  let end = addMonths(periodStart, 1);
  while (end <= now && k < 240) {
    k++;
    start = addMonths(periodStart, k);
    end = addMonths(periodStart, k + 1);
  }
  if (end > periodEnd) end = periodEnd;
  return { start, end };
}
