import db from "../config/db";

const HOLD_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

type TxLike = any;

export function walletHoldReleaseDate(from = new Date()): Date {
  return new Date(from.getTime() + HOLD_DAYS * DAY_MS);
}

export async function ensureWallet(tx: TxLike, userId: string) {
  const existing = await tx.wallet.findUnique({ where: { userId } });
  if (existing) return existing;

  return tx.wallet.create({
    data: {
      userId,
      availableBalance: 0,
      pendingBalance: 0,
    },
  });
}

export async function settleMaturedWalletTransactions(
  tx: TxLike,
  userId: string,
  now = new Date(),
) {
  // locked first: two requests at once would each read the same earnings and add them twice
  const wallet = await lockWalletForUpdate(tx, userId);

  const matured = await tx.walletTransaction.findMany({
    where: {
      walletId: wallet.id,
      status: "PENDING",
      availableAt: { lte: now },
    },
    select: { id: true, amount: true },
  });

  if (matured.length === 0) {
    return {
      wallet,
      maturedCount: 0,
      maturedAmount: 0,
    };
  }

  const maturedAmount = sumMoney(matured.map((item: any) => item.amount));

  await tx.walletTransaction.updateMany({
    where: { id: { in: matured.map((m: any) => m.id) }, status: "PENDING" },
    data: { status: "AVAILABLE" },
  });

  const updatedWallet = await tx.wallet.update({
    where: { id: wallet.id },
    data: {
      pendingBalance: { decrement: maturedAmount },
      availableBalance: { increment: maturedAmount },
    },
  });

  return {
    wallet: updatedWallet,
    maturedCount: matured.length,
    maturedAmount,
  };
}

/** Row-level lock to serialize concurrent withdrawals for the same engineer. */
export async function lockWalletForUpdate(tx: TxLike, userId: string) {
  await ensureWallet(tx, userId);
  await tx.$executeRaw`SELECT id FROM "Wallet" WHERE "userId" = ${userId} FOR UPDATE`;
  return tx.wallet.findUniqueOrThrow({ where: { userId } });
}

/**
 * Adds amounts read from the database. They come as Decimal, and `0 + Decimal` joins text: 100 and 50 gave "010050".
 */
export function sumMoney(amounts: Array<number | string | { toString(): string }>): number {
  return amounts.reduce<number>((cents, a) => cents + Math.round(Number(a) * 100), 0) / 100;
}

export function roundMoney(amount: number) {
  return Math.round(amount * 100) / 100;
}
