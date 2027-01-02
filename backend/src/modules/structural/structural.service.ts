import db from "../../config/db";
import ApiError from "../../utils/ApiError";
import {
  STRUCTURAL_PLANS,
  PAID_PLANS,
  MAX_PROMO_PCT,
  StructuralPlanId,
  StructuralBilling,
  planPrice,
  addMonths,
  currentCycle,
} from "./structural.plans";
import { emailKey, FREE_IP_DAYS } from "./freeGuard";

/** what ties this request to other accounts of the same person: the browser and the network it comes from */
export interface UsageContext {
  deviceId?: string | null;
  /** the network address, already hashed (freeGuard.ipKey) */
  ipKey?: string | null;
}

export interface Entitlement {
  plan: StructuralPlanId;
  billing: StructuralBilling | null;
  quota: number;
  used: number;
  remaining: number;
  /** End of the current monthly cycle (paid plans) — when the count renews. */
  renewsAt: string | null;
  periodEnd: string | null;
  /** A request waiting for the admin, if any. */
  pending: { id: number; plan: string; billing: string; createdAt: string } | null;
  /** free plan: projects counted on other accounts of the same person or device (they use the same allowance) */
  sharedUsed?: number;
}

const normCode = (c: unknown) => String(c ?? "").trim().toUpperCase();

/**
 * Free projects counted on OTHER accounts that are this person's: the same
 * mailbox under another spelling, the same browser, or (for FREE_IP_DAYS) the
 * same network. Only projects counted on
 * the free plan — a colleague's paid work on a shared computer takes nothing.
 */
async function freeUsedElsewhere(userId: string, ctx: UsageContext, now: Date): Promise<number> {
  const user = await db.user.findUnique({ where: { id: userId }, select: { email: true } });
  const ties: Array<{ emailKey: string } | { deviceId: string } | { ipKey: string; createdAt: { gte: Date } }> = [];
  if (user?.email) ties.push({ emailKey: emailKey(user.email) });
  if (ctx.deviceId) ties.push({ deviceId: ctx.deviceId });
  // the same network, for a limited time only (an address changes hands)
  if (ctx.ipKey && FREE_IP_DAYS > 0) ties.push({ ipKey: ctx.ipKey, createdAt: { gte: new Date(now.getTime() - FREE_IP_DAYS * 86400000) } });
  if (!ties.length) return 0;
  return db.structuralUsage.count({ where: { free: true, userId: { not: userId }, OR: ties } });
}

export async function getEntitlement(userId: string, now: Date = new Date(), ctx: UsageContext = {}): Promise<Entitlement> {
  const [active, pending] = await Promise.all([
    db.structuralSubscription.findFirst({
      where: { userId, status: "ACTIVE", periodStart: { lte: now }, periodEnd: { gt: now } },
      orderBy: { periodStart: "desc" },
    }),
    db.structuralSubscription.findFirst({
      where: { userId, status: "PENDING" },
      orderBy: { createdAt: "desc" },
      select: { id: true, plan: true, billing: true, createdAt: true },
    }),
  ]);
  const pend = pending
    ? { id: pending.id, plan: pending.plan, billing: pending.billing, createdAt: pending.createdAt.toISOString() }
    : null;

  if (active && active.periodStart && active.periodEnd) {
    const cyc = currentCycle(active.periodStart, active.periodEnd, now);
    const used = await db.structuralUsage.count({
      where: { userId, createdAt: { gte: cyc.start, lt: cyc.end } },
    });
    const quota = active.projects;
    return {
      plan: (active.plan as StructuralPlanId) ?? "BASIC",
      billing: active.billing as StructuralBilling,
      quota,
      used,
      remaining: Math.max(0, quota - used),
      renewsAt: cyc.end.toISOString(),
      periodEnd: active.periodEnd.toISOString(),
      pending: pend,
    };
  }

  const [own, sharedUsed] = await Promise.all([db.structuralUsage.count({ where: { userId } }), freeUsedElsewhere(userId, ctx, now)]);
  const used = own + sharedUsed;
  const quota = STRUCTURAL_PLANS.FREE.projects;
  return {
    plan: "FREE",
    billing: null,
    quota,
    used: Math.min(quota, used),
    remaining: Math.max(0, quota - used),
    renewsAt: null,
    periodEnd: null,
    pending: pend,
    sharedUsed,
  };
}

