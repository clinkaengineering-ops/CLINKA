import { Prisma } from "../generated/prisma/client";
import { settleMaturedWalletTransactions, sumMoney } from "./wallet";

jest.mock("../config/db", () => ({ __esModule: true, default: {} }));

const D = (n: number | string) => new Prisma.Decimal(n);

describe("earnings that become available", () => {
  it("adds amounts as the database gives them, never as text", () => {
    expect(sumMoney([D(100), D(50)])).toBe(150);
    expect(sumMoney([D("0.10"), D("0.20")])).toBe(0.3);
    expect(sumMoney([])).toBe(0);
  });

  it("moves two matured earnings of 100 and 50 as 150, with the wallet locked before they are read", async () => {
    const order: string[] = [];
    const wallet = { id: 7, userId: "eng", availableBalance: D(0), pendingBalance: D(150) };
    const tx = {
      $executeRaw: jest.fn(async () => { order.push("lock"); return 1; }),
      wallet: {
        findUnique: jest.fn(async () => wallet),
        findUniqueOrThrow: jest.fn(async () => wallet),
        update: jest.fn(async () => wallet),
      },
      walletTransaction: {
        findMany: jest.fn(async () => { order.push("read"); return [{ id: 1, amount: D(100) }, { id: 2, amount: D(50) }]; }),
        updateMany: jest.fn(async () => ({ count: 2 })),
      },
    };

    const r = await settleMaturedWalletTransactions(tx, "eng");

    expect(order).toEqual(["lock", "read"]);
    expect(r.maturedAmount).toBe(150);
    expect(tx.wallet.update).toHaveBeenCalledWith({
      where: { id: 7 },
      data: { pendingBalance: { decrement: 150 }, availableBalance: { increment: 150 } },
    });
  });
});
