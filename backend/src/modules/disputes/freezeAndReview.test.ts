/**
 * Money an admin freezes stays frozen and can be given back; a project in dispute is never approved as "no answer"
 * (audit of January 2027: PL-03, PL-04, PL-05, PL-13). The real services on a small in-memory database.
 */
import db from "../../config/db";
import { autoApproveProjects } from "../../scripts/disputeCron";
import { settleMaturedWalletTransactions } from "../../utils/wallet";
import { runDisputeJobs } from "./dispute.scheduler";
import { listActiveFreezes, manualFreeze, releaseFreeze } from "./freeze.service";

jest.mock("../../config/db", () => ({ __esModule: true, default: {} }));
jest.mock("../../utils/auditLogger", () => ({ logSystemEvent: jest.fn() }));
jest.mock("../../utils/notifications", () => ({ createNotification: jest.fn() }));
jest.mock("../../utils/adminNotifications", () => ({ notifyAdminsDisputeEscalated: jest.fn() }));

type Row = Record<string, any>;
const DAY = 24 * 60 * 60 * 1000;
const matches = (row: Row, where: Row = {}): boolean =>
  Object.entries(where).every(([k, v]) => {
    if (v && typeof v === "object" && !(v instanceof Date)) {
      if ("in" in v) return v.in.includes(row[k]);
      if ("gte" in v) return row[k] >= v.gte;
      if ("lte" in v) return row[k] <= v.lte;
      if ("lt" in v) return row[k] < v.lt;
      if ("not" in v) return row[k] !== v.not;
      if ("none" in v) return !(row[k] ?? []).some((r: Row) => matches(r, v.none));
    }
    return row[k] === v;
  });
const write = (row: Row, data: Row) => {
  for (const [k, v] of Object.entries(data)) {
    if (v && typeof v === "object" && "increment" in v) row[k] += v.increment;
    else if (v && typeof v === "object" && "decrement" in v) row[k] -= v.decrement;
    else row[k] = v;
  }
  return row;
};
function table(rows: Row[]) {
  const hits = (a: Row = {}) => rows.filter((r) => matches(r, a.where));
  const one = async (a: Row) => { const r = hits(a)[0]; return r ? { ...r } : null; };
  return {
    rows,
    findUnique: one,
    findFirst: one,
    findUniqueOrThrow: async (a: Row) => { const r = await one(a); if (!r) throw new Error("not found"); return r; },
    findMany: async (a: Row = {}) => { const r = hits(a).map((q) => ({ ...q })); return a.orderBy?.id === "desc" ? r.reverse() : r; },
    count: async (a: Row = {}) => hits(a).length,
    create: async (a: Row) => { const r = { id: rows.length + 1, ...a.data }; rows.push(r); return { ...r }; },
    createMany: async (a: Row) => { rows.push(...a.data); return { count: a.data.length }; },
    update: async (a: Row) => { const r = hits(a)[0]; if (!r) throw new Error("not found"); return { ...write(r, a.data) }; },
    updateMany: async (a: Row) => { const h = hits(a); h.forEach((r) => write(r, a.data)); return { count: h.length }; },
  };
}

/** two payments of 900 waiting for their 7 days, and what is available */
function setup(available: number, waits: number[], disputes: Row[] = []) {
  const past = new Date(Date.now() - DAY);
  const t: Record<string, ReturnType<typeof table>> = {
    engineerProfile: table([{ id: 7, userId: "e" }]),
    wallet: table([{ id: 3, userId: "e", user: { name: "Eng", email: "e@x" }, availableBalance: available, pendingBalance: 900 * waits.length, heldByDispute: 0 }]),
    walletTransaction: table(waits.map((d, i) => ({ id: i + 1, walletId: 3, amount: 900, status: "PENDING", availableAt: new Date(Date.now() + d * DAY), relatedPaymentId: 50 + i }))),
    systemAuditLog: table([]),
    notification: table([]),
    project: table([{ id: "p", clientId: "c", title: "Villa", status: "SUBMITTED_FOR_REVIEW", deliveredAt: new Date(Date.now() - 10 * DAY), disputeWindowClosesAt: past, disputes, payment: { id: 1, engineerId: 7, amountUsd: 1000, commission: 100, status: "FUNDED" } }]),
    payment: table([{ id: 1, projectId: "p", engineerId: 7, amountUsd: 1000, commission: 100, status: "FUNDED" }]),
    dispute: table(disputes),
    paymentLedgerEntry: table([]),
  };
  const client: Row = { ...t, $executeRaw: async () => 1 };
  client.$transaction = async (fn: (tx: unknown) => unknown) => fn(client);
  for (const k of Object.keys(db)) delete (db as unknown as Row)[k];
  Object.assign(db, client);
  return t;
}
const sums = (t: ReturnType<typeof setup>) => { const w = t.wallet.rows[0]; return [w.availableBalance, w.pendingBalance, w.heldByDispute]; };
const mature = (t: ReturnType<typeof setup>, days: number) => settleMaturedWalletTransactions(db as never, "e", new Date(Date.now() + days * DAY)).then(() => sums(t));