/**
 * Counts a project on its first final download. The same project again is free;
 * a new one needs quota left, else 402.
 */
export async function recordUsage(userId: string, projectKeyRaw: unknown, ctx: UsageContext = {}) {
  const projectKey = String(projectKeyRaw ?? "").trim();
  if (!projectKey || projectKey.length > 200) throw new ApiError(400, "Invalid projectKey");

  const existing = await db.structuralUsage.findUnique({
    where: { userId_projectKey: { userId, projectKey } },
  });
  if (existing) {
    return { counted: false, alreadyCounted: true, entitlement: await getEntitlement(userId, new Date(), ctx) };
  }
  const ent = await getEntitlement(userId, new Date(), ctx);
  if (ent.remaining <= 0) {
    throw new ApiError(402, "Project quota used up — upgrade your plan");
  }
  const user = await db.user.findUnique({ where: { id: userId }, select: { email: true } });
  try {
    await db.structuralUsage.create({
      data: { userId, projectKey, free: ent.plan === "FREE", emailKey: user?.email ? emailKey(user.email) : null, deviceId: ctx.deviceId ?? null, ipKey: ctx.ipKey ?? null },
    });
  } catch (e: unknown) {
    // A double click raced us: the project is already counted.
    if ((e as { code?: string })?.code !== "P2002") throw e;
    return { counted: false, alreadyCounted: true, entitlement: await getEntitlement(userId, new Date(), ctx) };
  }
  return { counted: true, alreadyCounted: false, entitlement: await getEntitlement(userId, new Date(), ctx) };
}

export async function checkPromo(codeRaw: unknown, now: Date = new Date()) {
  const code = normCode(codeRaw);
  if (!code || code.length > 40) return { valid: false, code, percentOff: 0 };
  const p = await db.structuralPromoCode.findUnique({ where: { code } });
  const valid =
    !!p &&
    p.active &&
    (!p.expiresAt || p.expiresAt > now) &&
    (p.maxUses == null || p.uses < p.maxUses);
  return { valid, code, percentOff: valid && p ? p.percentOff : 0 };
}

export interface SubscribeInput {
  plan: unknown;
  billing: unknown;
  promoCode?: unknown;
  transferRef: unknown;
}

export async function requestSubscription(userId: string, input: SubscribeInput) {
  const plan = String(input.plan ?? "").toUpperCase() as StructuralPlanId;
  const billing = String(input.billing ?? "").toUpperCase() as StructuralBilling;
  const transferRef = String(input.transferRef ?? "").trim();
  if (!PAID_PLANS.includes(plan)) throw new ApiError(400, "Invalid plan");
  if (billing !== "MONTHLY" && billing !== "YEARLY") throw new ApiError(400, "Invalid billing");
  if (transferRef.length < 3 || transferRef.length > 100) throw new ApiError(400, "Transfer reference is required");

  const pending = await db.structuralSubscription.findFirst({ where: { userId, status: "PENDING" } });
  if (pending) throw new ApiError(409, "You already have a request waiting for review");

  let promoCode: string | null = null;
  let discountPct = 0;
  if (input.promoCode != null && String(input.promoCode).trim()) {
    const promo = await checkPromo(input.promoCode);
    if (!promo.valid) throw new ApiError(400, "Invalid or expired discount code");
    promoCode = promo.code;
    discountPct = promo.percentOff;
  }

  return db.structuralSubscription.create({
    data: {
      userId,
      plan,
      billing,
      projects: STRUCTURAL_PLANS[plan].projects,
      amountUsd: planPrice(plan, billing, discountPct),
      promoCode,
      discountPct,
      transferRef,
      status: "PENDING",
    },
  });
}

// ─── Admin ─────────────────────────────────────────────────────────────────

