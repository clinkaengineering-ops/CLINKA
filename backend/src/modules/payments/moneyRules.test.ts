/**
 * Money rules that were broken once (audit of January 2027). Each test runs the real service on a small in-memory
 * database, and checks what is written against numbers worked out by hand: a 1,000 USD project with a 100 commission.
 */
import db from "../../config/db";
import { openDispute, resolveDispute } from "../disputes/disputes.service";
import { getFinanceOverviewController } from "../admin/admin.finance.controller";
import { getManualPaymentSettingsForClient, getReceivingAccounts } from "./manual-payment.service";

jest.mock("../../config/db", () => ({ __esModule: true, default: {} }));
jest.mock("../../utils/auditLogger", () => ({ logSystemEvent: jest.fn() }));
jest.mock("../../utils/adminNotifications", () => ({ notifyAdminsDisputeEscalated: jest.fn() }));

type Row = Record<string, any>;
const matches = (row: Row, where: Row = {}): boolean =>
  Object.entries(where).every(([k, v]) => {
    if (v && typeof v === "object" && "in" in v) return v.in.includes(row[k]);
    if (v && typeof v === "object" && "gte" in v) return row[k] >= v.gte;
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
  const find = (a: Row = {}) => rows.find((r) => matches(r, a.where)) ?? null;
  return {
    rows,
    findUnique: async (a: Row) => { const r = find(a); return r && { ...r }; },
    findFirst: async (a: Row) => { const r = find(a); return r && { ...r }; },
    findUniqueOrThrow: async (a: Row) => { const r = find(a); if (!r) throw new Error("not found"); return { ...r }; },
    count: async (a: Row = {}) => rows.filter((r) => matches(r, a.where)).length,
    create: async (a: Row) => { const r = { id: rows.length + 1, ...a.data }; rows.push(r); return { ...r }; },
    createMany: async (a: Row) => { rows.push(...a.data); return { count: a.data.length }; },
    update: async (a: Row) => { const r = find(a); if (!r) throw new Error("not found"); return { ...write(r, a.data) }; },
    updateMany: async (a: Row) => { const hit = rows.filter((r) => matches(r, a.where)); hit.forEach((r) => write(r, a.data)); return { count: hit.length }; },
    upsert: async (a: Row) => { const r = find(a); if (r) return { ...write(r, a.update) }; const n = { id: rows.length + 1, ...a.create }; rows.push(n); return { ...n }; },
    aggregate: async (a: Row) => {
      const hit = rows.filter((r) => matches(r, a.where));
      const _sum: Row = {};
      for (const k of Object.keys(a._sum)) _sum[k] = hit.length ? hit.reduce((s, r) => s + r[k], 0) : null;
      return { _sum, _count: { id: hit.length } };
    },
  };
}

const DAY = 24 * 60 * 60 * 1000;
function setup(payment: Row = {}, project: Row = {}) {
  const t: Record<string, ReturnType<typeof table>> = {
    project: table([{ id: "p", clientId: "c", title: "Villa", status: "SUBMITTED_FOR_REVIEW", deliveredAt: new Date(), disputeWindowClosesAt: new Date(Date.now() + 5 * DAY), disputePausedAt: null, ...project }]),
    payment: table([{ id: 1, projectId: "p", clientId: "c", engineerId: 7, amountUsd: 1000, commission: 100, status: "FUNDED", ...payment }]),
    engineerProfile: table([{ id: 7, userId: "e" }]),
    wallet: table([{ id: 3, userId: "e", availableBalance: 0, pendingBalance: 0, heldByDispute: 0 }]),
    walletTransaction: table([]),
    dispute: table([]),
    notification: table([]),
    platformSettings: table([]),
    manualPaymentSubmission: table([]),
    withdrawalRequest: table([]),
    // the ledger already holds what funding writes
    paymentLedgerEntry: table([{ type: "ENGINEER_ESCROW", amount: 900 }, { type: "PLATFORM_COMMISSION", amount: 100 }]),
  };
  const plain = t.project.findUnique;
  t.project.findUnique = async (a: Row) => {
    const p = await plain(a);
    if (!p) return p;
    const live = ["OPEN", "AWAITING_ENGINEER_FIX", "ESCALATED_TO_ADMIN"];
    return { ...p, payment: { ...t.payment.rows[0] }, disputes: t.dispute.rows.filter((d) => live.includes(d.status)).map((d) => ({ ...d })) };
  };
  const client: Row = { ...t, $executeRaw: async () => 1 };
  client.$transaction = async (fn: (tx: unknown) => unknown) => fn(client);
  for (const k of Object.keys(db)) delete (db as unknown as Row)[k];
  Object.assign(db, client);
  return t;
}
const overview = async () => {
  let body: Row = {};
  await getFinanceOverviewController({} as never, { json: (b: Row) => { body = b; } } as never, ((e: unknown) => { throw e; }) as never);
  return body.data as Row;
};

describe("a dispute the client wins", () => {
  it("gives the money back: payment refunded, project cancelled, the full amount in the ledger", async () => {
    const t = setup();
    await openDispute("c", "p", "not what we agreed");
    expect(t.wallet.rows[0].heldByDispute).toBe(900);

    await resolveDispute("admin", "p", "CLIENT", "the client is right");

    expect(t.payment.rows[0].status).toBe("REFUNDED");
    expect(t.project.rows[0].status).toBe("CANCELLED");
    expect(t.walletTransaction.rows[0].status).toBe("REJECTED");
    expect(t.wallet.rows[0]).toMatchObject({ heldByDispute: 0, pendingBalance: 0, availableBalance: 0 });
    expect(t.paymentLedgerEntry.rows.filter((e) => e.type === "REFUNDED").map((e) => e.amount)).toEqual([1000]);
  });

  it("leaves the engineer's other held money alone", async () => {
    const t = setup();
    t.wallet.rows[0].heldByDispute = 250; // another project in dispute
    await openDispute("c", "p", "r");
    await resolveDispute("admin", "p", "CLIENT", "r");
    expect(t.wallet.rows[0].heldByDispute).toBe(250);
  });
});

it("a dispute the engineer wins still pays the engineer, and refunds nothing", async () => {
  const t = setup();
  await openDispute("c", "p", "r");
  await resolveDispute("admin", "p", "ENGINEER", "the work is right");
  expect(t.payment.rows[0].status).toBe("RELEASED");
  expect(t.project.rows[0].status).toBe("COMPLETED");
  expect(t.wallet.rows[0]).toMatchObject({ heldByDispute: 0, pendingBalance: 900 });
  expect(t.paymentLedgerEntry.rows.some((e) => e.type === "REFUNDED")).toBe(false);
});

describe("a dispute with no money behind it", () => {
  it("cannot be opened after a refund, after a lost dispute, or before payment", async () => {
    const refunded = setup({ status: "REFUNDED" }, { status: "CANCELLED" });
    await expect(openDispute("c", "p", "r")).rejects.toMatchObject({ statusCode: 409 });
    expect(refunded.project.rows[0].status).toBe("CANCELLED");

    const lost = setup();
    await openDispute("c", "p", "r");
    await resolveDispute("admin", "p", "CLIENT", "r");
    await expect(openDispute("c", "p", "again")).rejects.toMatchObject({ statusCode: 409 });
    expect(lost.dispute.rows).toHaveLength(1);

    setup({ status: "PENDING" });
    await expect(openDispute("c", "p", "r")).rejects.toMatchObject({ statusCode: 409 });
  });

  it.each(["CLIENT", "ENGINEER"] as const)("one that is already open can be closed (%s) and moves no money", async (side) => {
    const t = setup({ status: "REFUNDED" }, { status: "REVISION_REQUESTED", disputePausedAt: new Date() });
    t.dispute.rows.push({ id: 1, projectId: "p", status: "AWAITING_ENGINEER_FIX" });
    t.wallet.rows[0].heldByDispute = 900; // belongs to another project

    await resolveDispute("admin", "p", side, "closing an empty dispute");

    expect(t.dispute.rows[0].status).toBe(`RESOLVED_${side}`);
    expect(t.wallet.rows[0]).toMatchObject({ heldByDispute: 900, pendingBalance: 0, availableBalance: 0 });
    expect(t.project.rows[0].status).toBe("CANCELLED");
    expect(t.payment.rows[0].status).toBe("REFUNDED");
    expect(t.paymentLedgerEntry.rows.some((e) => e.type === "REFUNDED")).toBe(false);
  });
});

describe("the finance page", () => {
  it("counts a commission once, before and after the money is released", async () => {
    const t = setup();
    const expected = { totalPayments: 1, totalMoneyReceived: 1000, totalPlatformCommissions: 100, totalEngineerEarnings: 900 };
    expect(await overview()).toMatchObject(expected);
    await openDispute("c", "p", "r"); // releases the escrow, and writes the commission in the ledger again
    await resolveDispute("admin", "p", "ENGINEER", "r");
    expect(t.paymentLedgerEntry.rows.filter((e) => e.type === "PLATFORM_COMMISSION")).toHaveLength(2);
    expect(await overview()).toMatchObject(expected);
  });

  it("counts nothing for a project whose money went back to the client", async () => {
    setup();
    await openDispute("c", "p", "r");
    await resolveDispute("admin", "p", "CLIENT", "r");
    expect(await overview()).toMatchObject({ totalPayments: 0, totalMoneyReceived: 0, totalPlatformCommissions: 0, totalEngineerEarnings: 0 });
  });
});

describe("where to transfer the price of a structural plan", () => {
  const manualPaymentSettings = {
    instapayAccounts: [{ id: "a", account: "test@instapay", enabled: true }, { id: "b", account: "old@instapay", enabled: false }],
    bankAccounts: [{ id: "k", bankName: "Test Bank", iban: "EG00TEST", enabled: true }],
  };

  it("is given to a buyer who has no project, enabled accounts only", async () => {
    const t = setup({}, { clientId: "someone else" });
    t.platformSettings.rows.push({ id: 1, manualPaymentSettings });
    const got = await getReceivingAccounts();
    expect(got.instapayAccounts.map((a: Row) => a.account)).toEqual(["test@instapay"]);
    expect(got.bankAccounts.map((a: Row) => a.iban)).toEqual(["EG00TEST"]);
  });

  it("the escrow page keeps its own rule: clients with a payment under way", async () => {
    const t = setup();
    t.project.findFirst = async () => null;
    await expect(getManualPaymentSettingsForClient("buyer")).rejects.toMatchObject({ statusCode: 403 });
  });
});