describe("a freeze holds the money until it is released", () => {
  it("frozen earnings do not come back when their 7 days pass, and nothing goes below zero", async () => {
    const t = setup(0, [2, 5]);
    await manualFreeze("admin", 7, 900, "check");
    expect(sums(t)).toEqual([0, 900, 900]);
    expect(await mature(t, 3)).toEqual([900, 0, 900]); // the first 900 is paid; the frozen one is the later
    expect(await mature(t, 6)).toEqual([900, 0, 900]);
  });

  it("takes what is available first, and gives every part back where it was", async () => {
    const t = setup(300, [5]);
    const f = await manualFreeze("admin", 7, 500, "check");
    expect(sums(t)).toEqual([0, 700, 500]);
    expect(await listActiveFreezes()).toMatchObject([{ id: f.freezeId, amount: 500, reason: "check", engineer: "Eng", releasable: true }]);
    await releaseFreeze("admin", f.freezeId, "cleared");
    expect(sums(t)).toEqual([300, 900, 0]);
    expect(await listActiveFreezes()).toEqual([]);
    expect(await mature(t, 6)).toEqual([1200, 0, 0]);
  });

  it("released after its 7 days, the money is available", async () => {
    const t = setup(0, [2]);
    const f = await manualFreeze("admin", 7, 400, "check");
    expect(await mature(t, 3)).toEqual([500, 0, 400]);
    await releaseFreeze("admin", f.freezeId, "cleared");
    expect(sums(t)).toEqual([900, 0, 0]);
  });

  it("is released once, whatever the clicks", async () => {
    const t = setup(1000, []);
    const f = await manualFreeze("admin", 7, 100, "check");
    await releaseFreeze("admin", f.freezeId, "cleared");
    await expect(releaseFreeze("admin", f.freezeId, "again")).rejects.toMatchObject({ statusCode: 409 });
    expect(sums(t)).toEqual([1000, 0, 0]);
  });

  it("refuses what makes no sense, and does not give the engineer money refunded to the client", async () => {
    const t = setup(0, [5]);
    for (const bad of [0, -5, NaN, 901]) await expect(manualFreeze("admin", 7, bad, "r")).rejects.toMatchObject({ statusCode: 400 });
    const f = await manualFreeze("admin", 7, 400, "r");
    t.walletTransaction.rows[0].status = "REJECTED";
    await expect(releaseFreeze("admin", f.freezeId, "r")).rejects.toMatchObject({ statusCode: 409 });
    t.systemAuditLog.rows.push({ id: 99, action: "wallet.manual_freeze", targetId: "3", afterState: { amount: 50, reason: "old" } });
    await expect(releaseFreeze("admin", 99, "r")).rejects.toMatchObject({ statusCode: 409 });
  });
});

describe("work the client did not answer", () => {
  const done = (t: ReturnType<typeof setup>) => [t.project.rows[0].status, t.payment.rows[0].status, t.wallet.rows[0].availableBalance];

  it.each(["OPEN", "AWAITING_ENGINEER_FIX", "ESCALATED_TO_ADMIN"])("is not approved while a dispute is %s, though its window has closed", async (status) => {
    const d = { id: 1, projectId: "p", status, updatedAt: new Date() }, t = setup(0, [], [d]);
    await autoApproveProjects();
    expect(done(t)).toEqual(["SUBMITTED_FOR_REVIEW", "FUNDED", 0]);
    expect(t.dispute.rows[0].status).toBe(status);
  });

  it("is approved and paid when there is no dispute, or only one that was decided", async () => {
    const t = setup(0, [], [{ id: 1, projectId: "p", status: "RESOLVED_ENGINEER", updatedAt: new Date() }]);
    await autoApproveProjects();
    expect(done(t)).toEqual(["COMPLETED", "RELEASED", 900]);
  });

  it("the hourly job approves only when the owner has turned it on", async () => {
    const before = process.env.AUTO_APPROVE_UNANSWERED_WORK;
    try {
      delete process.env.AUTO_APPROVE_UNANSWERED_WORK;
      const off = setup(0, []);
      await runDisputeJobs();
      expect(off.project.rows[0].status).toBe("SUBMITTED_FOR_REVIEW");
      process.env.AUTO_APPROVE_UNANSWERED_WORK = "true";
      const on = setup(0, []);
      await runDisputeJobs();
      expect(on.project.rows[0].status).toBe("COMPLETED");
    } finally {
      if (before === undefined) delete process.env.AUTO_APPROVE_UNANSWERED_WORK; else process.env.AUTO_APPROVE_UNANSWERED_WORK = before;
    }
  });
});

describe("a migration that did not finish", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { checkMigrations } = require("../../../scripts/resolve-failed-migrations.js");
  const database = (rows: Row[]) => {
    const asked: string[] = [];
    return { asked, query: async (q: string) => { asked.push(q); return q.includes("information_schema") ? { rowCount: 1, rows: [{}] } : { rowCount: rows.length, rows }; } };
  };
  it("stops the start with what to do, and is never erased", async () => {
    const d = database([{ migration_name: "2027_x", started_at: "now" }]);
    expect(await checkMigrations(d)).toContain("2027_x");
    expect(d.asked.some((q) => /delete|update|insert/i.test(q))).toBe(false);
  });
  it("says nothing when all are done", async () => {
    expect(await checkMigrations(database([]))).toBeNull();
  });
});