export async function listRequests(statusRaw?: unknown) {
  const status = String(statusRaw ?? "PENDING").toUpperCase();
  const where = status === "ALL" ? {} : { status };
  const rows = await db.structuralSubscription.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  const ids = [...new Set(rows.map((r) => r.userId))];
  const users = ids.length
    ? await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, email: true } })
    : [];
  const byId = new Map(users.map((u) => [u.id, u]));
  const now = new Date();
  return rows.map((r) => ({
    ...r,
    // a plan whose period is over shows as expired (the entitlement already ignores it)
    status: r.status === "ACTIVE" && r.periodEnd && r.periodEnd <= now ? "EXPIRED" : r.status,
    amountUsd: Number(r.amountUsd),
    user: byId.get(r.userId) ?? null,
  }));
}

export async function activateRequest(id: number, adminId: string, now: Date = new Date()) {
  const sub = await db.structuralSubscription.findUnique({ where: { id } });
  if (!sub) throw new ApiError(404, "Request not found");
  if (sub.status !== "PENDING") throw new ApiError(409, "Request is not pending");
  const periodEnd = addMonths(now, sub.billing === "YEARLY" ? 12 : 1);
  // Only a still-pending request is activated: two clicks never activate (or count the code) twice.
  const res = await db.structuralSubscription.updateMany({
    where: { id, status: "PENDING" },
    data: { status: "ACTIVE", periodStart: now, periodEnd, decidedAt: now, decidedBy: adminId },
  });
  if (res.count !== 1) throw new ApiError(409, "Request is not pending");
  const updated = { ...sub, status: "ACTIVE", periodStart: now, periodEnd, decidedAt: now, decidedBy: adminId };
  if (sub.promoCode) {
    await db.structuralPromoCode.updateMany({ where: { code: sub.promoCode }, data: { uses: { increment: 1 } } });
  }
  return updated;
}

export async function rejectRequest(id: number, adminId: string, note?: unknown) {
  const sub = await db.structuralSubscription.findUnique({ where: { id } });
  if (!sub) throw new ApiError(404, "Request not found");
  if (sub.status !== "PENDING") throw new ApiError(409, "Request is not pending");
  const data = {
    status: "REJECTED" as const,
    decidedAt: new Date(),
    decidedBy: adminId,
    note: note == null ? null : String(note).slice(0, 500),
  };
  // only a still-pending one: a request activated a moment ago stays active
  const res = await db.structuralSubscription.updateMany({ where: { id, status: "PENDING" }, data });
  if (res.count !== 1) throw new ApiError(409, "Request is not pending");
  return { ...sub, ...data };
}

export async function createPromo(input: { code: unknown; percentOff: unknown; expiresAt?: unknown; maxUses?: unknown }) {
  const code = normCode(input.code);
  if (!/^[A-Z0-9_-]{3,40}$/.test(code)) throw new ApiError(400, "Code: 3–40 letters, digits, - or _");
  const percentOff = Math.floor(Number(input.percentOff));
  if (!Number.isFinite(percentOff) || percentOff < 1 || percentOff > MAX_PROMO_PCT) {
    throw new ApiError(400, `Discount must be 1–${MAX_PROMO_PCT}%`);
  }
  let expiresAt: Date | null = null;
  if (input.expiresAt != null && String(input.expiresAt).trim()) {
    expiresAt = new Date(String(input.expiresAt));
    if (Number.isNaN(expiresAt.getTime())) throw new ApiError(400, "Invalid expiry date");
  }
  let maxUses: number | null = null;
  if (input.maxUses != null && String(input.maxUses).trim()) {
    maxUses = Math.floor(Number(input.maxUses));
    if (!Number.isFinite(maxUses) || maxUses < 1) throw new ApiError(400, "Invalid max uses");
  }
  const exists = await db.structuralPromoCode.findUnique({ where: { code } });
  if (exists) throw new ApiError(409, "Code already exists");
  return db.structuralPromoCode.create({ data: { code, percentOff, expiresAt, maxUses } });
}

export async function listPromos() {
  return db.structuralPromoCode.findMany({ orderBy: { createdAt: "desc" }, take: 200 });
}

export async function setPromoActive(codeRaw: unknown, active: boolean) {
  const code = normCode(codeRaw);
  const p = await db.structuralPromoCode.findUnique({ where: { code } });
  if (!p) throw new ApiError(404, "Code not found");
  return db.structuralPromoCode.update({ where: { code }, data: { active } });
}
