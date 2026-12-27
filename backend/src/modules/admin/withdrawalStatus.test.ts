import { Prisma } from "../../generated/prisma/client";
import db from "../../config/db";
import { updateWithdrawalRequestStatus } from "./admin.service";

jest.mock("../../config/db", () => {
  const f = () => jest.fn();
  const tx = {
    $executeRaw: f(),
    wallet: { findUnique: f(), findUniqueOrThrow: f(), update: f() },
    walletTransaction: { findMany: f(), updateMany: f() },
    withdrawalRequest: { findUnique: f(), findUniqueOrThrow: f(), update: f() },
  };
  return { __esModule: true, default: { ...tx, $transaction: jest.fn(async (cb: (t: unknown) => unknown) => cb(tx)) } };
});
jest.mock("../../utils/notifications", () => ({ createNotification: jest.fn() }));

const D = (n: number) => new Prisma.Decimal(n);
const m = db as unknown as Record<string, Record<string, jest.Mock>>;
const request = { id: 3, userId: "eng", amount: D(100), status: "PENDING_REVIEW", payoutType: "INSTAPAY", user: { id: "eng", name: "E", email: "e@test.com" } };

const setTo = async (status: string, heldAt: Date | null, now = "PENDING_REVIEW") => {
  m.withdrawalRequest.findUniqueOrThrow.mockResolvedValue({ status: now, balanceHeldAt: heldAt, amount: D(100) });
  await updateWithdrawalRequestStatus(3, "admin", { status } as never);
};

describe("a withdrawal's amount leaves the wallet once and comes back once", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    const wallet = { id: 7, userId: "eng", availableBalance: D(900), pendingBalance: D(0) };
    m.wallet.findUnique.mockResolvedValue(wallet);
    m.wallet.findUniqueOrThrow.mockResolvedValue(wallet);
    m.walletTransaction.findMany.mockResolvedValue([]);
    m.withdrawalRequest.findUnique.mockResolvedValue(request);
    m.withdrawalRequest.update.mockImplementation(async ({ data }) => ({ ...request, ...data }));
  });

  it("taken when it was asked for: completing it takes nothing more", async () => {
    await setTo("COMPLETED", new Date());
    expect(m.wallet.update).not.toHaveBeenCalled();
  });

  it("rejected, cancelled or failed: given back", async () => {
    for (const s of ["REJECTED", "CANCELLED", "FAILED"]) {
      m.wallet.update.mockClear();
      await setTo(s, new Date());
      expect(m.wallet.update).toHaveBeenCalledWith({ where: { id: 7 }, data: { availableBalance: { increment: 100 } } });
    }
  });

  it("an old request that was never taken: taken on completion (900 is more than 100), nothing given back on refusal", async () => {
    await setTo("COMPLETED", null);
    expect(m.wallet.update).toHaveBeenCalledWith({ where: { id: 7 }, data: { availableBalance: { decrement: 100 } } });
    m.wallet.update.mockClear();
    await setTo("REJECTED", null);
    expect(m.wallet.update).not.toHaveBeenCalled();
  });

  it("finished meanwhile by another admin: refused", async () => {
    await expect(setTo("REJECTED", new Date(), "REJECTED")).rejects.toThrow(/already finalized/);
    expect(m.wallet.update).not.toHaveBeenCalled();
  });
});
