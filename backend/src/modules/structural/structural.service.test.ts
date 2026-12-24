import db from "../../config/db";
import {
  getEntitlement,
  recordUsage,
  checkPromo,
  requestSubscription,
  activateRequest,
  rejectRequest,
  createPromo,
} from "./structural.service";
import { planPrice, addMonths, currentCycle } from "./structural.plans";

jest.mock("../../config/db", () => ({
  __esModule: true,
  default: {
    structuralSubscription: {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    structuralUsage: {
      count: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(),
    },
    structuralPromoCode: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    user: { findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn() },
  },
}));

const m = db as unknown as {
  structuralSubscription: Record<string, jest.Mock>;
  structuralUsage: Record<string, jest.Mock>;
  structuralPromoCode: Record<string, jest.Mock>;
  user: Record<string, jest.Mock>;
};

/** projects counted on this account, and free ones counted on other accounts of the same person or device */
const counts = (own: number, elsewhere = 0) =>
  m.structuralUsage.count.mockImplementation(({ where }: { where: { free?: boolean } }) => Promise.resolve(where.free ? elsewhere : own));

const NOW = new Date("2026-12-21T10:00:00Z");

beforeEach(() => {
  jest.clearAllMocks();
  m.structuralSubscription.findFirst.mockResolvedValue(null);
  m.user.findUnique.mockResolvedValue({ email: "a.hmed+work@gmail.com" });
});

describe("plans", () => {
  it("prices: monthly, yearly 20% off, promo on top", () => {
    expect(planPrice("BASIC", "MONTHLY")).toBe(20);
    expect(planPrice("PRO", "YEARLY")).toBe(470.4); // 49*12*0.8
    expect(planPrice("OFFICE", "MONTHLY", 10)).toBe(116.1);
    expect(planPrice("BASIC", "MONTHLY", 500)).toBe(2); // capped at 90%
  });
  it("addMonths clamps to the month end", () => {
    expect(addMonths(new Date("2026-01-31T00:00:00Z"), 1).toISOString()).toBe("2026-02-28T00:00:00.000Z");
  });
  it("yearly plan counts per monthly cycle", () => {
    const start = new Date("2026-01-10T00:00:00Z");
    const cyc = currentCycle(start, addMonths(start, 12), new Date("2026-03-15T00:00:00Z"));
    expect(cyc.start.toISOString()).toBe("2026-03-10T00:00:00.000Z");
    expect(cyc.end.toISOString()).toBe("2026-04-10T00:00:00.000Z");
  });
});

describe("entitlement", () => {
  it("free = 3 projects for life", async () => {
    counts(1);
    const e = await getEntitlement("u1", NOW);
    expect(e).toMatchObject({ plan: "FREE", quota: 3, used: 1, remaining: 2 });
    expect(m.structuralUsage.count).toHaveBeenCalledWith({ where: { userId: "u1" } });
  });
  it("free projects counted on another account of the same mailbox or browser use the same allowance", async () => {
    counts(1, 2);
    const e = await getEntitlement("u2", NOW, { deviceId: "d".repeat(32) });
    expect(e).toMatchObject({ plan: "FREE", quota: 3, used: 3, remaining: 0, sharedUsed: 2 });
    // the same Gmail mailbox whatever its dots and "+tag", or the same browser; other accounts' FREE projects only
    expect(m.structuralUsage.count).toHaveBeenCalledWith({
      where: { free: true, userId: { not: "u2" }, OR: [{ emailKey: "ahmed@gmail.com" }, { deviceId: "d".repeat(32) }] },
    });
  });
  it("active plan = its projects within the period", async () => {
    m.structuralSubscription.findFirst.mockImplementation(({ where }: { where: { status: string } }) =>
      where.status === "ACTIVE"
        ? {
            plan: "PRO",
            billing: "MONTHLY",
            projects: 30,
            periodStart: new Date("2026-12-01T00:00:00Z"),
            periodEnd: new Date("2027-01-01T00:00:00Z"),
          }
        : null,
    );
    m.structuralUsage.count.mockResolvedValue(30);
    const e = await getEntitlement("u1", NOW, { deviceId: "d".repeat(32) });
    expect(e).toMatchObject({ plan: "PRO", quota: 30, used: 30, remaining: 0 });
    // a paid plan is counted on its own account only
    expect(m.structuralUsage.count).toHaveBeenCalledTimes(1);
  });
});

describe("usage", () => {
  it("the same project again is free", async () => {
    m.structuralUsage.findUnique.mockResolvedValue({ id: 1 });
    counts(3);
    const r = await recordUsage("u1", "plan.dwg|42|180");
    expect(r.alreadyCounted).toBe(true);
    expect(m.structuralUsage.create).not.toHaveBeenCalled();
  });
  it("a new project is counted while quota remains", async () => {
    m.structuralUsage.findUnique.mockResolvedValue(null);
    counts(2);
    const r = await recordUsage("u1", "new.dwg|10|90", { deviceId: "d".repeat(32) });
    expect(r.counted).toBe(true);
    // counted with what ties it to the person: the mailbox and the browser
    expect(m.structuralUsage.create).toHaveBeenCalledWith({
      data: { userId: "u1", projectKey: "new.dwg|10|90", free: true, emailKey: "ahmed@gmail.com", deviceId: "d".repeat(32), ipKey: null },
    });
  });
  it("free projects counted from the same network in the last 30 days use the same allowance", async () => {
    counts(0, 3);
    const e = await getEntitlement("u7", NOW, { ipKey: "i".repeat(32) });
    expect(e).toMatchObject({ plan: "FREE", remaining: 0, sharedUsed: 3 });
    expect(m.structuralUsage.count).toHaveBeenCalledWith({
      where: {
        free: true,
        userId: { not: "u7" },
        OR: [{ emailKey: "ahmed@gmail.com" }, { ipKey: "i".repeat(32), createdAt: { gte: new Date("2026-11-21T10:00:00Z") } }],
      },
    });
  });
  it("402 when the quota is used up", async () => {
    m.structuralUsage.findUnique.mockResolvedValue(null);
    counts(3);
    await expect(recordUsage("u1", "x")).rejects.toMatchObject({ statusCode: 402 });
  });
  it("402 for a fresh account when the free projects were used on another account of the same browser", async () => {
    m.structuralUsage.findUnique.mockResolvedValue(null);
    counts(0, 3);
    await expect(recordUsage("u9", "x", { deviceId: "d".repeat(32) })).rejects.toMatchObject({ statusCode: 402 });
    expect(m.structuralUsage.create).not.toHaveBeenCalled();
  });
  it("rejects an empty key", async () => {
    await expect(recordUsage("u1", "  ")).rejects.toMatchObject({ statusCode: 400 });
  });
});

describe("promo + subscribe", () => {
  it("checks a code: active, not expired, uses left", async () => {
    m.structuralPromoCode.findUnique.mockResolvedValue({ code: "LAUNCH", percentOff: 25, active: true, expiresAt: null, maxUses: 5, uses: 1 });
    expect(await checkPromo(" launch ", NOW)).toEqual({ valid: true, code: "LAUNCH", percentOff: 25 });
    m.structuralPromoCode.findUnique.mockResolvedValue({ code: "OLD", percentOff: 25, active: true, expiresAt: new Date("2026-01-01"), maxUses: null, uses: 0 });
    expect((await checkPromo("old", NOW)).valid).toBe(false);
  });
  it("creates a PENDING request with the discounted price", async () => {
    m.structuralPromoCode.findUnique.mockResolvedValue({ code: "LAUNCH", percentOff: 50, active: true, expiresAt: null, maxUses: null, uses: 0 });
    m.structuralSubscription.create.mockImplementation(({ data }: { data: unknown }) => data);
    const r = await requestSubscription("u1", { plan: "pro", billing: "monthly", promoCode: "launch", transferRef: "IP-123456" });
    expect(r).toMatchObject({ plan: "PRO", billing: "MONTHLY", projects: 30, amountUsd: 24.5, discountPct: 50, status: "PENDING", promoCode: "LAUNCH" });
  });
  it("refuses a second pending request, a bad plan or no reference", async () => {
    await expect(requestSubscription("u1", { plan: "GOLD", billing: "MONTHLY", transferRef: "abc" })).rejects.toMatchObject({ statusCode: 400 });
    await expect(requestSubscription("u1", { plan: "PRO", billing: "MONTHLY", transferRef: "" })).rejects.toMatchObject({ statusCode: 400 });
    m.structuralSubscription.findFirst.mockResolvedValue({ id: 9 });
    await expect(requestSubscription("u1", { plan: "PRO", billing: "MONTHLY", transferRef: "abc" })).rejects.toMatchObject({ statusCode: 409 });
  });
});

describe("admin", () => {
  it("activates: sets a one-year period for yearly and counts the promo use", async () => {
    m.structuralSubscription.findUnique.mockResolvedValue({ id: 1, status: "PENDING", billing: "YEARLY", promoCode: "LAUNCH" });
    m.structuralSubscription.updateMany.mockResolvedValue({ count: 1 });
    const r = (await activateRequest(1, "admin", NOW)) as unknown as { status: string; periodEnd: Date };
    expect(r.status).toBe("ACTIVE");
    expect(r.periodEnd.toISOString()).toBe("2027-12-21T10:00:00.000Z");
    expect(m.structuralPromoCode.updateMany).toHaveBeenCalled();
  });
  it("a second click that lost the race does not activate or count the code again", async () => {
    m.structuralSubscription.findUnique.mockResolvedValue({ id: 1, status: "PENDING", billing: "MONTHLY", promoCode: "LAUNCH" });
    m.structuralSubscription.updateMany.mockResolvedValue({ count: 0 });
    await expect(activateRequest(1, "admin", NOW)).rejects.toMatchObject({ statusCode: 409 });
    expect(m.structuralPromoCode.updateMany).not.toHaveBeenCalled();
  });
  it("cannot decide a request twice", async () => {
    m.structuralSubscription.findUnique.mockResolvedValue({ id: 1, status: "ACTIVE" });
    await expect(activateRequest(1, "admin")).rejects.toMatchObject({ statusCode: 409 });
    await expect(rejectRequest(1, "admin")).rejects.toMatchObject({ statusCode: 409 });
  });
  it("creates a promo code with validation", async () => {
    await expect(createPromo({ code: "x", percentOff: 10 })).rejects.toMatchObject({ statusCode: 400 });
    await expect(createPromo({ code: "SAVE10", percentOff: 95 })).rejects.toMatchObject({ statusCode: 400 });
    m.structuralPromoCode.findUnique.mockResolvedValue(null);
    m.structuralPromoCode.create.mockImplementation(({ data }: { data: unknown }) => data);
    expect(await createPromo({ code: "save10", percentOff: 10, maxUses: "50" })).toMatchObject({ code: "SAVE10", percentOff: 10, maxUses: 50 });
  });
});
