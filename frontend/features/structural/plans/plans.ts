/**
 * Structural assistant plans — the same numbers as the backend's
 * structural.plans.ts (the backend computes the price it records).
 * Every plan gets the whole tool; plans differ only by projects a month and support.
 */
export type PlanId = "FREE" | "BASIC" | "PRO" | "OFFICE";
export type Billing = "MONTHLY" | "YEARLY";

export interface PlanDef {
  id: PlanId;
  projects: number;
  monthlyUsd: number;
  popular?: boolean;
}

export const PLANS: PlanDef[] = [
  { id: "FREE", projects: 3, monthlyUsd: 0 },
  { id: "BASIC", projects: 10, monthlyUsd: 20 },
  { id: "PRO", projects: 30, monthlyUsd: 49, popular: true },
  { id: "OFFICE", projects: 100, monthlyUsd: 129 },
];

export const YEARLY_DISCOUNT_PCT = 20;

const round2 = (n: number) => Math.round(n * 100) / 100;

/** The price shown per month (yearly: the monthly equivalent after 20% off), then a promo code. */
export function monthlyShown(p: PlanDef, billing: Billing, promoPct = 0): number {
  const base = billing === "YEARLY" ? p.monthlyUsd * (1 - YEARLY_DISCOUNT_PCT / 100) : p.monthlyUsd;
  return round2(base * (1 - Math.min(90, Math.max(0, promoPct)) / 100));
}

/** What is paid now: one month, or the whole year. */
export function amountDue(p: PlanDef, billing: Billing, promoPct = 0): number {
  const base = billing === "YEARLY" ? p.monthlyUsd * 12 * (1 - YEARLY_DISCOUNT_PCT / 100) : p.monthlyUsd;
  return round2(base * (1 - Math.min(90, Math.max(0, promoPct)) / 100));
}

/**
 * A stable key for one building, from the WHOLE uploaded file (its name, the
 * number of lines and its extent): choosing another floor of the same file, or
 * boxing another area, is still the same project.
 */
export function projectKeyOfFile(name: string, whole: { segments: unknown[]; bounds: { min: { x: number; y: number }; max: { x: number; y: number } } }): string {
  const b = whole.bounds;
  const area = Math.round(((b.max.x - b.min.x) * (b.max.y - b.min.y)) / 1e6);
  return `${name.trim().toLowerCase().slice(0, 150)}|f${whole.segments.length}|${area}`;
}

/**
 * A stable key for one plan: the file name, the wall count and the plan
 * area (m²). Downloading the same project again does not use a new project.
 */
export function projectKeyOf(name: string, walls: { a: { x: number; y: number }; b: { x: number; y: number } }[]): string {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const w of walls) {
    for (const p of [w.a, w.b]) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
  }
  const area = walls.length ? Math.round(((maxX - minX) * (maxY - minY)) / 1e6) : 0; // mm² → m²
  return `${name.trim().toLowerCase().slice(0, 150)}|${walls.length}|${area}`;
}
